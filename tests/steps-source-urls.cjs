// Which addresses the program may fetch (the private-network guard every page request goes through), and what the provider's own
// tool log shows it searched and opened.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const sp = S.load('core/argument-map/source-proof.ts');

const plain = value => JSON.parse(JSON.stringify(value));

test('rejected URLs are never allowed', () => {
  const bad = [
    'file:///etc/passwd', 'ftp://example.org/a', 'javascript:alert(1)', 'data:text/html,hi', 'not a url', '',
    'http://localhost/a', 'http://localhost:8080/', 'http://LOCALHOST./', 'http://api.localhost/', 'http://printer.local/', 'http://nas.local./', 'http://localhost.localdomain/', 'http://box.localdomain/', 'http://1.0.0.127.in-addr.arpa/', 'http://x.ip6.arpa/', 'http://arpa/',
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://10.0.0.5/', 'http://172.16.0.1/', 'http://172.31.255.255/',
    'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data', 'http://100.64.0.1/', 'http://0.0.0.0/', 'http://224.0.0.1/',
    'http://[::1]/', 'http://[::]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:10.0.0.1]/',
    'https://user:pass@example.org/'
  ];
  for (const url of bad) assert.equal(sp.allowedUrl(url), null, url);
});

test('public hosts and public IPv4 literals are allowed', () => {
  for (const url of ['http://example.org/a', 'https://sub.example.co.uk:8443/a?b=1', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://[2606:4700::1111]/', 'https://locally.example.org/']) assert.ok(sp.allowedUrl(url), url);
});

test('single-label hosts, internal suffixes and every private IPv6 form are refused', () => {
  const bad = [
    'http://intranet/', 'http://router/a', 'http://myhost:8080/', 'https://wiki/page',
    'http://app.internal/', 'http://INTERNAL./', 'http://a.b.intranet/', 'http://nas.lan/', 'http://box.home/', 'http://printer.home.arpa/', 'http://home.arpa/', 'http://db.corp/', 'http://x.corp./',
    'http://[::127.0.0.1]/', 'http://[::10.0.0.1]/', 'http://[::192.168.1.1]/', 'http://[::ffff:c0a8:0101]/', 'http://[::ffff:0:0]/',
    'http://[64:ff9b::7f00:1]/', 'http://[64:ff9b::a00:1]/', 'http://[64:ff9b::169.254.169.254]/', 'http://[64:ff9b::c0a8:1]/',
    'http://[2002:7f00:1::]/', 'http://[2002:a00:1::1]/', 'http://[2002:c0a8:101::1]/', 'http://[2002:a9fe:a9fe::1]/',
    'http://[fec0::1]/', 'http://[feff::1]/', 'http://[fe80::1%25eth0]/', 'http://[febf::1]/', 'http://[fc00::1]/', 'http://[fdff::1]/',
    'http://[ff02::1]/', 'http://[ff00::1]/', 'http://[ffff::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[0::0]/'
  ];
  for (const url of bad) assert.equal(sp.allowedUrl(url), null, url);
});

test('public lookalikes stay allowed (embedded public IPv4, similar suffixes, dotted hosts)', () => {
  for (const url of ['http://[64:ff9b::808:808]/', 'http://[64:ff9b:1:2:3:4:a00:1]/', 'http://[2002:808:808::1]/', 'http://[2606:4700::1]/', 'http://[2a00:1450::1]/', 'http://[fb00::1]/', 'http://[fe00::1]/', 'http://home.example.org/', 'http://internal.example.org/', 'http://lan.example.org/', 'http://corp.example.com/', 'http://a.arpa.example/']) assert.ok(sp.allowedUrl(url), url);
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
