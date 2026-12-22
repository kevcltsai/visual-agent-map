// Connecting an AI tool: the setup card (commands to copy, looking again when the user comes back) and "installed but not signed in".
// No process is started, no sign-in is touched and no AI is called: the tools' answers are given.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { element, findAll, makeNotice } = require('./support-dom.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const wait = () => new Promise(resolve => setTimeout(resolve, 0));
const notices = [], cards = [], copied = [];
let thenCalls = 0;
class Modal {
  constructor(app) {
    this.app = app; this.titleEl = element('div'); this.contentEl = element('div'); this.focus = new Set();
    const win = { addEventListener: (_name, fn) => this.focus.add(fn), removeEventListener: (_name, fn) => this.focus.delete(fn) };
    Object.defineProperty(this.contentEl, 'ownerDocument', { value: { defaultView: win } });
    Object.defineProperty(this.contentEl, 'isConnected', { get: () => this.open_ });
  }
  open() { this.open_ = true; cards.push(this); this.onOpen(); }
  close() { this.open_ = false; this.onClose(); }
}
class Setting {
  constructor(parent) { this.el = parent.createDiv(); this.nameEl = this.el.createDiv(); this.descEl = this.el.createDiv(); }
  setName(text) { this.nameEl.setText(text); return this; }
  addButton(build) {
    const buttonEl = this.el.createEl('button');
    const button = { buttonEl, setButtonText: text => { buttonEl.setText(text); return button; }, setCta: () => button,
      // Obsidian's own component has a `then`: a promise that is given the button calls it.
      then: fn => { thenCalls++; if (thenCalls < 5) fn(button); return button; }, onClick: fn => { buttonEl.addEventListener('click', fn); return button; } };
    build(button); return this;
  }
}
const mocks = { obsidian: { ...S.obsidian, Modal, Setting, Notice: makeNotice(notices) } };
const globals = { navigator: { clipboard: { writeText: async text => { copied.push(text); } } } };
const Gate = S.load('experiences/visual-map/book-ai-gate.ts', mocks, globals);
const SignIn = S.load('core/ai-sign-in.ts');
const { t } = S.load('i18n.ts');

const CODEX = '/Users/a/.local/bin/codex', CLAUDE = '/Users/a/.local/bin/claude';
function rig({ codex = null, claude = null, settings = {}, pending = true } = {}) {
  notices.length = 0; cards.length = 0; copied.length = 0;
  const now = { codex, claude }, seen = { resets: 0, refreshed: [], asked: [], settingsOpened: 0 };
  const plugin = {
    app: {}, settings: { cliModel: 'gpt-5.6-luna', ...settings }, currentModelListeners: new Set(), aiCalls: { idle: true },
    codexDiagnostic: () => ({ executable: CODEX, installed: now.codex !== null }),
    claudeDiagnostic: () => ({ executable: CLAUDE, installed: now.claude !== null }),
    usageNoticePending: () => pending,
    currentModelChoice: () => ({ model: plugin.settings.cliModel }),
    aiRuntime: { runtimeFor: model => ({ capabilities: { id: model.startsWith('claude:') ? 'claude' : 'codex' } }), signIn: async provider => { seen.asked.push(provider); return now[provider]; }, reset: () => { seen.resets++; } },
    refreshModelDiscovery: async provider => { seen.refreshed.push(provider); },
    openSettingsTab: () => { seen.settingsOpened++; },
    saveSettings: async () => {}, rereadAllViews() {}
  };
  return { plugin, now, seen };
}
const textOf = el => [el.text, ...(el.children ?? []).map(textOf)].filter(Boolean).join('\n');
const buttons = card => findAll(card.contentEl, el => el.tag === 'button');
const comeBack = async card => { for (const fn of [...card.focus]) fn(); for (let i = 0; i < 8; i++) await wait(); };

