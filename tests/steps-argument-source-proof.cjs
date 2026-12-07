// Argument map source proof (P2): a source counts only when the program opened it and found the quote, or the provider's own
// tool log shows it opened that exact URL after the program was blocked. Everything else is not_found.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const sp = S.load('core/argument-map/source-proof.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const NOW = () => '2026-11-09T00:00:00.000Z';
const QUOTE = 'Youth unemployment rose to 9.2 percent in March';
const PAGE = `<html><head><title>t</title><script>var hidden="Secret script sentence here";</script></head><body><p>Report: ${QUOTE}, the highest in a decade, according to the bureau of statistics.</p>${'<p>filler text for length</p>'.repeat(20)}</body></html>`;
/** Test parser: the production parser is DOMParser (inert); this one only drops script/style and tags. */
const parseHtml = html => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
const reply = (status, text, type = 'text/html; charset=utf-8', extra = {}) => ({ status, text, headers: { 'Content-Type': type }, ...extra });
const make = (responder, opts = {}) => {
  const calls = [];
  const fetch = async req => { calls.push(req.url); return typeof responder === 'function' ? responder(req) : responder; };
  const run = (over = {}) => sp.verifySource({ url: 'https://stats.example.org/report', quote: QUOTE, claim: 'Rate rose', openedUrls: [], fetch, now: NOW, parseHtml, ...opts, ...over });
  return { calls, run };
};
const notFound = (result, reason) => { assert.equal(result.ok, false); assert.equal(result.result, 'not_found'); if (reason) assert.equal(result.reason, reason); };

test('page_match: 2xx html that contains the quote passes, with the proof recorded', async () => {
  const { run, calls } = make(reply(200, PAGE));
  const r = await run();
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.proof), { url: 'https://stats.example.org/report', quote: QUOTE, claim: 'Rate rose', check: 'page_match', checkedAt: NOW() });
  assert.deepEqual(calls, ['https://stats.example.org/report']);
});

test('quote folding: NFKC, case, whitespace and punctuation differences still match', async () => {
  const { run } = make(reply(200, '<p>Youth   unemployment\n rose to 9.2 percent, in March!</p>'));
  assert.equal((await run({ quote: 'Ｙouth unemployment rose to 9.2 percent in March' })).ok, true);
});

test('not_found: quote is not in the page (fabricated quote)', async () => {
  const { run } = make(reply(200, PAGE));
  notFound(await run({ quote: 'Youth unemployment fell to 3.1 percent in March' }), 'quote_missing');
});

test('not_found: quote only present inside script text is ignored', async () => {
  const { run } = make(reply(200, PAGE));
  notFound(await run({ quote: 'Secret script sentence here' }), 'quote_missing');
});

test('not_found: 404, 410 and other non-blocked 4xx', async () => {
  for (const status of [404, 410, 400]) notFound(await make(reply(status, 'nope')).run({ openedUrls: ['https://stats.example.org/report'] }), 'http_status');
});

test('not_found: DNS or network failure (fetch throws) even when the provider claims to have opened it', async () => {
  const { run } = make(() => { throw new Error('getaddrinfo ENOTFOUND'); });
  notFound(await run({ openedUrls: ['https://stats.example.org/report'] }), 'network_error');
});

test('not_found: url appears only in AI text (not in the tool log) when the program is blocked', async () => {
  for (const status of [401, 403, 429, 500, 503]) notFound(await make(reply(status, 'blocked')).run({ openedUrls: ['https://other.example.org/x'] }), 'blocked_unverified');
});

test('provider_read only when blocked AND the same URL was opened in the tool log', async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    const r = await make(reply(status, 'blocked')).run({ openedUrls: ['https://STATS.example.org/report#section'] });
    assert.equal(r.ok, true, `status ${status}`);
    assert.equal(r.proof.check, 'provider_read');
    assert.equal(r.proof.url, 'https://stats.example.org/report');
  }
});

