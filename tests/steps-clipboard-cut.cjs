// 0.28 P5 (ticket 24): cut and paste of branches inside one map, in the real view. A cut records the branches and marks
// their cards; a paste of the exact string moves them (same notes, new parent, one history entry); anything else that
// reaches the clipboard or a failed match drops the mark and moves nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const nodePath = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('./build.cjs');
const { element, tick } = dom;

// One bundle that holds the view, the session and the ledger, so the test reads the same module state the view uses
// (a separate load of that module would get its own, empty WeakMap: a check on it would always see "no cut"). Same sandbox as support.cjs's load().
function loadWithState(overrides, windowValues) {
  const root = nodePath.resolve(__dirname, '..');
  const contents = "export * from './main'; export { sessionFor } from './experiences/visual-map/clipboard-session';";
  const code = buildSync({ stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: 'cut-entry.ts' }, external: ['obsidian', 'node:*'] }).outputFiles[0].text;
  const module = { exports: {} };
  const ob = { Component: class {}, MarkdownRenderChild: class {}, ...overrides.obsidian };
  vm.runInNewContext(code, { module, exports: module.exports, require: name => (name === 'obsidian' ? ob : require(name)), console, TextDecoder, TextEncoder, Blob, crypto: require('node:crypto').webcrypto, process, AbortController, document: windowValues.document, createSvg: windowValues.createSvg,
    Option: class { constructor(text, value) { this.tag = 'option'; this.text = text; this.value = value; this.cls = ''; this.children = []; this.attrs = {}; } }, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, window: { setTimeout, clearTimeout, ...windowValues } });
  return module.exports;
}

const MAP = 'Agent Workspace/Topics/map-p/Map.md';
const MIME = 'application/x-vam-branch';

// A DOM stand-in just big enough for the view: cards are plain objects, the content element knows its own.
const make = (tag, init = {}) => ({ tag, children: [], dataset: {}, style: {}, attrs: {}, handlers: new Map(), classes: new Set(String(init.cls ?? '').split(' ').filter(Boolean)), text: init.text, tabIndex: init.tabIndex, checked: false, focused: 0, isConnected: true,
  createDiv(value) { return this.createEl('div', typeof value === 'string' ? { cls: value } : value); },
  createSpan(value) { return this.createEl('span', typeof value === 'string' ? { cls: value } : value); },
  createEl(name, value = {}) { const child = make(name, value); child.parent = this; this.children.push(child); return child; },
  setAttr(name, value) { this.attrs[name] = value; }, addClass(...names) { names.forEach(name => this.classes.add(name)); }, removeClass(name) { this.classes.delete(name); },
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); }, addEventListener(name, handler) { this.handlers.set(name, handler); }, removeEventListener() {},
  setPointerCapture() {}, focus() { this.focused++; }, remove() { this.removed = true; }, getBoundingClientRect() { return { left: 0, right: 10, top: 0, bottom: 10 }; },
  querySelector() { return null; }, querySelectorAll() { return []; }, replaceWith() {} });

async function harness() {
  const { repo, app, contents } = fixture('en');
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings; app.scope = { appScope: true };
  const mapDoc = { id: 'map-p', title: 'Paste', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-p');
  const ids = {};
  const add = async (key, title, parent, initial = {}) => {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, parent ? 'inherited' : 'workspace', initial);
    Object.assign(created, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + mapDoc.nodes.length * 200 });
    mapDoc.nodes.push(created); ids[key] = created.id;
  };
  await add('root', 'Root'); await add('leaf', 'Leaf', 'root', { detail: 'Leaf detail text' }); await add('branch', 'Branch', 'root'); await add('kid', 'Kid', 'branch');
  await add('other', 'Other');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const notices = [];
  const Notice = dom.makeNotice(notices);
  const bundle = loadWithState({ obsidian: { ...obsidian, Notice, Modal: dom.makeModal(), setTooltip() {} } }, { createFragment: dom.createFragment });
  const { VisualAgentMapView } = bundle;
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: async work => { await work(); await view.mapWrite.hydrate(); }
  });
  const view = new VisualAgentMapView({ app }, plugin);
  const stage = make('div');
  // The "inside" flag stands for Element.contains: a card, the content element itself, or a control inside the view.
  const content = element('div');
  content.contains = node => !!node?.inside;
  view.path = MAP; view.map = await repo.readMap(MAP); view.mapCanvas.stageEl = stage; view.contentEl = content;
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  view.render = () => { view.mapCanvas.cardEls.clear(); stage.children = []; view.selection.moveTabStop(view.keyboardNav.defaultTabStop(view.map.nodes)); for (const n of view.map.nodes) view.renderNode(n); };
  await view.mapWrite.hydrate(); view.render();
  return { repo, app, contents, view, plugin, sessionFor: bundle.sessionFor, ids, notices, map: () => view.map, saved: () => repo.readMap(MAP), notes: () => view.notes, history: () => view.history.past.length };
}

