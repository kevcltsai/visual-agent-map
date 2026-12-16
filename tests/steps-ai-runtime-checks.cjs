// The readiness and prewarm members of the AI runtimes and AiCalls.prewarm (ticket 05).
// Adapter checks use fakes; the last test runs the real AiRuntimeService with a fake process starter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { loadWithAiCalls } = require('./support-ai-calls.cjs');

const mod = loadWithAiCalls('core/ai-runtime-service.ts', {}, { window: { process: { env: {} }, setTimeout, clearTimeout } });
// Results come from the bundle's realm; compare them by value across realms.
const plain = value => JSON.parse(JSON.stringify(value));
const OPTIONS = { effort: 'low', schema: { type: 'object' }, webSearch: true };

/** Fake checks that record every call, in order, and answer from `answers`. */
function fakeChecks(answers = {}) {
  const calls = [];
  return {
    calls,
    refresh: async id => {
      calls.push(`refresh:${id}`);
      const answer = answers[id];
      if (answer instanceof Function) return answer();
      return answer ?? { status: 'ready', models: [] };
    },
    codexInstalled: () => { calls.push('installed'); return answers.installed ?? true; }
  };
}

// UX B8: a listed-elsewhere model is "model-unavailable", and the discovery's own error text is passed on, so the user can be told why.
test('claude readiness: ready only when the model is listed; missing is missing; a model not on the list is unavailable; a failed check is an error with its own text', async () => {
  const cases = [
    [{ status: 'ready', models: ['claude:sonnet'] }, { status: 'ready' }],
    [{ status: 'missing', models: [] }, { status: 'missing' }],
    [{ status: 'ready', models: ['claude:haiku'] }, { status: 'model-unavailable' }],
    [{ status: 'error', models: [] }, { status: 'error' }],
    [{ status: 'error', models: [], error: 'not logged in' }, { status: 'error', error: 'not logged in' }],
    [{ status: 'loading', models: [] }, { status: 'error' }],
    [{ status: 'idle', models: [] }, { status: 'error' }]
  ];
  for (const [state, expected] of cases) {
    const checks = fakeChecks({ claude: state });
    const result = await mod.claudeCodeAiRuntime(() => ({}), checks).readiness('claude:sonnet');
    assert.deepEqual(plain(result), expected, JSON.stringify(state));
    assert.equal('error' in result, 'error' in expected);
    assert.deepEqual(checks.calls, ['refresh:claude'], 'one refresh, no installed check');
  }
});

test('claude readiness: a refresh that rejects rejects the same error', async () => {
  const boom = mod.makeError('x');
  const checks = fakeChecks({ claude: () => Promise.reject(boom) });
  await assert.rejects(mod.claudeCodeAiRuntime(() => ({}), checks).readiness('claude:sonnet'), error => error === boom);
});

test('codex readiness: not installed is missing and never refreshes', async () => {
  const checks = fakeChecks({ installed: false });
  assert.deepEqual(plain(await mod.codexAppServerAiRuntime(() => ({}), checks).readiness('gpt-test')), { status: 'missing' });
  assert.deepEqual(checks.calls, ['installed']);
});

test('codex readiness: installed is checked before the refresh, and each state maps to its status', async () => {
  const cases = [
    [{ status: 'ready', models: ['gpt-test'] }, { status: 'ready' }],
    [{ status: 'missing', models: [] }, { status: 'missing' }],
    [{ status: 'ready', models: ['other'] }, { status: 'model-unavailable' }],
    [{ status: 'error', models: [] }, { status: 'model-unavailable' }],
    [{ status: 'loading', models: [] }, { status: 'model-unavailable' }],
    [{ status: 'idle', models: [] }, { status: 'model-unavailable' }]
  ];
  for (const [state, expected] of cases) {
    const checks = fakeChecks({ codex: state });
    assert.deepEqual(plain(await mod.codexAppServerAiRuntime(() => ({}), checks).readiness('gpt-test')), expected, JSON.stringify(state));
    assert.deepEqual(checks.calls, ['installed', 'refresh:codex']);
  }
});