test('provider_read: timeout, pdf, js shell and oversize are blocked classes', async () => {
  const opened = ['https://stats.example.org/report'];
  const hang = make(() => new Promise(() => {}), { timeoutMs: 20 });
  assert.equal((await hang.run({ openedUrls: opened })).proof.check, 'provider_read');
  notFound(await make(() => new Promise(() => {}), { timeoutMs: 20 }).run(), 'blocked_unverified');
  assert.equal((await make(reply(200, '%PDF-1.7', 'application/pdf')).run({ openedUrls: opened })).proof.check, 'provider_read');
  notFound(await make(reply(200, '%PDF-1.7', 'application/pdf')).run(), 'blocked_unverified');
  assert.equal((await make(reply(200, '<html><body><div id="root"></div><script>x</script></body></html>')).run({ openedUrls: opened })).proof.check, 'provider_read');
  notFound(await make(reply(200, '<html><body><div id="root"></div></body></html>')).run(), 'blocked_unverified');
  const big = reply(200, 'x', 'text/html', { arrayBuffer: { byteLength: 2 * 1024 * 1024 + 1 } });
  assert.equal((await make(big).run({ openedUrls: opened })).proof.check, 'provider_read');
  notFound(await make(big).run(), 'blocked_unverified');
});

test('a readable page without the quote is never rescued by the tool log', async () => {
  const { run } = make(reply(200, PAGE));
  notFound(await run({ quote: 'This sentence was invented by the model', openedUrls: ['https://stats.example.org/report'] }), 'quote_missing');
});

test('oversize page (> 2 MB) is not parsed', async () => {
  let parsed = 0;
  const big = reply(200, 'x'.repeat(10), 'text/html', { arrayBuffer: { byteLength: 3 * 1024 * 1024 } });
  const { run } = make(big, { parseHtml: html => { parsed++; return parseHtml(html); } });
  await run();
  assert.equal(parsed, 0);
  const huge = make(reply(200, 'y'.repeat(2 * 1024 * 1024 + 1)), { parseHtml: () => { parsed++; return ''; } });
  await huge.run();
  assert.equal(parsed, 0);
});

test('rejected URLs never reach fetch (0 calls) and are not_found even if the tool log lists them', async () => {
  const bad = [
    'file:///etc/passwd', 'ftp://example.org/a', 'javascript:alert(1)', 'data:text/html,hi', 'not a url', '',
    'http://localhost/a', 'http://localhost:8080/', 'http://LOCALHOST./', 'http://api.localhost/', 'http://printer.local/', 'http://nas.local./', 'http://localhost.localdomain/', 'http://box.localdomain/', 'http://1.0.0.127.in-addr.arpa/', 'http://x.ip6.arpa/', 'http://arpa/',
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://10.0.0.5/', 'http://172.16.0.1/', 'http://172.31.255.255/',
    'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data', 'http://100.64.0.1/', 'http://0.0.0.0/', 'http://224.0.0.1/',
    'http://[::1]/', 'http://[::]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:10.0.0.1]/',
    'https://user:pass@example.org/'
  ];
  for (const url of bad) {
    const { run, calls } = make(reply(200, PAGE));
    notFound(await run({ url, openedUrls: [url] }), 'rejected_url');
    assert.equal(calls.length, 0, `fetch must not be called for ${url}`);
  }
});

