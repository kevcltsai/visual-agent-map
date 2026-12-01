// Per-tree kind (analysis tree v3): the kind lives on a root's `treeKind`; old maps without it read as Top-down and save byte-identical.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const { parseMap, serializeMap, treeKindOf } = S.load('map-model.ts', { obsidian: S.obsidian });

const node = (id, parentId, extra = {}) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const doc = nodes => ({ version: 1, id: 'm', title: 'T', nodes, viewport: { x: 40, y: 40, zoom: 1 } });

test('an old map without treeKind reads every tree as Top-down and serializes byte-identical', () => {
  const text = serializeMap(doc([node('r', null), node('c', 'r')]));
  const map = parseMap(text);
  assert.equal(treeKindOf(map.nodes, 'r'), 'topdown');
  assert.equal(treeKindOf(map.nodes, 'c'), 'topdown');
  assert.equal(serializeMap(map), text);
  assert.equal(text.includes('treeKind'), false);
});

test('an analysis root marks its whole tree; another root in the same map stays Top-down', () => {
  const map = parseMap(serializeMap(doc([
    node('a', null, { treeKind: 'analysis' }), node('a1', 'a'), node('a2', 'a1'),
    node('t', null), node('t1', 't')
  ])));
  for (const id of ['a', 'a1', 'a2']) assert.equal(treeKindOf(map.nodes, id), 'analysis');
  for (const id of ['t', 't1']) assert.equal(treeKindOf(map.nodes, id), 'topdown');
  assert.equal(treeKindOf(map.nodes, 'missing'), 'topdown');
});

test('a marker on a non-root card does nothing, an unknown string is kept but read as Top-down, a non-string is dropped', () => {
  const map = parseMap(serializeMap(doc([
    node('r', null), node('c', 'r', { treeKind: 'analysis' }),
    node('u', null, { treeKind: 'future-kind' }),
    node('n', null, { treeKind: 7 })
  ])));
  assert.equal(treeKindOf(map.nodes, 'c'), 'topdown');
  assert.equal(treeKindOf(map.nodes, 'u'), 'topdown');
  assert.equal(map.nodes.find(n => n.id === 'u').treeKind, 'future-kind');
  assert.equal('treeKind' in map.nodes.find(n => n.id === 'n'), false);
});

