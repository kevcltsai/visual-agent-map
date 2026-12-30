// A complete book of whatever cards there are (owner 2026-12-23, "B 不管幾張都要完整"): what the book is made of, and what fills the gaps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');
const B = loadSource(`
export { bookMaterial, picksOf } from "./experiences/visual-map/book-source-tree";
export { spareCards, closingOp, linkAdded, unlink } from "./experiences/visual-map/book-complete";
export { planBookTree, bookTreeNodes, bookTreeRelations } from "./core/book-tree";
export { globalPlanLengthStep, globalPlanStep } from "./core/steps/book-pipeline/global-plan";
export { simulateStructure } from "./core/book-pipeline/structure-edit";
export { titleBookChapters } from "./core/book-pipeline/length-plan";
`, { obsidian: { ...S.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, window: { setTimeout, clearTimeout } });
const same = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a ?? null)), b, m);

/** r > a(a1, a2), b(b1), c; the numbers give the on-screen order. */
const TREE = { r: null, a: 'r', b: 'r', c: 'r', a1: 'a', a2: 'a', b1: 'b' };
const mapOf = (tree = TREE, extra = {}) => ({ id: 'm', title: 'M', version: 1, viewport: { x: 0, y: 0, zoom: 1 }, nodes: Object.entries(tree).map(([id, parentId], i) => ({ id, path: `${id}.md`, parentId, x: 0, y: i * 100, collapsed: false })), ...extra });
const made = (map, ...selected) => B.bookMaterial(map, selected);

test('what the book is made of: two cards or more are the book, one card is its branch, nothing or a lone leaf is the whole tree', () => {
  const map = mapOf();
  same(made(map, 'c', 'a1', 'b'), { sourceId: 'r', kind: 'picked', cards: ['a1', 'b', 'c'] }, 'in the order on the map, not of the clicks');
  same(made(map, 'a'), { sourceId: 'a', kind: 'branch', cards: ['a', 'a1', 'a2'] });
  for (const selected of [[], ['a1'], ['r']]) assert.equal(made(map, ...selected).kind, 'all', selected.join());
  assert.equal(made(map).cards.length, 7);
  same(made(map, 'r', 'a', 'b').cards, ['a', 'b'], 'the topic itself is the subject, not a chapter');
  assert.equal(B.bookMaterial(map, ['a', 'b'], { whole: true }).kind, 'all', '"use the whole tree"');
});

test('what the book is made of: a title alone, several trees, a map that has a book', () => {
  same(made(mapOf({ r: null })), { sourceId: 'r', kind: 'title', cards: ['r'] });
  assert.equal(made(mapOf({ r: null, q: null })), undefined, 'two titles, none selected');
  assert.equal(made(mapOf({ r: null, q: null }), 'q').sourceId, 'q');
  const two = mapOf({ r: null, a: 'r', q: null, d: 'q', e: 'q' });
  assert.equal(made(two), undefined, 'asked which one');
  assert.equal(made(two, 'a', 'd', 'e').sourceId, 'q', 'picks from two trees: the subject is the tree most of them come from');
  same(made(two, 'a', 'd', 'e').cards.length, 3, 'and none of them is dropped');
  const book = mapOf(); book.nodes[0].treeKind = 'book';
  assert.equal(made(book, 'a', 'b'), undefined);
  const title = mapOf({ r: null }); title.nodes[0].treeKind = 'book';
  assert.equal(made(title).kind, 'title', 'an empty book tree is planned from its title');
});

test('the book tree of picked cards: each its own chapter, one below another pick is its section; every card points back at its research', () => {
  let n = 0;
  const plan = B.planBookTree(mapOf().nodes, 'r', id => `T-${id}`, title => `${title}：書`, () => `n${++n}`, ['a', 'a1', 'b1']);
  same(plan.chapters.map(card => [card.sourceId, card.under ?? null]), [['a', null], ['a1', 'n2'], ['b1', null]]);
  const nodes = B.bookTreeNodes(plan, [plan.root, ...plan.chapters].map(() => ({ x: 0, y: 0, path: 'x' })));
  same(nodes.map(node => node.parentId), [null, 'n1', 'n2', 'n1']);
  same(B.bookTreeRelations(plan).map(link => link.to), ['r', 'a', 'a1', 'b1']);
  same(B.planBookTree(mapOf().nodes, 'r', id => id, t => t, () => 'x', []).chapters, [], 'a title alone');
  assert.equal(B.planBookTree(mapOf({ r: null }).nodes, 'r', id => id, t => t, () => 'x'), null, 'without picks a branch is still needed');
});

