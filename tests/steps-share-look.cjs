// What a shared map opens on, and the tag of a card whose text has claims without a source (viewer/map-look.ts, share-card-look.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { openPosition, speak } = load('experiences/sharing/viewer/map-look.ts', { obsidian });
const { cardLook } = load('experiences/sharing/share-card-look.ts', { obsidian });
const { unsourcedOnCard } = load('experiences/visual-map/card-marks.ts', { obsidian });
const { unsourcedHash } = load('core/research-unsourced.ts', { obsidian });
const { buildSharePayload } = load('experiences/sharing/share-format.ts', { obsidian });

const ZOOMS = { min: 0.25, max: 2 };
const card = (x, y) => ({ x, y, w: 280, h: 160 });
// A screen of 1600 x 1000 at 70%: its top left corner is the map's 0, 0.
const saved = { x: 0, y: 0, zoom: 0.7, width: 1600, height: 1000 };
const seen = (at, box, size) => [at.x + box.x * at.zoom, at.y + box.y * at.zoom, size.width - at.x - (box.x + box.w) * at.zoom, size.height - at.y - (box.y + box.h) * at.zoom].every(edge => edge >= 0);

test('the file opens at the topic of the map, wherever its maker had moved to', () => {
  const size = { width: 1600, height: 1000 };
  const topic = card(5000, 4000);
  // Cards on every side, and a map far larger than the screen.
  const drawn = [topic, card(0, 0), card(10000, 8000)];
  for (const at of [{ x: 0, y: 0 }, { x: -6500, y: -5000 }]) {
    const open = openPosition({ ...saved, ...at }, size, drawn, false, ZOOMS);
    assert.deepEqual([open.zoom, open.x + (topic.x + topic.w / 2) * open.zoom, open.y + (topic.y + topic.h / 2) * open.zoom].map(Math.round), [1, 800, 500], 'in the middle');
    assert.equal(open.zoom, 0.7, 'as large as it was');
  }
  const side = openPosition(saved, size, [card(0, 4000), card(9000, 0), card(9000, 8000)], false, ZOOMS);
  assert.equal(side.x, 16, 'nothing is left of the topic: the room goes to what is right of it');
  const small = openPosition(saved, size, [card(100, 100), card(900, 600)], false, ZOOMS);
  for (const box of [card(100, 100), card(900, 600)]) assert.ok(seen(small, box, size), 'a map that fits is seen whole');
});

test('a smaller window shows as much as the maker saw, but never without the summaries the maker saw', () => {
  const drawn = [card(100, 100), card(900, 600)];
  assert.equal(openPosition(saved, { width: 1600, height: 1000 }, drawn, false, ZOOMS).zoom, 0.7);
  assert.equal(openPosition(saved, { width: 1440, height: 900 }, drawn, false, ZOOMS).zoom, 0.63);
  for (const width of [1280, 1366]) assert.equal(openPosition(saved, { width, height: 650 }, drawn, false, ZOOMS).zoom, 0.6, 'the titles-only look starts under 60%');
  assert.equal(openPosition({ ...saved, zoom: 0.5 }, { width: 800, height: 1000 }, drawn, false, ZOOMS).zoom, 0.5, 'a maker who saw titles alone keeps that size');
});

test('a phone opens on the topic, whole, at the size it had', () => {
  const size = { width: 390, height: 700 };
  const first = card(100, 400);
  const at = openPosition(saved, size, [first, card(-900, 300), card(900, 600)], true, ZOOMS);
  assert.equal(at.zoom, 0.7);
  assert.ok(seen(at, first, size));
  const wide = { ...card(100, 100), w: 560 };
  const big = openPosition({ ...saved, zoom: 1.2 }, size, [wide], true, ZOOMS);
  assert.ok(seen(big, wide, size), 'a card wider than the phone is made to fit');
  const tall = { ...card(100, 100), h: 1200 };
  const top = openPosition({ ...saved, height: 1200 }, size, [tall], true, ZOOMS);
  assert.equal(Math.round(top.y + tall.y * top.zoom), 16, 'a card higher than the phone starts at its title');
  assert.equal(openPosition(undefined, size, [first], true, ZOOMS), null, 'an older file shows everything');
});

