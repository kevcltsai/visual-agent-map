// Cards an integration rests on across trees (experiences/visual-map/question-plan.ts): the basis, the order, the roll-up set. Pure.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`export * from "./experiences/visual-map/question-plan";`);
const node = (id, parentId, researched = false) => ({ id, parentId, title: id, summary: '', researched });
const plain = value => JSON.parse(JSON.stringify(value));
const link = (kind, from, to) => ({ kind, from, to });

// Two trees: A (a1, a2 researched? no) and B (b1); question Q cites both roots.
const world = (flags = {}) => [
  node('Q', null), node('A', null), node('a1', 'A', flags.a1 ?? false), node('a2', 'A', flags.a2 ?? false),
  node('B', null), node('b1', 'B', flags.b1 ?? false)
];
const cites = [link('derives_from', 'Q', 'A'), link('derives_from', 'Q', 'B')];

test('basis: subtopics, then derived-from targets, then supporters; no duplicate, never itself, missing ignored', () => {
  const nodes = [...world(), node('E', null)];
  const relations = [link('derives_from', 'A', 'E'), link('supports', 'E', 'A'), link('derives_from', 'A', 'A'), link('derives_from', 'A', 'gone'), link('related', 'B', 'A'), link('contradicts', 'B', 'A')];
  assert.deepEqual(plain(M.basisIds(nodes, relations, 'A')), ['a1', 'a2', 'E']);
  assert.deepEqual(plain(M.basisIds(nodes, relations, 'gone')), []);
  assert.deepEqual(plain(M.basisIds(nodes, [], 'a1')), []);
});

test('support: everything reachable through the basis, never the card itself, a cycle ends', () => {
  const relations = [...cites, link('derives_from', 'A', 'Q')];
  assert.deepEqual(plain(M.supportOf(world(), relations, 'Q')).sort(), ['A', 'B', 'a1', 'a2', 'b1']);
  assert.deepEqual(plain(M.supportOf(world()), [], 'Q'), []);
});

test('order by basis: no citations keeps the input order; a cited card comes first; a cycle takes the first remaining', () => {
  assert.deepEqual(plain(M.orderByBasis(['x', 'y', 'z'], () => [])), ['x', 'y', 'z']);
  const basis = id => ({ x: ['z'], y: [], z: [] })[id];
  assert.deepEqual(plain(M.orderByBasis(['x', 'y', 'z'], basis)), ['y', 'z', 'x']);
  const cycle = id => ({ x: ['y'], y: ['x'], z: [] })[id];
  assert.deepEqual(plain(M.orderByBasis(['x', 'y', 'z'], cycle)), ['z', 'x', 'y']);
  assert.deepEqual(plain(M.orderByBasis(['x', 'y'], () => ['x', 'y'])), ['x', 'y'], 'a card that lists itself is not stuck');
});

test('roll-up order across two trees: unresearched trees bottom-up, the question last', () => {
  const nodes = world({ a1: true, a2: true, b1: true });
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set())), ['A', 'B', 'Q']);
});

test('roll-up: only changed branches are included; the target still goes last', () => {
  const nodes = world({ a1: true, a2: true, b1: true });
  for (const id of ['A', 'B']) nodes.find(item => item.id === id).researched = true;
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set(['b1']))), ['B', 'Q']);
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set())), ['Q'], 'nothing changed: only the question');
  // A changed card pulls in the cards above it, even researched ones, and not the sibling branch.
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set(['a2']))), ['A', 'Q']);
});

test('roll-up: a card with no researched basis is left out; with none at all nothing is planned', () => {
  const nodes = world({ b1: true });
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set(['b1']))), ['B', 'Q'], 'tree A has nothing researched: skipped');
  assert.deepEqual(plain(M.rollupOrder(world(), cites, 'Q', new Set())), []);
});

test('roll-up: a cycle of citations still ends and plans each card once', () => {
  const nodes = world({ a1: true, b1: true });
  const relations = [...cites, link('derives_from', 'A', 'B'), link('derives_from', 'B', 'A')];
  const order = M.rollupOrder(nodes, relations, 'Q', new Set(['a1', 'b1']));
  assert.equal(new Set(order).size, order.length);
  assert.equal(order.at(-1), 'Q');
});

test('a card removed from the map is simply not in the plan (locked and busy cards are filtered by the runner)', () => {
  const nodes = world({ a1: true, a2: true, b1: true }).filter(item => item.id !== 'B');
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set())), ['A', 'Q']);
});

test('final question: conclusion, a prompt, no sources, not an AI card, not on a book map', () => {
  const note = { topicKind: 'conclusion', prompt: '哪個行政區？', sourcePaths: [] };
  assert.equal(M.isFinalQuestion(note, false), true);
  assert.equal(M.isFinalQuestion(note, true), false);
  assert.equal(M.isFinalQuestion({ ...note, topicKind: 'topic' }, false), false);
  assert.equal(M.isFinalQuestion({ ...note, prompt: '  ' }, false), false);
  assert.equal(M.isFinalQuestion({ ...note, sourcePaths: ['S.md'] }, false), false, 'a multi-select integration card');
  assert.equal(M.isFinalQuestion({ ...note, aiCard: true }, false), false);
  assert.equal(M.isFinalQuestion(undefined, false), false);
});