const withBook = () => {
  const map = mapOf();
  map.nodes.push(...[['B', null], ['B1', 'B'], ['B2', 'B']].map(([id, parentId], i) => ({ id, path: `${id}.md`, parentId, x: 900, y: i * 100, collapsed: false, ...(parentId ? {} : { treeKind: 'book' }) })));
  map.topicRelations = [['B', 'r'], ['B1', 'a'], ['B2', 'c']].map(([from, to]) => ({ kind: 'derives_from', from, to }));
  return map;
};
const read = locked => async path => ({ title: `T-${path}`, summary: 's', aiLocked: locked === path });

test('the cards left out: those no chapter is built on, never the topic, a locked card or one below a pick', async () => {
  const spare = await B.spareCards(withBook(), ['B', 'B1', 'B2'], 'B', read());
  same(spare.map(card => card.id), ['b', 'b1']);
  same((await B.spareCards(withBook(), ['B', 'B1', 'B2'], 'B', read('b.md'))).map(card => card.id), ['b1']);
  same(await B.spareCards(mapOf(), ['r', 'a'], 'r', read()), [], 'an outline that is the book itself');
});

const BASE = { model: 'm', reasoning: 'low', language: 'zh-TW', bookTitle: '房子', settings: {}, cards: [{ id: 'B', place: 'preface', title: '房子', summary: '' }, { id: 'B1', place: 'chapter 1', title: 'A', summary: 's' }] };
const LENGTH = { minutes: 60, unit: '字', total: 15000 };
test('the plan request: a complete book has no small cap on added cards, sees the cards left out, and is planned whole from a title', () => {
  const step = B.globalPlanLengthStep;
  const old = step.render({ ...BASE, lengthPlan: LENGTH });
  assert.match(old, /at most 3 add a card/);
  assert.doesNotMatch(old, /complete book/);
  const picked = step.render({ ...BASE, lengthPlan: LENGTH, complete: true, spare: [{ id: 'b', title: '地基', summary: 's' }] });
  assert.doesNotMatch(picked, /at most 3 add a card/);
  assert.match(picked, /Add every card the book is missing/);
  assert.match(picked, /"id":"b","title":"地基"/);
  assert.doesNotMatch(picked, /only a title so far/);
  const title = step.render({ ...BASE, cards: BASE.cards.slice(0, 1), lengthPlan: LENGTH, complete: true });
  assert.match(title, new RegExp(`about ${B.titleBookChapters(LENGTH.total, LENGTH.unit)} chapters`));
  assert.doesNotMatch(title + picked, /\{\{/);
  assert.doesNotMatch(B.globalPlanStep.render({ ...BASE, complete: true }), /at most 3 add a card/, 'without a reading time too');
});

const reply = structure => JSON.stringify({ thread: 't', cards: [{ id: 'B', role: 'intro', weight: 2 }], materials: [], decisions: Object.fromEntries(['reader', 'goal', 'angle', 'tone', 'length', 'style'].map(key => [key, ''])), structure, minutes: 60 });
test('the plan reply: an added card may name its research and close the book; a title without a chapter is a failed reply', () => {
  const request = { ...BASE, cards: BASE.cards.slice(0, 1), lengthPlan: LENGTH, complete: true };
  const add = { id: 's1', kind: 'add', title: '尾', summary: 's', parent: 'B', ref: 'n1', reason: '' };
  same(B.globalPlanLengthStep.parse(reply([{ ...add, role: 'closing', from: ['b', 'b', ''] }]), request).structure, [{ ...add, role: 'closing', from: ['b'] }]);
  same(B.globalPlanLengthStep.parse(reply([{ ...add, role: 'body', from: 'b' }]), request).structure, [add], 'anything else in the two fields is ignored');
  assert.throws(() => B.globalPlanLengthStep.parse(reply([]), request), /no chapter/);
});

test('a book always closes: the program adds the chapter only when neither the cards nor the plan have one', () => {
  const nodes = [{ id: 'B', parentId: null, title: 'B' }, { id: 'B1', parentId: 'B', title: 'A' }, { id: 'B2', parentId: 'B', title: 'C' }];
  const op = B.closingOp({ cards: [] }, undefined, nodes, 'B', 'zh-TW');
  assert.equal(op.after, 'B2'); assert.equal(op.title, '結語'); assert.equal(op.role, 'closing');
  assert.equal(B.closingOp({ cards: [{ id: 'B2', role: 'closing' }] }, undefined, nodes, 'B', 'en'), undefined);
  const sim = B.simulateStructure({ rootId: 'B', nodes }, [{ ...op, ref: 'n9', title: 'End' }], new Set());
  assert.equal(B.closingOp({ cards: [] }, sim, nodes, 'B', 'en'), undefined);
  const gone = B.simulateStructure({ rootId: 'B', nodes }, [{ id: 'x', kind: 'remove', card: 'B2', reason: '' }], new Set());
  assert.equal(B.closingOp({ cards: [{ id: 'B2', role: 'closing' }] }, gone, nodes, 'B', 'en').after, 'B1', 'the closing card itself left the book');
});

test('links of an added chapter: only to research cards of the map, and gone with the card', () => {
  const map = withBook();
  B.linkAdded(map, [{ id: 'B2', from: ['b', 'nope', 'B1'] }], new Set(['r', 'a', 'b', 'c']));
  assert.equal(map.topicRelations.length, 4);
  B.unlink(map, new Set(['B2']));
  same(map.topicRelations.map(link => link.from), ['B', 'B1']);
});

test('a complete book reads in order: chapters added without a place follow the others, the closing chapter is always last', () => {
  const add = (ref, extra = {}) => ({ id: ref, kind: 'add', title: ref, summary: 's', parent: 'B', ref, reason: '', ...extra });
  const input = { rootId: 'B', nodes: [{ id: 'B', title: 'B', parentId: null }, { id: 'a', title: 'a', parentId: 'B' }, { id: 'z', title: 'z', parentId: 'B' }] };
  const chapters = (ops, closers) => [...B.simulateStructure(input, ops, new Set(['B']), closers ? { closers: new Set(closers) } : {}).result].filter(n => n.parentId === 'B').map(n => n.id).join(' ');
  assert.equal(chapters([add('end', { role: 'closing' }), add('n1'), add('n2', { after: 'a' })], []), 'a n2 z n1 end');
  assert.equal(chapters([add('end', { role: 'closing', after: 'a' }), add('n1')], []), 'a z n1 end');
  assert.equal(chapters([add('n1'), add('n2', { after: 'z' })], ['z']), 'a n1 n2 z', 'the closing chapter the book already has stays last');
  assert.equal(chapters([add('n1')]), 'n1 a z', 'any other change keeps its rule');
  const move = (card, after, parent = 'B') => ({ id: `m-${card}`, kind: 'move', card, parent, after, reason: '' });
  assert.equal(chapters([add('n1', { after: 'end' }), add('end', { role: 'closing' })], []), 'a z n1 end', 'placed behind the closing chapter of the same reply');
  assert.equal(chapters([add('n1', { after: 'a' }), move('a', 'z')], ['z']), 'n1 a z', 'a chapter sent behind the closing one stands in front of it');
  assert.equal(chapters([add('n1', { after: 'a' }), move('n1', 'z')], ['z']), 'a n1 z', 'the last one before it stays where it is');
  assert.equal(chapters([move('a', 'end'), add('end', { role: 'closing' })], []), 'z a end');
  assert.equal(chapters([move('z', undefined, 'a')], ['z']), 'a z', 'a closing chapter goes nowhere else');
  assert.equal(chapters([move('a', undefined)], ['a']), 'z a', 'one that stood in the middle goes to the end');
  assert.equal(chapters([move('a', 'z')]), 'z a', 'a book that is not made complete keeps the order asked for');
  const skipped = B.simulateStructure(input, [move('z', undefined, 'a'), add('n1', { after: 'z' })], new Set(['B']), { closers: new Set(['z']) });
  assert.deepEqual([skipped.applied.length, skipped.rejected.length], [1, 0], 'what is left out is not reported as refused');
});

test('a structure change adds and moves nothing under an AI locked card', () => {
  const nodes = [{ id: 'B', parentId: null, title: 'Book' }, { id: 'A1', parentId: 'B', title: 'One' }, { id: 'A2', parentId: 'B', title: 'Two' }, { id: 'S', parentId: 'A2', title: 'Sec' }];
  const locked = new Set(['A1', 'inside:A1']);
  const sim = B.simulateStructure({ rootId: 'B', nodes }, [
    { id: 'a', kind: 'add', ref: 'n1', parent: 'A1', title: 'New', reason: '' },
    { id: 'm', kind: 'move', card: 'S', parent: 'A1', reason: '' }
  ], locked);
  assert.equal(sim.rejected.map(r => r.code).join(), 'locked,locked');
  assert.equal(JSON.stringify(sim.result), JSON.stringify(nodes));
});