test('查不到來源 travels as a count while the map shows it, and not once it was put away or the text changed', () => {
  const note = { title: 'A', summary: 'one', detail: 'two', status: 'completed' };
  note.researchUnsourced = [{ count: 4, hash: unsourcedHash(note) }];
  const store = { settings: { closedHints: [] }, saveSettings: async () => {} };
  assert.equal(unsourcedOnCard(store, 'a', note), 4);
  assert.equal(unsourcedOnCard(store, 'a', { ...note, detail: 'mine' }), undefined);
  assert.equal(cardLook(note, 4).unsourced, 4);
  assert.ok(!('unsourced' in cardLook(note)));
  const map = { id: 'm', title: 'M', version: 1, nodes: [{ id: 'a', parentId: null, path: 'a.md', x: 0, y: 0, collapsed: false }], viewport: { x: 0, y: 0, zoom: 1 } };
  const options = { includeDetail: true, includeImages: false, language: 'en', vamVersion: '1', exportedAt: '2026-12-24T00:00:00Z' };
  const payload = buildSharePayload(map, { a: { title: 'A', summary: 'one', status: 'completed', ...cardLook(note, 4) } }, options);
  assert.equal(payload.nodes[0].unsourced, 4);
  assert.ok(!JSON.stringify(payload).includes(note.researchUnsourced[0].hash), 'the record itself stays');
  const { hintKey } = load('core/closed-hints.ts', { obsidian });
  store.settings.closedHints = [hintKey('unsourced', 'a', unsourcedHash(note))];
  assert.equal(unsourcedOnCard(store, 'a', note), undefined, 'put away');
});

test('the page is drawn in the fonts the map was drawn in, and keeps the language of its words for a screen reader', () => {
  const map = { id: 'm', title: 'M', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const canvas = { font: 'ui-sans-serif, system-ui, sans-serif', locale: 'en' };
  const { viewport } = buildSharePayload(map, {}, { includeDetail: false, includeImages: false, language: 'zh-TW', vamVersion: '1', exportedAt: '2026-12-24T00:00:00Z', canvas });
  assert.deepEqual(JSON.parse(JSON.stringify(viewport)), { x: 0, y: 0, zoom: 1, ...canvas });
  const page = () => { const styled = () => { const set = {}; return { set, style: { setProperty: (name, value) => { set[name] = value; } } }; }; return { documentElement: styled(), body: styled() }; };
  const dressed = (language, saved, translated) => { const doc = page(); speak(doc, language, saved, translated); return [doc.documentElement.lang, doc.documentElement.set['--font-interface'], doc.body.set['-webkit-locale']]; };
  const fonts = `${canvas.font}, "Microsoft JhengHei", "Noto Sans TC"`;
  assert.deepEqual(dressed('zh-TW', viewport, false), ['zh-TW', fonts, '"en"']);
  assert.deepEqual(dressed('ja', viewport, true), ['ja', fonts, ''], 'a translated version breaks its own lines');
  assert.deepEqual(dressed('zh-TW', { x: 0, y: 0, zoom: 1 }, false), ['zh-TW', undefined, ''], 'an older file keeps the page\'s own fonts');
  for (const locale of ['"; x', 'en us', '', 7]) assert.equal(dressed('en', { ...viewport, locale }, false)[2], '', 'only a language code is taken');
});

test('a card the picture book leaves out says so in the file, in the words of the map; no other card and no other map does', () => {
  const { outOfBook } = load('experiences/sharing/share-card-look.ts', { obsidian });
  const { newBookPipeline } = load('core/book-pipeline/machine.ts', { obsidian });
  const map = { id: 'm', title: 'M', version: 1, nodes: [{ id: 'a', parentId: null, path: 'a.md', x: 0, y: 0, collapsed: false }], viewport: { x: 0, y: 0, zoom: 1 } };
  const options = { includeDetail: true, includeImages: false, language: 'en', vamVersion: '1', exportedAt: '2026-12-24T00:00:00Z' };
  const notes = new Map([['b', { title: 'Heat' }], ['c', { title: '[[Private/Notes|Steam]]' }]]);
  const pipeline = left => ({ map: { ...map, bookPipeline: { ...newBookPipeline({ runId: 'r1', order: ['b'], now: '2026-12-24T00:00:00.000Z' }), leftOut: left } }, notes });
  assert.match(outOfBook(pipeline({ a: {} }), 'a'), /not in this book|不在這本書/i);
  assert.match(outOfBook(pipeline({ a: { into: 'b' } }), 'a'), /Heat/);
  assert.equal(outOfBook(pipeline({ a: { into: 'gone' } }), 'a'), outOfBook(pipeline({ a: {} }), 'a'), 'a card that is not in the file is not named');
  const linked = outOfBook(pipeline({ a: { into: 'c' } }), 'a');
  assert.ok(linked.includes('Steam') && !/\[\[|Private/.test(linked), `a title that is a link gives its words alone: ${linked}`);
  assert.equal(outOfBook(pipeline({ a: {} }), 'b'), undefined);
  assert.equal(outOfBook({ map: {}, notes }, 'a'), undefined);
  const moved = pipeline({ a: {} });
  moved.map.nodes = [...map.nodes, { ...map.nodes[0], id: 'b', path: 'b.md' }];
  assert.equal(outOfBook(moved, 'a'), undefined, 'a card moved out of the tree of the book has no mark');
  const said = cardLook({ title: 'A', summary: 'one', detail: '' }, undefined, 'Merged into Heat').outOfBook;
  const payload = buildSharePayload(map, { a: { title: 'A', summary: 'one', status: 'completed', outOfBook: said } }, options);
  assert.equal(payload.nodes[0].outOfBook, 'Merged into Heat');
});