const card = { inside: true, closest: () => null };
const textControl = { inside: true, closest: selector => (selector.includes('textarea') ? textControl : null) };
const chatPanel = { inside: true, closest: selector => (selector.includes('.vam-map-chat') ? chatPanel : null) };
const body = { inside: false, closest: () => null };
const clipboardEvent = (target, data = {}) => {
  const store = new Map(Object.entries(data));
  const event = { target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    clipboardData: { getData: type => store.get(type) ?? '', setData: (type, value) => store.set(type, value), store } };
  return event;
};
const copyOf = (h, ids, target = card) => {
  h.view.selection.setSelected(null); h.view.selection.replaceMulti([]);
  if (ids.length === 1) h.view.selection.setSelected(h.ids[ids[0]]); else for (const key of ids) h.view.selection.replaceMulti([...h.view.selection.state.multiSelected, h.ids[key]]);
  const event = clipboardEvent(target);
  h.view.mapClipboard.onClipboardEvent('copy', event);
  h.lastRaw = event.clipboardData.store.get(MIME);
  return event;
};
const pasteOf = (h, data, target = card) => { const event = clipboardEvent(target, data); h.view.mapClipboard.onClipboardEvent('paste', event); return event; };
const clipboardModule = load('experiences/visual-map/clipboard.ts', { obsidian });
const parse = text => JSON.parse(JSON.stringify(clipboardModule.parseClipboard(text)));
const files = h => [...h.contents.keys()].filter(p => p.endsWith('.md')).sort();
const cutOf = (h, ids, target = card) => {
  h.view.selection.setSelected(null); h.view.selection.replaceMulti([]);
  if (ids.length === 1) h.view.selection.setSelected(h.ids[ids[0]]); else for (const key of ids) h.view.selection.replaceMulti([...h.view.selection.state.multiSelected, h.ids[key]]);
  const event = clipboardEvent(target);
  h.view.mapClipboard.onClipboardEvent('cut', event);
  h.lastRaw = event.clipboardData.store.get(MIME);
  return event;
};
const parentOf = (h, key) => h.map().nodes.find(n => n.id === h.ids[key]).parentId;
const marked = h => Object.keys(h.ids).filter(key => h.view.mapCanvas.cardEls.get(h.ids[key])?.classes.has('is-cut'));

test('P5 cut: writes the private format, marks the source cards and names them "Cut", and changes nothing yet', async () => {
  const h = await harness();
  const event = cutOf(h, ['branch']);
  assert.equal(event.defaultPrevented, true);
  assert.equal(parse(event.clipboardData.store.get(MIME)).ok, true);
  assert.equal(event.clipboardData.store.get('text/plain'), '- Branch\n\t- Kid');
  assert.equal(h.history(), 0); assert.equal(h.map().nodes.length, 5);
  h.view.render();
  assert.deepEqual(marked(h).sort(), ['branch', 'kid']);
  const branchCard = h.view.mapCanvas.cardEls.get(h.ids.branch);
  const names = branchCard.attrs['aria-labelledby'].split(' ');
  assert.equal(names.length, 2, 'the accessible name has the title part and the cut part');
  const part = branchCard.children.find(c => c.id === names[1]);
  assert.equal(part.text, 'Cut'); assert.ok(part.classes.has('vam-card-label'));
  assert.equal(h.view.mapCanvas.cardEls.get(h.ids.leaf).classes.has('is-cut'), false);
});