test('sign-in answers: only a plain "not signed in" is out; an old tool, a time-out or another failure never stops anyone', () => {
  const { readSignIn } = SignIn;
  assert.equal(readSignIn('codex', 0, 'Logged in using ChatGPT'), 'in');
  assert.equal(readSignIn('codex', 1, 'WARNING: something\nNot logged in\n'), 'out');
  assert.equal(readSignIn('codex', 1, 'Error checking login status: x'), 'unknown');
  assert.equal(readSignIn('codex', 2, "error: unrecognized subcommand 'status'"), 'unknown');
  assert.equal(readSignIn('claude', 0, '{ "loggedIn": true }'), 'in');
  assert.equal(readSignIn('claude', 1, '{\n  "loggedIn": false,\n  "authMethod": "none"\n}'), 'out');
  assert.equal(readSignIn('claude', 1, "error: unknown command 'auth'"), 'unknown');
  assert.equal(readSignIn('claude', null, ''), 'unknown');
});

test('commands: the official installers, then the sign-in by full path; a path with spaces or quotes is quoted', () => {
  const { installCommand, signInCommand } = SignIn;
  assert.equal(installCommand('codex', false), 'curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh && ~/.local/bin/codex login');
  assert.equal(installCommand('claude', false), 'curl -fsSL https://claude.ai/install.sh | bash && ~/.local/bin/claude auth login');
  assert.equal(signInCommand('codex', '/opt/homebrew/bin/codex', false), '/opt/homebrew/bin/codex login');
  assert.equal(signInCommand('claude', "/Users/a b/it's/claude", false), "'/Users/a b/it'\\''s/claude' auth login");
});

test('Windows: the official PowerShell installers, then the sign-in where they put the tool; never a Mac command', () => {
  const { installCommand, signInCommand } = SignIn;
  assert.equal(installCommand('codex', true), `$env:CODEX_NON_INTERACTIVE='1'; powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"; & "$env:LOCALAPPDATA\\Programs\\OpenAI\\Codex\\bin\\codex.exe" login`);
  assert.equal(installCommand('claude', true), `powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"; & "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login`);
  assert.equal(signInCommand('codex', "C:\\Users\\O'Neil B\\codex.exe", true), "& 'C:\\Users\\O''Neil B\\codex.exe' login");
});

test('Windows: a missing tool is seen as missing, and one installed while Obsidian is open is found where the installer puts it', () => {
  const { AiRuntimeService, windowsExecutableCandidates } = S.load('core/ai-runtime-service.ts');
  const env = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', USERPROFILE: 'C:\\Users\\a', PATH: 'C:\\Windows;D:\\tools' };
  const codex = 'C:\\Users\\a\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe', claude = 'C:\\Users\\a\\.local\\bin\\claude.exe';
  assert.ok(windowsExecutableCandidates('codex', env).includes(codex)); assert.ok(windowsExecutableCandidates('claude', env).includes(claude));
  assert.ok(windowsExecutableCandidates('codex', env).includes('D:\\tools\\codex.exe'));
  assert.deepEqual(plain(windowsExecutableCandidates('D:\\x\\codex.cmd', env)), ['D:\\x\\codex.cmd']);
  const files = new Set();
  const service = new AiRuntimeService({ codexPath: () => 'codex', claudePath: () => 'claude', clientVersion: () => '1', onLog() {}, windows: true,
    probe: { listDirectory: () => [], firstExisting: list => list.find(path => files.has(path)) ?? null } });
  assert.equal(service.diagnostic('codex').installed, false);
  files.add('D:\\x\\codex.exe');
  assert.deepEqual(plain(service.diagnostic('D:\\x\\codex.exe')), { executable: 'D:\\x\\codex.exe', installed: true });
});

test('nothing installed: both tools with a copy button; the command shows once copied; a second send opens no second card', async () => {
  const { plugin } = rig();
  assert.equal(Gate.bookAiBlocked(plugin), true);
  assert.equal(Gate.bookAiBlocked(plugin), true);
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.equal(card.titleEl.text, t('ui.ai_setup_title'));
  assert.doesNotMatch(textOf(card.contentEl), /curl/, 'no command before it is asked for');
  buttons(card)[0].click(); await wait();
  assert.deepEqual(copied, [SignIn.installCommand('codex', false)]);
  assert.match(textOf(card.contentEl), /curl -fsSL https:\/\/chatgpt\.com/);
  assert.equal(buttons(card)[0].text, t('ui.ai_setup_copied'));
  assert.equal(thenCalls, 0, 'the button is never handed to a promise (in Obsidian that freezes the app)');
});

