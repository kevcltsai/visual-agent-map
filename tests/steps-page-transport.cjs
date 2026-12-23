// The page transport for a proofread: no automatic redirect, every hop https and allowed, private addresses refused at connect time, limits, cancel.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { load } = require('./support.cjs');

const { createPageFetch, PAGE_MAX_REDIRECTS } = load('experiences/visual-map/page-transport.ts');
const { createSafeLookup } = load('experiences/visual-map/picture-transport.ts');
const sourcesMod = load('core/steps/research-proof/sources.ts');
const { noteCitations } = load('core/steps/research-proof/citations.ts');
const citing = text => noteCitations({ parts: ['', text], notes: [text], lookup: [text], documents: [] });

// A fake https.request: `script(asked, res, onResponse, req)` says what the server does once the request is sent (end()).
const rig = (script, lookup = () => {}, extra = {}) => {
  const seen = [];
  const request = (url, options, onResponse) => {
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    req.end = () => { const asked = { url: String(url), options, req }; seen.push(asked); script(asked, new EventEmitter(), onResponse, req); };
    return req;
  };
  return { seen, fetch: createPageFetch({ request, lookup, ...extra }) };
};
const sends = (status, headers, chunks = []) => (asked, res, onResponse, req) => {
  res.statusCode = status;
  res.headers = headers;
  onResponse(res);
  for (const chunk of chunks) { if (req.destroyed) break; res.emit('data', Buffer.from(chunk)); }
  if (!req.destroyed) res.emit('end');
};
const ask = (r, url) => r.fetch({ url, method: 'GET', throw: false });

test('a normal page after one public redirect: the final address is reported, no cookie or credential is sent', async () => {
  const r = rig((asked, res, on, req) => (asked.url === 'https://a.example.org/p' ? sends(302, { location: 'https://cdn.example.net/q' }) : sends(200, { 'content-type': 'text/html' }, ['<p>héllo</p>']))(asked, res, on, req));
  const got = await ask(r, 'https://a.example.org/p');
  assert.equal(got.status, 200);
  assert.equal(got.url, 'https://cdn.example.net/q');
  assert.equal(got.text, '<p>héllo</p>');
  assert.equal(got.arrayBuffer.byteLength, Buffer.byteLength('<p>héllo</p>'));
  assert.equal(r.seen[0].req.destroyed, true, 'the redirect connection is ended');
  assert.equal(typeof r.seen[0].options.lookup, 'function');
  assert.deepEqual(Object.keys(r.seen[1].options.headers).map(k => k.toLowerCase()).sort(), ['accept', 'accept-encoding', 'user-agent']);
  const [source] = await sourcesMod.fetchProofSources({ parts: [], citations: citing('[p](https://a.example.org/p)'), allowed: ['https://a.example.org/p'], fetch: r.fetch, parseHtml: () => 'A real page. '.repeat(30) });
  assert.equal(source.status, 'read');
});

test('a redirect to a private, local, plain-http or credentialed address is refused before any connection', async () => {
  for (const location of ['https://10.0.0.1/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://[::ffff:10.0.0.1]/x', 'https://169.254.169.254/x', 'https://localhost/x', 'https://printer.local/x', 'http://a.example.org/x', 'https://u:p@a.example.org/x', 'https://2130706433/x']) {
    const r = rig(sends(302, { location }));
    await assert.rejects(ask(r, 'https://a.example.org/p'), location);
    assert.equal(r.seen.length, 1, `${location}: only the first hop was connected`);
  }
  const loop = rig(sends(302, { location: '/again' }));
  await assert.rejects(ask(loop, 'https://a.example.org/p'));
  assert.equal(loop.seen.length, PAGE_MAX_REDIRECTS + 1);
  await assert.rejects(ask(rig(sends(200, {})), 'http://a.example.org/p'), 'the first address must be https too');
});

test('a name that resolves to a private address (also IPv4-mapped) is refused at connect time by the lookup the request carries', async () => {
  for (const answer of ['10.0.0.8', '127.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', '::ffff:10.0.0.8', '::ffff:c0a8:1', 'fd12:3456::1']) {
    const resolving = (host, options, done) => done(null, [{ address: answer, family: answer.includes(':') ? 6 : 4 }]);
    // The fake request does what Node does: it asks the lookup it was given for the host and fails the request when the lookup fails.
    const request = (url, options) => {
      const req = new EventEmitter();
      req.destroy = () => {};
      req.end = () => options.lookup(url.hostname, {}, error => { if (error) req.emit('error', error); });
      return req;
    };
    const fetch = createPageFetch({ request, lookup: createSafeLookup(resolving) });
    await assert.rejects(fetch({ url: 'https://public-looking.example.org/p', method: 'GET', throw: false }), answer);
  }
});

test('a body over the cap is refused while it streams, and a declared size over the cap before any byte', async () => {
  const big = Array.from({ length: 40 }, () => Buffer.alloc(100 * 1024, 97));
  const r = rig(sends(200, { 'content-type': 'text/plain' }, big));
  await assert.rejects(ask(r, 'https://a.example.org/p'), /size/);
  assert.equal(r.seen[0].req.destroyed, true);
  const declared = rig(sends(200, { 'content-length': '99999999' }, ['x']));
  await assert.rejects(ask(declared, 'https://a.example.org/p'), /size/);
  assert.equal(declared.seen[0].req.destroyed, true);
});

