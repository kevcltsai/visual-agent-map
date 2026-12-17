// Characterization of how the plugin reads the AI runtime for readiness, the first-use notice, the Claude pre-start, the
// reasoning-effort menu and "Fix connection" (C3 ticket 05). Written against the code before the move: every exit of
// aiReadyForModel and every observable of its neighbours is pinned, so moving them behind AiRuntime changes nothing.
// Synthetic: no process, no AI, no vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { makeNotice } = require('./support-dom.cjs');

const notices = [];
const modals = [];
class Modal { constructor(app) { this.app = app; } open() { modals.push(this); } close() {} }
const { default: Plugin } = S.load('main.ts', { obsidian: { ...S.obsidian, Modal, Notice: makeNotice(notices) } });

// Errors the plugin makes itself belong to the loaded module's realm (the harness runs it in a vm context), so
// `instanceof Error` is true for those only. This one is taken from a real throw inside the plugin.
const PluginError = (() => { try { new Plugin().pluginDirectory.call({ app: { vault: { adapter: {} } } }); } catch (error) { return error.constructor; } throw new Error('no plugin error to borrow'); })();
const list = values => [...values];

const CLAUDE = 'claude:sonnet';
const CODEX = 'gpt-test';

// A plugin whose outside world is counted: discovery refreshes per provider, diagnostics, guides, log lines, saved data.
function fixture({ cliModel = CODEX, refresh = async provider => ({ provider, status: 'ready', models: [CLAUDE, CODEX] }), codexInstalled = true } = {}) {
  notices.length = 0; modals.length = 0;
  const plugin = new Plugin();
  const seen = { refresh: [], codexDiag: 0, codexGuide: 0, claudeGuide: 0, logs: [], saved: [] };
  plugin.app = { vault: {}, fileManager: {} };
  plugin.settings = { ...plugin.settings, cliModel };
  plugin.logs = { appendLog: (level, message) => seen.logs.push([level, message]) };
  plugin.codexDiagnostic = () => { seen.codexDiag++; return { installed: codexInstalled }; };
  plugin.refreshModelDiscovery = async provider => { seen.refresh.push(provider); return refresh(provider); };
  plugin.openCodexSetupGuide = () => { seen.codexGuide++; };
  plugin.openClaudeSetupGuide = () => { seen.claudeGuide++; };
  plugin.saveData = async data => { seen.saved.push(JSON.parse(JSON.stringify(data))); };
  return { plugin, seen };
}
const state = (status, models = []) => async provider => ({ provider, status, models });
const quiet = (seen, extra = {}) => assert.deepEqual({ notices: notices.length, logs: seen.logs.length, ...extra }, { notices: 0, logs: 0, ...extra });

// ---- A1: every exit of aiReadyForModel ----

test('C1 Claude missing opens the Claude guide and says no', async () => {
  const { plugin, seen } = fixture({ refresh: state('missing') });
  assert.equal(await plugin.aiReadyForModel(CLAUDE), false);
  assert.deepEqual([seen.claudeGuide, seen.codexGuide, notices.length, seen.logs.length, seen.refresh, seen.codexDiag], [1, 0, 0, 0, ['claude'], 0]);
});

test('C2 Claude ready with the model says yes with no UI', async () => {
  const { plugin, seen } = fixture();
  assert.equal(await plugin.aiReadyForModel(CLAUDE), true);
  assert.deepEqual([seen.claudeGuide, seen.codexGuide, notices.length, seen.logs.length, seen.refresh, seen.codexDiag], [0, 0, 0, 0, ['claude'], 0]);
});

// UX B8: a "no" is never silent any more: the Notice says why and where the AI connection settings are.
const WHERE = 'Settings → Visual Agent Map → AI connection shows its status.';
test('C3 Claude ready without the model says no with a Notice that names the model', async () => {
  const { plugin, seen } = fixture({ refresh: state('ready', ['claude:haiku']) });
  plugin.modelLabel = id => `label(${id})`;
  assert.equal(await plugin.aiReadyForModel(CLAUDE), false);
  assert.deepEqual(notices, [`label(${CLAUDE}) is not available in Claude Code right now. Pick another model, or check the connection. ${WHERE}`]);
  assert.deepEqual([seen.claudeGuide, seen.codexGuide, seen.logs.length, seen.refresh, seen.codexDiag], [0, 0, 0, ['claude'], 0]);
});

