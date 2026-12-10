// Plugin wiring and end-to-end log behavior.
const assert = require('node:assert/strict');
const { nodeFsAdapter } = require('../support-fs-adapter.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, integrationTest, root, load, obsidian } = require('../support.cjs');

test('debug log command opens the custom modal and exposes copy and clear actions', () => {
  const source = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'ui/modals/debug-log-modal.ts'), 'utf8');
  assert.match(source, /addLocalizedCommand\("open-debug-log"/); assert.match(source, /new DebugLogModal\(this\.app, this\.logs, this\.exchanges/);
  assert.match(modal, /navigator\.clipboard\.writeText/); assert.match(modal, /this\.logs\.clear\(\)/);
  assert.match(modal, /ui\.debug_log/);
  assert.match(modal, /this\.logs\.subscribe/);
  assert.match(source, /codexReadyForAi\(\)/);
  assert.match(source, /ui\.codex_app_server_is_ready_0/);
  // The research run, with its failure log line, moved from the view into the run module.
  assert.match(fs.readFileSync(path.join(root, 'experiences/visual-map/topic-run.ts'), 'utf8'), /log\.ai_task_failed/);
});
integrationTest('AI exchange logging captures the sent payload, raw reply and parse failure', async () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const { AiExchangeLog } = load('ai-exchange-log.ts');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-ai-capture-'));
  try {
    const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
    plugin.settings.aiExchangeLoggingEnabled = true;
    plugin.exchanges = new AiExchangeLog(nodeFsAdapter, path.join(directory, 'exchanges.json'), error => assert.fail(String(error)));
    let reply = '{"summary":"done","detail":"details","suggestions":[],"visualReferences":[]}';
    plugin.runtime = () => ({ runTask: async (prompt, model, effort, _schema, controls) => { controls.onRequest({ input: prompt, model, effort }); return reply; } });
    const context = { title: 'Private topic', summary: 'private summary', rules: '', detail: '', task: 'Analyze this', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' };
    await plugin.askModel(context, 'test-model', 'low');
    reply = 'invalid raw answer';
    await assert.rejects(plugin.askModel(context, 'test-model', 'low'));
    await plugin.exchanges.flush();
    const entries = plugin.exchanges.getEntries();
    assert.equal(entries.length, 2);
    assert.match(entries[0].request, /private summary/); assert.match(entries[0].response, /"summary":"done"/); assert.equal(entries[0].status, 'parsed');
    assert.equal(entries[1].response, 'invalid raw answer'); assert.equal(entries[1].status, 'failed'); assert.match(entries[1].error, /Parsing the AI reply/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
integrationTest('turning exchange logging off during a task stops recording its reply', async () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const { AiExchangeLog } = load('ai-exchange-log.ts');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-ai-toggle-'));
  try {
    const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
    plugin.settings.aiExchangeLoggingEnabled = true;
    plugin.exchanges = new AiExchangeLog(nodeFsAdapter, path.join(directory, 'exchanges.json'), error => assert.fail(String(error)));
    let release;
    plugin.runtime = () => ({ runTask: async (_prompt, _model, _effort, _schema, controls) => {
      controls.onRequest({ input: 'sent prompt' });
      return new Promise(resolve => { release = resolve; });
    } });
    const context = { title: 'Topic', summary: '', rules: '', detail: '', task: 'task', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' };
    const running = plugin.askModel(context, 'test-model', 'low');
    await new Promise(resolve => setTimeout(resolve, 0));
    plugin.settings.aiExchangeLoggingEnabled = false;
    release('{"summary":"done","detail":"private answer","suggestions":[],"visualReferences":[]}');
    await running; await plugin.exchanges.flush();
    const entry = plugin.exchanges.getEntries()[0];
    assert.match(entry.request, /sent prompt/);
    assert.equal(entry.response, '');
    assert.equal(entry.status, 'sent');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
integrationTest('a Markdown selection reply that arrives after Stop is logged as failed without being received', async () => {
  const { Plugin, prepareStep, annotateStep } = load('tests/fixtures/entries/markdown-call.ts', { obsidian });
  const { AiExchangeLog } = load('ai-exchange-log.ts');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-markdown-stop-'));
  try {
    const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
    plugin.settings.aiExchangeLoggingEnabled = true;
    plugin.exchanges = new AiExchangeLog(nodeFsAdapter, path.join(directory, 'exchanges.json'), error => assert.fail(String(error)));
    const stop = new AbortController();
    plugin.aiRuntime.codex = () => ({ runTask: async (_prompt, _model, _effort, _schema, controls) => { controls.onRequest({ input: 'sent prompt' }); stop.abort(); return 'late reply'; } });
    const prepared = prepareStep(annotateStep, { note: 'Selected text', mode: 'full', targets: [{ id: 't1', kind: 'text', from: 0, to: 13, original: 'Selected text', annotations: [{ id: 'a1', quote: 'Selected text', instruction: 'Condense' }] }], language: 'English' });
    await assert.rejects(plugin.runMarkdownContextAi(prepared, 'test-model', stop.signal));
    await plugin.exchanges.flush();
    const [entry] = plugin.exchanges.getEntries();
    assert.equal(entry.step, 'markdown.annotate@1'); assert.match(entry.request, /sent prompt/);
    assert.equal(entry.response, ''); assert.equal(entry.status, 'failed');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
