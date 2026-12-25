// The description of the text blocks (experiences/visual-map/text-blocks.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { textBlocks } = load('experiences/visual-map/text-blocks.ts');

const TOPICS = { open: { id: 'open' }, folded: { id: 'folded', collapsed: true }, away: { id: 'away' } };
const block = (id, parent, extra) => ({ id, parent, text: id, x: 10, y: -2.5, ...extra });
const describe = texts =>
  textBlocks(texts, text => (text.parent ? TOPICS[text.parent] : null), id => id !== 'away');

test('a free block, one under a topic, and one with a set width', () => {
  const out = describe([block('free'), block('held', 'open', { width: 240 })]);
  assert.deepEqual(
    JSON.parse(JSON.stringify(out.map(({ source, ...rest }) => [source.id, rest]))),
    [
      ['free', { free: true, classes: 'vam-text-node is-free', left: '10px', top: '-2.5px', width: null }],
      ['held', { free: false, classes: 'vam-text-node has-width', left: '10px', top: '-2.5px', width: '240px' }]
    ]
  );
});

test('under a folded topic, a topic with no card or a topic that is gone, nothing is drawn', () => {
  assert.equal(describe([block('a', 'folded'), block('b', 'away'), block('c', 'gone')]).length, 0);
});