test('root fallback: a question with nothing linked rests on every other root; one with links is unchanged', () => {
  const nodes = world();
  const added = M.withRootFallback(nodes, [], 'Q');
  assert.deepEqual(plain(M.basisIds(nodes, added, 'Q')), ['A', 'B']);
  assert.deepEqual(plain(M.withRootFallback(nodes, cites, 'Q')), cites);
});

test('citedOutlineText: a tree of two levels still lists its topics with the unresearched marks (the final card sees what is missing)', () => {
  // Districts root with 3 districts, one researched; a second two-level tree; Q cites both roots.
  const nodes = [
    node('Q', null), node('D', null, true), node('d1', 'D', true), node('d2', 'D'), node('d3', 'D'), node('C', null, true), node('c1', 'C')
  ].map(n => ({ ...n, title: { Q: 'Final', D: 'Districts', d1: 'Daan', d2: 'Xinyi', d3: 'Zhongshan', C: 'Costs', c1: 'Rent' }[n.id] }));
  const text = M.citedOutlineText(nodes, cites2(), 'Q');
  assert.match(text, /Districts/); assert.match(text, /Xinyi \[unresearched\]/); assert.match(text, /Rent \[unresearched\]/);
  assert.doesNotMatch(text, /Daan \[unresearched\]/);
  assert.match(text, /Unresearched topics: 3 of /);
  assert.equal(M.citedOutlineText(nodes, [], 'Q'), '', 'a card that cites nothing has no outline');
  function cites2() { return [link('derives_from', 'Q', 'D'), link('derives_from', 'Q', 'C')]; }
});

test('rollup order with a rewritable set: an answered card is never rewritten upward on its own; a card without an answer still is', () => {
  const nodes = world({ a1: true, a2: true, b1: true }).map(n => (['Q', 'A', 'B'].includes(n.id) ? { ...n, researched: true } : n));
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set(['b1']), new Set())), [], 'B and Q have answers: nothing is rewritten');
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set(['b1']), new Set(['Q']))), ['Q'], 'the one the user asked to redo');
  assert.deepEqual(plain(M.rollupOrder(nodes, cites, 'Q', new Set(['b1']))), ['B', 'Q'], 'no set given: the old behaviour');
  const fresh = world({ b1: true });
  assert.deepEqual(plain(M.rollupOrder(fresh, cites, 'Q', new Set(['b1']), new Set())), ['B', 'Q'], 'first research goes to the top');
});

test('support lines: only when the saved note holds the value, never between a card and one above or below it, never twice on a pair', () => {
  const S = loadSource(`export * from "./experiences/visual-map/support-lines";`);
  const parents = { a: null, b: null, c: 'a', d: null };
  const call = (uses, texts, relations = []) => plain(S.supportLinesFor({ uses, savedText: id => texts[id], parentOf: id => parents[id] ?? null, relations, describe: name => `uses ${name}` }));
  const use = (from, to, value = '42') => ({ from, to, name: 'Fig', value });
  assert.deepEqual(call([use('a', 'b')], { b: 'rent  is\n42 a month' }), [{ kind: 'supports', from: 'a', to: 'b', description: 'uses Fig' }]);
  assert.deepEqual(call([use('a', 'b')], { b: 'rent is 41' }), [], 'the value is not in the note');
  assert.deepEqual(call([use('a', 'b')], { b: 'rent is 142, 1.42, 1,42 or 420' }), [], 'part of another number is not the value');
  for (const detail of ['4242', '42.42', '42,42', 'Backup/Kid2 2026-12-11 104242.md']) {
    assert.deepEqual(call([use('a', 'b')], { b: detail }), [], 'adjacent matches in another number are not the value: ' + detail);
  }
  assert.equal(call([use('a', 'b')], { b: 'Backup/Kid2 2026-12-11 104242.md\nRent is 42 per ping.' }).length, 1, 'a genuine later occurrence still qualifies');
  assert.deepEqual(call([use('a', 'b')], {}), [], 'no saved note');
  assert.deepEqual(call([use('a', 'c')], { c: '42' }), [], 'c is below a');
  assert.deepEqual(call([use('c', 'a')], { a: '42' }), [], 'a is above c');
  assert.deepEqual(call([use('a', 'b')], { b: '42' }, [{ kind: 'related', from: 'b', to: 'a' }]), [], 'the pair has a line');
  assert.equal(call([use('a', 'd'), { ...use('a', 'd'), name: 'Other' }, use('d', 'a')], { d: '42', a: '42' }).length, 1, 'one line per pair');
});