test('codex readiness: a refresh that throws becomes an error with its text (Error, string; a foreign-realm Error reads as a string)', async () => {
  const run = async thrown => plain(await mod.codexAppServerAiRuntime(() => ({}), fakeChecks({ codex: () => Promise.reject(thrown) })).readiness('gpt-test'));
  assert.deepEqual(await run(mod.makeError('boom')), { status: 'error', error: 'boom' });
  assert.deepEqual(await run('boom2'), { status: 'error', error: 'boom2' });
  // The bundle runs in its own realm, so an Error made here fails `instanceof Error` and goes through String().
  assert.deepEqual(await run(new Error('boom')), { status: 'error', error: 'Error: boom' });
});

test('codex readiness: a throwing installed check is not caught', async () => {
  const boom = mod.makeError('no diagnostic');
  const checks = { refresh: async () => ({ status: 'ready', models: [] }), codexInstalled: () => { throw boom; } };
  await assert.rejects(mod.codexAppServerAiRuntime(() => ({}), checks).readiness('gpt-test'), error => error === boom);
});

test('readiness without checks rejects when called; run does not need them', async () => {
  for (const runtime of [mod.claudeCodeAiRuntime(() => ({ runTask: async () => 'ok' })), mod.codexAppServerAiRuntime(() => ({ runTask: async () => 'ok' }))]) {
    await assert.rejects(runtime.readiness('claude:sonnet'), /checks option/);
    assert.equal(await runtime.run({ prompt: 'p', model: 'claude:sonnet', effort: 'low', controls: {}, localCodex: false }), 'ok');
  }
});

test('adapter prewarm: claude passes the bare model, effort, schema and web search; codex does nothing and never reads get', () => {
  const seen = []; let gets = 0;
  const claude = mod.claudeCodeAiRuntime(() => { gets += 1; return { runTask: async () => '', prewarm: (...args) => { seen.push(args); return true; } }; });
  claude.prewarm('claude:sonnet', OPTIONS);
  assert.deepEqual(seen, [['sonnet', 'low', OPTIONS.schema, true, undefined]]);
  assert.equal(gets, 1);
  claude.prewarm('claude:sonnet', { ...OPTIONS, ownSystemPrompt: true });
  assert.equal(seen[1][4], true, 'the system prompt choice reaches the command');
  let codexGets = 0;
  const codex = mod.codexAppServerAiRuntime(() => { codexGets += 1; return { runTask: async () => '' }; });
  assert.doesNotThrow(() => codex.prewarm('gpt-test', OPTIONS));
  assert.equal(codexGets, 0);
});

test('AiCalls.prewarm: a capable runtime is pre-started, any other drops the waiting process', () => {
  for (const [prewarm, started, released] of [[true, 1, 0], [false, 0, 1]]) {
    const counts = { prewarm: 0, release: 0 }; const args = [];
    const runtime = { capabilities: { id: 'claude', imageGeneration: false, webSearch: true, prewarm }, run: async () => '', readiness: async () => ({ status: 'ready' }), prewarm: (...a) => { counts.prewarm += 1; args.push(a); } };
    const logged = [];
    const calls = new mod.AiCalls({ runtimeFor: () => runtime, exchanges: () => { logged.push('read'); return null; }, releaseWarm: () => { counts.release += 1; } });
    calls.prewarm('claude:sonnet', OPTIONS);
    assert.deepEqual([counts.prewarm, counts.release], [started, released]);
    if (started) assert.deepEqual(args, [['claude:sonnet', OPTIONS]]);
    assert.equal(calls.activeTasks.size, 0);
    assert.deepEqual(logged, [], 'no exchange log event');
  }
});

test('AiCalls.prewarm: no releaseWarm option is fine; a runtimeFor that throws throws', () => {
  const runtime = { capabilities: { id: 'codex', imageGeneration: true, webSearch: true, prewarm: false }, run: async () => '', readiness: async () => ({ status: 'ready' }), prewarm() { assert.fail('must not pre-start'); } };
  assert.doesNotThrow(() => new mod.AiCalls({ runtimeFor: () => runtime, exchanges: () => null }).prewarm('gpt-test', OPTIONS));
  const boom = mod.makeError('no runtime');
  assert.throws(() => new mod.AiCalls({ runtimeFor: () => { throw boom; }, exchanges: () => null }).prewarm('x', OPTIONS), error => error === boom);
});

