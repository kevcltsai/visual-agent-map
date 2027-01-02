// The one stop of a book (book-one-stop.ts): what the panel lists and what its buttons do.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');
const { firstSentence, oneStopView, renderOneStop, bookStructure, newBookPipeline, strikeAdded, struckAdds, setUiLanguage } = loadSource(`
export * from "./experiences/visual-map/book-one-stop";
export { bookStructure } from "./core/book-pipeline/structure";
export { newBookPipeline, strikeAdded, struckAdds } from "./core/book-pipeline/machine";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...S.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, window: { setTimeout, clearTimeout } });
setUiLanguage('zh-TW');
const same = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

const NODES = [['p', null], ['a', 'p'], ['x', 'p'], ['z', 'p']].map(([id, parentId]) => ({ id, parentId }));
const structure = bookStructure(NODES.map(n => n.id), id => NODES.find(n => n.id === id)?.parentId, 'p');
const edit = (before = ['p', 'a']) => ({
  before: { rootId: 'p', nodes: before.map(id => ({ id, parentId: id === 'p' ? null : 'p', title: id })) },
  applied: ['x', 'z'].map((ref, i) => ({ id: `o${i + 1}`, op: { id: `o${i + 1}`, kind: 'add', ref, title: ref, summary: '', parent: 'p', reason: '' }, before: { parent: null, title: ref } })),
  archived: {}
});
const run = (over = {}) => ({ ...newBookPipeline({ runId: 'r', order: NODES.map(n => n.id), trial: ['a'], now: '2026-12-23T00:00:00.000Z', oneStop: true }), phase: 'gate1', planReview: undefined, structureEdit: edit(), ...over });
const card = { title: id => `T-${id}`, stage: id => (id === 'a' ? 'checked' : 'planned'), role: id => (id === 'z' ? 'closing' : undefined), thread: '房子慢慢長出來。後面還有很多話。' };

test('the list: chapter 1 is ready, a chapter VAM added is marked, the preface and the closing never are', () => {
  const view = oneStopView(run(), structure, card);
  assert.equal(view.about, '房子慢慢長出來。');
  assert.equal(view.first, 'a');
  same(view.rows, [
    { id: 'p', place: '前言', title: '', ready: false },
    { id: 'a', place: '1', title: 'T-a', ready: true },
    { id: 'x', place: '2', title: 'T-x', ready: false, added: { op: 'o1', struck: false } },
    { id: 'z', place: '收尾', title: 'T-z', ready: false }
  ]);
});

test('a book from a title alone marks no chapter: they are all VAM\'s', () => {
  assert.ok(oneStopView(run({ structureEdit: edit(['p']) }), structure, card).rows.every(row => !row.added));
});

test('a card of the user\'s that the plan left out: struck through with its reason and a way back; a section VAM added is told as another change', () => {
  const data = run();
  data.structureEdit.applied = [
    { id: 'o1', op: { id: 'o1', kind: 'remove', card: 'q', reason: '和其他幾張接不起來' }, before: { parent: 'p', title: '咖啡' } },
    { id: 'o2', op: { id: 'o2', kind: 'rename', card: 'a', title: 'T-a', reason: '' }, before: { parent: 'p', title: 'old' } }
  ];
  const view = oneStopView(data, structure, card);
  same(view.leftOut, [{ op: 'o1', title: '咖啡', why: '和其他幾張接不起來' }]);
  const undone = [];
  const bar = dom.element('div');
  const item = (id, kind) => ({ id, kind, text: id, reason: '', dependents: [] });
  renderOneStop(bar, { view, read() {}, strike() {} }, { confirmGate1() {}, undoStructure: ids => undone.push(...ids), structureFold: { expanded: false, toggle() {} } }, { items: [item('o1', 'remove'), item('o2', 'rename')], active: 2 }, bar);
  assert.ok(dom.texts(bar).includes('和其他幾張接不起來'));
  assert.ok(dom.texts(bar).includes('其他調整 1 處'), dom.texts(bar).join('|'));
  dom.findAll(bar, i => i.tag === 'button' && i.text === '復原')[0].click();
  assert.deepEqual(undone, ['o1']);
  data.structureEdit.undone = ['o1'];
  same(oneStopView(data, structure, card).leftOut, []);
});

test('the first sentence of a thread, in both kinds of writing', () => {
  assert.equal(firstSentence('A house of 3.5 rooms grows. Then more.'), 'A house of 3.5 rooms grows.');
  assert.equal(firstSentence('沒有句點'), '沒有句點');
  assert.equal(firstSentence('  '), undefined);
});

test('striking is a mark that can be taken off; it only takes an added chapter, only at the stop', () => {
  const struck = strikeAdded(run(), 'o1', true);
  same(struckAdds(struck), ['o1']);
  same(struck.order, ['p', 'a', 'x', 'z']);
  assert.equal(strikeAdded(struck, 'o1', false).structureEdit.struck, undefined);
  for (const [data, op] of [[run(), 'o9'], [run({ phase: 'writing' }), 'o1'], [run({ planReview: true }), 'o1'], [run({ status: 'stopped' }), 'o1']])
    assert.equal(strikeAdded(data, op, true), data);
});

test('the panel: three buttons, ✕ becomes 復原 with the row struck out', () => {
  const calls = [];
  const draw = data => {
    const bar = dom.element('div');
    renderOneStop(bar, { view: oneStopView(data, structure, card), read: id => calls.push(['read', id]), strike: (op, on) => calls.push(['strike', op, on]) },
      { confirmGate1: () => calls.push(['go']), backToPlan: () => calls.push(['change']) }, undefined, bar);
    return bar;
  };
  const buttons = bar => dom.findAll(bar, i => i.tag === 'button');
  const bar = draw(run());
  assert.deepEqual(buttons(bar).map(b => b.text), ['✕', '讀第 1 章', '繼續寫', '我想改']);
  for (const button of buttons(bar)) button.click();
  assert.deepEqual(calls, [['strike', 'o1', true], ['read', 'a'], ['go'], ['change']]);
  const struck = draw(strikeAdded(run(), 'o1', true));
  assert.equal(buttons(struck)[0].text, '復原');
  assert.ok(dom.find(struck, i => (i.cls ?? '').includes('is-struck')));
});