for (const status of ['error', 'loading', 'idle']) {
  test(`C4 Claude ${status} says no with a Notice that says it is not ready`, async () => {
    const { plugin, seen } = fixture({ refresh: state(status, [CLAUDE]) });
    assert.equal(await plugin.aiReadyForModel(CLAUDE), false);
    assert.deepEqual(notices, [`Claude Code is not ready. It may not be signed in, or it did not list its models. ${WHERE}`]);
    assert.deepEqual([seen.claudeGuide, seen.codexGuide, seen.logs.length, seen.refresh, seen.codexDiag], [0, 0, 0, ['claude'], 0]);
  });
}

test('UX B8 Claude discovery error: the Notice carries its own reason, the log keeps it, and "Fix connection…" rechecks that service', async () => {
  const { plugin, seen } = fixture({ refresh: async provider => ({ provider, status: 'error', models: [], error: 'Not logged in' }) });
  const repaired = []; plugin.repairConnection = model => repaired.push(model);
  const actionNotices = []; const Notice = class { constructor(message) { actionNotices.push(message); } hide() {} };
  const { default: P } = S.load('main.ts', { obsidian: { ...S.obsidian, Modal, Notice } }, { createFragment: build => { const el = require('./support-dom.cjs').element('fragment'); build(el); return el; } });
  const live = Object.assign(new P(), { app: plugin.app, settings: plugin.settings, logs: plugin.logs, refreshModelDiscovery: plugin.refreshModelDiscovery, codexDiagnostic: plugin.codexDiagnostic, repairConnection: plugin.repairConnection });
  assert.equal(await live.aiReadyForModel(CLAUDE), false);
  assert.equal(actionNotices.length, 1); const fragment = actionNotices[0];
  const dom = require('./support-dom.cjs');
  assert.match(dom.find(fragment, i => i.tag === 'span').text, /^Claude Code is not ready \(Not logged in\)\. It may not be running or signed in\. Settings → Visual Agent Map → AI connection/);
  const button = dom.find(fragment, i => i.tag === 'button'); assert.equal(button.text, 'Fix connection…');
  button.click(); assert.deepEqual(repaired, [CLAUDE]);
  assert.deepEqual(seen.logs, [['warn', 'Codex App Server is not ready yet: Not logged in']]);
});

test('C5 Claude discovery that rejects rejects with the same error; nothing is logged or opened', async () => {
  const boom = new Error('x');
  const { plugin, seen } = fixture({ refresh: async () => { throw boom; } });
  await assert.rejects(plugin.aiReadyForModel(CLAUDE), error => error === boom);
  assert.deepEqual([seen.claudeGuide, seen.codexGuide, notices.length, seen.logs.length, seen.refresh], [0, 0, 0, 0, ['claude']]);
});

test('X1 Codex not installed opens the Codex guide without refreshing', async () => {
  const { plugin, seen } = fixture({ codexInstalled: false });
  assert.equal(await plugin.aiReadyForModel(CODEX), false);
  assert.deepEqual([seen.codexGuide, seen.claudeGuide, notices.length, seen.logs.length, seen.refresh, seen.codexDiag], [1, 0, 0, 0, [], 1]);
});

test('X2 Codex ready with the model says yes with no UI', async () => {
  const { plugin, seen } = fixture();
  assert.equal(await plugin.aiReadyForModel(CODEX), true);
  assert.deepEqual([seen.codexGuide, seen.claudeGuide, notices.length, seen.logs.length, seen.refresh, seen.codexDiag], [0, 0, 0, 0, ['codex'], 1]);
});

