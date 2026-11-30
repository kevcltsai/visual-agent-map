// KF-T4: self-tests of the Knowledge Flow test helpers (fault injection, request capture, no-web assertion), plus the
// KF15 end-to-end guarantee that an essential-context rejection makes zero provider calls through AiTaskService.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { failNth, pathMatches, faultingStoreAdapter } = require('./support-faults.cjs');
const { captureRequests, assertNoWeb } = require('./support-ai-calls.cjs');
const { nodeFsAdapter } = require('./support-fs-adapter.cjs');
const { load } = require('./support-replay.cjs');

test('failNth: fires at the Nth call, passes the others through, restores', async () => {
  const written = [];
  const vault = { create: async (p, text) => { written.push(p); return p; } };
  const original = vault.create;
  const fault = failNth(vault, 'create', { at: 3, error: new Error('disk full') });
  await vault.create('a'); await vault.create('b');
  await assert.rejects(() => vault.create('c'), /disk full/);
  assert.equal(fault.fired, true);
  await vault.create('d');
  assert.deepEqual(written, ['a', 'b', 'd']);
  fault.restore();
  assert.equal(vault.create, original);
  await vault.create('e');
  assert.equal(written.at(-1), 'e');
});

test('failNth: counts only calls the path predicate matches (Nth matching, not Nth overall)', async () => {
  const vault = { process: async () => 'ok' };
  const fault = failNth(vault, 'process', { at: 2, when: pathMatches('Map.md') });
  await vault.process({ path: 'x/a.md' }); await vault.process({ path: 'x/Map.md' }); await vault.process('x/b.md');
  assert.equal(fault.fired, false);
  await assert.rejects(() => vault.process({ path: 'y/Map.md' }), /injected fault/);
  assert.equal(fault.matched, 2);
});

test('failNth: restore removes a prototype-inherited method override', async () => {
  class Repo { async createNote() { return 1; } }
  const repo = new Repo();
  const fault = failNth(repo, 'createNote');
  await assert.rejects(() => repo.createNote());
  fault.restore();
  assert.equal(Object.prototype.hasOwnProperty.call(repo, 'createNote'), false);
  assert.equal(await repo.createNote(), 1);
});

test('faultingStoreAdapter: a write fails at the Nth matching path; the original adapter is untouched', async () => {
  const writes = [];
  const base = { ...nodeFsAdapter, write: async (p, d) => { writes.push(p); } };
  const f = faultingStoreAdapter(base, { at: 1, pathPart: 'kf-operations.json', error: new Error('EIO') });
  await f.adapter.write('plugin/other.json', '1');
  await assert.rejects(() => f.adapter.write('plugin/kf-operations.json', '{}'), /EIO/);
  await base.write('plugin/kf-operations.json', '{}');
  assert.deepEqual(writes, ['plugin/other.json', 'plugin/kf-operations.json']);
  assert.equal(f.fired, true);
});

test('captureRequests: returns the rendered prompt text and the dispatched controls', async () => {
  const cap = captureRequests(() => 'reply');
  assert.equal(await cap.runtime.runTask('PROMPT TEXT', 'm', 'low', undefined, { textOnly: true }), 'reply');
  assert.deepEqual(cap.prompts(), ['PROMPT TEXT']);
  assert.equal(cap.calls[0].controls.textOnly, true);
});

test('assertNoWeb: fails on a request with web access or a web tool, passes on a text-only one', () => {
  const clean = { controls: { webSearch: false, webSearchOnly: false, textOnly: true, optionalWebSearch: false, searchBudget: 0 } };
  assertNoWeb(clean);
  assertNoWeb([clean, clean]);
  assert.throws(() => assertNoWeb({ controls: { ...clean.controls, webSearch: true, textOnly: false, searchBudget: 8 } }), /webSearch/);
  assert.throws(() => assertNoWeb({ controls: { ...clean.controls, allowedTools: ['Read', 'WebSearch'] } }), /web tool/);
  assert.throws(() => assertNoWeb({ controls: { ...clean.controls, textOnly: undefined } }), /textOnly/);
  assert.throws(() => assertNoWeb([]), /no dispatched request/);
});

test('KF15: essential context over budget makes zero provider calls through AiTaskService', async () => {
  const { translate } = load('i18n.ts');
  const { AiTaskService } = load('core/ai-task-service.ts');
  const cap = captureRequests(() => JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] }));
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low',
    exchangeLoggingEnabled: () => false, exchanges: () => null,
    codexRuntime: () => cap.runtime, claudeRuntime: () => cap.runtime
  });
  const titles = Array.from({ length: 3000 }, (_, i) => `- Title ${i} ${'t'.repeat(60)}`).join('\n');
  const context = { title: 'Topic', summary: '', rules: '', detail: '', task: 'Do it', ancestors: titles, ancestorPath: titles, sourceContext: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' };
  await assert.rejects(() => service.askModel(context, 'gpt-6-luna', 'low'), error => error.message === translate('en', 'ui.essential_context_exceeds_budget'));
  assert.equal(cap.calls.length, 0, 'no provider call');
});