test('card paint batches share the cut index; standalone card rendering still reads current clipboard state', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  const source = require('node:fs').readFileSync(nodePath.join(__dirname, '..', 'experiences', 'visual-map', 'view.ts'), 'utf8');
  const pass = require('node:fs').readFileSync(nodePath.join(__dirname, '..', 'experiences', 'visual-map', 'card-paint-pass.ts'), 'utf8');
  const partial = pass.slice(pass.indexOf('  rebuildLoadedCards('));
  const full = source.slice(source.indexOf('private paint(): void'), source.indexOf('private renderNode('));
  for (const batch of [partial, full]) {
    assert.match(batch, /this\.(cardPaintPass\s*\.)?drawCards\(cut =>/);
    assert.equal((batch.match(/this\.cardMarks\.cutIds\(\)/g) || []).length, 0, 'no card of the batch reads the cut index itself');
    assert.match(batch, /this\.renderNode\(node, cut\)/);
  }
  const shared = pass.slice(pass.indexOf('  drawCards(draw'), pass.indexOf('  rebuildLoadedCards('));
  assert.equal((shared.match(/this\.cardMarks\.cutIds\(\)/g) || []).length, 1, 'one cut index per batch');
  const cut = h.view.cardMarks.cutIds();
  const original = h.view.cardMarks.cutIds.bind(h.view.cardMarks);
  let reads = 0;
  h.view.cardMarks.cutIds = () => { reads++; return original(); };
  for (const node of h.map().nodes) h.view.renderNode(node, cut);
  assert.equal(reads, 0, 'shared membership does not allocate a set for every card');
  assert.deepEqual(marked(h).sort(), ['branch', 'kid']);
  h.sessionFor(h.plugin).cancelCut();
  h.view.renderNode(h.map().nodes.find(n => n.id === h.ids.branch));
  assert.equal(reads, 1);
  assert.equal(h.view.mapCanvas.cardEls.get(h.ids.branch).classes.has('is-cut'), false);
});

test('P5 cut then paste under another card moves the same notes: one history step, undo puts them back', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  const raw = h.lastRaw, filesBefore = files(h), pathsBefore = h.map().nodes.map(n => n.path);
  h.view.selection.setSelected(h.ids.other); h.view.selection.replaceMulti([]);
  const event = pasteOf(h, { [MIME]: raw });
  assert.equal(event.defaultPrevented, true);
  await until(() => parentOf(h, 'branch') === h.ids.other); await tick(); await tick();
  assert.equal(parentOf(h, 'kid'), h.ids.branch, 'the descendant stays with its branch');
  assert.equal(h.map().nodes.length, 5); assert.deepEqual(files(h), filesBefore, 'no file created or removed');
  assert.deepEqual(h.map().nodes.map(n => n.path), pathsBefore);
  assert.equal(h.history(), 1);
  assert.equal((await h.saved()).nodes.find(n => n.id === h.ids.branch).parentId, h.ids.other);
  assert.deepEqual(marked(h), [], 'the mark is gone after the move');
  await h.view.historyTravel.travel(false); await tick();
  assert.equal(parentOf(h, 'branch'), h.ids.root, 'undo restores the old parent');
});

test('P5 cut then paste with nothing selected moves the branch to the top level', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  const raw = h.lastRaw;
  h.view.selection.setSelected(null); h.view.selection.replaceMulti([]);
  pasteOf(h, { [MIME]: raw });
  await until(() => parentOf(h, 'branch') === null); await tick(); await tick();
  assert.equal(h.map().nodes.length, 5); assert.equal(h.history(), 1);
  const branch = h.map().nodes.find(n => n.id === h.ids.branch);
  assert.ok(branch.y > Math.max(...['root', 'leaf', 'other'].map(k => h.map().nodes.find(n => n.id === h.ids[k]).y)), 'laid out below the other trees');
  assert.equal(parentOf(h, 'kid'), h.ids.branch);
});

test('P5 cut, then copy something else, then paste: the source does not move and the mark is gone', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  const cutRaw = h.lastRaw;
  copyOf(h, ['leaf']);
  assert.deepEqual(marked(h), [], 'the mark goes at the copy');
  h.view.selection.setSelected(h.ids.other); h.view.selection.replaceMulti([]);
  // Pasting the old cut string now is not a match: it is only a payload, so it makes copies and moves nothing.
  pasteOf(h, { [MIME]: cutRaw });
  await until(() => h.map().nodes.length === 7); await tick(); await tick();
  assert.equal(parentOf(h, 'branch'), h.ids.root, 'the cut source stayed');
  assert.equal(h.history(), 1);
});

test('P5 cut, then a copy elsewhere in the window (outside the view), cancels the mark too', async () => {
  const h = await harness();
  cutOf(h, ['leaf']);
  h.view.render();
  assert.deepEqual(marked(h), ['leaf']);
  const outside = clipboardEvent(body); h.view.mapClipboard.onClipboardEvent('copy', outside);
  assert.deepEqual(marked(h), []);
  h.view.selection.setSelected(h.ids.other);
  pasteOf(h, { [MIME]: h.lastRaw });
  await until(() => h.map().nodes.length === 6); await tick(); await tick();
  assert.equal(parentOf(h, 'leaf'), h.ids.root, 'the leaf was copied, not moved');
});