test('a server that never answers is cut at the time limit and its connection closed', async () => {
  const r = rig(() => {}, () => {}, { timeoutMs: 30 });
  await assert.rejects(ask(r, 'https://a.example.org/p'), /aborted/);
  assert.equal(r.seen[0].req.destroyed, true);
});

test('cancel closes the connection, also before the first byte and between hops', async () => {
  const stop = new AbortController();
  const r = rig(() => {}, () => {}, { signal: stop.signal });
  const pending = ask(r, 'https://a.example.org/p');
  stop.abort();
  await assert.rejects(pending, /aborted/);
  assert.equal(r.seen[0].req.destroyed, true);
  const already = new AbortController();
  already.abort();
  const late = rig(sends(200, {}), () => {}, { signal: already.signal });
  await assert.rejects(ask(late, 'https://a.example.org/p'), /aborted/);
  assert.equal(late.seen.every(item => item.req.destroyed), true, 'nothing stays connected');
});

test('through fetchProofSources a refused page is unreadable and never thrown', async () => {
  const r = rig(sends(302, { location: 'https://10.0.0.1/secret' }));
  const [source] = await sourcesMod.fetchProofSources({ parts: [], citations: citing('[p](https://a.example.org/p)'), allowed: ['https://a.example.org/p'], fetch: r.fetch, parseHtml: x => x });
  assert.equal(source.status, 'unreadable');
  assert.equal(source.text, '');
});

// M4: the page is decoded in its own charset; an unknown one, or text that is mostly broken, is unreadable.
// Long enough to be a page with content (an HTML page under 200 visible characters is a shell).
const BIG5 = Array.from({ length: 60 }, () => [0xa4, 0xa4, 0xa4, 0xe5, 0xa4, 0xa4, 0xa4, 0xe5]).flat();
const readsAs = async (headers, bytes) => {
  const r = rig(sends(200, headers, [Buffer.from(bytes)]));
  const [source] = await sourcesMod.fetchProofSources({ parts: [], citations: citing('x https://gov.example.org/p'), allowed: ['https://gov.example.org/p'], fetch: r.fetch, parseHtml: x => x });
  return source;
};
test('M4: a Big5 page named in the header, or only in the meta tag, is read as Chinese', async () => {
  const byHeader = await readsAs({ 'content-type': 'text/html; charset=big5' }, BIG5);
  assert.equal(byHeader.status, 'read');
  assert.equal(byHeader.text, '中文中文'.repeat(60));
  const meta = [...Buffer.from('<meta charset="big5">'), ...BIG5];
  assert.equal((await readsAs({ 'content-type': 'text/html' }, meta)).text.endsWith('中文中文'), true);
  assert.equal((await readsAs({ 'content-type': 'text/html' }, Buffer.from(`<p>${'héllo '.repeat(40)}</p>`))).text, `<p>${'héllo '.repeat(40)}</p>`);
});
test('M4: an unknown charset, or Big5 bytes read as UTF-8, is unreadable and never "read"', async () => {
  assert.equal((await readsAs({ 'content-type': 'text/html; charset=x-nonsense-9' }, BIG5)).status, 'unreadable');
  assert.equal((await readsAs({ 'content-type': 'text/html' }, BIG5)).status, 'unreadable');
});

test('M4: a large ASCII script cannot hide garbled text: the broken share is of the non-ASCII characters', async () => {
  const script = Buffer.from(`<script>${'var a = 1;'.repeat(4000)}</script><meta charset="utf-8">`);
  assert.equal((await readsAs({ 'content-type': 'text/html' }, [...script, ...BIG5])).status, 'unreadable');
  assert.equal((await readsAs({ 'content-type': 'text/html' }, [...script, ...Buffer.from('中文'.repeat(40))])).status, 'read');
});

test('a page that was not read says why, in one word and without its address', async () => {
  const whyOf = async (script, allowed = ['https://gov.example.org/p']) => {
    const told = [];
    await sourcesMod.fetchProofSources({ parts: [], citations: citing('x https://gov.example.org/p'), allowed, fetch: rig(script).fetch, parseHtml: x => x, onUnread: (url, why) => told.push(why) });
    return told.join();
  };
  const html = { 'content-type': 'text/html' };
  const breaks = error => (asked, res, onResponse, req) => req.emit('error', error);
  assert.equal(await whyOf(sends(403, html, ['no'])), 'http_403');
  assert.equal(await whyOf(sends(200, html, ['short'])), 'empty');
  assert.equal(await whyOf(sends(200, { 'content-type': 'application/pdf' }, ['x'])), 'type');
  assert.equal(await whyOf(sends(200, { ...html, 'content-length': '99999999' }, ['x'])), 'size');
  assert.equal(await whyOf(breaks(Object.assign(new Error('Parse Error: Header overflow'), { code: 'HPE_HEADER_OVERFLOW' }))), 'HPE_HEADER_OVERFLOW');
  assert.equal(await whyOf(breaks(new Error('no way to gov.example.org'))), 'network');
  assert.equal(await whyOf(sends(200, html, ['x']), []), 'not_fetched');
  assert.equal(await whyOf(sends(200, html, ['word '.repeat(60)])), '');
});