test('full entry: AiCalls.prewarm over the real AiRuntimeService pre-starts Claude, releases for Codex, and refuses after dispose', async () => {
  const children = [];
  const spawn = (_exe, args) => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.signals = []; child.args = args;
    child.stdin = { on() {}, write(_text, done) { done?.(); return true; }, end(_text, done) { done?.(); } };
    child.kill = signal => { child.signals.push(signal); process.nextTick(() => child.emit('close', null, signal)); return true; };
    children.push(child); return child;
  };
  const clock = { setTimeout: () => 1, clearTimeout: () => {} };
  const checks = fakeChecks({ claude: { status: 'ready', models: ['claude:sonnet'] } });
  const service = new mod.AiRuntimeService({
    codexPath: () => 'codex', claudePath: () => '/bin/claude', clientVersion: () => '1', onLog: () => {},
    warmClock: clock, claudeSpawn: spawn, probe: { firstExisting: () => null, listDirectory: () => [], available: () => true },
    pluginDirectory: () => '/plugin', checks
  });
  const calls = new mod.AiCalls({ runtimeFor: model => service.runtimeFor(model), exchanges: () => null, releaseWarm: () => service.releaseWarm() });

  calls.prewarm('claude:sonnet', OPTIONS);
  assert.equal(service.hasWarm(), true);
  assert.equal(children.length, 1);
  assert.ok(children[0].args.includes('sonnet'), 'spawned with the bare model');
  assert.ok(!children[0].args.includes('claude:sonnet'));

  calls.prewarm('gpt-test', OPTIONS);
  assert.equal(service.hasWarm(), false);
  assert.equal(children[0].signals[0], 'SIGTERM', 'the waiting process was killed');

  assert.deepEqual(plain(await service.runtimeFor('claude:sonnet').readiness('claude:sonnet')), { status: 'ready' });
  assert.deepEqual(checks.calls, ['refresh:claude'], 'readiness read options.checks');

  service.dispose();
  calls.prewarm('claude:sonnet', OPTIONS);
  assert.equal(service.hasWarm(), false);
  assert.equal(children.length, 1, 'no new process after dispose');
});

test('map chat: the turn takes the process that was pre-started while typing; another model starts its own', async () => {
  const chat = loadWithAiCalls('core/map-chat-service.ts', {}, { window: { process: { env: {} }, setTimeout, clearTimeout } });
  const { buildMapChatContext } = loadWithAiCalls('core/map-chat-context.ts');
  const { CASES } = require('./tools/map-chat-eval/cases.cjs');
  for (const [typed, sent, expected] of [['claude:opus', 'claude:opus', 1], ['claude:haiku', 'claude:opus', 2]]) {
    const children = [];
    const spawn = (_exe, args) => {
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      child.args = args; child.writes = [];
      child.stdin = {
        on() {}, end(text, done) { if (text !== undefined) this.write(text); done?.(); },
        write(text, done) {
          child.writes.push(text); done?.();
          const result = { type: 'result', subtype: 'success', is_error: false, structured_output: { reply: 'ok', actions: [], changeRequested: false, remaining: '', upgrades: [] } };
          process.nextTick(() => { child.stdout.emit('data', Buffer.from(JSON.stringify(result) + '\n')); child.emit('close', 0); });
          return true;
        }
      };
      child.kill = () => true;
      children.push(child); return child;
    };
    const service = new mod.AiRuntimeService({
      codexPath: () => 'codex', claudePath: () => '/bin/claude', clientVersion: () => '1', onLog: () => {},
      warmClock: { setTimeout: () => 1, clearTimeout: () => {} }, claudeSpawn: spawn,
      probe: { firstExisting: () => null, listDirectory: () => [], available: () => true }, pluginDirectory: () => '/plugin', checks: fakeChecks()
    });
    const calls = new chat.AiCalls({ runtimeFor: model => service.runtimeFor(model), exchanges: () => null, releaseWarm: () => service.releaseWarm() });
    chat.prewarmMapChat(calls, typed, 'auto');
    assert.equal(children.length, 1);
    assert.deepEqual(children[0].writes, [], 'typing sends nothing to the model');
    const { message, language, ...input } = CASES[0].input;
    const result = await new chat.MapChatService(chat.providerMapChatRunner(calls)).chat(
      { message, language, context: buildMapChatContext(input), model: sent, reasoning: 'auto' }, new AbortController().signal, () => {}, () => {}, () => {});
    assert.equal(result.reply, 'ok');
    assert.equal(children.length, expected);
    assert.equal(children.at(-1).writes.length, 1);
    service.dispose();
  }
});
