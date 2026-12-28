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
      ['free', { free: true, classes: 'vam-text-node is-free', left: '10px', top: '-2.5px', width: null, grow: 8.4 }],
      ['held', { free: false, classes: 'vam-text-node has-width', left: '10px', top: '-2.5px', width: '240px', grow: 6.6 }]
    ]
  );
});

test('under a folded topic, a topic with no card or a topic that is gone, nothing is drawn', () => {
  assert.equal(describe([block('a', 'folded'), block('b', 'away'), block('c', 'gone')]).length, 0);
});

test('zoomed out, the words on frames, brackets and text blocks grow like the card titles; as far as they have room, and none is cut', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  const far = css.split('\n').filter(line => line.startsWith('.vam-view .vam-viewport.is-zoom-overview'));
  for (const name of ['.vam-boundary-label', '.vam-summary-text', '.vam-text-node-body'])
    assert.ok(far.some(line => line.includes(name) && /font-size: calc\([^;]*var\(--vam-far\)\)/.test(line)), name);
  assert.ok(!far.some(line => /vam-(?:boundary-label|summary-text|text-node-body)/.test(line) && /line-clamp|overflow: hidden/.test(line)));
  const grow = text => describe([block('a', null, { text, width: 144 })])[0].grow;
  // Room for ten full-width letters: five may double, ten and more stay as they are, and so does a text of many lines.
  assert.deepEqual([grow('一二三四五'), grow('一二三四五六七八九十'), grow('一二三四五六七八九十一'), grow('one\ntwo\nthree')], [2, 1, 1, 1]);
  // A bracket's words may take more lines, inside the height of the cards it goes around.
  const { roomToGrow } = load('experiences/visual-map/text-blocks.ts');
  assert.deepEqual([roomToGrow('三個月租金以內才簽', 200, 300), roomToGrow('三個月租金以內才簽', 200, 80), roomToGrow('三個月租金以內才簽', 200)], [2.2, 2, 1.6]);
});