test('X3 Codex missing after the refresh opens the Codex guide and no notice', async () => {
  const { plugin, seen } = fixture({ refresh: state('missing') });
  assert.equal(await plugin.aiReadyForModel(CODEX), false);
  assert.deepEqual([seen.codexGuide, notices.length, seen.logs.length, seen.refresh, seen.codexDiag], [1, 0, 0, ['codex'], 1]);
});

test('X4 Codex ready without the model shows the unavailable notice only', async () => {
  const { plugin, seen } = fixture({ refresh: state('ready', ['other']) });
  plugin.modelLabel = id => `label(${id})`;
  assert.equal(await plugin.aiReadyForModel(CODEX), false);
  assert.deepEqual(notices, [`label(${CODEX}) is not available in Codex right now. Pick another model, or check the connection. ${WHERE}`]);
  assert.deepEqual([seen.codexGuide, seen.claudeGuide, seen.logs.length, seen.refresh, seen.codexDiag], [0, 0, 0, ['codex'], 1]);
});

for (const status of ['error', 'loading', 'idle']) {
  test(`X5 Codex ${status} shows the unavailable notice only`, async () => {
    const { plugin, seen } = fixture({ refresh: state(status, [CODEX]) });
    plugin.modelLabel = id => `label(${id})`;
    assert.equal(await plugin.aiReadyForModel(CODEX), false);
    assert.deepEqual(notices, [`label(${CODEX}) is not available in Codex right now. Pick another model, or check the connection. ${WHERE}`]);
    assert.deepEqual([seen.codexGuide, seen.claudeGuide, seen.logs.length, seen.refresh, seen.codexDiag], [0, 0, 0, ['codex'], 1]);
  });
}

test('P5.8c Codex refused at discovery (error with a reason): the Notice names the reason, not "model unavailable"', async () => {
  const reason = 'VAM stub mode (fail closed): codex refused';
  const { plugin, seen } = fixture({ refresh: async provider => ({ provider, status: 'error', models: [], error: reason }) });
  plugin.modelLabel = id => `label(${id})`;
  assert.equal(await plugin.aiReadyForModel(CODEX), false);
  assert.deepEqual(notices, [`Codex is not ready (${reason}). It may not be running or signed in. ${WHERE}`]);
  assert.deepEqual(seen.logs, [['warn', `Codex App Server is not ready yet: ${reason}`]]);
});

test('P5.8c Codex lists models without the chosen one: still model-unavailable', async () => {
  const { plugin } = fixture({ refresh: async provider => ({ provider, status: 'ready', models: ['other'] }) });
  plugin.modelLabel = id => `label(${id})`;
  assert.equal(await plugin.aiReadyForModel(CODEX), false);
  assert.deepEqual(notices, [`label(${CODEX}) is not available in Codex right now. Pick another model, or check the connection. ${WHERE}`]);
});

test('X6 Codex discovery that throws logs one warning with the text, says it in a Notice (UX B8) and says no', async () => {
  // An Error of the plugin's own realm logs its message; anything else is logged as String(thrown) (this realm's Error
  // is "Error: boom2", a bare string is itself).
  for (const [thrown, text] of [[new PluginError('boom'), 'boom'], ['boom2', 'boom2'], [new Error('boom3'), 'Error: boom3']]) {
    const { plugin, seen } = fixture({ refresh: async () => { throw thrown; } });
    assert.equal(await plugin.aiReadyForModel(CODEX), false);
    assert.deepEqual(seen.logs, [['warn', `Codex App Server is not ready yet: ${text}`]]);
    assert.deepEqual(notices, [`Codex is not ready (${text}). It may not be running or signed in. ${WHERE}`]);
    assert.deepEqual([seen.codexGuide, seen.claudeGuide, seen.refresh, seen.codexDiag], [0, 0, ['codex'], 1]);
  }
});

test('X7 Codex diagnostic that throws rejects with the same error, outside the try', async () => {
  const boom = new Error('diag');
  const { plugin, seen } = fixture();
  plugin.codexDiagnostic = () => { throw boom; };
  await assert.rejects(plugin.aiReadyForModel(CODEX), error => error === boom);
  assert.deepEqual([seen.logs.length, notices.length, seen.codexGuide, seen.refresh], [0, 0, 0, []]);
});

