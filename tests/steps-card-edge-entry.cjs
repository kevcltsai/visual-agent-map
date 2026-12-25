// V3.3 A6: the selected card's edge entry "+ card" (show/hide matrix, one card per click, blank new name cancels). Real view + repository; DOM stand-in from support-dom.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until } = require('./support.cjs');
const dom = require('./support-dom.cjs');
// Sets the selection through the selection module: mode on or off, then the ticked topics; the picked topic is kept.
const setSelection = (view, mode, ids = [...view.selection.state.multiSelected]) => {
  const s = view.selection, keep = s.state.selected;
  if (s.state.multiSelectMode !== mode) s.toggleMultiSelect();
  s.setSelected(keep);
  return s.replaceMulti(ids);
};
const { element, tick } = dom;
// A card-sized DOM stand-in (one handler per event name, like the view's own selection tests).
const make = (tag, init = {}) => ({ tag, children: [], dataset: {}, style: {}, attrs: { ...(init.attr ?? {}) }, handlers: new Map(), classes: new Set(String(init.cls ?? '').split(' ').filter(Boolean)), text: init.text, tabIndex: init.tabIndex, checked: false, focused: 0, isConnected: true, closest() { return null; }, setCssProps(props) { Object.assign(this.style, props); }, classList: { add() {}, remove() {}, contains() { return false; } }, offsetLeft: 1e9, offsetTop: 1e9, offsetWidth: 1, offsetHeight: 1,
  createDiv(value) { return this.createEl('div', typeof value === 'string' ? { cls: value } : value); },
  createSpan(value) { return this.createEl('span', typeof value === 'string' ? { cls: value } : value); },
  createEl(name, value = {}) { const child = make(name, value); child.parent = this; this.children.push(child); return child; },
  setAttr(name, value) { this.attrs[name] = value; }, addClass(...names) { names.forEach(name => this.classes.add(name)); }, removeClass(name) { this.classes.delete(name); },
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); }, addEventListener(name, handler) { this.handlers.set(name, handler); }, removeEventListener() {},
  setPointerCapture() {}, focus() { this.focused++; make.last = this; make.onFocus?.(this); },
  select() { this.selectionStart = 0; this.selectionEnd = String(this.value ?? '').length; }, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }, remove() { this.removed = true; }, getBoundingClientRect() { return { left: 0, right: 10, top: 0, bottom: 10 }; },
  querySelector(selector) { if (!['.vam-card-title', '.vam-card-summary.is-inline-editable', '.vam-card-summary-add'].includes(selector)) return null; const wanted = selector.split('.').filter(Boolean); return findAll(this, i => i !== this && wanted.every(c => i.classes.has(c)))[0] ?? null; }, querySelectorAll() { return []; }, replaceWith() {}, after(el) { (this.afterEls ??= []).push(el); }, prepend(el) { this.children.unshift(el); }, appendChild(el) { this.children.push(el); } });
const findAll = (root, predicate) => [...(predicate(root) ? [root] : []), ...root.children.flatMap(c => findAll(c, predicate))];

class Setting {
  constructor(el) { this.el = el; }
  setName() { return this; } setDesc() { return this; }
  addButton(callback) { const b = { setButtonText(text) { this.text = text; return this; }, onClick(fn) { this.run = fn; return this; }, setDestructive() { return this; }, setWarning() { return this; } }; callback(b); (this.el.choiceButtons ??= []).push(b); return this; }
}
const modalNames = h => h.modals.map(m => m.constructor.name);
const MAP = 'Agent Workspace/Topics/map-k/Map.md';

