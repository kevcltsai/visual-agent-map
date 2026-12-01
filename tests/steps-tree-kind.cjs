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