test('aiReadyForModel of the workspace model, for a Claude and a Codex model', async () => {
  for (const [cliModel, refreshed] of [[CLAUDE, 'claude'], [CODEX, 'codex']]) {
    const { plugin, seen } = fixture({ cliModel });
    assert.equal(await plugin.aiReadyForModel(plugin.settings.cliModel), true);
    assert.deepEqual(seen.refresh, [refreshed]);
    const missing = fixture({ cliModel, refresh: state('missing') });
    assert.equal(await missing.plugin.aiReadyForModel(plugin.settings.cliModel), false);
    assert.deepEqual([missing.seen.claudeGuide, missing.seen.codexGuide], cliModel === CLAUDE ? [1, 0] : [0, 1]);
  }
});

// ---- A2: the first-use notice ----

for (const [name, model, flag, other, provider] of [['Claude', CLAUDE, 'claudeUsageNoticeSeen', 'codexUsageNoticeSeen', 'claude'], ['Codex', CODEX, 'codexUsageNoticeSeen', 'claudeUsageNoticeSeen', 'codex']]) {
  test(`A2 ${name}: cancel keeps the flag and does not run; confirm saves once, flips only its flag and runs; the second time asks nothing`, async () => {
    const { plugin, seen } = fixture();
    let runs = 0;
    const run = async () => { runs++; };
    const before = JSON.parse(JSON.stringify(plugin.settings));
    assert.equal(before[flag], false);
    assert.equal(plugin.usageNoticePending(model), true);
    const cancelled = plugin.confirmAiUsage(model, run);
    await S.until(() => modals.length === 1);
    assert.equal(modals[0].provider, provider);
    modals[0].resolve(false);
    assert.equal(await cancelled, false);
    assert.deepEqual([runs, seen.saved.length, plugin.settings[flag], plugin.usageNoticePending(model)], [0, 0, false, true]);
    const confirmed = plugin.confirmAiUsage(model, run);
    await S.until(() => modals.length === 2);
    assert.equal(modals[1].provider, provider);
    modals[1].resolve(true);
    assert.equal(await confirmed, true);
    assert.equal(runs, 1);
    assert.equal(seen.saved.length, 1);
    assert.deepEqual(seen.saved[0], { ...before, [flag]: true });
    assert.deepEqual(Object.keys(seen.saved[0]), Object.keys(before));
    assert.equal(seen.saved[0][other], before[other]);
    assert.equal(plugin.usageNoticePending(model), false);
    assert.equal(await plugin.confirmAiUsage(model, run), true);
    assert.deepEqual([modals.length, runs, seen.saved.length], [2, 2, 1]);
  });

  test(`A2 ${name}: a model that is not ready opens no modal and runs nothing`, async () => {
    const { plugin, seen } = fixture({ refresh: state('missing') });
    let runs = 0;
    assert.equal(await plugin.confirmAiUsage(model, async () => { runs++; }), false);
    assert.deepEqual([modals.length, runs, seen.saved.length, plugin.usageNoticePending(model)], [0, 0, 0, true]);
  });
}

test('UX B1: confirmAiUsage calls noticeOpening just before the notice opens, and never when no notice opens', async () => {
  const { plugin } = fixture();
  const order = [];
  const asking = plugin.confirmAiUsage(CLAUDE, async () => { order.push('run'); }, { noticeOpening: () => order.push(`opening:${modals.length}`) });
  await S.until(() => modals.length === 1);
  modals[0].resolve(true); assert.equal(await asking, true);
  assert.deepEqual(order, ['opening:0', 'run'], 'once, before the modal exists');
  order.length = 0;
  assert.equal(await plugin.confirmAiUsage(CLAUDE, async () => { order.push('run'); }, { noticeOpening: () => order.push('opening') }), true);
  assert.deepEqual(order, ['run'], 'the notice was seen: no opening');
  const missing = fixture({ refresh: state('missing') }); let opened = 0;
  assert.equal(await missing.plugin.confirmAiUsage(CODEX, async () => {}, { noticeOpening: () => { opened++; } }), false); assert.equal(opened, 0, 'not ready: no notice');
});

