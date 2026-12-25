// The description of a reference card (experiences/visual-map/ref-cards.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { refCardLook, refPlace } = load('experiences/visual-map/ref-cards.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const parts = look => look.parts.map(part => [part.cls, part.text]);

test('a reference names its source and title', () => {
  const look = refCardLook({ state: 'ready', split: false, source: 'From', title: 'Card' });
  assert.equal(look.classes, 'vam-knowledge-ref');
  assert.deepEqual(plain(parts(look)), [['vam-knowledge-ref-source', 'From'], ['vam-knowledge-ref-title', 'Card']]);
});

test('a split-off branch adds its summary line, written in its own direction', () => {
  const look = refCardLook({ state: 'ready', split: true, source: 'Map', title: 'Branch', line: 'What it says' });
  assert.equal(look.classes, 'vam-knowledge-ref is-split');
  assert.deepEqual(plain(look.parts[2]), { cls: 'vam-knowledge-ref-line', text: 'What it says', auto: true });
});

test('being read and unavailable; without a source there is no line for it', () => {
  assert.equal(refCardLook({ state: 'reading', split: true, source: '', title: '…' }).classes, 'vam-knowledge-ref is-split is-reading');
  const gone = refCardLook({ state: 'unavailable', split: false, source: null, title: 'Gone' });
  assert.equal(gone.classes, 'vam-knowledge-ref is-unavailable');
  assert.deepEqual(plain(parts(gone)), [['vam-knowledge-ref-title', 'Gone']]);
});

test('it stands at its offset from the card above', () => {
  assert.deepEqual(plain(refPlace({ x: 10, y: -5 }, 2.5, 100)), { left: '12.5px', top: '95px' });
});
