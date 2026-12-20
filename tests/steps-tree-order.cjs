// Moving a whole tree by its grip: only the order of the roots in the card list changes, and "arrange map" keeps that order.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const order = load('experiences/visual-map/tree-order.ts');
const layout = load('map-layout.ts');

const node = (id, parentId, x, y, extra = {}) => ({ id, parentId, path: `${id}.md`, x, y, collapsed: false, ...extra });
const zone = (rootId, y, h = 200) => ({ rootId, kind: 'knowledge', rect: { x: 0, y, w: 500, h } });
// Two stacked trees: A on top (y 0..200), B below (y 300..500), C below that (y 600..800).
const zones = [zone('A', 0), zone('B', 300), zone('C', 600)];
const nodes = () => [node('A', null, 80, 80), node('a1', 'A', 400, 80), node('B', null, 80, 400), node('b1', 'B', 400, 400), node('C', null, 80, 700), node('c1', 'C', 400, 700)];

test('dropping the lower tree above the upper one puts it first', () => {
  assert.deepEqual([...order.treeOrderAfterDrop(zones, ['A', 'B', 'C'], { rootId: 'B', delta: -320 }, 'y')], ['B', 'A', 'C']);
});

test('a small drag that stays near its own place keeps the order', () => {
  assert.deepEqual([...order.treeOrderAfterDrop(zones, ['A', 'B', 'C'], { rootId: 'B', delta: 40 }, 'y')], ['A', 'B', 'C']);
});

test('dropping the top tree past the last one puts it last', () => {
  assert.deepEqual([...order.treeOrderAfterDrop(zones, ['A', 'B', 'C'], { rootId: 'A', delta: 900 }, 'y')], ['B', 'C', 'A']);
});

test('withTreeOrder trades only the roots slots; every other card keeps its index; unchanged order returns the same list', () => {
  const list = nodes();
  assert.equal(order.withTreeOrder(list, ['A', 'B', 'C']), list);
  const moved = order.withTreeOrder(list, ['B', 'A', 'C']);
  assert.deepEqual([...moved.map(n => n.id)], ['B', 'a1', 'A', 'b1', 'C', 'c1']);
});

test('arranging the whole map after the move keeps the new order (the lower tree stays on top)', () => {
  const moved = order.withTreeOrder(nodes(), ['B', 'A', 'C']);
  const arranged = layout.arrangeMap(moved, undefined, undefined, 'right', { treeAreas: true });
  const y = id => arranged.find(n => n.id === id).y;
  assert.ok(y('B') < y('A') && y('A') < y('C'));
  // And arranging again does not wash it back.
  const again = layout.arrangeMap(arranged, undefined, undefined, 'right', { treeAreas: true });
  assert.ok(again.find(n => n.id === 'B').y < again.find(n => n.id === 'A').y);
});

test('a layout that stacks upward (card list is the reverse of the screen) still writes the right list', () => {
  // On screen top to bottom: C, B, A; the card list is A, B, C. Dropping A on top gives A, C, B on screen = B, C, A in the list.
  const up = [zone('A', 600), zone('B', 300), zone('C', 0)];
  assert.deepEqual([...order.treeOrderAfterDrop(up, ['A', 'B', 'C'], { rootId: 'A', delta: -700 }, 'y')], ['B', 'C', 'A']);
});
