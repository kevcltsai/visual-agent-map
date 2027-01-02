// Shared helpers, fixtures and module loads for the unit/integration suites in tests/suites.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');
const path = require('node:path');
const { test: nodeTest } = require('node:test');
const directSuite = process.argv[1] && path.dirname(path.resolve(process.argv[1])) === path.join(__dirname, 'suites');
const layer = process.argv.find(value => value.startsWith('--layer='))?.split('=')[1] || (directSuite ? process.env.VAM_ISOLATED_TEST_LAYER : undefined);
if (layer && !['unit', 'integration'].includes(layer)) throw new Error('Unknown test layer');
// A test that never settles fails after this long instead of hanging the run; VAM_TEST_TIMEOUT_MS overrides it (the timeout test uses a tiny value), and options a test passes itself win.
const testTimeout = Number(process.env.VAM_TEST_TIMEOUT_MS) || 60000;
const register = (name, optionsOrFn, maybeFn) => {
  if (typeof optionsOrFn === 'function') nodeTest(name, { timeout: testTimeout }, optionsOrFn);
  else nodeTest(name, { timeout: testTimeout, ...optionsOrFn }, maybeFn);
};
const test = (name, optionsOrFn, maybeFn) => { if (!layer || layer === 'unit') register(name, optionsOrFn, maybeFn); };
const integrationTest = (name, optionsOrFn, maybeFn) => { if (!layer || layer === 'integration') register(name, optionsOrFn, maybeFn); };
const { buildSync, recordCachedEntry } = require('./build.cjs');
const { guardMapWords } = require('./support-map-words.cjs');
// Obsidian's own YAML options, so frontmatter in tests round-trips like the real app (not a one-line-per-key stub).
const YAML = require('yaml');
const root = path.resolve(__dirname, '..');
// main.js and the viewer bundle are build outputs, not committed. test:unit / test:integration make them; a bare
// `node --test <file>` on a fresh checkout needs `node scripts/build-bundle.mjs` first (this helper starts no process).
const missingBuild = ['main.js', 'experiences/sharing/viewer-bundle.generated.ts'].filter(file => !fs.existsSync(path.join(root, file)));
if (missingBuild.length) throw new Error(`${missingBuild.join(' and ')} not built: run node scripts/build-bundle.mjs (or npm run build) first.`);
// A clock of minutes that the program leaves running (what was read of another vault is kept for ten) must not hold the test run that long.
const patient = (...args) => { const timer = setTimeout(...args); if (args[1] >= 300_000) timer.unref?.(); return timer; };
/** A test loads the repository and the view as two programs; Obsidian has one. With VAM_TEST_OWN_DATA they share the register of card stores. */
const sharedStores = code => (process.env.VAM_TEST_OWN_DATA ? code.replace(/^(\s*)(var|const) stores = .*new WeakMap\(\);/m, '$1$2 stores = process.vamCardStores ??= new WeakMap();') : code);
/** Pictures that can be tried out are off in this version (core/live-figure-files.ts); their own tests run them switched on. */
let figuresOn = false;
const withFigures = async run => { figuresOn = true; try { return await run(); } finally { figuresOn = false; } };
/** A rename is followed by the program it happens in (core/moved-paths.ts); inside `withMoves` the repository and the view, two programs here, share what moved. */
let movesShared = false;
/** `scripts/fixed.mjs` plays these tests on the program from before the file was there. */
const followsMoves = () => movesShared && fs.existsSync(path.join(root, 'core/moved-paths.ts'));
const withMoves = async run => { movesShared = true; delete process.vamMovedPaths; try { return await run(); } finally { movesShared = false; delete process.vamMovedPaths; } };
const sharedMoves = code => (movesShared ? code.replace(/\b(movedPaths) = new MovedPaths\(\);/, '$1 = process.vamMovedPaths ??= new MovedPaths();') : code);
/** The folder of the view's map gets another name from outside, as the plugin answers it (main.ts): the view follows at once, the paths of the cards in the next write. */
async function renameMapFolder({ app, repo, view, mutate }, to) {
  const from = view.path.replace(/\/Map\.md$/, '');
  const pairs = app.vault.getMarkdownFiles().map(file => file.path).filter(at => at.startsWith(`${from}/`)).map(at => [at, to + at.slice(from.length)]);
  await app.vault.rename(app.vault.getAbstractFileByPath(from), to); process.vamMovedPaths?.moved(from, to);
  view.mapSync.relocate(new Map([[`${from}/Map.md`, `${to}/Map.md`]]));
  const moved = new Map(pairs);
  return mutate(async () => { await repo.updateMap(`${to}/Map.md`, map => { for (const node of map.nodes) node.path = moved.get(node.path) ?? node.path; }); view.mapSync.renamed(pairs, true); });
}
const switched = code => (figuresOn ? code.replace(/\b(LIVE_FIGURES) = false;/, '$1 = true;') : code);
function load(entry, overrides = {}, windowValues = {}, buildOptions = {}) {
  if (overrides.obsidian && !overrides.obsidian.Component) overrides = { ...overrides, obsidian: { ...overrides.obsidian, Component: class {} } };
  if (overrides.obsidian && !overrides.obsidian.addIcon) overrides = { ...overrides, obsidian: { ...overrides.obsidian, addIcon() {} } };
  if (overrides.obsidian && !overrides.obsidian.MarkdownRenderChild) overrides = { ...overrides, obsidian: { ...overrides.obsidian, MarkdownRenderChild: class {} } };
  const code = sharedMoves(switched(sharedStores(buildSync({ entryPoints: [path.join(root, entry)], external: ['obsidian', 'node:*'], ...buildOptions }).outputFiles[0].text)));
  const module = { exports: {} };
  vm.runInNewContext(code, { get activeWindow() { return windowValues.activeWindow; }, get activeDocument() { return windowValues.activeDocument ?? windowValues.document; }, module, exports: module.exports, require: name => overrides[name] || require(name), console, TextDecoder, TextEncoder, btoa, Blob, URL, Event, crypto: require('node:crypto').webcrypto, performance: require('node:perf_hooks').performance, process, AbortController, navigator: windowValues.navigator, CSS: windowValues.CSS, Node: windowValues.Node, document: windowValues.document, ResizeObserver: windowValues.ResizeObserver, createSvg: windowValues.createSvg, createEl: windowValues.createEl, createDiv: windowValues.createDiv, createSpan: windowValues.createSpan, Option: class { constructor(text, value) { this.tag = 'option'; this.text = text; this.value = value; this.cls = ''; this.children = []; this.attrs = {}; } }, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, window: { setTimeout: patient, clearTimeout, ...windowValues } });
  // The view reaches the running set, stop registry and pending suggestions only through plugin.topicRuns (04c): a plugin double gets a TopicRuns over its own fields.
  if (typeof module.exports.VisualAgentMapView === 'function') {
    const View = module.exports.VisualAgentMapView;
    return { ...module.exports, VisualAgentMapView: class extends View { constructor(leaf, plugin) { super(leaf, plugin && !('topicRuns' in plugin) ? attachTopicRuns(plugin) : plugin); } } };
  }
  return module.exports;
}
/** The shipped build: AIM was removed, so this is `load` (tests/suites/legacy-aim-map.cjs keeps its name for what it loads). */
const loadHidden = (entry, overrides = {}, windowValues = {}) => load(entry, overrides, windowValues);
// Cache evaluated modules without attributing their entire dependency graph to
// every test that imports this helper. Credit the actual consumer on each hit.
function loadCached(entry, cached, overrides = {}) {
  if (cached) { recordCachedEntry(entry); return cached; }
  return load(entry, overrides);
}
let core, layout, logging;
const node = (id, parentId = null, collapsed = false) => ({ id, parentId, path: `${id}.md`, x: 0, y: 0, collapsed });
const map = nodes => ({ id: 'map', title: '測試心智圖', version: 1, nodes, viewport: { x: 0, y: 0, zoom: 1 } });
const plain = obj => JSON.parse(JSON.stringify(obj));
const tree = () => [node('a'), node('b', 'a'), node('c', 'b'), node('d')];
let topicRunsModule;
/** The run module over a view-level plugin double: every port reads the double on use, like the real composition root. */
let noteStyleModule;
/**
 * A research as the tests drive it: resolves once the AI took the request, with `finished` for the end of the run, or null when it did
 * not start. The callbacks a test names are filled from the stages, the undo records and the outcome of the run.
 */
