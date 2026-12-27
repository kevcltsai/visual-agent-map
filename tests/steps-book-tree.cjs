// Book tree: a third kind of tree on the same map; the research is only read and the book points back with "derived from" links.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const { bookRootOf, bookScopeRoot, planBookTree, bookTreeNodes, bookTreeRelations, BOOK_TREE_MAX_CHAPTERS } = S.load('core/book-tree.ts', { obsidian: S.obsidian });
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
  assert.equal(planBookTree(many, 'r', id => id, x => x, counter()).over, 10, 'the rest is counted');
  assert.equal(planBookTree(many, 'r', id => id, x => x, counter(), many.slice(1).map(n => n.id)).over, 10, 'hand-picked cards too');
  assert.equal(planBookTree(research(), 'r', id => id, x => x, counter()).over, 0);
  const { bookTreeOverText } = S.load('experiences/visual-map/book-pipeline-start-modal.ts', { obsidian: { ...S.obsidian, Modal: class {} } });
  assert.match(bookTreeOverText(10), /10.*40/);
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

test('the trees keep their names while a book runs on its own tree; a map that is one whole book and an AIM map have none', () => {
  const research = [node('k', null), node('k1', 'k')], book = [node('b', null, { treeKind: 'book' }), node('b1', 'b')];
  assert.equal(zones.treesNamed({ nodes: research }, false), true);
  assert.equal(zones.treesNamed({ nodes: [...research, ...book] }, true), true);
  assert.equal(zones.treesNamed({ nodes: research }, true), false);
  assert.equal(zones.treesNamed({ nodes: [...research, ...book], aim: {} }, false), false);
  assert.equal(zones.treesNamed(null, false), false);
});

test('the book tree name exists in all three languages', () => {
  const fs = require('node:fs');
  const want = { 'en.ts': 'Book tree', 'zh-TW.ts': '圖文樹', 'zh-CN.ts': '图文树' };
  for (const [file, name] of Object.entries(want))
    assert.match(fs.readFileSync(`${__dirname}/../i18n/${file}`, 'utf8'), new RegExp(`"ui.tree_kind_book": "${name}"`), file);
});

test('bookRootOf: the marked book root; the only root of an older map; nothing when several roots and none marked', () => {
  const research = { id: 'r', parentId: null };
  const book = { id: 'b', parentId: null, treeKind: 'book' };
  assert.equal(bookRootOf({ nodes: [research, book, { id: 'c', parentId: 'b' }] }).id, 'b');
  assert.equal(bookRootOf({ nodes: [research, { id: 'c', parentId: 'r' }] }).id, 'r');
  assert.equal(bookRootOf({ nodes: [research, { id: 'y', parentId: null }] }), undefined);
  assert.equal(bookRootOf({ nodes: [research, book, { id: 'b2', parentId: null, treeKind: 'book' }] }), undefined);
  assert.equal(bookRootOf({ nodes: [] }), undefined);
});

test('research progress counts the research tree only: the book tree cards are left out of the total', () => {
  const { withoutBookTrees } = S.load('core/book-tree.ts', { obsidian: S.obsidian });
  const nodes = [...research(), node('b0', null, { treeKind: 'book' }), node('b1', 'b0'), node('b2', 'b0'), node('b3', 'b1')];
  assert.deepEqual(S.plain(withoutBookTrees(nodes).map(n => n.id)), ['r', 'a', 'b', 'a1']);
  assert.equal(withoutBookTrees(research()).length, 4);
  const withAnalysis = [...research(), node('q', null, { treeKind: 'analysis' }), node('q1', 'q')];
  assert.equal(withoutBookTrees(withAnalysis).length, 6);
});

