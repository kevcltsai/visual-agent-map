// Book tree: a third kind of tree on the same map; the research is only read and the book points back with "derived from" links.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const { bookRootOf, planBookTree, bookTreeNodes, bookTreeRelations, BOOK_TREE_MAX_CHAPTERS } = S.load('core/book-tree.ts', { obsidian: S.obsidian });
const { parseMap, serializeMap, treeKindOf, isBookRoot } = S.load('map-model.ts', { obsidian: S.obsidian });
const zones = S.load('experiences/visual-map/tree-zones.ts', { obsidian: S.obsidian });

const node = (id, parentId, extra = {}) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const research = () => [node('r', null), node('a', 'r'), node('b', 'r'), node('a1', 'a')];
const counter = () => { let n = 0; return () => `n${++n}`; };

test('the plan has one chapter for each branch right under the chosen topic, and none for deeper cards', () => {
  const plan = planBookTree(research(), 'r', id => `T-${id}`, title => `${title} book`, counter());
  assert.equal(plan.root.title, 'T-r book');
  assert.deepEqual(S.plain(plan.chapters.map(c => [c.title, c.sourceId])), [['T-a', 'a'], ['T-b', 'b']]);
});

test('a topic with no branch, or one that is not on the map, gets no plan', () => {
  assert.equal(planBookTree(research(), 'b', id => id, x => x, counter()), null);
  assert.equal(planBookTree(research(), 'zz', id => id, x => x, counter()), null);
});

test('a first draft never starts with more chapters than the limit', () => {
  const many = [node('r', null), ...Array.from({ length: BOOK_TREE_MAX_CHAPTERS + 10 }, (_, i) => node(`c${i}`, 'r'))];
  assert.equal(planBookTree(many, 'r', id => id, x => x, counter()).chapters.length, BOOK_TREE_MAX_CHAPTERS);
});

test('the book root carries the mark, chapters hang on it, and every card links back to its research card', () => {
  const plan = planBookTree(research(), 'r', id => id, x => x, counter());
  const cards = bookTreeNodes(plan, [node('x0', null), node('x1', null), node('x2', null)]);
  assert.equal(cards[0].treeKind, 'book');
  assert.equal(cards[0].parentId, null);
  assert.deepEqual(S.plain(cards.slice(1).map(c => c.parentId)), [plan.root.id, plan.root.id]);
  assert.deepEqual(S.plain(cards.slice(1).map(c => c.treeKind ?? null)), [null, null]);
  assert.deepEqual(S.plain(bookTreeRelations(plan).map(r => [r.kind, r.to])), [['derives_from', 'r'], ['derives_from', 'a'], ['derives_from', 'b']]);
});

test('the research cards are not changed by making the plan', () => {
  const before = JSON.stringify(research());
  const nodes = research();
  planBookTree(nodes, 'r', id => id, x => x, counter());
  assert.equal(JSON.stringify(nodes), before);
});

test('a book tree is saved and read back, still lays out top-down, and an old map stays byte-identical', () => {
  const doc = nodes => ({ version: 1, id: 'm', title: 'T', nodes, viewport: { x: 40, y: 40, zoom: 1 } });
  const plain = serializeMap(doc(research()));
  assert.equal(serializeMap(parseMap(plain)), plain);
  const map = parseMap(serializeMap(doc([...research(), node('b0', null, { treeKind: 'book' }), node('b1', 'b0')])));
  assert.equal(isBookRoot(map.nodes.find(n => n.id === 'b0')), true);
  assert.equal(isBookRoot(map.nodes.find(n => n.id === 'b1')), false);
  assert.equal(treeKindOf(map.nodes, 'b1'), 'topdown');
});

test('a book tree gets its own area even alone, next to the question tree and the knowledge tree', () => {
  const nodes = [node('q', null, { treeKind: 'analysis' }), node('k', null), node('k1', 'k'), node('b', null, { treeKind: 'book' })];
  assert.deepEqual(S.plain(zones.zoneTrees(nodes).map(t => [t.rootId, t.kind])), [['q', 'issue'], ['k', 'knowledge'], ['b', 'book']]);
  assert.equal(zones.TREE_KIND_KEY.book, 'ui.tree_kind_book');
});

test('the book tree name exists in all three languages', () => {
  const fs = require('node:fs');
  const want = { 'en.ts': 'Book tree', 'zh-TW.ts': '書樹', 'zh-CN.ts': '书树' };
  for (const [file, name] of Object.entries(want))
    assert.match(fs.readFileSync(`${__dirname}/../i18n/${file}`, 'utf8'), new RegExp(`"ui.tree_kind_book": "${name}"`), file);
});

test('bookRootOf: the marked book root; the only root of an older map; nothing when several roots and none marked', () => {
  const research = { id: 'r', parentId: null };
  const book = { id: 'b', parentId: null, treeKind: 'book' };
  assert.equal(bookRootOf([research, book, { id: 'c', parentId: 'b' }]).id, 'b');
  assert.equal(bookRootOf([research, { id: 'c', parentId: 'r' }]).id, 'r');
  assert.equal(bookRootOf([research, { id: 'y', parentId: null }]), undefined);
  assert.equal(bookRootOf([research, book, { id: 'b2', parentId: null, treeKind: 'book' }]), undefined);
  assert.equal(bookRootOf([]), undefined);
});

test('research progress counts the research tree only: the book tree cards are left out of the total', () => {
  const { withoutBookTrees } = S.load('core/book-tree.ts', { obsidian: S.obsidian });
  const nodes = [...research(), node('b0', null, { treeKind: 'book' }), node('b1', 'b0'), node('b2', 'b0'), node('b3', 'b1')];
  assert.deepEqual(S.plain(withoutBookTrees(nodes).map(n => n.id)), ['r', 'a', 'b', 'a1']);
  assert.equal(withoutBookTrees(research()).length, 4);
  const withAnalysis = [...research(), node('q', null, { treeKind: 'analysis' }), node('q1', 'q')];
  assert.equal(withoutBookTrees(withAnalysis).length, 6);
});
