// Who pays for Claude: the signed-in account (unchanged) or the user's own API key. No real AI and no real key: a fake
// process starter, a fake secret storage and a fake Anthropic answer.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadWithAiCalls } = require('./support-ai-calls.cjs');
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');
const { obsidian } = S;
const { nodeFsAdapter } = require('./support-fs-adapter.cjs');
const dom = require('./support-dom.cjs');

const KEY = 'sk-ant-FAKE-canary-7731';
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const SCHEMA = { type: 'object' };
const OK = { type: 'result', subtype: 'success', is_error: false, structured_output: { a: 1 }, usage: { input_tokens: 7, output_tokens: 3 } };
const RETRY = (error, error_status) => ({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, error_status, error });
const FOREIGN = {
  ANTHROPIC_API_KEY: 'theirs', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_BASE_URL: 'https://elsewhere.example', ANTHROPIC_CUSTOM_HEADERS: 'x-api-key: other',
  CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_USE_FOUNDRY: '1', CLAUDE_CODE_USE_MANTLE: '1', CLAUDE_CONFIG_DIR: '/home/u/work-claude'
};

// Obsidian started from a Claude session: with these Claude Code calls itself that app, whose use a plan's monthly API credits do not cover.
const SESSION = { CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_AGENT_SDK_VERSION: '0.2', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 'abc', CLAUDE_CODE_SIMPLE: '1' };

// A call still waiting for its fake process would keep the test run open until its timeout.
const started = [], services = [];
afterEach(() => { for (const child of started.splice(0)) child.emit('close', 1); for (const service of services.splice(0)) service.dispose(); });

/** The real AiRuntimeService and AiCalls over a fake Claude process. `children[i]` = { args, env, signals, emit... }. */
function rig({ payer = 'account', key = KEY, env = {}, usage } = {}) {
  const mod = loadWithAiCalls('core/ai-runtime-service.ts', {}, { window: { process: { env: { HOME: '/home/u', PATH: '/bin', ...env } }, setTimeout, clearTimeout } });
  const { claudeCallKey } = load('core/claude-payer.ts');
  const state = { settings: { claudePayer: payer, claudeApiKeySecret: 'my-key' }, secrets: { 'my-key': key } };
  const children = [], logs = [];
  const service = new mod.AiRuntimeService({
    codexPath: () => 'codex', claudePath: () => '/x/claude', clientVersion: () => '1', pluginDirectory: () => '/plugin',
    probe: { firstExisting: list => list[0] ?? null, listDirectory: () => [] },
    onLog: (_level, message) => logs.push(message),
    claudePaidByKey: () => state.settings.claudePayer === 'apiKey',
    claudeKey: () => claudeCallKey(state.settings, { getSecret: id => state.secrets[id] ?? null }),
    claudeSpawn: (_exe, args, options) => {
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      Object.assign(child, { args, env: options.env, signals: [] });
      child.stdin = { on() {}, write(_text, done) { done?.(); return true; }, end(_text, done) { (typeof done === 'function' ? done : () => {})(); } };
      child.kill = signal => { child.signals.push(signal); return true; };
      child.say = (...records) => child.stdout.emit('data', Buffer.from(records.map(r => `${JSON.stringify(r)}\n`).join('')));
      children.push(child); started.push(child); return child;
    }
  });
  services.push(service);
  const written = [];
  const exchanges = Object.fromEntries(['begin', 'sent', 'received', 'parsed', 'completed', 'failed', 'milestones'].map(name => [name, (...args) => written.push([name, ...args])]));
  const calls = new mod.AiCalls({ runtimeFor: model => service.runtimeFor(model), exchanges: () => exchanges, usage: () => usage ?? null });
  const prepared = mod.prepareStep({ id: 'x', version: 1, render: () => 'p', schema: SCHEMA, parse: raw => raw }, {});
  const run = (task = { stream: true }) => calls.run(prepared, { model: 'claude:sonnet', effort: 'low', topic: 'T', taskName: 'x', signal: new AbortController().signal, localCodex: false, task }, raw => raw);
  const direct = (controls = { stream: true }, schema = SCHEMA) => service.claude('/plugin').runTask('p', 'sonnet', 'low', schema, controls);
  return { mod, service, state, children, logs, written, calls, run, direct };
}

