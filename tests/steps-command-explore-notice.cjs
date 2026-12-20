// P5.8 #13 (command path): the palette command "AI explore" (map-ai-explore-selected) with the model's provider not ready
// says why with one Notice, as the chat does. Drives the command main.ts registers (its checkCallback), no direct helper call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');

async function registered(notices) {
  const { default: Plugin, VisualAgentMapView } = support.load('main.ts', { obsidian: { MarkdownView: class {}, ...support.obsidian, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment });
  const bare = new Plugin();
  const plugin = new Proxy(bare, { get: (target, key, receiver) => key in target || typeof key !== 'string' || !/^(register|add)/.test(key) ? Reflect.get(target, key, receiver) : () => ({ setAttribute() {}, addClass() {}, addEventListener() {} }) });
  const commands = [];
  plugin.manifest = { id: 'visual-agent-map', version: '0.0.0-test', dir: '' };
  const vault = {
    adapter: { exists: async () => false, list: async () => ({ files: [], folders: [] }), read: async () => '', write: async () => {}, mkdir: async () => {} },
    getAbstractFileByPath: () => null, read: async () => '', getMarkdownFiles: () => [], getFiles: () => [], getAllLoadedFiles: () => [], getRoot: () => ({ children: [] }), on: () => ({}),
    create: async () => {}, createFolder: async () => {}, modify: async () => {}, process: async () => {}, rename: async () => {}, trash: async () => {}, delete: async () => {}
  };
  let active = null;
  plugin.app = { vault, fileManager: { trashFile: async () => {}, renameFile: async () => {} }, metadataCache: { on: () => ({}), getFileCache: () => null },
    workspace: { onLayoutReady: callback => callback(), on: () => ({}), getLeavesOfType: () => [], getActiveFile: () => null, getActiveViewOfType: () => active, layoutReady: true }, loadLocalStorage: () => null, saveLocalStorage() {} };
  plugin.loadData = async () => ({ migrated: true, structureVersion: 2, workspaceInitialized: true, noteStylesFolder: 'WS/Styles' });
  plugin.saveData = async () => {};
  plugin.addCommand = command => { commands.push(command); return command; };
  await plugin.onload(); await plugin.ready; await new Promise(resolve => setImmediate(resolve));
  return { bare, commands, VisualAgentMapView, setActive: view => { active = view; } };
}

// `pinned` is the model an old card stored, which must not matter; `ready` lists what discovery reports.
async function run({ pinned, ready }) {
  const notices = [];
  const { bare, commands, setActive } = await registered(notices);
  const { VisualAgentMapView } = support.load('experiences/visual-map/view.ts', { obsidian: { ...support.obsidian, Notice: dom.makeNotice(notices) } });
  const root = support.node('root'), a = support.node('a', 'root');
  const doc = support.map([root, a]);
  bare.settings = { ...bare.settings, cliModel: 'gpt-test', language: 'en' };
  bare.refreshModelDiscovery = async provider => ({ provider, status: 'ready', models: provider === 'claude' ? ready.claude : ready.codex });
  bare.codexDiagnostic = () => ({ installed: true });
  bare.logs = { appendLog() {} };
  bare.repo = { readNote: async () => ({ model: pinned }) };
  const view = new VisualAgentMapView({ app: {} }, bare);
  view.map = doc;
  view.notes = new Map(doc.nodes.map(item => [item.id, { title: item.id, summary: '', status: 'completed' }]));
  view.mapQueue.enqueue = work => work();
  // The chat window itself is not under test: opening it records the card it opened for.
  view.topicChatWindows.openTopicChat = node => { view.topicChatRequest.topicChatOpen = { entry: { nodeId: node.id } }; };
  view.selection.setSelected('a');
  setActive(view);
  const command = commands.find(item => item.id === 'map-ai-explore-selected');
  assert.ok(command, 'control: main.ts registered the command');
  notices.length = 0;
  assert.equal(command.checkCallback(true), true, 'control: the command applies to the selected card');
  assert.equal(command.checkCallback(false), true);
  await new Promise(resolve => setTimeout(resolve, 50));
  return notices;
}

test('P5.8 #13: the AI explore command with the default model unavailable shows exactly one Notice naming the model', async () => {
  const notices = await run({ pinned: 'gpt-test', ready: { codex: [], claude: [] } });
  assert.equal(notices.length, 1, `exactly one Notice, got ${notices.length}`);
  assert.match(JSON.stringify(notices[0]), /not available|gpt-test/i);
});

test('P5.8 #13: an old card that stored a ready model still shows one Notice while the settings model is blocked', async () => {
  const notices = await run({ pinned: 'claude:sonnet', ready: { codex: [], claude: ['claude:sonnet'] } });
  assert.equal(notices.length, 1, `exactly one Notice, got ${notices.length}`);
});

test('P5.8 #13: an old card that stored an unavailable model shows no Notice while the settings model is ready', async () => {
  const notices = await run({ pinned: 'claude:gone', ready: { codex: ['gpt-test'], claude: ['claude:sonnet'] } });
  assert.equal(notices.length, 0, `no Notice, got ${JSON.stringify(notices)}`);
});

// "Build Bottom-up analysis tree" with several map tabs open: the map the user is on, not the first tab.
async function buildAnalysis({ onMap }) {
  const { bare, commands, setActive } = await registered([]);
  const opened = [];
  const tab = name => {
    const view = { openAnalysisBuild: () => opened.push(name), getState: () => ({}) };
    return { view, setViewState: async () => {} };
  };
  const first = tab('first'), second = tab('second');
  const workspace = bare.app.workspace;
  workspace.getLeavesOfType = type => (type === 'markdown' ? [] : [first, second]);
  workspace.revealLeaf = async () => {};
  workspace.setActiveLeaf = leaf => { setActive(leaf.view); };
  setActive(onMap ? second.view : null);
  commands.find(item => item.id === 'build-analysis-tree').callback();
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  return opened;
}

test('command Build Bottom-up analysis tree opens the build on the active map tab, not the first one', async () => {
  assert.deepEqual(await buildAnalysis({ onMap: true }), ['second']);
});

test('command Build Bottom-up analysis tree with no map tab active still brings a map forward and builds there', async () => {
  assert.deepEqual(await buildAnalysis({ onMap: false }), ['first']);
});

// B10: "Import outline" with two map tabs open adds to the map the user is on (or was last on), never the first tab.
async function importOutline({ on }) {
  const { bare, commands, VisualAgentMapView, setActive } = await registered([]);
  const opened = [];
  const shown = [];
  const tab = name => {
    const leaf = { setViewState: async () => {} };
    // A real map view's prototype, so the plugin's own checks see a map tab; only what the command reads is filled in.
    const own = { leaf, name, outlineImport: { openOutlineImport: () => opened.push(name) }, getState: () => ({}), syncOutline() {} };
    leaf.view = Object.create(VisualAgentMapView.prototype, Object.fromEntries(Object.entries(own).map(([key, value]) => [key, { value }])));
    return leaf;
  };
  const first = tab('first'), second = tab('second');
  const workspace = bare.app.workspace;
  workspace.getLeavesOfType = type => (type === 'markdown' ? [] : [first, second]);
  workspace.revealLeaf = async () => {};
  workspace.setActiveLeaf = leaf => { shown.push(leaf.view.name); setActive(leaf.view); };
  if (on === 'second' || on === 'note after second') bare.onActiveLeafChange(second);
  setActive(on === 'second' ? second.view : null);
  commands.find(item => item.id === 'import-outline').callback();
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  return { opened, shown };
}

test('B10: command Import outline adds to the active map tab, not the first one, and does not switch tabs', async () => {
  assert.deepEqual(await importOutline({ on: 'second' }), { opened: ['second'], shown: [] });
});

test('B10: command Import outline from a note tab goes to the map tab the user was last on and brings it forward', async () => {
  assert.deepEqual(await importOutline({ on: 'note after second' }), { opened: ['second'], shown: ['second'] });
});

test('B10: command Import outline with no map tab used yet still brings a map forward and opens there', async () => {
  assert.deepEqual(await importOutline({ on: 'none' }), { opened: ['first'], shown: ['first'] });
});
