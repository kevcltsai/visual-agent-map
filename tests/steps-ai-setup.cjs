// Connecting an AI tool: the setup card (the makers' own pages, looking again when the user comes back) and "installed but not signed in".
// No process is started, no sign-in is touched and no AI is called: the tools' answers are given.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { element, findAll, makeNotice } = require('./support-dom.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const wait = () => new Promise(resolve => setTimeout(resolve, 0));
const notices = [], cards = [], opened = [];
class Modal {
  constructor(app) {
    this.app = app; this.titleEl = element('div'); this.contentEl = element('div'); this.focus = new Set();
    const win = { addEventListener: (_name, fn) => this.focus.add(fn), removeEventListener: (_name, fn) => this.focus.delete(fn) };
    Object.defineProperty(this.contentEl, 'ownerDocument', { value: { defaultView: win } });
    Object.defineProperty(this.contentEl, 'isConnected', { get: () => this.open_ });
  }
  open() { this.open_ = true; cards.push(this); this.onOpen(); }
  // Obsidian's Modal has a `win` of its own and clears it before onClose.
  close() { this.open_ = false; this.win = null; this.onClose(); }
}
class Setting {
  constructor(parent) { this.el = parent.createDiv(); this.nameEl = this.el.createDiv(); this.descEl = this.el.createDiv(); }
  setName(text) { this.nameEl.setText(text); return this; }
  addButton(build) {
    const buttonEl = this.el.createEl('button');
    const button = { buttonEl, setButtonText: text => { buttonEl.setText(text); return button; }, setCta: () => button,
      onClick: fn => { buttonEl.addEventListener('click', fn); return button; } };
    build(button); return this;
  }
}
const mocks = { obsidian: { ...S.obsidian, Modal, Setting, Notice: makeNotice(notices) } };
const globals = { open: (url, target) => { assert.equal(target, '_blank'); opened.push(url); } };
const Gate = S.load('experiences/visual-map/book-ai-gate.ts', mocks, globals);
const SignIn = S.load('core/ai-sign-in.ts');
const Pages = S.load('core/ai-official-pages.ts');
const Desktop = S.load('core/desktop-app-tools.ts');
const { t } = S.load('i18n.ts');