test('1 account (the default): the command and the environment are what they were, the user\'s own variables included', async () => {
  const h = rig({ env: FOREIGN });
  const call = h.direct({});
  const { claudeTaskArgs } = load('ai/runtime/claude-code-cli.ts');
  assert.deepEqual(plain(h.children[0].args), plain(claudeTaskArgs('sonnet', 'low', SCHEMA, false)));
  assert.deepEqual(plain(h.children[0].env), plain(h.service.cliEnvironment('/x/claude')));
  for (const [name, value] of Object.entries(FOREIGN)) assert.equal(h.children[0].env[name], value);
  h.children[0].stdout.emit('data', Buffer.from(JSON.stringify(OK))); h.children[0].emit('close', 0);
  assert.equal(await call, '{"a":1}');
  const { settingsFromSaved } = load('settings-from-saved.ts', { obsidian });
  for (const saved of [null, { language: 'en' }, { claudePayer: 'other', claudeApiKeySecret: 4 }]) {
    const settings = settingsFromSaved(saved);
    assert.deepEqual([settings.claudePayer, settings.claudeApiKeySecret], ['account', '']);
  }
  assert.equal(settingsFromSaved({ claudePayer: 'apiKey', claudeApiKeySecret: 'k' }).claudePayer, 'apiKey');
});

test('2 apiKey: the key pays, nothing that pays or routes another way is left, and the settings files are not read', () => {
  const h = rig({ payer: 'apiKey', env: { ...FOREIGN, ...SESSION, HTTPS_PROXY: 'http://proxy' } });
  h.direct().catch(() => {});
  h.service.runtimeFor('claude:sonnet').prewarm('claude:sonnet', { effort: 'low', schema: SCHEMA, webSearch: true });
  assert.equal(h.children.length, 2);
  for (const child of h.children) {
    assert.equal(child.env.ANTHROPIC_API_KEY, KEY);
    for (const name of [...Object.keys(FOREIGN).slice(1, -1), ...Object.keys(SESSION)]) assert.equal(name in child.env, false, name);
    // An `env` entry in ~/.claude.json beats the key: Claude Code gets an empty folder of VAM's instead of the user's.
    assert.notEqual(child.env.CLAUDE_CONFIG_DIR, FOREIGN.CLAUDE_CONFIG_DIR);
    assert.deepEqual(fs.readdirSync(child.env.CLAUDE_CONFIG_DIR), []);
    assert.equal(child.env.HTTPS_PROXY, 'http://proxy');
    assert.equal(child.args[child.args.indexOf('--setting-sources') + 1], '');
    assert.equal(child.args.some(arg => arg.includes(KEY)), false);
  }
  const folder = h.children[0].env.CLAUDE_CONFIG_DIR;
  h.service.dispose();
  assert.equal(fs.existsSync(folder), false, 'nothing is left behind');
});

test('3 the key never reaches Codex', () => {
  const h = rig({ payer: 'apiKey' });
  h.service.claude('/plugin');
  const env = h.service.codex('/plugin').options.env;
  assert.equal(JSON.stringify(env).includes(KEY), false);
  assert.equal('ANTHROPIC_API_KEY' in env, false);
});

test('4 no key on this computer: nothing starts, never the account instead, and the message says where to choose one', async () => {
  for (const missing of [null, '', '  ']) {
    const h = rig({ payer: 'apiKey', key: missing });
    await assert.rejects(h.run(), error => /No API key is chosen on this computer/.test(error.message));
    assert.doesNotThrow(() => h.service.runtimeFor('claude:sonnet').prewarm('claude:sonnet', { effort: 'low', schema: SCHEMA, webSearch: true }));
    assert.equal(h.children.length, 0);
  }
  const odd = rig({ payer: 'apiKey', key: 'sk-ant\n-x' });
  await assert.rejects(odd.run(), /API key does not work/);
  assert.equal(odd.children.length, 0);
});

