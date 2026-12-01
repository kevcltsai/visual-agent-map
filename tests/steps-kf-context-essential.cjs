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
  assert.ok(!r.context.ancestors.includes('r'.repeat(4000)), 'summaries trimmed to the leftover budget');
  assert.ok(r.context.ancestors.length < summaries.length);
  assert.ok(r.metrics.estimatedInputTokens <= 1_000, 'fits');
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

test('KF15: over by a few tokens keeps every title and most summaries (nearest ancestor first to go)', () => {
  const sum = (c) => `${c.repeat(400)}`;
  const anc = `- Root R\n  Summary: ${sum('r')}\n- Branch B\n  Summary: ${sum('b')}`;
  const input = { ...base, ancestors: anc, ancestorPath: path };
  const full = builder.buildPreparedTaskContext(input, 'm', 1_000_000);
  const need = full.metrics.estimatedInputTokens;
  const r = builder.buildPreparedTaskContext(input, 'm', need - 20);
  assert.ok(r.context.ancestors.includes('Root R') && r.context.ancestors.includes('Branch B'));
  assert.ok(r.context.ancestors.includes('rrrr'.repeat(50)), 'root summary kept');
  assert.ok(r.context.ancestors.length > path.length + 400, 'most summaries kept');
  assert.ok(!r.context.ancestors.endsWith('b'.repeat(400)), 'nearest summary trimmed');
  assert.ok(r.metrics.estimatedInputTokens <= need - 20, 'fits');
});

test('KF15: AI 規則 lines are stripped from the path as well', () => {
  const r = builder.buildPreparedTaskContext({ ...base, ancestors: `- Root R\n- Branch B${'z'.repeat(9000)}`, ancestorPath: `AI 規則：x\n${path}` }, 'm', 50);
  assert.ok(!r.context.ancestors.includes('AI 規則'), r.context.ancestors.slice(0, 80));
});

test('CJK parts are counted one token per character and cut to fit the budget', () => {
  const cjk = '研'.repeat(8000);
  const r = builder.buildPreparedTaskContext({ ...base, sourceContext: cjk }, 'm', 1_000);
  assert.equal(r.context.ancestors, path);
  assert.ok(r.metrics.estimatedInputTokens <= 1_000, `fits: ${r.metrics.estimatedInputTokens}`);
  assert.ok(r.context.sourceContext.length > 900 && r.context.sourceContext.length < 1_000, 'about one CJK character per token kept');
  const anc = `- Root R\n  摘要：${'根'.repeat(400)}\n- Branch B\n  摘要：${'枝'.repeat(400)}`;
  const input = { ...base, ancestors: anc, ancestorPath: path };
  const need = builder.buildPreparedTaskContext(input, 'm', 1_000_000).metrics.estimatedInputTokens;
  assert.ok(need > 800, 'CJK summaries count about one token per character');
  const cut = builder.buildPreparedTaskContext(input, 'm', need - 100);
  assert.ok(cut.context.ancestors.includes('根'.repeat(400)), 'root summary kept');
  assert.ok(!cut.context.ancestors.includes('枝'.repeat(400)), 'nearest summary trimmed');
  assert.ok(cut.metrics.estimatedInputTokens <= need - 100, 'fits');
});