test('coming back: still nothing keeps the card and the shown command and says so; a signed-in tool closes it with one notice and sends nothing', async () => {
  const { plugin, now, seen } = rig();
  Gate.bookAiBlocked(plugin);
  const card = cards[0];
  buttons(card)[0].click(); await wait();
  await comeBack(card);
  assert.equal(card.open_, true);
  assert.match(textOf(card.contentEl), /curl/); assert.match(textOf(card.contentEl), new RegExp(t('ui.ai_setup_not_found_yet')));
  assert.deepEqual([notices.length, seen.resets, seen.refreshed.length], [0, 0, 0]);
  now.codex = 'in';
  await comeBack(card);
  assert.equal(card.open_, false); assert.equal(card.focus.size, 0, 'it stops listening');
  assert.deepEqual(plain(notices), [t('ui.ai_found_codex_send_to_start')]);
  assert.equal(seen.resets, 1); assert.deepEqual(seen.refreshed.sort(), ['claude', 'codex']);
});

test('closing the card tells the chat that opened it, once; on the way to the settings it does not, so the focus stays there', async () => {
  let closed = 0; const back = () => { closed++; };
  let r = rig(); Gate.bookAiBlocked(r.plugin, back); buttons(cards[0]).at(-1).click(); assert.equal(closed, 0, 'after Obsidian has put the focus back'); await wait(); assert.equal(closed, 1);
  r = rig({ codex: 'out' }); await Gate.aiSignedOut(r.plugin, 'gpt-5.6-luna', { cardClosed: back }); r.now.codex = 'in'; await comeBack(cards[0]); assert.equal(closed, 2, 'the sign-in card, closed by a tool that was found');
  r = rig(); Gate.bookAiBlocked(r.plugin, back); findAll(cards[0].contentEl, el => el.tag === 'a').at(-1).fire('click'); await wait(); assert.equal(r.seen.settingsOpened, 1); assert.equal(closed, 2);
});

test('installed but not signed in: the card turns into the sign-in step of that tool only, and closes after the sign-in', async () => {
  const { plugin, now } = rig();
  Gate.bookAiBlocked(plugin);
  const card = cards[0];
  now.claude = 'out';
  await comeBack(card);
  assert.equal(card.titleEl.text, t('ui.ai_setup_sign_in_title'));
  assert.equal(notices.length, 0, 'found is not said while nobody is signed in');
  assert.match(textOf(card.contentEl), /Claude Code/); assert.doesNotMatch(textOf(card.contentEl), /Codex/);
  buttons(card)[0].click(); await wait();
  assert.deepEqual(copied, [`${CLAUDE} auth login`]);
  await comeBack(card);
  assert.match(textOf(card.contentEl), new RegExp(t('ui.ai_setup_not_signed_in_yet')));
  now.claude = 'in';
  await comeBack(card);
  assert.equal(card.open_, false);
  assert.equal(plugin.settings.cliModel, 'claude:sonnet');
  assert.notEqual(plugin.settings.cliModelChosen, true, 'the switch is not a choice');
  assert.deepEqual(plain(notices), [t('ui.ai_found_claude_code_send_to_start')]);
});

test('before the first usage notice: signed out opens the sign-in card; signed in, unknown or missing goes on', async () => {
  let r = rig({ codex: 'out' });
  let explained = 0;
  assert.equal(await Gate.aiSignedOut(r.plugin, 'gpt-5.6-luna', { explained: () => { explained++; } }), true);
  assert.equal(explained, 1, 'the caller adds no notice of its own');
  assert.equal(cards.length, 1); assert.equal(cards[0].titleEl.text, t('ui.ai_setup_sign_in_title'));
  for (const answer of ['in', 'unknown', null]) {
    r = rig({ codex: answer });
    assert.equal(await Gate.aiSignedOut(r.plugin, 'gpt-5.6-luna'), false, String(answer));
    assert.equal(cards.length, 0);
  }
});