test('5 a switch, or another key under the same name: the waiting process is closed and the next call pays the new way', () => {
  const h = rig();
  const warm = () => h.service.runtimeFor('claude:sonnet').prewarm('claude:sonnet', { effort: 'low', schema: SCHEMA, webSearch: false });
  warm();
  h.state.settings.claudePayer = 'apiKey';
  h.service.forgetClaude();
  assert.deepEqual(h.children[0].signals, ['SIGTERM']);
  h.direct().catch(() => {});
  assert.equal(h.children[1].env.ANTHROPIC_API_KEY, KEY);
  warm();
  h.state.secrets['my-key'] = 'sk-ant-second';
  h.direct().catch(() => {});
  assert.deepEqual(h.children[2].signals, ['SIGTERM'], 'the key was replaced in Obsidian, with no word to VAM');
  assert.equal(h.children[3].env.ANTHROPIC_API_KEY, 'sk-ant-second');
  h.state.settings.claudePayer = 'account';
  h.service.forgetClaude();
  h.direct().catch(() => {});
  assert.equal('ANTHROPIC_API_KEY' in h.children[4].env, false);
  assert.equal(h.children[4].args.includes('--setting-sources'), false);
  h.service.dispose();
});

test('6 a switch while Claude and Codex work: neither is stopped', async () => {
  const h = rig();
  const codex = h.service.codex('/plugin');
  let stopped = 0; codex.stop = () => { stopped += 1; };
  const running = h.direct();
  h.state.settings.claudePayer = 'apiKey';
  h.service.forgetClaude();
  assert.equal(h.service.codex('/plugin'), codex);
  assert.deepEqual([stopped, h.children[0].signals.length], [0, 0]);
  h.children[0].say(OK); h.children[0].emit('close', 0);
  assert.equal(await running, '{"a":1}');
});

test('7 the check asks Anthropic without a prompt; only a refusal makes the key invalid', async () => {
  const { checkApiKey } = load('core/claude-payer.ts');
  const seen = [];
  const answers = [[200, 'ok'], [401, 'invalid'], [403, 'invalid'], [500, 'unchecked'], [429, 'unchecked']];
  for (const [status, expected] of answers) assert.equal(await checkApiKey(KEY, async request => { seen.push(request); return { status }; }), expected);
  assert.equal(await checkApiKey(KEY, async () => { throw new Error('net::ERR'); }), 'unchecked');
  assert.deepEqual([seen[0].url, seen[0].method, seen[0].body, seen[0].headers['x-api-key']], ['https://api.anthropic.com/v1/models', 'GET', undefined, KEY]);
  assert.equal(await checkApiKey('sk\nx', async () => assert.fail('never sent')), 'invalid');
});

test('8 a refused key ends the call at the first retry, in every structured call; the account keeps the CLI\'s own retries', async () => {
  for (const controls of [{ stream: true }, {}]) {
    const h = rig({ payer: 'apiKey' });
    const call = h.direct(controls);
    h.children[0].say(RETRY('authentication_failed', 401));
    await assert.rejects(call, /The API key does not work\. Go to Settings/);
    assert.deepEqual(h.children[0].signals, ['SIGTERM']);
  }
  const broke = rig({ payer: 'apiKey' });
  const call = broke.direct();
  broke.children[0].say(RETRY('billing_error', 400));
  await assert.rejects(call, /API credit is used up/);
  const account = rig();
  const kept = account.direct();
  account.children[0].say(RETRY('authentication_failed', 401), OK); account.children[0].emit('close', 0);
  assert.equal(await kept, '{"a":1}');
});

test('9 an overloaded or rate-limited server is waited for, as before', async () => {
  const h = rig({ payer: 'apiKey' });
  const call = h.direct();
  h.children[0].say(RETRY('overloaded', 529), RETRY('rate_limit', 429));
  await tick();
  assert.equal(h.children[0].signals.length, 0);
  h.children[0].say(OK); h.children[0].emit('close', 0);
  assert.equal(await call, '{"a":1}');
});

