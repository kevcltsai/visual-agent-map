// The numbers of a cover box (experiences/visual-map/cover-layout.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { coverBoxWidth, coverPlacing } = load('experiences/visual-map/cover-layout.ts');

const plain = value => JSON.parse(JSON.stringify(value));

test('the box: full width says nothing, a smaller one is centred, beside the text the width is always set', () => {
  assert.deepEqual(plain(coverBoxWidth(1, false)), { resized: false, width: null });
  assert.deepEqual(plain(coverBoxWidth(0.5, false)), { resized: true, width: '50%' });
  assert.deepEqual(plain(coverBoxWidth(0.5, true)), { resized: false, width: '50%' });
});

test('a whole picture only shapes the box; a mask places the window and the picture', () => {
  const whole = coverPlacing(2, null);
  assert.deepEqual(plain([Object.keys(whole.frameStyle), whole.windowStyle, whole.imgStyle]), [['aspect-ratio'], {}, {}]);
  const masked = coverPlacing(2, { x: 0.2, y: 0.3, w: 0.4, h: 0.4 });
  assert.deepEqual(plain(Object.keys(masked.windowStyle)), ['left', 'width', 'aspect-ratio']);
  assert.deepEqual(plain(Object.entries(masked.imgStyle)), [['width', '250%'], ['height', '250%'], ['left', '-50%'], ['top', '-74.99999999999999%']]);
  assert.equal(coverPlacing(0, null), null);
});