test('one tool signed out, the other usable: no model chosen takes the usable one; a chosen model keeps its own tool and gets its sign-in', async () => {
  let r = rig({ codex: 'out', claude: 'in' });
  assert.equal(await Gate.aiSignedOut(r.plugin, 'gpt-5.6-luna'), true);
  assert.equal(cards.length, 0); assert.equal(r.plugin.settings.cliModel, 'claude:sonnet');
  assert.deepEqual(plain(notices), [t('ui.ai_found_claude_code_send_to_start')]);
  r = rig({ codex: 'out', claude: 'in', settings: { cliModelChosen: true } });
  assert.equal(await Gate.aiSignedOut(r.plugin, 'gpt-5.6-luna'), true);
  assert.equal(r.plugin.settings.cliModel, 'gpt-5.6-luna');
  assert.equal(cards.length, 1); assert.match(textOf(cards[0].contentEl), /Codex/); assert.doesNotMatch(textOf(cards[0].contentEl), /Claude/);
});

test('a found tool never stops running work: the runtimes are only reset when nothing runs', async () => {
  const r = rig({ codex: 'in' });
  r.plugin.aiCalls.idle = false;
  assert.equal((await Gate.recheckAiTools(r.plugin)).state, 'ready');
  assert.equal(r.seen.resets, 0);
});

test('the terminal is explained step by step; the links for when it fails are folded', () => {
  for (const [system, key] of [['mac', 'ui.ai_setup_open_terminal_mac'], ['win', 'ui.ai_setup_open_terminal_windows'], ['linux', 'ui.ai_setup_open_terminal']]) {
    Object.assign(mocks.obsidian.Platform, { isMacOS: system === 'mac', isWin: system === 'win' });
    cards.length = 0;
    const r = rig();
    Gate.bookAiBlocked(r.plugin);
    const card = cards[0];
    assert.deepEqual(plain(findAll(card.contentEl, el => el.tag === 'li').map(el => el.text)), [t(key), t('ui.ai_setup_paste_install')]);
    buttons(card)[0].click();
    assert.equal(/curl/.test(textOf(card.contentEl)), system !== 'win'); assert.equal(/powershell/.test(textOf(card.contentEl)), system === 'win');
    const folded = findAll(card.contentEl, el => el.tag === 'details')[0];
    assert.equal(findAll(folded, el => el.tag === 'a').length, 3);
    assert.equal(findAll(card.contentEl, el => el.tag === 'a').length, 3, 'no link outside the fold');
  }
});

test('"Set its location" closes the card and opens the settings', () => {
  const { plugin, seen } = rig();
  Gate.bookAiBlocked(plugin);
  const link = findAll(cards[0].contentEl, el => el.tag === 'a' && el.text === t('ui.ai_setup_set_location'))[0];
  link.click();
  assert.equal(cards[0].open_, false); assert.equal(seen.settingsOpened, 1);
});

test('the runtime asks the tool\'s own status command and gives back only in, out or unknown', async () => {
  const { AiRuntimeService } = S.load('core/ai-runtime-service.ts');
  const runs = [];
  const service = new AiRuntimeService({
    codexPath: () => 'codex', claudePath: () => 'claude', clientVersion: () => '1', onLog() { assert.fail('nothing is logged'); },
    runStatus: async (executable, args) => { runs.push([executable, ...args]); return { code: 1, output: 'Not logged in' }; }
  });
  assert.equal(await service.signIn('codex', CODEX), 'out');
  assert.equal(await service.signIn('claude', CLAUDE), 'unknown');
  assert.deepEqual(plain(runs), [[CODEX, 'login', 'status'], [CLAUDE, 'auth', 'status']]);
});

test('once the usage notice of the tool is accepted, a send asks the tool nothing', async () => {
  const { plugin, seen } = rig({ codex: 'out', pending: false });
  assert.equal(await Gate.aiSignedOut(plugin, 'gpt-5.6-luna'), false);
  assert.deepEqual([seen.asked, cards.length], [[], 0]);
});
