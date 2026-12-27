// Two or three real maps (repository, views, undo) in one sandbox, without a screen: for what moves cards within a map or from one to another.
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator, until } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { element, tick } = dom;
const nodePath = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { buildSync } = require('./build.cjs');

// One bundle that holds the view, the session and the ledger, so the test reads the same module state the view uses
// (a separate load of those modules would get its own, empty WeakMaps). Same sandbox as support.cjs's load().
function loadWithState(overrides, windowValues) {
  const root = nodePath.resolve(__dirname, '..');
  const contents = "export * from './main'; export { ledgerFor } from './experiences/visual-map/cross-map-history'; export { sessionFor } from './experiences/visual-map/clipboard-session';";
  const code = buildSync({ stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: 'cross-cut-entry.ts' }, external: ['obsidian', 'node:*'] }).outputFiles[0].text;
  const module = { exports: {} };
  const ob = { Component: class {}, MarkdownRenderChild: class {}, ...overrides.obsidian };
  vm.runInNewContext(code, { module, exports: module.exports, require: name => (name === 'obsidian' ? ob : require(name)), console, TextDecoder, TextEncoder, Blob, crypto: require('node:crypto').webcrypto, process, AbortController, document: windowValues.document, createSvg: windowValues.createSvg,
    Option: class { constructor(text, value) { this.tag = 'option'; this.text = text; this.value = value; this.cls = ''; this.children = []; this.attrs = {}; } }, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, window: { setTimeout, clearTimeout, ...windowValues } });
  return module.exports;
}

const MIME = 'application/x-vam-branch';
const TOPICS = 'Agent Workspace/Topics';
const MAP_A = `${TOPICS}/map-a/Map.md`, MAP_B = `${TOPICS}/map-b/Map.md`, MAP_C = `${TOPICS}/map-c/Map.md`;
const A_PREFIX = `${TOPICS}/map-a/`, B_PREFIX = `${TOPICS}/map-b/`;

const folderOf = (path = '') => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const shared = (a, b) => { const x = a.split('/'), y = b.split('/'); let n = 0; while (n < x.length && n < y.length && x[n] === y[n]) n++; return n; };
// Like Obsidian: a full path wins, else the file with that name in the nearest folder.
function resolverFor(listFiles) {
  return (linkPath, fromPath) => {
    if (!linkPath) return undefined;
    const files = listFiles();
    if (files.includes(linkPath)) return linkPath;
    if (files.includes(`${linkPath}.md`)) return `${linkPath}.md`;
    if (linkPath.includes('/')) return undefined;
    const named = files.filter(path => { const name = path.slice(path.lastIndexOf('/') + 1); return name === linkPath || name === `${linkPath}.md`; });
    if (!named.length) return undefined;
    const from = folderOf(fromPath);
    return named.reduce((best, path) => (shared(folderOf(path), from) > shared(folderOf(best), from) ? path : best), named[0]);
  };
}
const make = (tag, init = {}) => ({ tag, children: [], dataset: {}, style: {}, attrs: {}, handlers: new Map(), classes: new Set(String(init.cls ?? '').split(' ').filter(Boolean)), text: init.text, tabIndex: init.tabIndex, checked: false, focused: 0, isConnected: true,
  createDiv(value) { return this.createEl('div', typeof value === 'string' ? { cls: value } : value); },
  createSpan(value) { return this.createEl('span', typeof value === 'string' ? { cls: value } : value); },
  createEl(name, value = {}) { const child = make(name, value); child.parent = this; this.children.push(child); return child; },
  setAttr(name, value) { this.attrs[name] = value; }, addClass(...names) { names.forEach(name => this.classes.add(name)); }, removeClass(name) { this.classes.delete(name); },
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); }, addEventListener(name, handler) { this.handlers.set(name, handler); }, removeEventListener() {},
  setPointerCapture() {}, focus() { this.focused++; }, remove() { this.removed = true; }, getBoundingClientRect() { return { left: 0, right: 10, top: 0, bottom: 10 }; },
  querySelector() { return null; }, querySelectorAll() { return []; }, replaceWith() {} });