async function harness({ language = 'en' } = {}) {
  const { repo, app, contents } = fixture(language);
  const settings = { ...DEFAULT_SETTINGS, language, cliModel: 'gpt-6-luna' };
  repo.settings = settings; app.scope = { appScope: true };
  const mapDoc = { id: 'map-k', title: 'Keys', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-k');
  const ids = {};
  const add = async (key, title, parent) => {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, parent ? 'inherited' : 'workspace');
    Object.assign(created, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + mapDoc.nodes.length * 200 });
    mapDoc.nodes.push(created); ids[key] = created.id;
  };
  await add('root', 'Root'); await add('leaf', 'Leaf', 'root'); await add('branch', 'Branch', 'root'); await add('kid', 'Kid', 'branch');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const notices = [], modals = [];
  const Base = dom.makeModal();
  class Modal extends Base { open() { modals.push(this); super.open(); } }
  const Notice = dom.makeNotice(notices);
  const { default: Plugin, VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice, Setting, setTooltip() {} } }, { createFragment: dom.createFragment, createSpan: value => make('span', typeof value === 'string' ? { cls: value } : value), createEl: (tag, value) => make(tag, value), requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {} });
  if (language !== 'en') {
    // This bundle has its own UI language; switch it the way a language change does.
    const lp = new Plugin(); lp.settings = { ...DEFAULT_SETTINGS, language: 'en' }; lp.saveData = async () => {}; lp.repo = { settings: lp.settings };
    lp.views = () => []; lp.coffeeViews = () => []; lp.refreshLocalizedEntrypoints = () => {}; lp.settingTab = { update() {}, refreshAfterLanguageChange() {} };
    await lp.changeLanguage(language);
  }
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), relevanceGrades: new Map(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    recordFailure: (_l, e) => String(e?.message ?? e),
    mutate: async work => { await work(); await view.mapWrite.hydrate(); }
  });
  const view = new VisualAgentMapView({ app }, plugin);
  const stage = make('div');
  view.path = MAP; view.map = await repo.readMap(MAP); view.mapCanvas.stageEl = stage; view.contentEl = element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {};
  const reload = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  let renders = 0;
  view.mapWrite.hydrate = reload;
  // Like the real render's tail: the live field takes focus once the cards are drawn.
  view.render = () => { renders++; view.cardTextEdit.suspendInlineName?.(); view.cardTextEdit.suspendInlineSummary?.(); build(); view.cardTextEdit.focusInlineName(); view.cardTextEdit.focusInlineSummary(); };
  const build = () => { view.mapCanvas.cardEls.clear(); stage.children = []; view.selection.resetTabStop(view.map.nodes.map(n => ({ id: n.id, parentId: n.parentId ?? null }))); for (const n of view.map.nodes) view.renderNode(n); };
  await reload(); build();
  const added = [];
  view.topicCreate.addNode = async (parent, title) => { added.push(parent ? parent.id : null); };
  const card = key => stage.children.find(c => c.dataset.nodeId === ids[key]);
  return { repo, app, contents, view, plugin, ids, notices, modals, stage, card, added, renders: () => renders, map: () => view.map, saved: () => repo.readMap(MAP), Notice, build };
}

const edgeOf = (h, key) => findAll(h.card(key), i => i.classes.has('vam-card-edge'))[0];
const addBtn = (h, key) => findAll(h.card(key), i => i.tag === 'button' && i.classes.has('vam-card-edge-add'))[0];
const click = btn => btn.handlers.get('click')({ stopPropagation() {}, preventDefault() {} });
const titleField = (h, key) => findAll(h.card(key), i => i.classes.has('vam-card-title-input'))[0];
const keys = (field, key) => field.handlers.get('keydown')({ key, isComposing: false, stopPropagation() {}, preventDefault() {} });
const realAdd = h => { delete h.view.topicCreate.addNode; };
const notesCount = h => [...h.contents.keys()].filter(p => p.startsWith('Agent Workspace/Topics/map-k/Notes/') && p.endsWith('.md')).length;

test('edge entry shows on a single editable selected card, with label, aria-label and its container', async () => {
  const h = await harness();
  const btn = addBtn(h, 'leaf');
  assert.ok(btn, 'button exists'); assert.equal(btn.text, '+ card');
  assert.ok(btn.attrs['aria-label'] && btn.attrs['aria-label'] !== 'ui.card_edge_add_label', 'aria-label is translated');
  assert.ok(edgeOf(h, 'leaf').children.includes(btn), 'button lives in the edge container');
  const zh = await harness({ language: 'zh-TW' });
  assert.equal(addBtn(zh, 'leaf').text, '＋ 卡片');
  const cn = await harness({ language: 'zh-CN' });
  assert.equal(addBtn(cn, 'leaf').text, '＋ 卡片');
});

