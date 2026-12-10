// Layout ordering contracts: independent of the view, plugin shell, vault and DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { onScreenSiblingOrder, reorderDroppedByRow, droppedAmongSiblings } = load('experiences/visual-map/sibling-placement.ts');
const node = (id, parentId, x, y, extra = {}) => ({ id, parentId, x, y, path: id + '.md', collapsed: false, ...extra });
const map = (direction, nodes) => ({ id: 'm', version: 1, title: 'Map', layout: { direction }, nodes, viewport: { x: 0, y: 0, zoom: 1 } });
const ids = nodes => Array.from(nodes, item => item.id);

test('screen order follows the sibling axis and only reorders the requested parent', () => {
  const m = map('right', [node('p', null, 0, 0), node('b', 'p', 360, 200), node('a', 'p', 360, 0), node('d', 'b', 720, 200), node('c', 'b', 720, 0)]);
  assert.deepEqual(ids(onScreenSiblingOrder(m, new Map())), ['p', 'a', 'b', 'c', 'd']);
  assert.deepEqual(ids(onScreenSiblingOrder(m, new Map(), 'p')), ['p', 'a', 'b', 'd', 'c']);
  assert.deepEqual(ids(m.nodes), ['p', 'b', 'a', 'd', 'c']);
  m.layout.direction = 'radial';
  assert.equal(onScreenSiblingOrder(m, new Map()), m.nodes);
});

test('drop lane ignores other dragged cards and text-linked siblings', () => {
  const p = node('p', null, 0, 0), a = node('a', 'p', 360, 0), b = node('b', 'p', 370, 130);
  const c = node('c', 'p', 370, 130, { afterTextId: 'txt-1' });
  const m = map('right', [p, a, b, c]);
  assert.equal(droppedAmongSiblings(m, b, () => 'right'), true);
  assert.equal(droppedAmongSiblings(m, b, () => 'right', new Set(['a'])), false);
  assert.equal(droppedAmongSiblings(m, { ...b, x: 1200 }, () => 'right'), false);
  assert.equal(droppedAmongSiblings(m, b, () => 'radial'), false);
});

test('timeline drop crossing a sibling changes array order, while a drop in the same gap does not', () => {
  const p = node('p', null, 0, 0), a = node('a', 'p', 360, 0), b = node('b', 'p', 360, 100), c = node('c', 'p', 360, 200);
  const m = map('timeline', [p, a, b, c]);
  const original = m.nodes;
  reorderDroppedByRow(m, new Map([['b', { x: 360, y: 90 }]]), () => 'timeline');
  assert.equal(m.nodes, original);
  b.y = 300;
  reorderDroppedByRow(m, new Map([['b', { x: 360, y: 100 }]]), () => 'timeline');
  assert.deepEqual(ids(m.nodes), ['p', 'a', 'c', 'b']);
});

const { groupDroppedInsideOwnBranch, reparentTargetAt } = load('experiences/visual-map/drop-target.ts');
const bounds = (x, y, w = 100, h = 100) => ({ offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h });

test('reparent target keeps last overlapping live card, excludes self, and rejects descendants', () => {
  const root = node('r', null, 0, 0), child = node('c', 'r', 100, 0), other = node('o', null, 100, 0);
  const nodes = [root, child, other];
  const cards = new Map([['r', bounds(100, 0)], ['c', bounds(100, 0)], ['o', bounds(100, 0)], ['stale', bounds(100, 0)]]);
  assert.deepEqual(JSON.parse(JSON.stringify(reparentTargetAt(nodes, cards, 120, 20, [root], 'r'))), { node: other, invalid: false });
  cards.delete('o');
  assert.deepEqual(JSON.parse(JSON.stringify(reparentTargetAt(nodes, cards, 120, 20, [root], 'r'))), { node: child, invalid: true });
  assert.equal(reparentTargetAt(nodes, cards, 200, 20, [root], 'r'), null);
  assert.equal(reparentTargetAt(nodes, cards, 120, 20, [], 'r'), null);
});

test('dropping on an existing direct parent is a no-op except for text-linked or mixed-parent roots', () => {
  const root = node('r', null, 0, 0), child = node('c', 'r', 100, 0), other = node('o', null, 200, 0);
  const nodes = [root, child, other];
  const cards = new Map([['r', bounds(0, 0)]]);
  assert.equal(reparentTargetAt(nodes, cards, 20, 20, [child], 'c'), null);
  child.afterTextId = 'text';
  assert.deepEqual(JSON.parse(JSON.stringify(reparentTargetAt(nodes, cards, 20, 20, [child], 'c'))), { node: root, invalid: false });
  delete child.afterTextId;
  assert.deepEqual(JSON.parse(JSON.stringify(reparentTargetAt(nodes, cards, 20, 20, [child, other], ''))), { node: root, invalid: false });
  assert.deepEqual(JSON.parse(JSON.stringify(reparentTargetAt(nodes, cards, 20, 20, [root, other], ''))), { node: root, invalid: true });
});

test('group drop checks only stationary descendants using the dropped card center', () => {
  const root = node('r', null, 0, 0), child = node('c', 'r', 100, 0);
  const nodes = [root, child];
  const cards = new Map([['r', bounds(0, 0)], ['c', bounds(100, 0)]]);
  const group = new Map([['r', cards.get('r')]]);
  const origins = new Map([['r', { x: 0, y: 0 }]]);
  assert.equal(groupDroppedInsideOwnBranch(nodes, cards, group, origins, { x: 50, y: 0 }), true);
  assert.equal(groupDroppedInsideOwnBranch(nodes, cards, group, origins, { x: 150, y: 0 }), false);
  assert.equal(groupDroppedInsideOwnBranch(nodes, cards, group, new Map(), { x: 50, y: 0 }), false);
  group.set('c', cards.get('c'));
  assert.equal(groupDroppedInsideOwnBranch(nodes, cards, group, origins, { x: 50, y: 0 }), false);
});