test('public hosts and public IPv4 literals are allowed', async () => {
  for (const url of ['http://example.org/a', 'https://sub.example.co.uk:8443/a?b=1', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://[2606:4700::1111]/', 'https://locally.example.org/']) {
    const { run, calls } = make(reply(200, PAGE));
    assert.equal((await run({ url })).ok, true, url);
    assert.equal(calls.length, 1);
  }
});

test('hardening: single-label hosts, internal suffixes and every private IPv6 form never reach fetch', async () => {
  const bad = [
    'http://intranet/', 'http://router/a', 'http://myhost:8080/', 'https://wiki/page',
    'http://app.internal/', 'http://INTERNAL./', 'http://a.b.intranet/', 'http://nas.lan/', 'http://box.home/', 'http://printer.home.arpa/', 'http://home.arpa/', 'http://db.corp/', 'http://x.corp./',
    'http://[::127.0.0.1]/', 'http://[::10.0.0.1]/', 'http://[::192.168.1.1]/', 'http://[::ffff:c0a8:0101]/', 'http://[::ffff:0:0]/',
    'http://[64:ff9b::7f00:1]/', 'http://[64:ff9b::a00:1]/', 'http://[64:ff9b::169.254.169.254]/', 'http://[64:ff9b::c0a8:1]/',
    'http://[2002:7f00:1::]/', 'http://[2002:a00:1::1]/', 'http://[2002:c0a8:101::1]/', 'http://[2002:a9fe:a9fe::1]/',
    'http://[fec0::1]/', 'http://[feff::1]/', 'http://[fe80::1%25eth0]/', 'http://[febf::1]/', 'http://[fc00::1]/', 'http://[fdff::1]/',
    'http://[ff02::1]/', 'http://[ff00::1]/', 'http://[ffff::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[0::0]/'
  ];
  for (const url of bad) {
    const { run, calls } = make(reply(200, PAGE));
    notFound(await run({ url, openedUrls: [url] }), 'rejected_url');
    assert.equal(calls.length, 0, `fetch must not be called for ${url}`);
  }
});

test('hardening: public lookalikes stay allowed (embedded public IPv4, similar suffixes, dotted hosts)', async () => {
  for (const url of ['http://[64:ff9b::808:808]/', 'http://[64:ff9b:1:2:3:4:a00:1]/', 'http://[2002:808:808::1]/', 'http://[2606:4700::1]/', 'http://[2a00:1450::1]/', 'http://[fb00::1]/', 'http://[fe00::1]/', 'http://home.example.org/', 'http://internal.example.org/', 'http://lan.example.org/', 'http://corp.example.com/', 'http://a.arpa.example/']) {
    const { run, calls } = make(reply(200, PAGE));
    assert.equal((await run({ url })).ok, true, url);
    assert.equal(calls.length, 1, url);
  }
});

test('hardening: a final url that is not allowed or has another host fails closed, even when the tool log lists the page', async () => {
  const opened = ['https://stats.example.org/report'];
  for (const final of ['http://169.254.169.254/latest', 'http://localhost/x', 'http://nas.lan/x', 'https://other.example.net/report', 'https://stats.example.org:8443/report', 'file:///etc/passwd', 'not a url', 'http://intranet/', 'http://stats.example.org/report', 'http://localhost.localdomain/x']) {
    const { run } = make(reply(200, PAGE, 'text/html', { url: final }));
    notFound(await run({ openedUrls: opened }), 'rejected_url');
  }
  // 403 with a bad final url must not be rescued as provider_read either
  notFound(await make(reply(403, 'no', 'text/html', { url: 'http://10.0.0.1/' })).run({ openedUrls: opened }), 'rejected_url');
});

test('hardening: the same host (any path, fragment or case) and a missing or empty final url are accepted', async () => {
  for (const extra of [{}, { url: '' }, { url: 'https://stats.example.org/report' }, { url: 'https://STATS.example.org/other/path?x=1#frag' }, { url: 'https://stats.example.org./report' }]) {
    const { run } = make(reply(200, PAGE, 'text/html', extra));
    assert.equal((await run()).ok, true, JSON.stringify(extra));
  }
});

test('hardening: a content-length above the cap is blocked before the body is read; at or under it is read', async () => {
  const opened = ['https://stats.example.org/report'];
  let reads = 0;
  const lazy = len => ({ status: 200, headers: { 'Content-Length': String(len), 'Content-Type': 'text/html' }, get text() { reads++; return PAGE; }, get arrayBuffer() { reads++; return undefined; } });
  const over = make(lazy(2 * 1024 * 1024 + 1));
  notFound(await over.run(), 'blocked_unverified');
  assert.equal((await make(lazy(2 * 1024 * 1024 + 1)).run({ openedUrls: opened })).proof.check, 'provider_read');
  assert.equal(reads, 0, 'the body must not be read');
  assert.equal((await make(lazy(2 * 1024 * 1024)).run()).ok, true);
  assert.ok(reads > 0);
  const lower = { status: 200, headers: { 'content-length': '99999999' }, get text() { reads += 100; return PAGE; } };
  const before = reads;
  notFound(await make(lower).run(), 'blocked_unverified');
  assert.equal(reads, before);
  // an unparsable content-length is ignored, not trusted
  assert.equal((await make(reply(200, PAGE, 'text/html', { headers: { 'Content-Length': 'abc', 'Content-Type': 'text/html' } })).run()).ok, true);
});

test('quote length: under 12 or over 200 characters, or empty after folding, is not_found and fetch is skipped', async () => {
  for (const quote of ['', 'short quote', 'x'.repeat(201), '.,;:!? .,;:!? .,;:!?', ' \n\t '.repeat(5), '- - - - - - - - - - - -']) {
    const { run, calls } = make(reply(200, PAGE));
    notFound(await run({ quote }), 'bad_quote');
    assert.equal(calls.length, 0);
  }
  const { run } = make(reply(200, `<p>${'ab'.repeat(100)}</p>`));
  assert.equal((await run({ quote: 'ab'.repeat(100) })).ok, true, '200 characters is allowed');
  assert.equal((await make(reply(200, '<p>九百二十萬人口在三月份失業</p>')).run({ quote: '九百二十萬人口在三月份失業' })).ok, true, '12 CJK characters is allowed');
});

test('empty claim is not_found', async () => {
  notFound(await make(reply(200, PAGE)).run({ claim: '  ' }), 'bad_claim');
});

test('non-text content types are not_found; plain text works', async () => {
  notFound(await make(reply(200, QUOTE, 'application/json')).run(), 'content_type');
  notFound(await make(reply(200, 'GIF89a', 'image/gif')).run(), 'content_type');
  assert.equal((await make(reply(200, `plain ${QUOTE} plain`, 'text/plain')).run()).ok, true);
});

test('no inert parser available fails closed', async () => {
  const calls = [];
  const r = await sp.verifySource({ url: 'https://stats.example.org/report', quote: QUOTE, claim: 'c', openedUrls: [], fetch: async q => { calls.push(q); return reply(200, PAGE); }, now: NOW });
  notFound(r, 'no_parser');
});

test('the request is a plain GET with throw:false', async () => {
  let seen;
  await make(req => { seen = req; return reply(200, PAGE); }).run();
  assert.equal(seen.method, 'GET');
  assert.equal(seen.throw, false);
});

test('openedUrlsFromEvents: only completed openPage events with a url count', () => {
  const ev = (method, action, id = 'i') => ({ method, params: { item: { id, type: 'webSearch', action } } });
  const urls = sp.openedUrlsFromEvents([
    ev('item/started', null), ev('item/completed', { type: 'search', query: 'q' }),
    ev('item/completed', { type: 'openPage', url: 'https://a.example.org/x' }),
    ev('item/started', { type: 'openPage', url: 'https://started-only.example.org/' }),
    ev('item/completed', { type: 'openPage' }), ev('item/completed', { type: 'openPage', url: 42 }),
    { method: 'item/completed', params: null }, null
  ]);
  assert.deepEqual(plain(urls), ['https://a.example.org/x']);
});

test('openedUrlsFromEvents: a Codex page opened from a search result (action other, a turnNviewM result) counts; snippets do not', () => {
  // Real Codex 0.164 shape (book proofread, 2026-11-24): opening a search hit reports action {type:'other'} and the page as a view result.
  const item = (action, results) => ({ method: 'item/completed', params: { item: { id: 'i', type: 'webSearch', action, results } } });
  const r = (ref_id, url) => ({ type: 'text_result', ref_id, url, domain: 'x', snippet: 's' });
  const urls = sp.openedUrlsFromEvents([
    item({ type: 'search', query: 'q' }, [r('turn0search0', 'https://snippet.example.org/a')]),
    item({ type: 'other' }, [r('turn1view0', null), r('turn1view1', 'https://nigms.example.org/circadian')]),
    item({ type: 'other' }, [r('turn2view0', 'https://nhlbi.example.org/why-sleep')]),
    item({ type: 'other' }, [r('turn3search1', 'https://snippet.example.org/b')]),
    { method: 'item/started', params: { item: { type: 'webSearch', action: { type: 'other' }, results: [r('turn4view0', 'https://started.example.org/')] } } }
  ]);
  assert.deepEqual(plain(urls), ['https://nigms.example.org/circadian', 'https://nhlbi.example.org/why-sleep']);
});

test('searchQueriesFromEvents: only completed search events count; queries and query are read, blanks and repeats are dropped', () => {
  const ev = (method, action) => ({ method, params: { item: { id: 'i', type: 'webSearch', action } } });
  const queries = sp.searchQueriesFromEvents([
    ev('item/completed', { type: 'search', query: ' youth unemployment 2024 ' }),
    ev('item/completed', { type: 'search', queries: ['cpi 2024', 'youth unemployment 2024', '', 7] }),
    ev('item/started', { type: 'search', query: 'started only' }),
    ev('item/completed', { type: 'openPage', url: 'https://a.example.org/x', query: 'not a search' }),
    ev('item/completed', { type: 'search' }), ev('item/completed', { type: 'search', query: 42 }), ev('item/completed', null),
    { method: 'item/completed', params: null }, null
  ]);
  assert.deepEqual(plain(queries), ['youth unemployment 2024', 'cpi 2024']);
});

// ---- P1-2: the claim and the figure cannot vouch for numbers the quote does not carry ----
test('P1-2: a claim number missing from the quote and the page is replaced by the quote; a supported claim is kept', async () => {
  const { run } = make(reply(200, PAGE));
  const bad = await run({ claim: 'Youth unemployment rose to 9.2 percent, up from 7.5 in 2023' });
  assert.equal(bad.ok, true);
  assert.equal(bad.proof.claim, QUOTE, 'the unsupported claim is replaced by the quote-based text');
  assert.equal(bad.proof.claimUnverified, true);
  const good = await run({ claim: 'Rate rose to 9.2 percent' });
  assert.equal(good.proof.claim, 'Rate rose to 9.2 percent');
  assert.equal(good.proof.claimUnverified, undefined);
});
test('P1-2: a figure whose number is not in the quote or the page is dropped; one that is stays; provider_read has only the quote', async () => {
  const { run } = make(reply(200, PAGE));
  assert.equal((await run({ figure: { number: '12.8', period: 'March', unit: '%' } })).proof.figure, undefined);
  assert.deepEqual(plain((await run({ figure: { number: '9.2', period: 'March', unit: '%' } })).proof.figure), { number: '9.2', period: 'March', unit: '%' });
  const blocked = make(reply(403, 'no'));
  const r = await blocked.run({ openedUrls: ['https://stats.example.org/report'], claim: 'rose 11 percent', figure: { number: '11', period: 'x', unit: '%' } });
  assert.equal(r.proof.check, 'provider_read');
  assert.equal(r.proof.figure, undefined);
  assert.equal(r.proof.claim, QUOTE);
});

test('searchedUrlsFromEvents: Claude action.urls and Codex turnNsearchM results count; opened pages (view refs, openPage) and non-search events do not', () => {
  const done = item => ({ method: 'item/completed', params: { item: { type: 'webSearch', ...item } } });
  const events = [
    done({ action: { type: 'search', urls: ['https://a.example/1', 7, ''] } }),
    done({ action: { type: 'search', query: 'q', queries: null }, results: [{ ref_id: 'turn0search0', url: 'https://b.example/2' }, { ref_id: 'turn1view0', url: 'https://c.example/opened' }, { ref_id: 'turn0search1' }] }),
    done({ action: { type: 'openPage', url: 'https://d.example/open' } }),
    { method: 'item/started', params: { item: { type: 'webSearch', action: { type: 'search', urls: ['https://e.example'] } } } },
    null
  ];
  assert.deepEqual(plain(sp.searchedUrlsFromEvents(events)), ['https://a.example/1', 'https://b.example/2']);
  assert.deepEqual(plain(sp.searchedUrlsFromEvents([])), []);
});

// Private-text egress, packet 1: the program's fetch is the page transport (https only, refuses private hops), so the cited address
// is asked in its https form, a final address must be the same site, and the transport's own limits count as "blocked".
test('egress: an http source is asked in its https form; the proof keeps the cited address', async () => {
  const { run, calls } = make(reply(200, PAGE));
  const r = await run({ url: 'http://stats.example.org/report?x=1#frag' });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, ['https://stats.example.org/report?x=1']);
  assert.equal(r.proof.url, 'http://stats.example.org/report?x=1');
});