test('a map with a book tree beside the research tree starts a book from the book tree only; the research tree stays out', () => {
  const { bookScopeNodes, bookScopedMap } = S.load('core/book-tree.ts', { obsidian: S.obsidian });
  const nodes = [...research(), node('b0', null, { treeKind: 'book' }), node('b1', 'b0'), node('b2', 'b0')];
  assert.deepEqual(S.plain(bookScopeNodes({ nodes }).map(n => n.id)), ['b0', 'b1', 'b2']);
  assert.equal(bookScopeNodes({ nodes }).filter(n => !n.parentId).length, 1);
  const map = { id: 'm', nodes };
  assert.equal(bookScopedMap(map).nodes.length, 3);
  assert.equal(map.nodes.length, 7, 'the map itself is not changed');
  // no book tree, one root, or several book trees none of which is open: the whole map
  assert.equal(bookScopeNodes({ nodes: research() }).length, 4);
  assert.equal(bookScopeNodes({ nodes: [node('b0', null, { treeKind: 'book' }), node('b1', 'b0')] }).length, 2);
  const two = [...nodes, node('c0', null, { treeKind: 'book' }), node('c1', 'c0')];
  assert.equal(bookScopeNodes({ nodes: two }).length, two.length);
});

test('a chapter of a book tree is written from the research cards it derives from: that card and its branch, never another book tree', async () => {
  const { sameMapSources, chapterReferenceSources } = S.load('experiences/visual-map/chapter-ref-sources.ts', { obsidian: S.obsidian });
  const nodes = [...research(), node('b0', null, { treeKind: 'book' }), node('b1', 'b0'), node('b2', 'b0')];
  const topicRelations = [
    { kind: 'derives_from', from: 'b0', to: 'r' },
    { kind: 'derives_from', from: 'b1', to: 'a' },
    { kind: 'derives_from', from: 'b2', to: 'b' },
    { kind: 'related', from: 'b1', to: 'b' },
    { kind: 'derives_from', from: 'b2', to: 'b1' }
  ];
  assert.deepEqual(S.plain(sameMapSources({ nodes, topicRelations }, 'b1')), ['Notes/a.md', 'Notes/a1.md']);
  assert.deepEqual(S.plain(sameMapSources({ nodes, topicRelations }, 'b2')), ['Notes/b.md']);
  assert.deepEqual(S.plain(sameMapSources({ nodes, topicRelations }, 'a')), []);
  const read = [];
  const io = {
    noteFrontmatter: async () => ({}),
    readNote: async p => { read.push(p); return { title: `T ${p}`, summary: 'S 1,332,488', detail: 'D 70%' }; }
  };
  const found = await chapterReferenceSources({ id: 'm', nodes, topicRelations }, 'b1', io, 'Linked');
  assert.deepEqual(S.plain(found.group.documents.map(d => d.path)), ['Notes/a.md', 'Notes/a1.md']);
  assert.match(found.group.documents[0].content, /1,332,488/);
  const locked = { ...io, noteFrontmatter: async () => ({ 'ai-locked': true }) };
  assert.equal((await chapterReferenceSources({ id: 'm', nodes, topicRelations }, 'b1', locked, 'Linked')).group, null);
});

test('the book root is the marked book tree\'s root even when a research tree comes first on the map; one root or no mark is the first root as before', () => {
  const book = [node('bk', null, { treeKind: 'book' }), node('c1', 'bk'), node('c2', 'bk')];
  assert.equal(bookScopeRoot({ nodes: [...research(), ...book] }).id, 'bk', 'research tree listed first');
  assert.equal(bookScopeRoot({ nodes: [...book, ...research()] }).id, 'bk', 'book tree listed first');
  assert.equal(bookScopeRoot({ nodes: research() }).id, 'r', 'a map with no book tree: its first root');
  assert.equal(bookScopeRoot({ nodes: book }).id, 'bk', 'a map with only the book');
  assert.equal(bookScopeRoot({ nodes: [] }), undefined);
});

test('the book bar, the structure panel and the structure port look for the book root through bookScopeRoot, never the first parentless card', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const file of ['book-bar.ts', 'book-structure-panel.ts', 'book-structure-port.ts', 'book-chapter-rewrite.ts', 'book-note-jobs.ts']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'experiences', 'visual-map', file), 'utf8');
    assert.ok(!/nodes\.find\(\s*(\w+) => !\1\.parentId\s*\)/.test(text), `${file} picks the first parentless card`);
    assert.ok(text.includes('bookScopeRoot'), `${file} uses bookScopeRoot`);
  }
});