test('edge entry is hidden in multi-select, presentation, book structure lock, notes loading and unmanaged maps', async () => {
  let h = await harness(); setSelection(h.view, true, [h.ids.leaf]); h.build();
  assert.equal(addBtn(h, 'leaf'), undefined, 'multi-select');
  h = await harness(); h.view.runAvailability.bookLock = () => ({ ai: false, structure: true }); h.build();
  assert.equal(addBtn(h, 'leaf'), undefined, 'book structure lock');
  h = await harness(); h.view.noteLoading.noteLoad = {}; h.build();
  assert.equal(addBtn(h, 'leaf'), undefined, 'notes loading');
  h = await harness(); h.view.path = 'Elsewhere/Map.md'; h.build();
  assert.equal(addBtn(h, 'leaf'), undefined, 'unmanaged map');
  h = await harness(); h.view.selection.setSelected(h.ids.root); h.view.presentationSession.startPresentation(); h.build();
  assert.equal(addBtn(h, 'root'), undefined, 'presentation');
  h = await harness(); h.view.notes.delete(h.ids.leaf); h.build();
  assert.equal(addBtn(h, 'leaf'), undefined, 'note not loaded');
});

test('clicking the edge entry adds a subtopic under the card with the real addNode; the toolbar has no Add (B08)', async () => {
  const h = await harness(); realAdd(h);
  const before = h.view.map.nodes.length;
  click(addBtn(h, 'leaf'));
  await until(() => h.view.map.nodes.length === before + 1);
  const made = h.view.map.nodes.find(n => n.parentId === h.ids.leaf);
  assert.ok(made, 'child under the clicked card');
  const h2 = await harness();
  // B08 (P1.8): the toolbar Add is gone; the edge + (above) and Cmd-Enter add a subtopic.
  assert.equal(findAll(h2.card('leaf'), i => i.classes.has('vam-add-child-tool')).length, 0, 'no toolbar Add');
  assert.ok(findAll(h2.card('leaf'), i => i.classes.has('vam-card-tool-style')).length === 1, 'the toolbar is drawn (its Style is there)');
});

test('two quick clicks make one card and one note; a stale old button after the repaint does nothing', async () => {
  const h = await harness(); realAdd(h);
  let creates = 0; const real = h.repo.createNote.bind(h.repo); h.repo.createNote = (...a) => { creates++; return real(...a); };
  const before = h.view.map.nodes.length, files = notesCount(h);
  const old = addBtn(h, 'leaf');
  click(old); click(old);
  await until(() => h.view.map.nodes.length === before + 1); await tick(); await tick();
  assert.equal(h.view.map.nodes.length, before + 1); assert.equal(creates, 1); assert.equal(notesCount(h), files + 1);
  click(old); await tick(); await tick();
  assert.equal(h.view.map.nodes.length, before + 1, 'stale button while the new name field is open'); assert.equal(creates, 1);
  assert.equal(h.view.topicCreate.edgeAddPending, false, 'flag released after addNode');
});

test('blank new-card name: Enter and blur both cancel the card and its file, with no redo', async () => {
  for (const how of ['enter', 'blur']) {
    const h = await harness(); realAdd(h);
    const before = h.view.map.nodes.length, files = notesCount(h);
    click(addBtn(h, 'leaf'));
    await until(() => h.view.map.nodes.length === before + 1 && h.view.cardTextEdit.inlineName?.createdStep);
    const made = h.view.map.nodes.find(n => n.parentId === h.ids.leaf);
    const field = titleField(h, made.id === undefined ? 'leaf' : 'leaf') ?? findAll(h.stage, i => i.classes.has('vam-card-title-input'))[0];
    field.value = '   ';
    if (how === 'enter') keys(field, 'Enter'); else field.handlers.get('blur')();
    await until(() => h.view.map.nodes.length === before); await tick(); await tick();
    assert.equal(h.view.map.nodes.length, before, how); assert.equal(notesCount(h), files, `${how}: no file left`);
    assert.equal(h.view.history.canRedo, false, `${how}: no redo`);
  }
});

