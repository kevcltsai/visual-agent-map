// analysis-tree v3 Slice B: "this map, a new tree". The pure placement (core/analysis-commit-here.ts) and the guards of the view's writer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, load, obsidian, root } = require('./support.cjs');
const here = load('core/analysis-commit-here.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const card = (id, extra = {}) => ({ id, title: id, path: `Notes/${id}.md`, x: 0, y: 0, parentId: null, ...extra });
const compiled = [
  { id: 'r', parentId: null, title: 'Root' },
  { id: 'a', parentId: 'r', title: 'A' },
  { id: 'b', parentId: 'r', title: 'B' }
];
const notes = compiled.map(item => card(`note-${item.id}`, { title: item.title }));

test('only the root of the tree carries treeKind "analysis"; the cards are linked by the compiled ids', () => {
  const tree = here.analysisTreeNodes(compiled, notes);
  assert.deepEqual(plain(tree.map(n => [n.id, n.parentId, n.treeKind ?? null])), [['r', null, 'analysis'], ['a', 'r', null], ['b', 'r', null]]);
});

test('existing cards keep every field and their order; the new tree is appended below them and grows in the map direction', () => {
  const existing = [card('x', { x: 100, y: 50, color: 'red', collapsed: true, treeKind: 'mind' }), card('y', { x: 500, y: 300, parentId: 'x' })];
  const snapshot = plain(existing);
  const result = here.addAnalysisTree(existing, here.analysisTreeNodes(compiled, notes));
  assert.deepEqual(plain(existing), snapshot, 'the input is not mutated');
  assert.deepEqual(plain(result.slice(0, 2)), snapshot, 'existing cards are unchanged');
  assert.deepEqual(plain(result.map(n => n.id)), ['x', 'y', 'r', 'a', 'b']);
  const root = result.find(n => n.id === 'r');
  assert.ok(root.y > Math.max(...existing.map(n => n.y)), 'the tree sits below every existing card');
  const kids = result.filter(n => n.parentId === 'r');
  assert.ok(kids.every(n => n.x > root.x), 'the children sit to the right of the root');
  const down = here.addAnalysisTree(existing, here.analysisTreeNodes(compiled, notes), undefined, { direction: 'down' });
  const top = down.find(n => n.id === 'r');
  assert.ok(top.x > 500 && down.filter(n => n.parentId === 'r').every(n => n.y > top.y), 'in a downward map it stands to the right and grows down');
});

test('an empty map takes the tree as is; a tree without a root changes nothing', () => {
  const tree = here.analysisTreeNodes(compiled, notes);
  assert.equal(here.addAnalysisTree([], tree).length, 3);
  const existing = [card('x')];
  assert.deepEqual(plain(here.addAnalysisTree(existing, [card('orphan', { parentId: 'gone' })])), plain(existing));
});

test('two notes with the same title are two files: the second never overwrites the first', async () => {
  const { repo } = fixture('en');
  const mapPath = await repo.createMap('Here');
  const doc = await repo.readMap(mapPath);
  const first = await repo.createNote('Same', 'm', doc, mapPath, 'workspace', { nodeId: 'n1' });
  const second = await repo.createNote('Same', 'm', doc, mapPath, 'workspace', { nodeId: 'n2' });
  assert.notEqual(first.path, second.path);
});

test('view wiring: the writer checks the session, availability and approval; rechecks and cancellation come before the first note; no map sources', () => {
  const src = fs.readFileSync(path.join(root, 'experiences/visual-map/analysis-tree-build.ts'), 'utf8');
  const start = src.indexOf('private async writeAnalysisTreeHere(');
  const end = src.indexOf('private focusAnalysisRoot(', start);
  assert.ok(start > 0 && end > start);
  const body = src.slice(start, end);
  const at = needle => { const i = body.indexOf(needle); assert.ok(i >= 0, needle); return i; };
  assert.ok(at('approvalCurrent(') < at('plugin.mutate('));
  assert.ok(at('ports.session()') < at('writeNewBranches('));
  assert.ok(at('analysisHereAvailable()') < at('writeNewBranches('));
  assert.ok(at('ports.recheck()') < at('createNote('));
  assert.ok(at('ports.isCancelled()') < at('createNote('));
  assert.ok(at('addAnalysisTree(') > at('createNote('));
  assert.doesNotMatch(body, /sources|addSource|mapSources/, 'no map sources are written for this map');
  // the shared writer takes the placement only when given, so every other caller keeps its default arrangement
  const writer = fs.readFileSync(path.join(root, 'experiences/visual-map/cross-map-paste.ts'), 'utf8');
  assert.match(writer, /placeTree\?: \(nodes: MapNode\[\], copies: MapNode\[\], map: MapDocument\) => MapNode\[\]/);
  assert.match(writer, /else if \(placeTree\) map\.nodes = placeTree\(map\.nodes, copies, map\)/);
  assert.match(src, /private analysisHereAvailable\(\): boolean[\s\S]{0,400}map\.aim \|\| map\.argumentMap !== undefined[\s\S]{0,120}allowsBranchLayout/);
});
