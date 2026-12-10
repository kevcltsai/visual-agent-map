const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./support.cjs');
const { applyStagedDelta } = load('experiences/visual-map/session/staged-edit.ts');

const card = (id, extra = {}) => ({ id, parentId: null, x: 0, y: 0, ...extra });
const map = (nodes, extra = {}) => ({ nodes, viewport: { x: 0, y: 0 }, ...extra });

test('staged edit merges reply changes while preserving unrelated concurrent changes', () => {
  const base = map([card('a', { label: 'old' }), card('b')]);
  const target = map([card('a', { label: 'old', x: 50, color: 'blue' }), card('b'), card('other')], { viewport: { x: 90, y: 0 } });
  const final = map([card('a', { label: 'new', x: 10 }), card('b'), card('c', { parentId: 'a' })], { viewport: { x: 10, y: 0 } });
  applyStagedDelta(target, base, final);
  assert.deepEqual(plain(target), map([card('a', { label: 'new', x: 50, color: 'blue' }), card('b'), card('other'), card('c', { parentId: 'a' })], { viewport: { x: 90, y: 0 } }));
  assert.notEqual(target.nodes[3], final.nodes[2]);
});

test('staged edit refuses a conflicting content update', () => {
  const base = map([card('a', { label: 'old' })]);
  const target = map([card('a', { label: 'other' })]);
  const final = map([card('a', { label: 'new' })]);
  assert.throws(() => applyStagedDelta(target, base, final), /changed-target/);
  assert.equal(target.nodes[0].label, 'other');
});

test('staged edit refuses a new card with a missing parent', () => {
  assert.throws(() => applyStagedDelta(map([]), map([]), map([card('a', { parentId: 'missing' })])), /changed-target/);
});

test('staged edit does not restore a concurrently deleted card when only its layout changed', () => {
  const target = map([]);
  applyStagedDelta(target, map([card('a')]), map([card('a', { x: 20 })]));
  assert.deepEqual(target.nodes, []);
  assert.throws(() => applyStagedDelta(target, map([card('a')]), map([card('a', { label: 'new' })])), /changed-target/);
});

test('staged edit applies map field changes but rejects conflicting fields', () => {
  const base = map([], { title: 'old', color: 'blue' });
  const final = map([], { title: 'new' });
  const target = map([], { title: 'old', color: 'blue', other: true });
  applyStagedDelta(target, base, final);
  assert.deepEqual(target, map([], { title: 'new', other: true }));
  assert.throws(() => applyStagedDelta(map([], { title: 'other', color: 'blue' }), base, final), /changed-target/);
});