test('Esc on a new card still cancels it (existing behaviour)', async () => {
  const h = await harness(); realAdd(h);
  const before = h.view.map.nodes.length;
  click(addBtn(h, 'leaf'));
  await until(() => h.view.map.nodes.length === before + 1 && h.view.cardTextEdit.inlineName?.createdStep);
  const field = findAll(h.stage, i => i.classes.has('vam-card-title-input'))[0];
  keys(field, 'Escape');
  await until(() => h.view.map.nodes.length === before); await tick(); await tick();
  assert.equal(h.view.history.canRedo, false);
});

test('Esc on a new card takes back only that card: a branch whose removal waited in the queue does not come back', async () => {
  const h = await harness(); realAdd(h);
  const before = h.view.map.nodes.length;
  click(addBtn(h, 'leaf'));
  await until(() => h.view.map.nodes.length === before + 1 && h.view.cardTextEdit.inlineName?.createdStep);
  const field = findAll(h.stage, i => i.classes.has('vam-card-title-input'))[0];
  const other = h.view.map.nodes.find(n => n.id === h.ids.branch);
  // One write at a time, as in the plugin.
  let last = Promise.resolve(); const { mutate } = h.view.plugin; h.view.plugin.mutate = work => (last = last.then(() => mutate(work)));
  // Pressed before Escape, written after it: a research run keeps the queue busy.
  let go; h.view.mapQueue.enqueue(() => new Promise(resolve => (go = resolve)));
  h.view.mapQueue.enqueue(() => h.view.topicRemoval.removeInQueue(other, true));
  keys(field, 'Escape');
  await tick(); go();
  let done = false; h.view.mapQueue.enqueue(async () => { done = true; });
  await until(() => done); await tick();
  const names = h.view.map.nodes.map(n => n.id);
  assert.deepEqual([h.ids.branch, h.ids.kid].filter(id => names.includes(id)), [], 'the removed branch stays removed');
});

test('the edge container sits on the side the children grow toward (layout direction), right by default', async () => {
  const h = await harness();
  assert.ok(edgeOf(h, 'leaf').classes.has('is-edge-right'), 'default right');
  for (const side of ['left', 'down', 'up']) {
    h.view.mapLayout.directionOf = () => side; h.build();
    assert.ok(edgeOf(h, 'leaf').classes.has(`is-edge-${side}`), side);
  }
  h.view.mapLayout.directionOf = () => 'balanced'; h.build();
  assert.ok(edgeOf(h, 'leaf').classes.has('is-edge-right'), 'non-axis layouts fall back to right');
});

test('the edge container holds only "+ card"; the empty canvas only "+ Add first card" (no AI card entry)', async () => {
  const h = await harness();
  assert.deepEqual(edgeOf(h, 'leaf').children.map(c => [...c.classes].find(x => /^vam-card-edge-(add|ai)$/.test(x))), ['vam-card-edge-add']);
  h.view.map.nodes = [];
  const box = make('div'); h.view.emptyMap.fillEmptyMap(box);
  assert.equal(findAll(box, i => i.classes.has('vam-empty-add')).length, 1);
  assert.equal(findAll(box, i => i.classes.has('vam-empty-add-ai')).length, 0);
});

