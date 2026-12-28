// 「卡片引用過的來源」 in the data sources panel: what a map gives it (cited-sources-port.ts) and what its rows show and do (ui/cited-sources-list.ts).
const { test } = require('node:test');
const strict = require('node:assert/strict');
const plain = value => JSON.parse(JSON.stringify(value));
const assert = Object.assign(Object.create(strict), { deepEqual: (a, b, m) => strict.deepEqual(plain(a), plain(b), m) });
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const opened = [];
const globals = { window: { setTimeout, clearTimeout, open: (...args) => opened.push(args) } };
const { sourcesPorts } = load('experiences/visual-map/cited-sources-port.ts', { obsidian: S.obsidian }, globals);
const { CitedSourcesList } = load('ui/cited-sources-list.ts', { obsidian: S.obsidian }, globals);

const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const node = (id, x, y, parentId = null, more = {}) => ({ id, path: `M/${id}.md`, parentId, x, y, collapsed: false, ...more });
const note = (title, detail) => ({ title, summary: '', detail });

function view({ nodes, notes, refs = [], other = {} }) {
  const went = [], landed = [];
  const map = { id: 'm1', title: 'M', nodes, layout: { direction: 'right' }, knowledgeRefs: refs };
  const io = { mapPaths: async () => ['Other/Map.md'], readMap: async () => ({ id: 'm2', title: '別張圖', nodes: [{ id: 'x', path: 'Other/x.md', parentId: null }] }),
    noteFrontmatter: async () => null, readNote: async () => other.note ?? null };
  const app = { metadataCache: { getFirstLinkpathDest: path => (path === 'Mine/有' ? {} : null) }, workspace: { openLinkText: (...args) => went.push(['note', ...args]) } };
  const from = { app, closed: false, path: 'M/Map.md', locateCrossMapCard: async card => { went.push(['card', card.mapPath, card.notePath]); return { levels: { land: (id, quote) => landed.push([id, quote]) } }; } };
  const session = { map, notes: new Map(Object.entries(notes)) };
  const { cited } = sourcesPorts(from, () => ({ session, plugin: { repo: { knowledgeRefIO: () => io } } }));
  return { cited, session, went, landed };
}

test('every tree and every folded card, in the order of the map; the count is there once other maps are read', async () => {
  const v = view({
    nodes: [node('b', 0, 500), node('a', 0, 0, null, { collapsed: true }), node('a1', 300, 0, 'a'), node('e', 0, 900)],
    notes: { a: note('甲', '[A](https://a.tw/1)'), a1: note('甲一', '[A1](https://a.tw/2)'), b: note('乙', '[B](https://b.tw/1)'), e: note('空', '') }
  });
  const { rows, unread, whole } = v.cited.read(() => assert.fail('nothing to wait for'));
  assert.deepEqual(rows.map(row => row.title), ['A', 'A1', 'B']);
  assert.deepEqual([unread, whole], [0, true]);
});

test('a card shown from another map counts and leads there; one that cannot be read is told', async () => {
  const refs = [{ id: 'r1', mapId: 'm2', nodeId: 'x', pathHint: 'Other/Map.md', parentId: 'a', x: 0, y: 0 }];
  const v = view({ nodes: [node('a', 0, 0)], notes: { a: note('甲', '') }, refs, other: { note: { title: '外卡', summary: '', detail: '一句。看[X](https://x.tw/1)' } } });
  let again = 0;
  assert.equal(v.cited.read(() => again++).whole, false);
  await settle();
  assert.equal(again, 1);
  const { rows, whole } = v.cited.read(() => again++);
  assert.deepEqual([whole, rows[0].cards[0].title], [true, '外卡 · 別張圖']);
  v.cited.closed();
  await v.cited.toCard(rows[0].cards[0]);
  assert.deepEqual([v.went, v.landed], [[['card', 'Other/Map.md', 'Other/x.md']], [['x', '看X']]]);
  assert.equal(v.cited.read(() => again++).whole, false, 'the next opening reads it anew');

  const lost = view({ nodes: [node('a', 0, 0), node('b', 0, 99)], notes: { a: note('甲', '') }, refs });
  lost.cited.read(() => 0);
  await settle();
  assert.equal(lost.cited.read(() => 0).unread, 2, 'the card of the other map and a card of this one without a readable note');
});

test('a changed note changes the list; a card of this map is never a source', () => {
  const v = view({ nodes: [node('a', 0, 0), node('b', 0, 99)], notes: { a: note('甲', '[^1]: [[M/b|乙]]'), b: note('乙', '') } });
  assert.deepEqual(v.cited.read(() => 0).rows, []);
  v.session.notes.set('b', note('乙', '[N](https://n.tw/1)'));
  assert.deepEqual(v.cited.read(() => 0).rows.map(row => row.title), ['N']);
});