function researchHandle(plugin, begin, { done, failed, accepted, onWritten, onProofWritten, onImageWritten, textFinal, onTreeProposals, queueCharts, ...options }) {
  const { onStage, record } = options, { onBudgetExhausted, onDiscarded, ...pipeline } = options.pipeline ?? {};
  const heard = { text: onWritten, proof: onProofWritten, picture: onImageWritten };
  if (queueCharts) plugin.topicRuns.charts.ask = queueCharts;
  let took;
  const start = new Promise(resolve => { took = resolve; });
  const over = begin({
    ...options,
    ...(options.pipeline ? { pipeline } : {}),
    ...(queueCharts ? { charts: { map: () => options.map, record() {} } } : {}),
    record: write => { record?.(write); heard[write.kind]?.({ before: write.before, after: write.after }); },
    onStage: stage => {
      onStage?.(stage);
      if (stage.step === 'accepted') { accepted?.(); took(); }
      else if (stage.step === 'textFinal') textFinal?.(stage.result);
      else if (stage.step === 'proposals') onTreeProposals?.(stage.drafts, stage.refs);
    }
  }).then(outcome => {
    if (outcome.kind === 'written') return done?.(outcome.result);
    if (outcome.why === 'budget') onBudgetExhausted?.();
    if (outcome.why === 'outdated') onDiscarded?.();
    if (outcome.message !== undefined) failed?.(outcome.message, outcome.kind === 'stopped');
  });
  return Promise.race([start.then(() => ({ finished: over })), over.then(() => null)]);
}
/** Starts a research run straight on the plugin's run module, with no view: the callbacks a view would give are test stand-ins. */
function startResearch(plugin, node, options = {}) {
  return researchHandle(plugin, run => plugin.topicRuns.start(node.path, 'research', run), { notify: () => {}, ancestors: async () => '', userTexts: () => '', ...options });
}
/** Researches a card through the view with exactly this `request` instead of the one the view builds from the card. */
function runCard(view, node, { request = {}, runOnce, ...run } = {}) {
  const { topicRuns } = view.plugin;
  return researchHandle(view.plugin, ({ onStage, record, steer, ...options }) => {
    const start = topicRuns.start;
    topicRuns.start = (path, kind, built) => {
      topicRuns.start = start;
      return start.call(topicRuns, path, kind, { ...built, ...options, record: write => { built.record?.(write); record(write); }, request: { runStyle: built.request.runStyle, ...request }, runOnce });
    };
    return view.researchRun.researchCard(node, {
      choices: { referenceGroups: [], outputLanguage: request.outputLanguage ?? view.plugin.settings.language, switches: request.switches, runOnce },
      signal: request.signal ?? new AbortController().signal, plan: 'none', onStage, steer
    });
  }, run);
}
function attachTopicRuns(plugin) {
  if (plugin.topicRuns) return plugin;
  noteStyleModule = loadCached('ai/note-style-store.ts', noteStyleModule, { obsidian: module.exports.obsidian ?? {} });
  topicRunsModule = loadCached('experiences/visual-map/topic-run.ts', topicRunsModule, { obsidian: module.exports.obsidian ?? {} });
  const { NoteStyleStore: NoteStyleStoreClass } = noteStyleModule;
  const { TopicRuns: TopicRunsClass } = topicRunsModule;
  plugin.topicRuns = new TopicRunsClass({
    aiTasks: () => plugin.aiTasks ?? { chartEligible: () => false }, mutate: () => work => plugin.mutate ? plugin.mutate(work) : work(), progress: () => plugin.researchProgress,
    repository: () => plugin.repo, running: () => plugin.running ??= new Set(), activeTasks: () => plugin.activeTasks ??= new Map(), expanding: () => plugin.quickExpandPending, batches: () => plugin.expansionBatches,
    askModel: (...args) => plugin.askModel(...args), proof: () => plugin.proofPorts, image: () => plugin.imagePorts, stages: () => plugin.stagePorts, settings: () => plugin.settings, exchanges: () => plugin.exchanges, recordFailure: (label, error) => plugin.recordFailure ? plugin.recordFailure(label, error) : `${label}：${error?.message ?? error}`,
    runStyle: ({ note, outputLanguage, rewrite }) => (plugin.noteStyles ??= new NoteStyleStoreClass({ settings: () => plugin.settings, port: {}, save: async () => {} })).runStyle({ topic: { style: note.noteStyle, template: note.detailTemplateId, tone: note.toneId }, kind: note.topicKind ?? 'topic', outputLanguage, detail: note.detail, ...(rewrite ? { rewrite } : {}) }), resolveModel: runOnce => load('ai/model-resolution.ts').resolveTaskModel({ runOnce, current: { model: plugin.settings.cliModel, reasoning: repositoryModule().normalizeReasoningLevel(plugin.settings.cliReasoning) } }),
    clearOtherHistory: origin => { for (const view of plugin.views?.() ?? []) if (view !== origin) view.historyTravel.clearUndoHistory?.(); },
    refreshViews: () => { for (const view of plugin.views?.() ?? []) view.reloadAfterAiRun?.(); }
  });
  plugin.noteBackups ??= new (load('experiences/visual-map/note-backup.ts', { obsidian: module.exports.obsidian ?? {} }).NoteBackups)({ get app() { return plugin.repo.app; }, noteStyles: { folder: () => plugin.noteStyles?.folder?.() ?? 'Styles' } });
  plugin.backupBookNote ??= (path, content) => plugin.noteBackups.save(path, content);
  // The chart queue of the double stays the double's: the view-level tests spy on this call.
  if (plugin.addChartsAfterWrite) plugin.topicRuns.charts.addChartsAfterWrite = job => plugin.addChartsAfterWrite(job);
  return plugin;
}
/** Replaces the research run at the module seam (TopicRuns.start); the stub tells how it goes with `accepted`, `done` and `failed` and returns `{ finished }`, or null when it does not start. */
function researchSeam(view) {
  return { set run(stub) {
    const runs = view.plugin.topicRuns, original = runs.start.bind(runs);
    runs.start = async (path, kind, options) => {
      if (kind !== 'research') return original(path, kind, options);
      let outcome, taken = false;
      const handle = await stub(
        view.map?.nodes.find(node => node.path === path) ?? { path },
        result => { outcome = { kind: 'written', result }; },
        (message, stopped) => { outcome = { kind: stopped ? 'stopped' : 'failed', message }; },
        options.request, () => { taken = true; options.onStage?.({ step: 'accepted' }); }, options.runOnce, options
      );
      await handle?.finished;
      if (outcome?.kind === 'written') return outcome;
      return handle && taken ? outcome ?? { kind: 'failed' } : { ...outcome, kind: 'not_started' };
    };
  } };
}
function withExpansionCoordinator(plugin) {
  const { ShallowExpansionCoordinator } = load('experiences/visual-map/expansion-batch.ts');
  // As in the real plugin (main.ts): these are found under the path the map had and the one it has now.
  if (followsMoves()) { const { PathMap, PathSet } = load('core/moved-paths.ts'); plugin.expansionBatches = new PathMap(); plugin.quickExpandPending = new PathSet(); plugin.running = new PathSet(); }
  plugin.activeTasks ??= new Map(); if (!followsMoves()) plugin.expansionBatches = new Map(); plugin.quickExpandPending ??= new Set();
  // Background chart jobs belong to the real plugin; the view-level doubles only need the calls to exist.
  plugin.abortChartJobs ??= () => {}; plugin.addChartsAfterWrite ??= () => {};
  plugin.expansionCoordinator = new ShallowExpansionCoordinator(plugin.activeTasks, plugin.expansionBatches);
  attachTopicRuns(plugin);
  // The real plugin resolves the current model one way (ADR-021); a double over settings answers the same.
  plugin.currentModelChoice ??= () => ({ model: plugin.settings.cliModel, reasoning: repositoryModule().normalizeReasoningLevel(plugin.settings.cliReasoning) });
  const modelChoices = load('experiences/visual-map/model-choices.ts', { obsidian: { Notice: class {}, ...obsidian } });
  plugin.modelDiscoveryState ??= provider => ({ provider, status: 'ready', models: [], reasoningEfforts: {} });
  plugin.modelDiscovery ??= { state: provider => plugin.modelDiscoveryState(provider) };
  plugin.currentModelListeners ??= new Set();
  plugin.subscribeCurrentModel ??= listener => modelChoices.subscribeCurrentModel(plugin, listener);
  plugin.setCurrentModel ??= model => modelChoices.setCurrentModel(plugin, model);
  plugin.setCurrentReasoning ??= level => modelChoices.setCurrentReasoning(plugin, level);
  return plugin;
}
class TFolder { constructor(path) { this.path = path; this.name = path.split('/').at(-1); this.children = []; this.parent = null; } }
class TFile { constructor(path) { this.path = path; this.name = path.split('/').at(-1); this.basename = this.name.replace(/\.md$/, ''); this.extension = this.name.includes('.') ? this.name.split('.').at(-1) : ''; this.parent = null; this.stat = { mtime: Date.now() }; } }
// Obsidian caches what it parses from a note's frontmatter, and the fixture's getFileCache asks for it once per note per read; memoising by the text gives the same answers (the key is the content, so a changed note never hits). Callers get a copy, and a text that throws is not cached.
const yamlMemo = new Map();
function cachedParseYaml(text) {
  if (yamlMemo.has(text)) return structuredClone(yamlMemo.get(text));
  const parsed = YAML.parse(text, null, {});
  if (yamlMemo.size >= 20000) yamlMemo.clear();
  yamlMemo.set(text, structuredClone(parsed));
  return parsed;
}
const obsidian = { Platform: { isMacOS: false }, setIcon: (parent, name) => { parent.iconName = name; }, setTooltip() {}, displayTooltip() {}, Menu: class { addItem(callback) { callback({ setTitle() { return this; }, setIcon() { return this; }, setWarning() { return this; }, onClick() { return this; } }); return this; } addSeparator() { return this; } showAtMouseEvent() { return this; } onHide() {} },
  Scope: class { constructor(parent) { this.parent = parent; this.keys = []; } register(modifiers, key, func) { const handler = { modifiers, key, func, compiled: modifiers === null ? null : modifiers.map(m => (m === 'Mod' ? (obsidian.Platform.isMacOS ? 'Meta' : 'Ctrl') : m)).sort().join(',') }; this.keys.push(handler); return handler; } // Obsidian's Scope.handleKey (app.js 1.15.1), with register compiling "Mod" to Meta (macOS) or Ctrl as Keymap.compileModifiers does: a handler bound to a concrete key ends the search whatever it returns; only a catch-all (null, null) answering undefined passes the key on to the parent.
  handleKey(event, context) { for (const item of this.keys) { const mods = item.compiled; if (mods !== null && mods !== context.modifiers) continue; if (item.key && item.key !== context.vkey && !(context.key && item.key.toLowerCase() === context.key.toLowerCase())) continue; const result = item.func(event, context); if (result !== undefined || item.key !== null || item.modifiers !== null) return result; } if (this.parent) return this.parent.handleKey(event, context); } unregister(handler) { this.keys = this.keys.filter(item => item !== handler); } },
  TFile, TFolder, App: class {}, Plugin: class {}, ItemView: class { constructor(leaf) { this.app = leaf.app; } async setState() {} }, PluginSettingTab: class {}, Modal: class {}, FuzzySuggestModal: class {}, Notice: class { hide() {} }, FileSystemAdapter: class { getBasePath() { return '/vault'; } },
  normalizePath: value => value.replace(/\/+/g, '/').replace(/^\//, ''),
  parseYaml: cachedParseYaml,
  stringifyYaml: obj => YAML.stringify(obj, null, { nullStr: '', lineWidth: 0, aliasDuplicateObjects: false })
};
// Preserve shared module identity without evaluating unused product modules for basic helpers.
let repository;
const repositoryModule = () => movesShared ? load('repository.ts', { obsidian }) : (repository = loadCached('repository.ts', repository, { obsidian }));
function fixture(language = 'zh-TW', options = {}) {
  if (movesShared) delete process.vamMovedPaths; // another vault: nothing moved in it yet
  const { Repository, DEFAULT_SETTINGS } = repositoryModule();
  const files = new Map(), contents = new Map(), trashed = [], mapWords = guardMapWords(contents);
  const attach = item => { const folderPath = item.path.split('/').slice(0, -1).join('/'); item.parent = files.get(folderPath) || null; // Obsidian's vault tree hides dot-files and dot-folders; the adapter (disk) listing below still reports them.
    if (item.parent instanceof TFolder && !item.name.startsWith('.') && !item.parent.children.includes(item)) item.parent.children.push(item); };
  const renameTree = (from, to) => { const entries = Array.from(files.entries()).filter(([p]) => p === from || p.startsWith(`${from}/`)).sort((a, b) => a[0].length - b[0].length); for (const [old, item] of entries) { files.delete(old); if (item.parent?.children) item.parent.children = item.parent.children.filter(child => child !== item); const next = `${to}${old.slice(from.length)}`; item.path = next; item.name = next.split('/').at(-1); if (item instanceof TFile) { item.basename = item.name.replace(/\.md$/, ''); item.stat.mtime = Date.now(); const content = contents.get(old); contents.delete(old); contents.set(next, content); } files.set(next, item); } for (const [, item] of entries) attach(item); };
  const app = { vault: {
    configDir: '.obsidian',
    getAbstractFileByPath: p => files.get(p),
    getFileByPath: p => { const file = files.get(p); return file && !file.children ? file : null; },
    getMarkdownFiles: () => Array.from(files.values()).filter(file => file instanceof TFile && file.extension === 'md'),
    getFiles: () => Array.from(files.values()).filter(file => file instanceof TFile),
    read: async file => contents.get(file.path), cachedRead: async file => contents.get(file.path),
    createFolder: async p => { if (files.has(p)) throw new Error(`Folder already exists: ${p}`); const folder = new TFolder(p); files.set(p, folder); attach(folder); return folder; },
    create: async (p, content) => { assert.equal(files.has(p), false); const file = new TFile(p); files.set(p, file); contents.set(p, content); attach(file); return file; },
    readBinary: async file => contents.get(file.path), createBinary: async (p, content) => { assert.equal(files.has(p), false); const file = new TFile(p); files.set(p, file); contents.set(p, content); attach(file); return file; },
    process: async (file, change) => { const was = contents.get(file.path), now = change(was); mapWords.before(file.path); contents.set(file.path, now); mapWords.wrote(file.path, was, now); return now; },
    // Like Vault.append: it does not throw for a handle whose file is gone (trashed), it writes the path again as a new file holding only `data`.
    append: async (file, data) => { if (!files.has(file.path)) { files.set(file.path, file); contents.set(file.path, ''); attach(file); } contents.set(file.path, (contents.get(file.path) ?? '') + data); },
    // Moves without touching any link, like Obsidian's Vault.rename.
    rename: async (item, target) => renameTree(item.path, target),
    adapter: {
      exists: async p => files.has(p),
      mkdir: async p => { if (files.has(p)) throw new Error(`Folder already exists: ${p}`); const folder = new TFolder(p); files.set(p, folder); attach(folder); },
      append: async (p, data) => { if (!files.has(p)) throw new Error(`Missing file: ${p}`); contents.set(p, (contents.get(p) ?? '') + data); },
      rename: async (from, to) => renameTree(from, to),
      // The trash of the system takes a folder as it is; `trash` keeps the texts it was given, by their file names.
      trash: new Map(),
      async trashSystem(at) { for (const path of [...contents.keys()].filter(path => path.startsWith(`${at}/`))) { this.trash.set(path.split('/').pop(), contents.get(path)); files.delete(path); contents.delete(path); } files.delete(at); return true; },
      list: async p => ({ files: [...files.values()].filter(file => file instanceof TFile && file.parent?.path === p).map(file => file.path), folders: [...files.values()].filter(file => file instanceof TFolder && file.parent?.path === p).map(file => file.path) }),
      read: async p => { if (!contents.has(p)) throw new Error(`Missing file: ${p}`); return contents.get(p); },
      write: async (p, value) => { if (!files.has(p)) { const file = new TFile(p); files.set(p, file); attach(file); } contents.set(p, value); },
      process: async (p, change) => { if (!contents.has(p)) throw new Error(`Missing file: ${p}`); const next = change(contents.get(p)); contents.set(p, next); return next; }
    }
  }, metadataCache: { on: () => ({}), get fileCache() { return Object.fromEntries(Array.from(files.values()).filter(file => file instanceof TFile).map(file => [file.path, { mtime: file.stat.mtime, size: file.stat.size }])); }, getFileCache: file => { const text = contents.get(file.path) || ''; const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]; return { frontmatter: block ? obsidian.parseYaml(block) : {} }; }, getFirstLinkpathDest: link => { const key = link.replace(/\.md$/, ''); return Array.from(files.values()).find(file => file instanceof TFile && (file.basename === key || file.path.replace(/\.md$/, '') === key)) || null; } }, fileManager: { renameFile: async (item, target) => renameTree(item.path, target), trashFile: async item => { trashed.push(item.path); } } };
  // Opt-in link index: resolvedLinks is computed from the current text (frontmatter and body wikilinks), like Obsidian's.
  if (options.linkIndex) Object.defineProperty(app.metadataCache, 'resolvedLinks', { configurable: true, get: () => { const index = {}; for (const [path, text] of contents) { if (!(files.get(path) instanceof TFile) || !path.endsWith('.md')) continue; for (const match of String(text).matchAll(/!?\[\[([^\]|#\n]+)/g)) { const dest = app.metadataCache.getFirstLinkpathDest(match[1].trim()); if (!dest) continue; index[path] ||= {}; index[path][dest.path] = (index[path][dest.path] || 0) + 1; } } return index; } });
  const made = { app, contents, files, trashed, repo: new (options.Repository ?? Repository)(app, { ...DEFAULT_SETTINGS, language }) };
  return process.env.VAM_TEST_OWN_DATA ? ownDataFixture(made) : made;
}
/**
 * With VAM_TEST_OWN_DATA=1 every map of `fixture()` keeps its own data (core/card-store.ts), and `contents` gives a note as VAM reads it:
 * any test of cards then says whether a place reads or writes a note past the store.
 */
function ownDataFixture({ app, contents, ...made }) {
  const { keepingCardData, withCardBlock, withoutCardBlock } = load('core/card-data.ts', { obsidian });
  const { cards } = made.repo;
  const isMap = text => typeof text === 'string' && /^visual-agent-map:/m.test(text) && /```agent-map\s/.test(text);
  const kept = (path, text) => (isMap(text) ? withCardBlock(keepingCardData(contents.get(path) ?? '', text)) : text);
  // What a write leaves out on purpose (core/card-props.ts, DROPPED_PROPS) is left out here too, so before and after compare.
  const read = (path, text) => (typeof text !== 'string' || !path.endsWith('.md') ? text : isMap(text) ? withoutCardBlock(text) : cards.joined(path, text));
  const { create } = app.vault;
  app.vault.create = async (path, text) => { const file = await create(path, kept(path, text)); cards.touch(path); return file; };
  const under = path => [...contents.keys()].filter(key => key === path || key.startsWith(`${path}/`));
  for (const [owner, name] of [[app.vault, 'rename'], [app.fileManager, 'renameFile']]) {
    const move = owner[name];
    owner[name] = async (item, to) => { const from = item.path, moved = under(from); await move(item, to); for (const path of moved) cards.renamed(path, to + path.slice(from.length)); };
  }
  const entries = function* () { for (const [path, text] of contents) yield [path, read(path, text)]; };
  const shown = new Proxy(contents, { get(map, key) {
    if (key === 'get') return path => read(path, map.get(path));
    if (key === 'set') return (path, text) => { map.set(path, kept(path, text)); cards.touch(path); return shown; };
    if (key === 'delete') return path => { cards.touch(path); return map.delete(path); };
    if (key === 'raw') return map;
    if (key === 'entries' || key === Symbol.iterator) return entries;
    if (key === 'values') return function* () { for (const [, text] of entries()) yield text; };
    if (key === 'forEach') return visit => { for (const [path, text] of entries()) visit(text, path, shown); };
    const value = Reflect.get(map, key, map);
    return typeof value === 'function' ? value.bind(map) : value;
  } });
  cards.start();
  return { app, contents: shown, ...made };
}
async function topicNote(repo, title = '題目', model = 'model-a', id = 'map-a') {
  const mapDoc = { id, title: id, version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const mapPath = `Agent Workspace/Topics/${id}/Map.md`; await repo.ensureTopicFolders(`Agent Workspace/Topics/${id}`);
  return repo.createNote(title, model, mapDoc, mapPath, 'workspace');
}
/** Makes a note look like one from an older version that stored its own model (`model-source: manual`); nothing writes these lines any more. */
async function oldManualModel(repo, notePath, model, reasoning) {
  const file = repo.app.vault.getAbstractFileByPath(notePath);
  await repo.app.vault.process(file, text => text.replace(/^(model|model-source|reasoning-level):.*\n/gm, '').replace(/^---\n/, `---\nmodel: ${model}\nmodel-source: manual\n${reasoning ? `reasoning-level: ${reasoning}\n` : ''}`));
}
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const until = async predicate => { for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(r => setImmediate(r)); } throw new Error('condition not reached'); };
/** Ids of every registered language, read from the registry so a new language needs no test edit. */
const languageIds = () => load('i18n/languages.ts').LANGUAGES.map(item => item.id);
/** Dictionary text of the i18n facade plus every registered language file, for tests that scan translation keys and values. */
const i18nSource = (language) => [language ? [] : ['i18n.ts', ...languageIds().map(id => `i18n/${id}.ts`)], language ? [`i18n/${language}.ts`] : []].flat().map(file => require('node:fs').readFileSync(path.join(root, file), 'utf8')).join('\n');
/** One selection synthesis draft as the tests drive it: local research by default, and a failure is thrown to the caller. */
async function createIntegratedNode(view, title, sources, goal, options, flow) {
  let failure;
  await view.selectionSynthesis.startSelectionSynthesis(
    sources,
    { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', ...options, synthesisTitle: title, signal: flow?.controller?.signal ?? options?.signal },
    goal,
    message => { failure ??= new Error(message); },
    () => flow?.accepted?.(),
    flow?.observer,
    error => { failure = error; }
  );
  if (failure !== undefined) throw failure;
}
module.exports = { withFigures, withMoves, renameMapFolder, createIntegratedNode, loadHidden, startResearch, runCard, researchSeam, attachTopicRuns, i18nSource, languageIds, test, integrationTest, root, load, get core() { return core = loadCached('map-model.ts', core); }, get layout() { return layout = loadCached('map-layout.ts', layout); }, get logging() { return logging = loadCached('log-manager.ts', logging); }, node, map, plain, tree, withExpansionCoordinator, TFolder, TFile, obsidian, get Repository() { return repositoryModule().Repository; }, get DEFAULT_SETTINGS() { return repositoryModule().DEFAULT_SETTINGS; }, get normalizeReasoningLevel() { return repositoryModule().normalizeReasoningLevel; }, fixture, topicNote, oldManualModel, deferred, until };