// ---- B28-x: a name field that is hidden (zoom overview used to hide it) or never gets focus must not block later adds ----
test('B28-x: a new name field that never gets focus is closed after the grace period, so ten clicks in a row add ten cards', async () => {
  const h = await harness(); realAdd(h);
  const other = { tag: 'body' };
  const real = h.view.cardTextEdit.createInlineNameInput.bind(h.view.cardTextEdit);
  // The field is "hidden" like under is-zoom-overview before the fix: not visible, focus stays elsewhere.
  h.view.cardTextEdit.createInlineNameInput = (...a) => { const input = real(...a); input.ownerDocument = { activeElement: other }; input.checkVisibility = () => false; return input; };
  const before = h.view.map.nodes.length;
  for (let i = 1; i <= 10; i++) {
    click(addBtn(h, 'leaf'));
    await until(() => h.view.map.nodes.length === before + i);
    assert.ok(h.view.cardTextEdit.inlineName?.created, `card ${i}: naming is open right after the add`);
    click(addBtn(h, 'leaf')); await tick();
    assert.equal(h.view.map.nodes.length, before + i, `card ${i}: a click while the first is still being named adds nothing`);
    for (let w = 0; w < 40 && h.view.cardTextEdit.inlineName; w++) await new Promise(r => setTimeout(r, 25));
    assert.equal(h.view.cardTextEdit.inlineName, null, `card ${i}: the stuck name field was closed`);
  }
  assert.equal(h.view.map.nodes.length, before + 10);
  assert.equal(h.view.cardTextEdit.inlineNameGuardTimer, null, 'no timer left');
});

test('B28-x: a focused, visible name field is left alone; closing the view clears the guard timer', async () => {
  const h = await harness(); realAdd(h);
  const real = h.view.cardTextEdit.createInlineNameInput.bind(h.view.cardTextEdit);
  let field;
  h.view.cardTextEdit.createInlineNameInput = (...a) => { field = real(...a); field.ownerDocument = { get activeElement() { return field; } }; field.checkVisibility = () => true; return field; };
  click(addBtn(h, 'leaf'));
  await until(() => h.view.cardTextEdit.inlineName?.created && h.view.cardTextEdit.inlineNameGuardTimer !== null);
  await new Promise(r => setTimeout(r, 450));
  assert.ok(h.view.cardTextEdit.inlineName?.created, 'still naming after the grace period');
  h.view.render();
  assert.notEqual(h.view.cardTextEdit.inlineNameGuardTimer, null, 'a repaint re-arms the guard');
  h.view.onClose?.();
  await Promise.resolve();
  await new Promise(r => setTimeout(r, 450));
  assert.ok(h.view.cardTextEdit.inlineName?.created, 'closed view: the guard did not fire');
});

test('adding a card rebuilds only this map\'s notes: a note on another map stays byte-identical, the parent lists the new child', async () => {
  const h = await harness(); realAdd(h);
  const scopes = [];
  h.plugin.rebuildDerivedData = scope => { scopes.push(scope); return h.repo.rebuildDerivedData(scope); };
  // A note owned by no map, outside this map, that a whole-vault rebuild would rewrite (it lacks the css class).
  const foreign = 'Agent Workspace/Topics/other/Notes/Elsewhere.md';
  const text = '---\nagent-map-node: true\ntitle: Elsewhere\n---\n\n# Elsewhere\n';
  await h.app.vault.create(foreign, text);
  const before = h.view.map.nodes.length;
  click(addBtn(h, 'leaf'));
  await until(() => h.view.map.nodes.length === before + 1); await tick(); await tick();
  assert.equal(scopes.length, 1, 'one rebuild');
  assert.equal(typeof scopes[0], 'object', 'not the whole vault');
  assert.deepEqual([...scopes[0].roots], []);
  assert.equal(h.contents.get(foreign), text, 'other notes are not read into the rewrite');
  const made = h.view.map.nodes.find(n => n.parentId === h.ids.leaf);
  const leafNote = h.contents.get(h.view.map.nodes.find(n => n.id === h.ids.leaf).path);
  assert.ok(leafNote.includes(made.path.replace(/\.md$/, '')), 'the parent note lists the new child');
  assert.deepEqual([...scopes[0].paths].sort(), [h.view.map.nodes.find(n => n.id === h.ids.leaf).path, made.path].sort(), 'the parent and the new card');
});