test('10 an empty balance and a used-up plan say two different things to do, in every language', () => {
  const { plainFailure, plainNotice, cardFailure, providerReason } = load('ai/plain-error.ts');
  const { translate } = load('i18n.ts');
  const { classifyProviderError, apiKeyFailure } = load('ai/provider-error.ts');
  for (const locale of ['en', 'zh-TW', 'zh-CN']) {
    const credit = plainFailure('X', new Error(translate(locale, apiKeyFailure('Credit balance is too low'))), locale), plan = plainFailure('X', new Error('You\'ve hit your session limit · resets 3pm'), locale);
    assert.ok(credit.endsWith(translate(locale, 'error.claude_credit_out')), credit);
    assert.ok(plan.endsWith(translate(locale, 'error.plain_next_api_key')) && plan.includes(translate(locale, 'error.plain_next_quota')), plan);
    assert.ok(plainNotice(new Error(translate(locale, 'error.claude_credit_out')), locale).includes('Claude Console'));
    // Whoever pays another way (VAM does not know how) is not told to go back to the account.
    assert.equal(plainFailure('X', new Error('Credit balance is too low'), locale).includes('Claude Console'), false);
    // A stored error keeps the language it was written in.
    for (const stored of ['en', 'zh-TW', 'zh-CN']) for (const key of ['error.claude_key_missing', 'error.claude_key_invalid', 'error.claude_too_old_for_key']) {
      const text = translate(stored, key);
      assert.equal(classifyProviderError(text), 'api-key');
      const card = cardFailure(text, locale);
      assert.ok(card.text.endsWith(translate(locale, key)), card.text);
    }
  }
  for (const other of ['You\'ve hit your usage limit. Upgrade to Pro', 'You\'ve hit your monthly spend limit', 'API Error: 429 rate limit'])
    assert.equal(plainFailure('X', new Error(other), 'en').includes('API key'), false, `${other}: an API key is no way out`);
  assert.equal(providerReason(translate('en', 'error.claude_credit_out')), 'the API credit is used up');
  assert.ok(plainFailure('X', new Error('You\'ve hit your weekly Opus limit'), 'en').includes('API key'));
});

test('the CLI\'s own words for a refused key become the message; other failures stay what they are', async () => {
  const end = async (payer, result) => {
    const h = rig({ payer });
    const call = h.direct();
    h.children[0].say({ type: 'result', subtype: 'success', is_error: true, result }); h.children[0].emit('close', 1);
    return call.then(() => assert.fail('must fail'), error => error.message);
  };
  // As Claude Code 2.1.358 answered a fake server.
  assert.match(await end('apiKey', 'API Error: 403 Your API key does not have permission'), /API key does not work/);
  assert.match(await end('apiKey', 'Invalid API key · Fix external API key'), /API key does not work/);
  assert.match(await end('apiKey', 'Credit balance is too low'), /API credit is used up/);
  for (const other of ['API Error: 529 Overloaded', 'API Error: 403 <html>Blocked by the company proxy</html>', 'API Error: 403 Request not allowed'])
    assert.equal(await end('apiKey', other), other, 'another key is no help');
  assert.equal(await end('account', 'Not logged in · Please run /login'), 'Not logged in · Please run /login');
});

test('a Claude Code that does not know --setting-sources is never run without it', async () => {
  const h = rig({ payer: 'apiKey' });
  const call = h.direct();
  h.children[0].stderr.emit('data', Buffer.from('error: unknown option \'--setting-sources\'')); h.children[0].emit('close', 1);
  await assert.rejects(call, /Update Claude Code/);
  assert.equal(h.children.length, 1);
});

test('with an API key nobody has to be signed in', async () => {
  for (const [payer, expected] of [['account', 'out'], ['apiKey', 'unknown']]) {
    const h = rig({ payer });
    h.service.options.runStatus = async () => ({ code: 1, output: '{"loggedIn": false}' });
    assert.equal(await h.service.signIn('claude', '/x/claude'), expected);
  }
});

test('11 usage: old and new rows load together, and today and this month count what the key paid', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vam-payer-')), 'ai-usage.json');
  const { AiUsageStore } = load('core/ai-usage-store.ts');
  const row = (extra = {}) => ({ at: new Date().toISOString(), action: 'research', mapPath: 'm', provider: 'claude', model: 'claude:sonnet', inputTokens: 10, outputTokens: 5, estimated: false, ...extra });
  const old = { maps: { m: { research: { inputTokens: 900, outputTokens: 0 } } } };
  fs.writeFileSync(file, JSON.stringify({ version: 1, entries: [row(), row({ payer: 'apiKey', inputTokens: 100 })], monthly: { '2020-01': old } }));
  const store = new AiUsageStore(nodeFsAdapter, file, error => { throw error; });
  await store.load();
  assert.deepEqual(plain(store.totals({ payer: 'apiKey' }).value), { inputTokens: 100, outputTokens: 5 }, 'a folded month does not know who paid');
  assert.deepEqual(plain(store.totals({ since: 0 }).value), { inputTokens: 1010, outputTokens: 10 });
  const { UsageControl } = load('experiences/visual-map/usage-panel.ts', { obsidian });
  const show = used => {
    const overlay = dom.element('div'); overlay.ownerDocument = { activeElement: null, addEventListener() {}, removeEventListener() {} };
    const control = new UsageControl(used, () => 'm');
    control.mount(overlay.createDiv('bar'), overlay); control.openPanel();
    return dom.findAll(overlay, item => /^Of it, API key/.test(item.text ?? '') && !item.hidden).map(item => item.text);
  };
  assert.deepEqual(show(store), ['Of it, API key: 105', 'Of it, API key: 105'], 'today and this month, not this map');
  const none = new AiUsageStore(nodeFsAdapter, `${file}2`, () => {});
  await none.load(); none.record(row());
  assert.deepEqual(show(none), []);
});

