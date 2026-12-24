// How often the steps of AI runs redraw a map (paint-pace.ts, research-paint.ts): a small map at every step, a big one with pauses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const { PaintPace } = load('experiences/visual-map/paint-pace.ts');

test('a map that is quick to draw is never paced', () => {
  const pace = new PaintPace();
  assert.equal(pace.wait(0), 0, 'nothing was drawn yet');
  pace.drew(1000, 1099);
  assert.equal(pace.wait(1099), 0);
});

test('after a slow redraw the run gets four times its length before the next', () => {
  const pace = new PaintPace();
  pace.drew(1000, 3000);
  assert.equal(pace.wait(3000), 8000);
  assert.equal(pace.wait(10000), 1000);
  assert.equal(pace.wait(11000), 0);
  assert.equal(pace.wait(60000), 0, 'long ago: a step shows at once');
});