test('P5 cut, then a paste of something else (a mismatch) drops the mark and moves nothing', async () => {
  const h = await harness();
  cutOf(h, ['leaf']);
  h.view.selection.setSelected(h.ids.other);
  pasteOf(h, { 'text/plain': 'something else' });
  await tick(); await tick();
  assert.deepEqual(marked(h), []);
  assert.equal(parentOf(h, 'leaf'), h.ids.root);
});

test('P5 cut: pasting into its own branch or a descendant is refused and the map stays as it was', async () => {
  const h = await harness();
  for (const target of ['branch', 'kid']) {
    cutOf(h, ['branch']);
    const raw = h.lastRaw, before = JSON.stringify(h.map().nodes);
    h.view.selection.setSelected(h.ids[target]); h.view.selection.replaceMulti([]);
    pasteOf(h, { [MIME]: raw });
    await tick(); await tick();
    assert.equal(JSON.stringify(h.map().nodes), before, `${target}: map unchanged`);
    assert.equal(h.history(), 0, `${target}: no history`);
    assert.equal(h.notices.at(-1), 'A branch cannot be pasted under itself, so nothing was moved. Select another card.');
    // A refused paste is a failed cut check: the dashed mark goes with the refusal, no Esc needed (UI audit bugfix-2).
    assert.deepEqual(marked(h), [], `${target}: the cut mark is cleared by the refusal`);
  }
});

test('P5 cut: a read-only map (presenting, topic selection mode) cannot be cut', async () => {
  const cases = {
    presenting: h => { h.view.presentationSession.presentation = { index: 0 }; },
    integration: h => { h.view.selection.toggleMultiSelect(); }
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const h = await harness();
    arrange(h);
    const event = cutOf(h, ['leaf']);
    assert.equal(event.defaultPrevented, false, name);
    assert.equal(event.clipboardData.store.size, 0, `${name}: nothing written`);
    assert.equal(h.notices.at(-1), 'Nothing was cut. End the presentation or switch from "Select" to "Drag", then cut again.', name);
    assert.equal(sessionOf(h).get(), null, `${name}: no cut recorded`);
  }
});

test('P5 cut: events in a text control, the chat panel or outside the view are not intercepted', async () => {
  const h = await harness();
  for (const target of [body, textControl, chatPanel]) {
    const event = cutOf(h, ['leaf'], target);
    assert.equal(event.defaultPrevented, false); assert.equal(event.clipboardData.store.size, 0);
  }
  assert.equal(sessionOf(h).get(), null);
});

test('P5 cut: when the source changed after the cut, the paste moves nothing and the mark goes', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  const raw = h.lastRaw;
  h.view.map.nodes.find(n => n.id === h.ids.kid).parentId = h.ids.root;
  await h.repo.saveMap(MAP, h.view.map);
  h.view.selection.setSelected(h.ids.other);
  pasteOf(h, { [MIME]: raw });
  await until(() => h.map().nodes.length === 7); await tick(); await tick();
  assert.equal(parentOf(h, 'branch'), h.ids.root, 'not moved');
  assert.deepEqual(marked(h), []);
});

function sessionOf(h) { return h.sessionFor(h.plugin); }

const escOf = (h, target = body) => {
  const event = { key: 'Escape', target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  h.view.contentEl.ownerDocument = { querySelector: () => null };
  h.view.mapCanvas.restoreMapFocus = () => {};
  h.view.onMapKeydown(event);
  return event;
};

test('P5 cut: Esc cancels the pending cut, the marks go, and a later paste does not move anything', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  h.view.render();
  assert.deepEqual(marked(h).sort(), ['branch', 'kid']);
  const raw = h.lastRaw;
  const event = escOf(h);
  assert.equal(event.defaultPrevented, true, 'Esc is still claimed as before');
  assert.deepEqual(marked(h), []);
  assert.equal(h.sessionFor(h.plugin).cancelCut(), false, 'no cut is pending any more');
  h.view.selection.setSelected(h.ids.other);
  pasteOf(h, { [MIME]: raw });
  await until(() => h.map().nodes.length > 5 || h.notices.length >= 0);
  assert.equal(parentOf(h, 'branch'), h.ids.root, 'the cut branch did not move');
});

test('P5 cut: Esc with a pending cut still clears the selection; Esc in a text control keeps the cut', async () => {
  const h = await harness();
  cutOf(h, ['branch']);
  escOf(h, textControl);
  assert.equal(h.sessionFor(h.plugin).cancelCut(), true, 'a field handles its own Esc; the cut stays');
  cutOf(h, ['branch']);
  escOf(h);
  assert.equal(h.view.selection.state.selected, null);
});