test('egress: an http source with an explicit port keeps the port on the https ask, and a final url on another port is refused', async () => {
  const { run, calls } = make(reply(200, PAGE, 'text/html', { url: 'https://stats.example.org:8080/report' }));
  assert.equal((await run({ url: 'http://stats.example.org:8080/report' })).ok, true);
  assert.deepEqual(calls, ['https://stats.example.org:8080/report']);
  notFound(await make(reply(200, PAGE, 'text/html', { url: 'https://stats.example.org/report' })).run({ url: 'http://stats.example.org:8080/report' }), 'rejected_url');
});

test('egress: a redirect from the apex to www (and back) is accepted; any other host, port or protocol is refused', async () => {
  for (const [asked, final] of [['https://stats.example.org/report', 'https://www.stats.example.org/report'], ['https://www.stats.example.org/report', 'https://stats.example.org/other']]) {
    assert.equal((await make(reply(200, PAGE, 'text/html', { url: final })).run({ url: asked })).ok, true, `${asked} -> ${final}`);
  }
  for (const final of ['https://evil.example.net/report', 'https://www.www.stats.example.org/report', 'https://xstats.example.org/report', 'https://stats.example.org.evil.net/report', 'https://stats.example.org:444/report', 'http://stats.example.org/report', 'https://sub.stats.example.org/report', 'https://stats.example.org@evil.net/report']) {
    notFound(await make(reply(200, PAGE, 'text/html', { url: final })).run({ openedUrls: ['https://stats.example.org/report'] }), 'rejected_url');
  }
});