async function harness() {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  app.metadataCache.getFirstLinkpathDest = (linkPath, fromPath) => {
    const path = resolverFor(() => [...contents.keys()])(linkPath, fromPath);
    return path === undefined ? null : app.vault.getAbstractFileByPath(path);
  };
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings; app.scope = { appScope: true };
  const docs = {};
  for (const [id, path] of [['map-a', MAP_A], ['map-b', MAP_B], ['map-c', MAP_C]]) {
    docs[id] = { id, title: id, version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
    await repo.ensureTopicFolders(`${TOPICS}/${id}`);
    await app.vault.create(path, core.serializeMap(docs[id]));
  }
  const a = docs['map-a'], b = docs['map-b'];
  const top = await repo.createNote('Top', 'gpt-6-luna', a, MAP_A, 'workspace');
  const p = await repo.createNote('P', 'gpt-6-luna', a, MAP_A, 'workspace', { detail: 'P detail' });
  const q = await repo.createNote('Q', 'gpt-6-luna', a, MAP_A, 'workspace');
  p.parentId = top.id; q.parentId = p.id; p.x = 400; q.x = 700;
  a.nodes.push(top, p, q);
  await repo.saveMap(MAP_A, a);
  contents.set(p.path, `${contents.get(p.path)}\nNext: [[Q]]\n`);
  const anchor = await repo.createNote('Anchor', 'gpt-6-luna', b, MAP_B, 'workspace');
  b.nodes.push(anchor);
  await repo.saveMap(MAP_B, b);
  await repo.rebuildDerivedData();
  const notices = [];
  const Notice = dom.makeNotice(notices);
  const bundle = loadWithState({ obsidian: { ...obsidian, Notice, Modal: dom.makeModal(), setTooltip() {} } }, { createFragment: dom.createFragment });
  const { VisualAgentMapView } = bundle;
  app.workspace = { ...app.workspace, requestSaveLayout() {} };
  const h = { repo, app, contents, notices, shown: Notice.all, errors: [], views: [], ids: { top: top.id, p: p.id, q: q.id, anchor: anchor.id }, paths: { top: top.path, p: p.path, q: q.path, anchor: anchor.path } };
  // Like the real plugin: writes run one after another, and every view re-reads when the queue step ends.
  let queue = Promise.resolve();
  const plugin = withExpansionCoordinator({
    app,
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: (_scope, scoped) => (scoped ?? repo).rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    closeStaleDetails() {}, syncOutline() {}, views: () => h.views,
    mutate(work) {
      const result = queue.then(async () => { await work(); for (const view of h.views) await view.mapDiskSync.synchronize(); });
      queue = result.catch(error => { h.errors.push(error); });
      return result;
    }
  });
  const open = async path => {
    const view = new VisualAgentMapView({ app }, plugin);
    const stage = make('div'), content = element('div');
    content.contains = node => !!node?.inside;
    view.path = path; view.map = await repo.readMap(path); view.mapCanvas.stageEl = stage; view.contentEl = content;
    view.mapCamera.focusNode = () => {}; view.openDetails = () => {};
    view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
    view.render = () => { view.mapCanvas.cardEls.clear(); stage.children = []; view.selection.moveTabStop(view.keyboardNav.defaultTabStop(view.map.nodes)); for (const n of view.map.nodes) view.renderNode(n); };
    await view.mapWrite.hydrate(); view.render();
    return view;
  };
  h.plugin = plugin; h.session = bundle.sessionFor(plugin); h.ledger = bundle.ledgerFor(plugin);
  h.viewA = await open(MAP_A); h.viewB = await open(MAP_B);
  h.views = [h.viewA, h.viewB];
  h.idle = async () => { for (let i = 0; i < 3; i++) { await queue; await tick(); } };
  return h;
}

const card = { inside: true, closest: () => null };
const clipboardEvent = (data = {}) => {
  const store = new Map(Object.entries(data));
  return { target: card, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    clipboardData: { getData: type => store.get(type) ?? '', setData: (type, value) => store.set(type, value), store } };
};

const WORDS = 'These two matter most';
const plain = value => JSON.parse(JSON.stringify(value));
/** Top holds P and Z; P holds Q (with a card below it), R and S. A bracket and a frame stand over Q and R, a text block hangs on Q. */
const markedMap = async () => {
  const h = await harness();
  for (const [title, parent, x, y] of [['R', 'p', 700, 300], ['S', 'p', 700, 600], ['Z', 'top', 400, 1200], ['Z1', 'z', 700, 1200], ['Q1', 'q', 1060, 0]]) {
    const note = await h.repo.createNote(title, 'gpt-6-luna', await h.repo.readMap(MAP_A), MAP_A, 'inherited');
    h.ids[title.toLowerCase()] = note.id;
    await h.repo.updateMap(MAP_A, map => { map.nodes.push({ ...note, parentId: h.ids[parent], x, y }); });
  }
  await h.repo.updateMap(MAP_A, map => { map.canvasItems = [
    { id: 'sum-1', kind: 'summary', parentId: h.ids.p, members: [h.ids.q, h.ids.r], text: WORDS },
    { id: 'frame-1', kind: 'boundary', members: [h.ids.q, h.ids.r], label: 'Old town' },
    { id: 'txt-1', kind: 'text', text: 'Book early', x: 1060, y: 200, parentId: h.ids.q }
  ]; });
  const view = h.viewA;
  view.map = await h.repo.readMap(MAP_A); await view.mapWrite.hydrate(); view.render();
  h.node = key => view.map.nodes.find(node => node.id === h.ids[key]);
  h.items = async () => plain((await h.repo.readMap(MAP_A)).canvasItems ?? []);
  h.said = async kind => (await h.items()).filter(item => item.kind === kind);
  h.back = async change => {
    const before = h.contents.get(MAP_A);
    await change(); await h.idle();
    assert.deepEqual(h.errors, []);
    const after = await h.items(), said = [...h.notices];
    await view.historyTravel.travel(false); await h.idle();
    assert.equal(h.contents.get(MAP_A), before, 'undo gives the map back');
    await view.historyTravel.travel(true); await h.idle();
    assert.deepEqual(await h.items(), after, 'redo does the same again');
    return { after, said, bracket: after.filter(item => item.kind === 'summary').map(({ parentId, members, text }) => ({ parentId, members, text })), words: after.filter(item => item.kind === 'text' && item.text === WORDS), frame: after.find(item => item.kind === 'boundary') };
  };
  return h;
};
module.exports = { load, fixture, core, obsidian, dom, tick, MIME, TOPICS, MAP_A, MAP_B, MAP_C, A_PREFIX, B_PREFIX, resolverFor, harness, markedMap, plain, WORDS, card, clipboardEvent };