// Slice A: layout, edges, card roles.
const layout = S.load('map-layout.ts', { obsidian: S.obsidian });
const compose = S.load('layouts/compose.ts');
const edgeRules = S.load('experiences/visual-map/tree-edge-rules.ts');
const { analysisRoles } = S.load('map-model.ts', { obsidian: S.obsidian });
const lay = (id, parentId = null, extra = {}) => ({ id, path: `${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const at = (list, id) => list.find(item => item.id === id);
const plainTree = () => [lay('t'), lay('t1', 't'), lay('t2', 't')];
const analysisTree = () => [lay('a', null, { treeKind: 'analysis' }), lay('e1', 'a'), lay('e2', 'a'), lay('e3', 'a')];

test('A1 a map with no marked root arranges exactly as before: the same cards at the same points', () => {
  const nodes = [...plainTree(), lay('u'), lay('u1', 'u')];
  const arranged = layout.arrangeMap(nodes, undefined, () => 100, 'right');
  const marked = layout.arrangeMap(nodes.map(item => ({ ...item, treeKind: item.parentId ? undefined : 'future-kind' })), undefined, () => 100, 'right');
  assert.deepEqual(S.plain(marked.map(item => [item.id, item.x, item.y])), S.plain(arranged.map(item => [item.id, item.x, item.y])));
});

test('A1 an analysis tree stands conclusion on top, evidence in one row below; the other tree keeps its own coordinates', () => {
  for (const direction of ['right', 'left', 'down', 'balanced']) {
    const solo = layout.arrangeMap(plainTree(), undefined, () => 100, direction);
    const both = layout.arrangeMap([...plainTree(), ...analysisTree()], undefined, () => 100, direction);
    for (const item of solo) assert.deepEqual(S.plain([at(both, item.id).x, at(both, item.id).y]), S.plain([item.x, item.y]), `${direction}: ${item.id} stays`);
    const root = at(both, 'a'), row = ['e1', 'e2', 'e3'].map(id => at(both, id));
    for (const item of row) { assert.ok(item.y > root.y, `${direction}: evidence below the conclusion`); assert.equal(item.y, row[0].y, `${direction}: one row`); }
    const centre = (Math.min(...row.map(item => item.x)) + Math.max(...row.map(item => item.x))) / 2;
    assert.equal(Math.abs(centre - root.x) <= 1, true, `${direction}: conclusion centred over its evidence`);
  }
});

test('A1 a card added under an analysis tree grows downward too', () => {
  const nodes = [...analysisTree(), lay('n', 'e1')];
  const placed = layout.arrangeNewBranch(layout.arrangeMap(analysisTree(), undefined, () => 100, 'right').concat(lay('n', 'e1')), 'e1', new Set(['n']), () => 100, undefined, 'right');
  assert.ok(at(placed, 'n').y > at(placed, 'e1').y);
  assert.equal(nodes.length, 5);
});

test('A1 cleanBranchLayouts drops an upward layout inside an analysis tree and keeps a downward or sideways one', () => {
  const nodes = [lay('a', null, { treeKind: 'analysis' }), lay('x', 'a', { layout: { direction: 'up' } }), lay('y', 'a', { layout: { direction: 'right' } }), lay('z', 'a', { layout: { direction: 'down' } })];
  compose.cleanBranchLayouts(nodes, 'right');
  assert.equal('layout' in at(nodes, 'x'), false);
  assert.deepEqual(S.plain(at(nodes, 'y').layout), { direction: 'right' });
  assert.deepEqual(S.plain(at(nodes, 'z').layout), { direction: 'down' });
});

test('A1 ownDirectionOf: an analysis root grows down, a plain root and a marker on a child have none, branchDirectionOf is unchanged', () => {
  assert.equal(compose.ownDirectionOf(lay('a', null, { treeKind: 'analysis' })), 'down');
  assert.equal(compose.ownDirectionOf(lay('r')), undefined);
  assert.equal(compose.ownDirectionOf(lay('c', 'r', { treeKind: 'analysis' })), undefined);
  assert.equal(compose.branchDirectionOf(lay('a', null, { treeKind: 'analysis' })), undefined);
});

test('A2 the edge direction resolver answers down for every card of an analysis tree and the map direction elsewhere', () => {
  const nodes = [...plainTree(), ...analysisTree()];
  const direction = edgeRules.branchDirectionResolver(nodes, 'right');
  for (const id of ['a', 'e1', 'e2', 'e3']) assert.equal(direction(id), 'down');
  for (const id of ['t', 't1', 't2']) assert.equal(direction(id), 'right');
  const radial = edgeRules.branchDirectionResolver(nodes, 'radial');
  assert.equal(radial('e1'), 'radial');
});

test('A3 analysisRoles: the marked root is the conclusion, everything under it evidence, other trees and old maps get nothing', () => {
  const roles = analysisRoles([...plainTree(), ...analysisTree(), lay('deep', 'e1')]);
  assert.deepEqual(S.plain([...roles]), S.plain([['a', 'root'], ['e1', 'member'], ['e2', 'member'], ['e3', 'member'], ['deep', 'member']]));
  assert.equal(analysisRoles(plainTree()).size, 0);
});

test('A1 a new analysis tree keeps more room above it than a new plain tree', () => {
  const base = layout.arrangeMap(plainTree(), undefined, () => 100, 'right');
  const plainNew = layout.arrangeNewTree([...base, lay('p'), lay('p1', 'p')], 'p', new Set(['p', 'p1']), () => 100, 'right');
  const analysisNew = layout.arrangeNewTree([...base, lay('p', null, { treeKind: 'analysis' }), lay('p1', 'p')], 'p', new Set(['p', 'p1']), () => 100, 'right');
  assert.equal(at(analysisNew, 'p').y - at(plainNew, 'p').y, 32);
});

test('a conclusion card with no direct evidence shows no count (not "0 項依據")', () => {
  const view = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const at = view.indexOf('"ui.tree_evidence_count_0"');
  assert.ok(at > 0);
  assert.match(view.slice(at - 120, at), /if \(evidence\) header\.createSpan\(/, 'the count span is only made for a non-zero count');
});