test('two runs that start together show one usage notice, and its answer counts for both', async () => {
  for (const answer of [true, false]) {
    const { plugin, seen } = fixture();
    const at = modals.length; let runs = 0;
    const both = [0, 1].map(() => plugin.confirmAiUsage(CLAUDE, async () => { runs++; }));
    await S.until(() => modals.length > at); await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(modals.length, at + 1);
    modals[at].resolve(answer);
    assert.equal((await Promise.all(both)).join(), `${answer},${answer}`);
    assert.deepEqual([runs, seen.saved.length], answer ? [2, 1] : [0, 0]);
    if (answer) continue;
    const again = plugin.confirmAiUsage(CLAUDE, async () => { runs++; });
    await S.until(() => modals.length === at + 2);
    modals[at + 1].resolve(true); assert.equal(await again, true); assert.equal(runs, 1, 'a refused notice is asked again');
  }
});

test('A2 usageNoticePending reads the flag of the model\'s own service', () => {
  const { plugin } = fixture();
  plugin.settings.claudeUsageNoticeSeen = true;
  assert.deepEqual([plugin.usageNoticePending(CLAUDE), plugin.usageNoticePending(CODEX)], [false, true]);
  plugin.settings.claudeUsageNoticeSeen = false; plugin.settings.codexUsageNoticeSeen = true;
  assert.deepEqual([plugin.usageNoticePending(CLAUDE), plugin.usageNoticePending(CODEX)], [true, false]);
});

// ---- A3: the Claude pre-start ----

function prewarmFixture() {
  const { plugin, seen } = fixture();
  const out = { prewarm: [], claude: 0, released: 0, directory: 0, reset: 0, dispose: 0 };
  plugin.pluginDirectory = () => { out.directory++; return '/plugin'; };
  plugin.aiRuntime.claude = directory => { out.claude++; return { prewarm: (...args) => { out.prewarm.push([directory, ...args]); return true; } }; };
  Object.assign(plugin.aiRuntime, { releaseWarm: () => { out.released++; }, reset: () => { out.reset++; }, dispose: () => { out.dispose++; } });
  return { plugin, out, seen };
}

test('A3 Claude: prewarmClaude starts the very command with the plugin folder, model id, effort, schema and web flag', () => {
  const { plugin, out } = prewarmFixture();
  plugin.settings.cliReasoning = 'low';
  plugin.prewarmClaude('claude:sonnet', undefined);
  plugin.prewarmClaude('claude:opus', 'high', false, 'synthesize');
  plugin.prewarmClaude('claude:sonnet', 'medium', true, 'synthesize');
  const schemas = out.prewarm.map(call => call[3]);
  assert.ok(schemas.every(schema => schema && schema.type === 'object'));
  assert.deepEqual(out.prewarm.map(call => [call[0], call[1], call[2], call[4]]), [['/plugin', 'sonnet', 'low', true], ['/plugin', 'opus', 'high', false], ['/plugin', 'sonnet', 'medium', true]]);
  assert.deepEqual([out.released, out.reset, out.dispose], [0, 0, 0]);
});

test('A3 Codex: prewarmClaude only releases the waiting process; no Claude runtime, no plugin folder', () => {
  const { plugin, out } = prewarmFixture();
  plugin.prewarmClaude(CODEX);
  assert.deepEqual([out.released, out.claude, out.directory, out.prewarm.length], [1, 0, 0, 0]);
  plugin.releaseWarmClaude();
  assert.deepEqual([out.released, out.claude, out.directory, out.prewarm.length], [2, 0, 0, 0], 'releaseWarmClaude called directly drops the waiting process');
});

