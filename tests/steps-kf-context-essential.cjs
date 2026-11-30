// KF-T3 (KF15): root and path titles are essential context. Optional ancestor summaries are cut first; when the essential alone
// cannot fit, the request is rejected with a typed error before any provider call; nothing essential is cut silently.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const builder = load('ai/context-builder.ts');

const path = '- Root R\n- Branch B';
const summaries = `- Root R\n  Summary: ${'r'.repeat(4000)}\n- Branch B\n  Summary: ${'b'.repeat(4000)}`;
const base = { title: 'Leaf', summary: 'S', rules: '', detail: '', task: 'Do X', ancestors: summaries, ancestorPath: path, mode: 'task' };

test('KF15: a fitting request is unchanged', () => {
  const r = builder.buildPreparedTaskContext(base, 'm', 1_000_000);
  assert.equal(r.context.ancestors, summaries);
});

test('KF15: over budget, the summaries go and the root and path titles stay', () => {
  const r = builder.buildPreparedTaskContext(base, 'm', 1_000);
  assert.ok(r.context.ancestors.includes('Root R') && r.context.ancestors.includes('Branch B'), r.context.ancestors);
  assert.ok(!r.context.ancestors.includes('rrrr'), 'summaries cut');
  assert.equal(r.context.ancestors, path);
});

test('KF15: other optional parts are cut before the path is touched', () => {
  const r = builder.buildPreparedTaskContext({ ...base, sourceContext: 's'.repeat(8000) }, 'm', 100);
  assert.equal(r.context.ancestors, path);
  assert.ok(r.context.sourceContext.length < 8000);
});

test('KF15: essential context that cannot fit is a typed rejection, not a silent cut', () => {
  const long = Array.from({ length: 40 }, (_, i) => `- Title ${i} ${'t'.repeat(40)}`).join('\n');
  assert.throws(
    () => builder.buildPreparedTaskContext({ ...base, ancestors: long, ancestorPath: long }, 'm', 200),
    error => error instanceof builder.EssentialContextOverBudgetError && error.name === 'EssentialContextOverBudgetError'
  );
});

test('KF15: a request with no path behaves as before (cut, never rejected)', () => {
  const { ancestorPath, ...plain } = base;
  const r = builder.buildPreparedTaskContext(plain, 'm', 50);
  assert.ok(r.context.ancestors.length < summaries.length);
  assert.doesNotThrow(() => builder.buildPreparedTaskContext({ ...plain, task: 'x'.repeat(4000) }, 'm', 50));
  // The task alone is over budget even without the path: the old behaviour stands.
  assert.doesNotThrow(() => builder.buildPreparedTaskContext({ ...base, task: 'x'.repeat(4000) }, 'm', 50));
});