const CODEX = '/Users/a/.local/bin/codex', CLAUDE = '/Users/a/.local/bin/claude';
function rig({ codex = null, claude = null, settings = {}, pending = true, inApp = false } = {}) {
  notices.length = 0; cards.length = 0; opened.length = 0;
  const now = { codex, claude }, seen = { resets: 0, refreshed: [], asked: [] };
  const plugin = {
    app: {}, settings: { cliModel: 'gpt-5.6-luna', ...settings }, currentModelListeners: new Set(), aiCalls: { idle: true },
    codexDiagnostic: () => ({ executable: CODEX, installed: now.codex !== null }),
    claudeDiagnostic: () => ({ executable: CLAUDE, installed: now.claude !== null, ...(inApp ? { inApp } : {}) }),
    usageNoticePending: () => pending,
    currentModelChoice: () => ({ model: plugin.settings.cliModel }),
    aiRuntime: { runtimeFor: model => ({ capabilities: { id: model.startsWith('claude:') ? 'claude' : 'codex' } }), signIn: async provider => { seen.asked.push(provider); return now[provider]; }, reset: () => { seen.resets++; } },
    refreshModelDiscovery: async provider => { seen.refreshed.push(provider); },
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

test('Windows: a missing tool is seen as missing, and one installed while Obsidian is open is found where the installer puts it', () => {
  const { AiRuntimeService, windowsExecutableCandidates } = S.load('core/ai-runtime-service.ts');
  const env = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', USERPROFILE: 'C:\\Users\\a', PATH: 'C:\\Windows;D:\\tools' };
  const codex = 'C:\\Users\\a\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe', claude = 'C:\\Users\\a\\.local\\bin\\claude.exe';
  assert.ok(windowsExecutableCandidates('codex', env).includes(codex)); assert.ok(windowsExecutableCandidates('claude', env).includes(claude));
  assert.ok(windowsExecutableCandidates('codex', env).includes('D:\\tools\\codex.exe'));
  assert.deepEqual(plain(windowsExecutableCandidates('D:\\x\\codex.cmd', env)), ['D:\\x\\codex.cmd']);
  // npm gives a .cmd, which is not started without a shell: the program inside the package is found.
  const more = windowsExecutableCandidates('claude', { ...env, APPDATA: 'C:\\Users\\a\\AppData\\Roaming' });
  assert.ok(more.includes('C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'));
  assert.ok(more.includes('C:\\Users\\a\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe'));
  const files = new Set();
  const service = new AiRuntimeService({ codexPath: () => 'codex', claudePath: () => 'claude', clientVersion: () => '1', onLog() {}, windows: true,
    probe: { listDirectory: () => [], firstExisting: list => list.find(path => files.has(path)) ?? null } });
  assert.equal(service.diagnostic('codex').installed, false);
  files.add('D:\\x\\codex.exe');
  assert.deepEqual(plain(service.diagnostic('D:\\x\\codex.exe')), { executable: 'D:\\x\\codex.exe', installed: true });
});

test('only the desktop app is installed: its tool is found, newest version first, in every layout seen so far', () => {
  const app = '/Users/a/Library/Application Support/Claude/claude-code';
  const mac = { [app]: ['2.1.99', '2.1.354'], [`${app}/2.1.354`]: ['b8af'], [`${app}/2.1.99`]: ['claude.app'] };
  const list = tree => directory => tree[directory] ?? [];
  const claude = plain(Desktop.desktopAppCandidates('claude', { HOME: '/Users/a' }, false, list(mac)));
  const program = 'claude.app/Contents/MacOS/claude';
  assert.ok(claude.indexOf(`${app}/2.1.354/b8af/${program}`) >= 0);
  assert.ok(claude.indexOf(`${app}/2.1.354/b8af/${program}`) < claude.indexOf(`${app}/2.1.99/${program}`));
  assert.ok(Desktop.desktopAppCandidates('codex', {}, false, list({})).includes('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'));
  const local = 'C:\\L', data = `${local}\\Claude-Data`, versions = `${data}\\claude_x\\claude-code`;
  const windows = { [data]: ['claude_x', 'other'], [versions]: ['2.1.3'], [`${versions}\\2.1.3`]: ['a3'] };
  assert.ok(Desktop.desktopAppCandidates('claude', { LOCALAPPDATA: local }, true, list(windows)).includes(`${versions}\\2.1.3\\a3\\claude.exe`));
  assert.deepEqual(plain(Desktop.desktopAppCandidates('/own/path/claude', { HOME: '/Users/a' }, false, list(mac))), []);
});

test('a tool of its own is taken before the one in a desktop app; a path the user set is never replaced', () => {
  const { AiRuntimeService } = S.load('core/ai-runtime-service.ts');
  const files = new Set(['/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex']);
  const service = new AiRuntimeService({ codexPath: () => 'codex', claudePath: () => 'claude', clientVersion: () => '1', onLog() {}, windows: false,
    probe: { listDirectory: () => [], firstExisting: list => list.find(path => files.has(path)) ?? null } });
  assert.deepEqual(plain(service.diagnostic('codex')), { executable: [...files][0], installed: true, inApp: true });
  assert.equal(service.resolveExecutable('codex'), [...files][0]);
  assert.equal(service.diagnostic('/gone/codex').installed, false);
  files.add('/usr/local/bin/codex');
  assert.deepEqual(plain(service.diagnostic('codex')), { executable: '/usr/local/bin/codex', installed: true });
  assert.equal(service.resolveExecutable('codex'), '/usr/local/bin/codex');
});

test('nothing installed: one sentence and two buttons to the official pages, no steps or commands; a second send opens no second card', () => {
  const { plugin } = rig();
  assert.equal(Gate.bookAiBlocked(plugin), true);
  assert.equal(Gate.bookAiBlocked(plugin), true);
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.equal(card.titleEl.text, t('ui.ai_setup_title'));
  assert.equal(textOf(card.contentEl), [t('ui.ai_setup_intro'), t('ui.ai_setup_install_codex'), t('ui.ai_setup_install_claude'), t('ui.ai_setup_optional')].join('\n'));
  for (const button of buttons(card)) button.click();
  assert.deepEqual(opened, ['https://learn.chatgpt.com/docs/codex/cli', 'https://code.claude.com/docs/en/setup']);
  assert.equal(card.open_, true, 'it waits for the user to come back');
});

test('the Claude Code pages open in the interface language, and README and INSTALL link to the same pages', () => {
  assert.equal(Pages.aiOfficialPage('claude', 'install', 'zh-TW'), 'https://code.claude.com/docs/zh-TW/setup');
  const fs = require('node:fs'), path = require('node:path');
  for (const [file, times] of [['README.md', 1], ['README.zh-TW.md', 1], ['INSTALL.md', 4]]) {
    const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const provider of ['codex', 'claude']) assert.equal(text.split(`(${Pages.aiOfficialPage(provider, 'install', 'en')})`).length - 1, times, `${file} ${provider}`);
    assert.doesNotMatch(text, /developers\.openai\.com\/codex|docs\.anthropic\.com/, file);
  }
});

test('coming back: still nothing keeps the card and says so; a signed-in tool closes it with one notice and sends nothing', async () => {
  const { plugin, now, seen } = rig();
  Gate.bookAiBlocked(plugin);
  const card = cards[0];
  await comeBack(card);
  assert.equal(card.open_, true);
  assert.match(textOf(card.contentEl), new RegExp(t('ui.ai_setup_not_found_yet')));
  assert.deepEqual([notices.length, seen.resets, seen.refreshed.length], [0, 0, 0]);
  now.codex = 'in';
  await comeBack(card);
  assert.equal(card.open_, false); assert.equal(card.focus.size, 0, 'it stops listening');
  assert.deepEqual(plain(notices), [t('ui.ai_found_codex_send_to_start')]);
  assert.equal(seen.resets, 1); assert.deepEqual(seen.refreshed.sort(), ['claude', 'codex']);
});

test('closing the card tells the chat that opened it, once, also when a tool was found', async () => {
  let closed = 0; const back = () => { closed++; };
  let r = rig(); Gate.bookAiBlocked(r.plugin, back); cards[0].close(); assert.equal(closed, 0, 'after Obsidian has put the focus back'); await wait(); assert.equal(closed, 1);
  r = rig({ codex: 'out' }); await Gate.aiSignedOut(r.plugin, 'gpt-5.6-luna', { cardClosed: back }); r.now.codex = 'in'; await comeBack(cards[0]); assert.equal(closed, 2, 'the sign-in card, closed by a tool that was found');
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
  buttons(card)[0].click();
  assert.deepEqual(opened, ['https://code.claude.com/docs/en/authentication']);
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

test('only the Claude app, not signed in for the command line: the install page comes first, not a sign-in page about a command it lacks', async () => {
  const { plugin } = rig({ claude: 'out', inApp: true });
  assert.deepEqual(plain(await Gate.recheckAiTools(plugin)), { state: 'missing', tools: ['codex', 'claude'] });
});

test('the guide of one tool (settings) shows that tool only, and checks it when the user comes back', async () => {
  const Guides = S.load('experiences/visual-map/ai-setup-guides.ts', mocks, globals);
  const { plugin, now } = rig();
  plugin.refreshModelDiscovery = async () => ({ status: 'ready' });
  Guides.openClaudeSetupGuide(plugin);
  assert.deepEqual(buttons(cards[0]).map(button => button.text), [t('ui.ai_setup_install_claude')]);
  now.claude = 'in';
  await comeBack(cards[0]);
  assert.equal(cards[0].open_, false);
  assert.deepEqual(plain(notices), [t('ui.claude_cli_found_0', CLAUDE)]);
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