test('12 the key is in no log, no error, no usage row and no saved setting, whether the call works or fails', async () => {
  const kept = [];
  const usage = { record: entry => kept.push(entry) };
  const errors = [];
  for (const end of [
    child => { child.say(OK); child.emit('close', 0); },
    child => { child.say(RETRY('authentication_failed', 401)); },
    child => { child.stderr.emit('data', Buffer.from(`bad header x-api-key: ${KEY.slice(0, 9)}`)); child.stderr.emit('data', Buffer.from(`${KEY.slice(9)} refused`)); child.emit('close', 1); },
    child => { child.emit('error', new Error(`spawn failed with ${KEY}`)); }
  ]) {
    const h = rig({ payer: 'apiKey', usage });
    const call = h.run().catch(error => errors.push(`${error.message}\n${error.stack}`));
    await tick(); end(h.children[0]); await call;
    kept.push(h.written, h.logs, h.state.settings, h.children[0].args);
  }
  assert.equal(errors.length, 3);
  assert.match(errors[1], /<API key> refused/);
  assert.match(errors[2], /<API key>[^]*<API key>/, 'the message and the stack');
  assert.equal(JSON.stringify([kept, errors]).includes(KEY), false);
  assert.equal(kept[0].payer, 'apiKey');
  const account = rig({ usage: { record: entry => { assert.equal('payer' in entry, false); } } });
  const call = account.run(); await tick(); account.children[0].say(OK); account.children[0].emit('close', 0); await call;
});

/** The two settings rows on stand-ins for Obsidian's controls. `answers` = what Anthropic replies, in order (a promise is waited for). */
function rows({ payer = 'account', chosen = '', secrets = {}, answers = [] } = {}) {
  const asked = [], log = [];
  let row;
  class SecretComponent { constructor() { row.secret = this; } setValue(value) { this.value = value; return this; } onChange(fn) { this.choose = value => { this.value = value; fn(value); }; return this; } }
  const requestUrl = async request => { asked.push(request); return answers.shift() ?? { status: 200 }; };
  const { claudePayerRows, claudeKeyMissing } = load('ui/claude-payer-setting.ts', { obsidian: { ...obsidian, SecretComponent, requestUrl } });
  const plugin = {
    settings: { claudePayer: payer, claudeApiKeySecret: chosen, language: 'en' }, app: { secretStorage: { getSecret: id => secrets[id] ?? null } },
    aiRuntime: { forgetClaude: () => log.push('forget') }, saveSettings: async () => { log.push(`save ${plugin.settings.claudePayer} ${plugin.settings.claudeApiKeySecret}`); }
  };
  const h = { plugin, asked, log, missing: () => claudeKeyMissing(plugin) };
    h.draw = () => {
    h.shown = claudePayerRows(plugin, h.draw).filter(item => item.visible?.() ?? true).map(item => {
      row = { name: '', descEl: dom.element('div'), buttons: [] };
      const mine = row;
      const setting = {
        descEl: row.descEl, setName(text) { mine.name = text; return this; }, setDesc(text) { mine.desc = text; return this; },
        addDropdown(make) { mine.options = []; const el = dom.element('select'); make({ selectEl: el, addOption(value, text) { mine.options.push([value, text]); return this; }, setValue(value) { mine.value = value; return this; }, onChange(fn) { mine.pick = fn; return this; } }); return this; },
        addComponent(make) { make(dom.element('div')); return this; },
        addButton(make) { const button = { shown: true, buttonEl: { toggle(on) { button.shown = on; } }, setButtonText(text) { button.text = text; return button; }, onClick(fn) { button.click = fn; return button; } }; make(button); mine.buttons.push(button); return this; }
      };
      item.render(setting);
      return mine;
    });
  };
  h.result = () => h.shown[1].descEl.children[0].text;
  h.draw();
  return h;
}

