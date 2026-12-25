// The description of a card's look (experiences/visual-map/card-face.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { styleData, CLIP_PARTS } = load('experiences/visual-map/card-face.ts');

const plain = value => JSON.parse(JSON.stringify(value));

test('only the listed styles become attributes; small wins over large', () => {
  assert.deepEqual(plain(styleData([])), {});
  assert.deepEqual(plain(styleData(['bold', 'border-thick', 'text-large', '<b>'])), {
    topicStyleBold: 'true',
    topicStyleBorder: 'thick',
    topicStyleSize: 'large'
  });
  assert.equal(styleData(['text-large', 'text-small']).topicStyleSize, 'small');
});

test('a clipped card gets the fade and then the ellipsis', () => {
  assert.deepEqual(plain(CLIP_PARTS), [{ cls: 'vam-card-fade' }, { cls: 'vam-card-more', text: '…' }]);
});
