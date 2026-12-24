// The description of the relation lines (experiences/visual-map/link-lines.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { anchorLines, linkLook, relationLines } = load('experiences/visual-map/link-lines.ts');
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

const PICTURE = { id: 'pic', x: 1000, y: 0, w: 400, h: 200 };
const link = extra => ({ topicId: 'b', x: 0.25, y: 0.5, fromAnchor: true, kind: 'supports', ring: false, ...extra });
const fromPicture = (links, { ringed = [], boxes = BOXES } = {}) => plain(anchorLines([{ ...PICTURE, links }], new Set(ringed), id => boxes[id]));

test('the line from a point of a picture starts at the point as the picture stands; its tip is on the end it leads to', () => {
  const point = { x: 1100, y: 100 };
  const [out] = fromPicture([link()]);
  assert.deepEqual([out.imageId, out.kind, out.head, out.quiet, out.point, out.image], ['pic', 'supports', 'plain', false, point, undefined]);
  assert.equal(out.d, geometry.pointToBoxPathData(point, BOXES.b, true));
  assert.deepEqual(out.at, plain(geometry.pointToBoxLabelPoint(point, BOXES.b, true)));
  assert.equal(fromPicture([link({ fromAnchor: false })])[0].d, geometry.pointToBoxPathData(point, BOXES.b, false));
});

test('a picture with a ring has straight lines, but one to a card that lies on the picture stays a curve', () => {
  const [out] = fromPicture([link()], { ringed: ['pic'] });
  assert.deepEqual(out.image, { x: 1000, y: 0, w: 400, h: 200 });
  assert.equal(out.d, geometry.pointToBoxStraightPathData(out.point, BOXES.b, 'left', true));
  const boxes = { b: { x: 1150, y: 80, width: 100, height: 40 } };
  assert.equal(fromPicture([link()], { ringed: ['pic'], boxes })[0].d, geometry.pointToBoxPathData(out.point, boxes.b, true));
});

test('the name is not shown on the plain line of a ring and on a link without a kind', () => {
  const quiet = extra => fromPicture([link(extra)])[0].quiet;
  assert.deepEqual([quiet({ kind: 'related', ring: true }), quiet({ kind: 'related' }), quiet({ ring: true }), quiet({ kind: undefined })], [true, false, false, true]);
  assert.deepEqual(fromPicture([link({ kind: undefined })])[0].classes, ['vam-relation', 'vam-relation-related']);
});

test('no line to a card that is not drawn, nor from a point without a place', () => {
  assert.deepEqual(fromPicture([link({ topicId: 'gone' }), link({ x: NaN }), link({ topicId: 'a' })]).map(line => line.link.topicId), ['a']);
});