test('settings: the key row is there only for an API key, and each switch saves and starts the next Claude call afresh', async () => {
  const h = rows({ chosen: 'my-key', secrets: { 'my-key': KEY } });
  assert.deepEqual(plain(h.shown.map(row => [row.name, row.value, row.options.length])), [['Paid by', 'account', 2]]);
  assert.equal(h.asked.length, 0, 'opening the page asks nobody anything');
  h.shown[0].pick('apiKey');
  assert.equal(h.shown.length, 2);
  await tick();
  assert.equal(h.result(), 'This key works.');
  h.shown[0].pick('account');
  assert.equal(h.shown.length, 1);
  await tick();
  assert.deepEqual(plain(h.log), ['forget', 'save apiKey my-key', 'forget', 'save account my-key']);
  const again = rows({ payer: 'apiKey', chosen: 'my-key', secrets: { 'my-key': KEY } });
  await tick();
  assert.equal(again.asked.length, 0, 'the page opened later checks only when asked');
  assert.equal(JSON.stringify(again.plugin.settings).includes(KEY), false);
});

test('settings: no key says so, a chosen key is checked, and a slow answer about the key before it is dropped', async () => {
  let late;
  const h = rows({ payer: 'apiKey', secrets: { one: 'sk-1', two: 'sk-2' }, answers: [new Promise(resolve => { late = resolve; }), { status: 401 }, { status: 503 }] });
  assert.equal(h.missing(), true);
  assert.equal(h.result(), load('i18n.ts').translate('en', 'ui.claude_key_missing'));
  assert.equal(h.shown[1].buttons[0].shown, false, 'nothing to check again yet');
  h.shown[1].secret.choose('one');
  assert.equal(h.shown[1].buttons[0].shown, true);
  h.shown[1].secret.choose('two');
  await tick();
  late({ status: 200 });
  await tick();
  const { translate } = load('i18n.ts');
  assert.equal(h.result(), translate('en', 'ui.claude_key_invalid'), 'the answer about the second key stays');
  assert.equal(h.missing(), false);
  h.shown[1].buttons[0].click();
  await tick();
  assert.equal(h.result(), translate('en', 'ui.claude_key_unchecked'));
  assert.deepEqual(h.asked.map(request => request.headers['x-api-key']), ['sk-1', 'sk-2', 'sk-2']);
  h.shown[1].secret.choose(null);
  assert.equal(h.result(), translate('en', 'ui.claude_key_missing'), 'Obsidian says null when the key is taken off');
  assert.equal(h.plugin.settings.claudeApiKeySecret, '');
  assert.equal(rows({ chosen: '' }).missing(), false, 'the account needs no key');
});

test('the problem report names who pays, never the key or the name it is kept under', () => {
  const { PluginFeedback } = load('ui/feedback/plugin-feedback.ts', { obsidian: { ...obsidian, apiVersion: '1', Platform: {} } }, { TextEncoder });
  const { DEFAULT_SETTINGS } = load('core/repository-settings.ts');
  const plugin = {
    app: { secretStorage: { getSecret: () => KEY } }, manifest: { version: '1' }, settings: { ...DEFAULT_SETTINGS, claudePayer: 'apiKey', claudeApiKeySecret: 'kevins-secret-name' },
    codexDiagnostic: () => ({ installed: true }), claudeDiagnostic: () => ({ installed: true }), currentModelChoice: () => ({ model: 'claude:sonnet', effort: 'low' }),
    aiRuntime: { runtimeFor: () => ({ capabilities: { id: 'claude' } }) }, views: () => [], logs: { appendLog() {} },
    usage: { recent: () => ({ status: 'ready', value: [{ at: 'x', action: 'research', provider: 'claude', model: 'claude:sonnet', inputTokens: 1, outputTokens: 1, payer: 'apiKey' }] }) }
  };
  // Stored, not compressed: the report's files can be read in the bytes.
  const text = Buffer.from(new PluginFeedback(plugin, null).ports.attachment().bytes).toString('utf8');
  assert.match(text, /"claudePayer": "apiKey"/);
  assert.equal(text.includes(KEY) || text.includes('kevins-secret-name'), false);
});