test('egress: a cited doi.org or dx.doi.org address may end on the publisher; no other cross-host redirect does, and the final address stays https, allowed and port-free', async () => {
  for (const asked of ['https://doi.org/10.1000/x', 'https://dx.doi.org/10.1000/x', 'http://doi.org/10.1000/x', 'https://DOI.org/10.1000/x']) {
    const r = await make(reply(200, PAGE, 'text/html', { url: 'https://publisher.example.com/article/1' })).run({ url: asked });
    assert.equal(r.ok, true, asked);
    assert.equal(r.proof.url, asked.replace('DOI.org', 'doi.org'), 'the proof keeps the cited address');
  }
  for (const final of ['http://publisher.example.com/a', 'https://publisher.example.com:8443/a', 'https://10.0.0.1/a', 'https://localhost/a', 'https://user@publisher.example.com/a'])
    notFound(await make(reply(200, PAGE, 'text/html', { url: final })).run({ url: 'https://doi.org/10.1000/x', openedUrls: ['https://doi.org/10.1000/x'] }), 'rejected_url');
  // Other hosts that only look like it get no such allowance.
  for (const asked of ['https://www.doi.org/10.1000/x', 'https://doi.org.evil.net/x', 'https://notdoi.org/x', 'https://sub.doi.org/x'])
    notFound(await make(reply(200, PAGE, 'text/html', { url: 'https://publisher.example.com/a' })).run({ url: asked, openedUrls: [asked] }), 'rejected_url');
});

