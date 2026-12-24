// The description of the relation lines (experiences/visual-map/link-lines.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { linkLook, relationLines } = load('experiences/visual-map/link-lines.ts');
const geometry = load('experiences/visual-map/relation-geometry.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const BOXES = { a: { x: 0, y: 0, width: 280, height: 100 }, b: { x: 600, y: 300, width: 280, height: 120 } };
const describe = (relations, direction = 'right') => plain(relationLines(relations, direction, id => BOXES[id]));

test('a relation is a line from one card to the other, with its name in the middle', () => {
  const relation = { kind: 'supports', from: 'a', to: 'b' };
  assert.deepEqual(describe([relation]), [{
    classes: ['vam-relation', 'vam-relation-supports'], head: 'plain', double: false, relation, kind: 'supports', from: 'a', to: 'b',
    d: geometry.relationPathData(BOXES.a, BOXES.b, 'sides'), at: plain(geometry.relationLabelPoint(BOXES.a, BOXES.b, 'sides'))
  }]);
});

test('"derives from" is drawn from the basis to the conclusion, the other kinds as stored', () => {
  const [derives, related] = describe([{ kind: 'derives_from', from: 'a', to: 'b' }, { kind: 'related', from: 'a', to: 'b' }]);
  assert.deepEqual([derives.from, derives.to, derives.relation.from], ['b', 'a', 'a']);
  assert.equal(derives.d, geometry.relationPathData(BOXES.b, BOXES.a, 'sides'));
  assert.deepEqual([related.from, related.to], ['a', 'b']);
});

test('each kind has its tip; only "derives from" is a double line', () => {
  const looks = ['supports', 'contradicts', 'verifies', 'derives_from', 'related', 'prerequisite'].map(kind => [kind, linkLook(kind).head, linkLook(kind).double]);
  assert.deepEqual(looks, [
    ['supports', 'plain', false], ['contradicts', 'barred', false], ['verifies', 'plain', false],
    ['derives_from', 'plain', true], ['related', null, false], ['prerequisite', 'plain', false]
  ]);
});

test('no line to a card that is not drawn; the others keep the order of the file', () => {
  const lines = describe([{ kind: 'related', from: 'a', to: 'gone' }, { kind: 'verifies', from: 'b', to: 'a' }, { kind: 'supports', from: 'a', to: 'b' }]);
  assert.deepEqual(lines.map(line => line.kind), ['verifies', 'supports']);
});

test('the direction of the map decides which sides a line joins', () => {
  assert.equal(describe([{ kind: 'related', from: 'a', to: 'b' }], 'down')[0].d, geometry.relationPathData(BOXES.a, BOXES.b, 'ends'));
  assert.notEqual(describe([{ kind: 'related', from: 'a', to: 'b' }], 'down')[0].d, describe([{ kind: 'related', from: 'a', to: 'b' }])[0].d);
});