test('A3 map chat: typing pre-starts the chat\'s own model with VAM\'s system prompt and no web; not before the usage notice was seen', () => {
  const { plugin, out } = prewarmFixture();
  const { ChatControl } = S.load('experiences/visual-map/chat-controller.ts', { obsidian: S.obsidian });
  const chat = new ChatControl({ plugin: () => plugin, chatPicture: () => ({ chatImageNotice: () => null }), mapChatConversation: () => ({ sendMapChat: async () => {} }) });
  plugin.currentModelChoice = () => ({ model: 'claude:opus', reasoning: 'low' });
  plugin.settings.claudeUsageNoticeSeen = false;
  chat.prewarmMapChat();
  assert.equal(out.prewarm.length, 0);
  plugin.settings.claudeUsageNoticeSeen = true;
  chat.prewarmMapChat();
  assert.deepEqual(out.prewarm.map(call => [call[0], call[1], call[2], call[4], call[5]]), [['/plugin', 'opus', 'low', false, true]]);
  chat.prewarmMapChat();
  assert.deepEqual([out.prewarm.length, out.claude], [1, 1], 'the next keys do not look for the CLI again');
  chat.sendMapChat();
  chat.prewarmMapChat();
  assert.equal(out.prewarm.length, 2, 'the turn used the process up: typing the next message starts another');
  plugin.currentModelChoice = () => ({ model: 'claude:haiku', reasoning: 'auto' });
  chat.prewarmMapChat();
  assert.equal(out.prewarm.length, 3, 'another model at once');
  plugin.currentModelChoice = () => ({ model: 'claude:haiku', reasoning: 'high' });
  chat.prewarmMapChat();
  assert.equal(out.prewarm.length, 4, 'another level at once');
});

test('A3 a plugin folder that throws never fails the caller, starts nothing and releases nothing', () => {
  const { plugin, out } = prewarmFixture();
  plugin.pluginDirectory = () => { throw new Error('no folder'); };
  assert.doesNotThrow(() => plugin.prewarmClaude(CLAUDE));
  assert.deepEqual([out.released, out.prewarm.length], [0, 0]);
});

test('A3 after unload neither a Claude nor a Codex model starts or releases anything', () => {
  const { plugin, out } = prewarmFixture();
  plugin.repo = { dispose() {} }; plugin.expansionCoordinator = { stopAll() {} }; plugin.modelDiscovery = { invalidate() {} };
  plugin.onunload();
  assert.deepEqual([out.reset, out.dispose], [1, 1]);
  out.released = 0; out.claude = 0;
  plugin.prewarmClaude(CLAUDE); plugin.prewarmClaude(CODEX);
  assert.deepEqual([out.released, out.claude, out.prewarm.length], [0, 0, 0]);
});

// ---- A5: Fix connection (real plugin) ----

test('A5 repairConnection checks the chosen service and quietly refreshes the other one', () => {
  const run = (model, { claudeInstalled = true, cliModel = CODEX } = {}) => {
    const { plugin } = fixture({ cliModel });
    const calls = [];
    Object.assign(plugin, {
      recheckCodex: async guide => { calls.push(['recheckCodex', guide]); }, recheckClaude: async () => { calls.push(['recheckClaude']); },
      openClaudeSetupGuide: () => calls.push(['claudeGuide']), claudeDiagnostic: () => ({ installed: claudeInstalled }),
      refreshModelDiscovery: async provider => { calls.push(['refresh', provider]); }
    });
    plugin.repairConnection(model);
    return calls;
  };
  assert.deepEqual(run(CODEX), [['recheckCodex', true], ['refresh', 'claude']]);
  assert.deepEqual(run(undefined), [['recheckCodex', true], ['refresh', 'claude']]);
  assert.deepEqual(run(''), [['recheckCodex', true], ['refresh', 'claude']]);
  assert.deepEqual(run('', { cliModel: CLAUDE }), [['recheckClaude'], ['refresh', 'codex']]);
  assert.deepEqual(run(CLAUDE), [['recheckClaude'], ['refresh', 'codex']]);
  assert.deepEqual(run(CLAUDE, { claudeInstalled: false }), [['claudeGuide'], ['refresh', 'codex']]);
});