test('egress: a redirect to a private address is refused even for a 403 the tool log would rescue', async () => {
  for (const final of ['https://10.0.0.1/', 'https://169.254.169.254/latest', 'https://localhost/x']) {
    notFound(await make(reply(403, 'no', 'text/html', { url: final })).run({ openedUrls: ['https://stats.example.org/report'] }), 'rejected_url');
  }
});

test('egress: the transport errors size and aborted are blocked (tool log decides); any other error stays network_error', async () => {
  const opened = ['https://stats.example.org/report'];
  for (const message of ['size', 'aborted']) {
    const thrower = () => { throw new Error(message); };
    notFound(await make(thrower).run(), 'blocked_unverified');
    assert.equal((await make(thrower).run({ openedUrls: opened })).proof.check, 'provider_read', message);
  }
  for (const message of ['url', 'failed', 'getaddrinfo ENOTFOUND']) notFound(await make(() => { throw new Error(message); }).run({ openedUrls: opened }), 'network_error');
  notFound(await make(() => Promise.reject('size')).run({ openedUrls: opened }), 'network_error');
});

test('egress: the run signal reaches the fetch (second argument)', async () => {
  const seen = [];
  const signal = new AbortController().signal;
  const fetch = async (req, s) => { seen.push(s); return reply(200, PAGE); };
  assert.equal((await sp.verifySource({ url: 'https://stats.example.org/report', quote: QUOTE, claim: 'c', openedUrls: [], fetch, signal, now: NOW, parseHtml })).ok, true);
  assert.deepEqual(seen, [signal]);
});
