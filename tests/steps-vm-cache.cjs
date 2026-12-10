const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runBundle } = require('./support-vm.cjs');
const sandbox = (value = 1) => ({ module: { exports: {} }, value });
const keys = ['VAM_TEST_VM_CACHE', 'VAM_TEST_BUILD_CACHE'];
const withCacheMode = (mode, work) => {
  const previous = keys.map(key => process.env[key]);
  try {
    for (const key of keys) process.env[key] = mode;
    return work();
  } finally {
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
  }
};

test('cached compilation reads identical output once but each load gets new globals, classes and module state', () => withCacheMode('1', () => {
  let reads = 0;
  const file = { get text() { reads++; return 'let count = 0; class Item {} globalThis.marker = value; module.exports = { next: () => ++count, Item, marker };'; } };
  const a = sandbox(2), b = sandbox(3);
  runBundle(file, a);
  runBundle(file, b);
  assert.equal(reads, 1);
  assert.equal(a.module.exports.next(), 1);
  assert.equal(a.module.exports.next(), 2);
  assert.equal(b.module.exports.next(), 1);
  assert.notEqual(a.module.exports.Item, b.module.exports.Item);
  assert.equal(a.module.exports.marker, 2);
  assert.equal(b.module.exports.marker, 3);
}));

test('new build output is compiled independently even if its source is similar', () => withCacheMode('1', () => {
  const a = sandbox(), b = sandbox();
  runBundle({ text: 'module.exports = 1;' }, a);
  runBundle({ text: 'module.exports = 2;' }, b);
  assert.equal(a.module.exports, 1);
  assert.equal(b.module.exports, 2);
}));

test('compiled cache is bounded and evicts old output objects', () => withCacheMode('1', () => {
  let reads = 0;
  const file = { get text() { reads++; return 'module.exports = 1;'; } };
  runBundle(file, sandbox());
  for (let i = 0; i < 16; i++) runBundle({ text: 'module.exports = 1;' }, sandbox());
  runBundle(file, sandbox());
  assert.equal(reads, 2);
}));

test('either cache opt-out recompiles and still creates fresh contexts', () => withCacheMode('1', () => {
  for (const key of keys) {
    process.env[key] = '0';
    try {
      let reads = 0;
      const file = { get text() { reads++; return 'module.exports = value;'; } };
      const a = sandbox(1), b = sandbox(2);
      runBundle(file, a);
      runBundle(file, b);
      assert.equal(reads, 2);
      assert.equal(a.module.exports, 1);
      assert.equal(b.module.exports, 2);
    } finally { process.env[key] = '1'; }
  }
}));