test('the plugin itself: the saved setting and Obsidian\'s secret storage decide what the next Claude process gets', () => {
  const { default: Plugin } = S.load('main.ts', { obsidian });
  const plugin = new Plugin();
  Object.assign(plugin, { app: { secretStorage: { getSecret: id => (id === 'my-key' ? KEY : null) } }, manifest: { version: '1' }, settings: { claudePath: '/x/claude', claudePayer: 'account', claudeApiKeySecret: 'my-key', aiTaskTimeoutMinutes: 1 } });
  const { aiRuntime } = plugin;
  const options = () => aiRuntime.claude('/plugin').options;
  assert.deepEqual([options().apiKey, aiRuntime.options.claudePaidByKey()], [undefined, false]);
  plugin.settings.claudePayer = 'apiKey';
  assert.deepEqual([options().apiKey, options().env.ANTHROPIC_API_KEY, aiRuntime.options.claudePaidByKey()], [KEY, KEY, true]);
  plugin.settings.claudeApiKeySecret = 'gone';
  assert.throws(options, /No API key is chosen/);
  aiRuntime.dispose();
});

test('the AI connection page holds the two rows, and its entry warns while no key is chosen', () => {
  const { VisualAgentMapSettingTab } = load('ui/settings-tab.ts', { obsidian: { ...obsidian, PluginSettingTab: class { hide() {} }, Setting: class {}, Modal: class {}, SecretComponent: class {} } });
  const installed = () => ({ installed: true, executable: 'x' });
  const plugin = { app: { secretStorage: { getSecret: () => null } }, settings: { language: 'en', claudePayer: 'account', claudeApiKeySecret: '' }, subscribeModelDiscovery: () => () => {}, subscribeCurrentModel: () => () => {}, codexDiagnostic: installed, claudeDiagnostic: installed, noteStyles: { listRecipes: () => [] } };
  const walk = items => items.flatMap(item => [item, ...walk(item.items ?? [])]);
  const read = () => {
    const all = walk(new VisualAgentMapSettingTab({}, plugin).getSettingDefinitions()), page = all.find(item => item.name === 'AI connection');
    return [page.status(), all.filter(item => ['Paid by', 'API key'].includes(item.name)).map(item => item.visible?.() ?? true)];
  };
  assert.deepEqual(plain(read()), [null, [true, false]]);
  plugin.settings.claudePayer = 'apiKey';
  assert.deepEqual(plain(read()), ['warning', [true, true]]);
});

test('finished cards of an answer that ended early: the reason about the key is said there too', () => {
  const { keptAfterFailure } = load('experiences/visual-map/growing-kept.ts', { obsidian });
  const said = message => keptAfterFailure(new Error(message), 'The AI chat did not finish. More.', 2, { ended: true, cards: [], titles: [] }).said;
  assert.match(said('The API key does not work. Go to Settings → AI connection and choose another one.'), /choose another one/);
  assert.match(said('You\'ve hit your session limit'), /switch to an API key/);
});

test('the usage notice says who pays, and two runs that start together wait for the same one', async () => {
  const opened = [];
  class Modal extends dom.makeModal() { open() { opened.push(this); super.open(); } }
  const { askAiUsage } = load('ui/settings-tab.ts', { obsidian: { ...obsidian, PluginSettingTab: class {}, Modal, SecretComponent: class {}, Setting: class { addButton() { return this; } } } });
  for (const [payer, words] of [['account', /your Claude allowance/], ['apiKey', /API key/]]) {
    opened.length = 0;
    const open = new Map(), plugin = { app: {}, settings: { claudePayer: payer } };
    const both = [askAiUsage(plugin, 'claude', open), askAiUsage(plugin, 'claude', open)];
    assert.equal(opened.length, 1);
    assert.match(dom.texts(opened[0].contentEl).join(' '), words);
    opened[0].close();
    assert.deepEqual(plain(await Promise.all(both)), [{ confirmed: false, first: true }, { confirmed: false, first: false }]);
    assert.equal(open.size, 0);
  }
});
