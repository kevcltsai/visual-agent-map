// A change that takes every card off the screen (a removal, an undo, a layout) brings the nearest card left into view.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const { KeepInSight } = load('experiences/visual-map/keep-in-sight.ts');
const size = { width: 1000, height: 600 }, view = { x: 0, y: 0, zoom: 1 };
const at = (x, y, id = `${x},${y}`) => ({ id, x, y, w: 200, h: 100 });
const onScreen = (box, v) => box.x * v.zoom + v.x < size.width && (box.x + box.w) * v.zoom + v.x > 0 && box.y * v.zoom + v.y < size.height && (box.y + box.h) * v.zoom + v.y > 0;
const start = (cards, v = view) => { const sight = new KeepInSight(); sight.painted('A', cards, [], v, size, () => 0); return sight; };

test('the cards on the screen were removed: the view goes to the nearest card left, at the same zoom', () => {
  const near = at(300, 2000), far = at(300, 9000);
  const next = start([at(100, 100), near, far]).painted('A', [far, near], [], view, size, () => 0);
  assert.ok(onScreen(near, next)); assert.equal(next.zoom, 1);
});
test('it stays when a card, or a picture, is still in view', () => {
  assert.equal(start([at(0, 0), at(300, 300)]).painted('A', [at(300, 300)], [], view, size, () => 0), null);
  assert.equal(start([at(0, 0), at(0, 5000)]).painted('A', [at(0, 5000)], [at(500, 200)], view, size, () => 0), null);
});
test('the edge of a picture is not enough to stay for', () => {
  assert.ok(start([at(0, 0), at(0, 5000)]).painted('A', [at(0, 5000)], [at(-150, 200)], view, size, () => 0));
});
test('nor is the lower edge of a card, whose title is above the screen; a card larger than the screen is', () => {
  const edge = at(100, -40), big = { id: 'big', x: -2000, y: -100, w: 9000, h: 400 };
  assert.ok(start([at(300, 300), edge]).painted('A', [edge], [], view, size, () => 0));
  assert.equal(start([at(300, 300), big]).painted('A', [big], [], view, size, () => 0), null);
});
test('a card of which the user left only an edge in view does not pull the view back at the next repaint', () => {
  const card = at(100, -40);
  assert.equal(start([card]).painted('A', [card], [], view, size, () => 0), null);
});
test('the only card on the screen stays partly on it: dragged to the edge, or grown longer than what shows of it', () => {
  assert.equal(start([at(300, 300, 'a')]).painted('A', [at(900, 300, 'a')], [], view, size, () => 0), null);
  assert.equal(start([at(300, 520, 'a')]).painted('A', [{ ...at(300, 520, 'a'), h: 400 }], [], view, size, () => 0), null);
  assert.ok(start([at(300, 300, 'a')]).painted('A', [at(3000, 300, 'a')], [], view, size, () => 0), 'moved off the screen by a layout');
});
test('a view the user panned to an empty place is theirs: a repaint does not move it', () => {
  const sight = start([at(0, 0)]), away = { x: -4000, y: 0, zoom: 1 };
  sight.moved(away);
  assert.equal(sight.painted('A', [at(0, 0)], [], away, size, () => 0), null);
});
test('the view the change itself brought counts as part of the change (an undo that puts another place back)', () => {
  const card = at(0, 0), next = start([card]).painted('A', [card], [], { x: -4000, y: 0, zoom: 1 }, size, () => 0);
  assert.ok(onScreen(card, next));
});
test('another map, an emptied map and a pane without a size are left alone', () => {
  assert.equal(start([at(0, 0)]).painted('B', [at(0, 5000)], [], view, size, () => 0), null);
  assert.equal(start([at(0, 0)]).painted('A', [], [], view, size, () => 0), null);
  assert.equal(start([at(0, 0)]).painted('A', [at(0, 5000)], [], view, { width: 0, height: 0 }, () => 0), null);
});