const row = (key, extra = {}) => ({ kind: 'web', key, title: `題 ${key}`, site: 'a.tw', url: `https://a.tw/${key}`, cards: [{ id: 'c1', title: '卡一', quote: 'q' }], ...extra });
function list(rows, extra = {}) {
  const calls = [];
  const panel = dom.element('panel');
  const it = new CitedSourcesList(panel, { openWeb: url => calls.push(url), openNote: path => calls.push(path), noteExists: path => path === 'Mine/有', webAddress: url => (url.includes('@') ? null : url), toCard: card => calls.push(card.id) });
  it.attach(panel);
  it.show({ rows, unread: 0, whole: true, ...extra });
  return { it, panel, calls, cls: name => dom.findAll(panel, item => dom.hasCls(item, name)), texts: () => dom.texts(panel) };
}

test('a row: the title opens the page, a card name goes to the card, the mark stands by the card that has it', () => {
  const l = list([row('1', { cards: [{ id: 'c1', title: '卡一', quote: '', mark: 'unverified' }, { id: 'c2', title: '卡二', quote: '', mark: 'searched' }, { id: 'c3', title: '卡三', quote: '' }] })]);
  assert.ok(l.texts().includes('Sources cited in cards · 1'));
  l.cls('vam-cited-open')[0].click();
  l.cls('vam-cited-card-open')[0].click();
  assert.deepEqual(l.calls, ['https://a.tw/1', 'c1']);
  assert.deepEqual(l.cls('vam-cited-mark').map(item => item.text), ['(source not verified)', '(found, not checked)']);
  assert.deepEqual(l.cls('vam-cited-card-open').map(item => item.text), ['卡一', '卡二']);
  assert.equal(l.cls('vam-cited-more')[0].text, '1 more');
  l.cls('vam-cited-more')[0].click();
  assert.deepEqual(l.cls('vam-cited-card-open').map(item => item.text), ['卡一', '卡二', '卡三']);
  assert.equal(l.cls('vam-cited-more').length, 0);
});

test('a marked card is named before the ones that are folded away', () => {
  const l = list([row('1', { cards: [1, 2, 3].map(i => ({ id: `c${i}`, title: `卡${i}`, quote: '', ...(i === 3 ? { mark: 'compare' } : {}) })) })]);
  assert.deepEqual(l.cls('vam-cited-card-open').map(item => item.text), ['卡3', '卡1']);
});

test('an address with a space opens; one VAM refuses to open is no link', () => {
  const v = view({ nodes: [node('a', 0, 0)], notes: { a: note('甲', '') } });
  v.cited.openWeb('https://a.tw/年報 2024.pdf');
  assert.equal(opened.at(-1)[0], 'https://a.tw/%E5%B9%B4%E5%A0%B1%202024.pdf');
  assert.equal(v.cited.webAddress('https://me:pw@a.tw/1'), null);
  assert.equal(list([row('1', { url: 'https://me:pw@a.tw/1' })]).cls('vam-cited-open').length, 0);
});

test('what cannot be opened is no link and says why', () => {
  const none = { url: undefined, site: '' };
  const l = list([row('1', { ...none, kind: 'note', path: 'Mine/有' }), row('2', { ...none, kind: 'note', path: 'Mine/沒' }), row('3', { ...none, kind: 'outside' }), row('4', { ...none, kind: 'unknown', title: '來源待確認：[S3]' })]);
  assert.deepEqual(l.cls('vam-cited-open').map(item => item.text), ['題 1']);
  assert.deepEqual(l.cls('vam-map-sources-meta').map(item => item.text), ["Can't be read", 'External folder']);
});

test('the search field comes with the eleventh source and narrows the list', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`${i}`));
  const field = l => l.cls('vam-cited-search')[0];
  assert.ok(field(list(rows)).hasClass('is-off'));
  const l = list([...rows, row('x', { title: '開店' })]);
  assert.equal(field(l).hasClass('is-off'), false);
  field(l).value = '开店'; field(l).input();
  assert.deepEqual(l.cls('vam-cited-open').map(item => item.text), ['開店']);
  field(l).value = '沒有'; field(l).input();
  assert.ok(l.texts().includes('No matches'));
});

test('none, still reading and unreadable cards are each told', () => {
  assert.ok(list([]).texts().some(text => text.startsWith('No card cites a source yet.')));
  const reading = list([], { whole: false }).texts();
  assert.deepEqual(reading, ['Sources cited in cards']);
  assert.ok(list([row('1')], { unread: 2 }).texts().includes("2 cards can't be read"));
});

test('a very long list is all there after a moment', async () => {
  const l = list(Array.from({ length: 300 }, (_, i) => row(`${i}`)));
  assert.ok(l.cls('vam-cited-row').length < 100);
  for (let i = 0; i < 50 && l.cls('vam-cited-row').length < 300; i++) await settle();
  assert.equal(l.cls('vam-cited-row').length, 300);
  l.it.dispose();
});

test('the heading is a button only while its list is further down', () => {
  const l = list([row('1')]);
  const [head] = l.cls('vam-cited-head-button');
  Object.assign(l.it.body, { offsetTop: 500 });
  Object.assign(l.it.head, { offsetHeight: 36 });
  Object.assign(l.panel, { scrollTop: 0, scrollHeight: 900, clientHeight: 400 });
  l.it.paintArrow();
  assert.equal(head.getAttribute('aria-disabled'), 'false');
  Object.assign(l.panel, { scrollHeight: 400 });
  l.it.paintArrow();
  assert.equal(head.getAttribute('aria-disabled'), 'true', 'nothing would move');
});
