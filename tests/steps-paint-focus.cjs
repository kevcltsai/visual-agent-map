// Packet 1 (characterization): the REAL VisualAgentMapView.render()/paint() runs over the focus-model DOM; only the heavy middle
// (card builder, pan, viewport, edges, chat, covers, outline, setViewState, layout settle) is replaced by instance overrides.
// The tail restorers are wrapped by spies, so these tests pin phase order and where keyboard focus lands after a redraw.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { Doc, El } = require('./support-focus-dom.cjs');

// The shared El only knows `.class`, `tag` and `[tabindex]`; paint also asks for compounds, descendants and [data-*="x"].
const compound = (el, sel) => {
  const re = /(\.[\w-]+)|(\[[\w-]+(?:="[^"]*")?\])|([a-z][\w-]*)/gi;
  let m, any = false;
  while ((m = re.exec(sel))) {
    any = true;
    if (m[1]) { if (!el.classes.has(m[1].slice(1))) return false; }
    else if (m[2]) {
      const [, name, value] = /\[([\w-]+)(?:="([^"]*)")?\]/.exec(m[2]);
      const data = name.startsWith('data-') ? name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase()) : null;
      const have = data ? el.dataset[data] : el.attrs[name];
      if (value === undefined ? have === undefined : String(have) !== value) return false;
    } else if (el.tagName !== m[3].toUpperCase()) return false;
  }
  return any;
};
El.prototype.matches = function (selector) {
  return selector.split(',').map(s => s.trim()).some(s => compound(this, s));
};
El.prototype.querySelectorAll = function (selector) {
  const out = [];
  for (const part of selector.split(',').map(x => x.trim())) {
    const steps = part.split(/\s+/);
    for (const el of this.all()) {
      if (!compound(el, steps[steps.length - 1])) continue;
      let at = el.parent, ok = true;
      for (let i = steps.length - 2; i >= 0 && ok; i--) { while (at && at !== this.parent && !compound(at, steps[i])) at = at.parent; ok = !!at && at !== this.parent; at = at?.parent; }
      if (ok && !out.includes(el)) out.push(el);
    }
  }
  return out;
};
Object.defineProperties(El.prototype, Object.getOwnPropertyDescriptors({
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); },
  insertBefore(child, ref) { child.parent?.children.splice(child.parent.children.indexOf(child), 1); child.parent = this; const at = ref ? this.children.indexOf(ref) : -1; if (at < 0) this.children.push(child); else this.children.splice(at, 0, child); return child; },
  get childElementCount() { return this.children.length; },
  get parentElement() { return this.parent ?? null; }, get lastElementChild() { return this.children.at(-1) ?? null; },
  replaceWith(next) { next.parent.children.splice(next.parent.children.indexOf(next), 1); next.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this), 1, next); this.parent = null; },
  setCssProps() {}, setSelectionRange(a, b) { this.selection = [a, b]; },
  get selectionStart() { return this.selection?.[0] ?? null; }, get selectionEnd() { return this.selection?.[1] ?? null; }
}));

const MAP = 'Agent Workspace/Topics/map-p/Map.md';
let globalWin = {};
const chain = () => new Proxy(function () {}, { get: (_t, key) => (key === 'then' ? undefined : chain()), apply: () => chain() });

async function harness() {
  globalWin = { ResizeObserver: class { observe() {} disconnect() {} }, createFragment: dom.createFragment, CSS: { escape: v => v }, createSvg: tag => new El(new Doc(), tag), makeDiv: cls => new El(new Doc(), 'div', typeof cls === 'string' ? { cls } : cls) };
  const { repo, app } = fixture('en');
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings; app.scope = { appScope: true };
  const mapDoc = { id: 'map-p', title: 'Paint', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-p');
  const ids = {};
  for (const [key, title, parent] of [['root', 'Root'], ['leaf', 'Leaf', 'root']]) {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, parent ? 'inherited' : 'workspace');
    Object.assign(created, { parentId: parent ? ids[parent] : null, x: 80, y: 80 + mapDoc.nodes.length * 200 });
    mapDoc.nodes.push(created); ids[key] = created.id;
  }
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const Base = dom.makeModal();
  // paint calls the bare global createDiv(); the loader exposes only createEl/createSvg, so a banner (loader build option) routes it to a window value.
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal: Base, Notice: dom.makeNotice([]), setTooltip() {} } }, globalWin, { banner: { js: 'var createDiv = c => window.makeDiv(c);' } });
  const plugin = withExpansionCoordinator({
    availableModels: () => ['gpt-6-luna'], modelLabel: m => m, subscribeModelDiscovery: () => () => {}, refreshModelDiscovery: async () => {},
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    syncOutline() {}, mutate: async work => { await work(); }
  });
  const view = new VisualAgentMapView({ app, setViewState() {} }, plugin);
  const doc = new Doc();
  const contentEl = doc.body.add('div', { cls: 'view-content' });
  contentEl.focus = () => { doc.activeElement = contentEl; };
  view.contentEl = contentEl; view.path = MAP; view.map = await repo.readMap(MAP);
  view.leaf = { setViewState() {} };
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  contentEl.addEventListener('focusin', event => view.uiParts.trackMapFocus(event.target));
  const mapWin = { name: 'map' };
  doc.defaultView = mapWin;
  globalWin.activeDocument = doc; globalWin.activeWindow = mapWin; globalWin.document = doc;
  const log = [];
  // Heavy middle parts, replaced (the real paint decides when they run).
  Object.assign(view, {
    renderNode(node) {
      const card = view.mapCanvas.stageEl.add('div', { cls: 'vam-node', tabindex: 0 }); card.dataset.nodeId = node.id;
      card.add('button', { cls: 'vam-card-resize' }); card.add('button', { cls: 'vam-card-resize-y' });
      view.mapCanvas.cardEls.set(node.id, card);
    },
    panSelectState: { setupPan() { log.push('setupPan'); } }, imageDropState: { setupCanvasImageInput() {} },
    emptyMapState: { fillEmptyMap() {} }, mountMapChat() {}
  });
  Object.assign(view.mapCamera, { applyInitialViewport() { log.push('applyInitialViewport'); }, transform() { log.push('transform'); }, applyStageTransform() {} });
  view.canvasChrome.syncStatusBarClearance = () => { log.push('syncStatusBarClearance'); };
  view.cardCoverLayer.releaseCovers = () => {};
  view.edgeLayer.drawEdges = () => { log.push('drawEdges'); };
  view.levels.hideCards = () => {}; // with the lines, like the rest of that view's drawing
  view.canvasImageLayer.renderCanvasItems = () => {};
  view.noteLoading.lockWhileLoading = () => { log.push('lockWhileLoading'); };
  view.cardFit.settleCardHeights = () => { log.push('settleCardHeights'); };
  // Spies call the real method and log it; a restorer it returns logs under its own name when it runs.
  const find = view.mapFind, holdSearch = find.holdMapSearch.bind(find);
  find.holdMapSearch = () => { log.push('holdMapSearch'); const restore = holdSearch(); return () => { log.push('restoreSearch'); return restore(); }; };
  const canvas = view.mapCanvas, hold = canvas.holdMapFocus.bind(canvas);
  canvas.holdMapFocus = () => { log.push('holdMapFocus'); const restore = hold(); return () => { log.push('keepMapFocus'); return restore(); }; };
  const chatWindow = view.chatWindow, detach = chatWindow.detachMapChat.bind(chatWindow);
  chatWindow.detachMapChat = () => { log.push('detachMapChat'); const restore = detach(); return () => { log.push('restoreChat'); return restore(); }; };
  const topicChats = view.topicChatWindows;
  for (const name of ['detachTopicChat', 'remountTopicChat']) {
    const call = topicChats[name].bind(topicChats);
    topicChats[name] = (...args) => { log.push(name); return call(...args); };
  }
  const presenting = view.presentationSession, mark = presenting.applyPresentationMarks.bind(presenting);
  presenting.applyPresentationMarks = (...args) => { log.push('applyPresentationMarks'); return mark(...args); };
  for (const name of ['focusInlineName', 'focusInlineSummary']) {
    const call = view.cardTextEdit[name].bind(view.cardTextEdit);
    view.cardTextEdit[name] = () => { log.push(name); return call(); };
  }
  const search = view.mapFind, marks = search.applySearchMarks.bind(search);
  search.applySearchMarks = () => { log.push('applySearchMarks'); return marks(); };
  view.imageAnchors.anchorDragCancel = arg => { log.push('anchorDragCancel(' + arg + ')'); };
  const emptyOnce = contentEl.empty.bind(contentEl); contentEl.empty = () => { log.push('contentEl.empty'); emptyOnce(); };
  const focused = [];
  contentEl.addEventListener('focusin', event => { focused.push({ el: event.target, restoring: view.mapCanvas.restoringFocus }); if (view.mapCanvas.restoringFocus) log.push('cardFocus'); });
  return { focused, view, repo, doc, contentEl, ids, mapWin, log, plugin, active: () => doc.activeElement, VisualAgentMapView };
}



const other = () => ({ win: { name: 'other' }, doc: new Doc() });
const ident = el => `${el.tagName}.${[...el.classes].join('.')}|${el.dataset.nodeId ?? ''}|${el.attrs['aria-label'] ?? ''}`;
const inMap = h => h.contentEl.contains(h.active());
const leafCard = h => h.view.mapCanvas.cardEls.get(h.ids.leaf);
// activeWindow/activeDocument say another Obsidian window is active; the map's own document keeps whatever element it had.
const goOther = h => { const o = other(); globalWin.activeWindow = o.win; globalWin.activeDocument = o.doc; return o; };
const goMap = h => { globalWin.activeWindow = h.mapWin; globalWin.activeDocument = h.doc; };

test('P1 C1: paint runs its phases in this order (holds, empty, rebuild, restorers, tail), then render locks and settles', async () => {
  const h = await harness();
  h.view.render();
  leafCard(h).focus(); // a focused card, so paint's card handoff (cardFocus) is part of the sequence
  h.log.length = 0;
  h.view.render();
  assert.deepEqual(h.log, [
    'anchorDragCancel(false)', 'holdMapFocus', 'detachMapChat', 'detachTopicChat', 'holdMapSearch',
    'contentEl.empty', 'cardFocus', 'setupPan', 'applyInitialViewport', 'transform', 'drawEdges',
    'restoreChat', 'remountTopicChat', 'keepMapFocus', 'focusInlineName', 'focusInlineSummary',
    'syncStatusBarClearance', 'applyPresentationMarks', 'restoreSearch', 'lockWhileLoading', 'settleCardHeights'
  ]);
});

test('the lines of the AI work are put back as they were (how far they were scrolled) only once the map stands under them', async () => {
  const h = await harness(), { runStack } = h.view, painted = runStack.painted.bind(runStack), under = [];
  runStack.painted = () => { under.push(h.contentEl.children.some(item => item.classes.has('vam-workspace'))); painted(); };
  h.view.render();
  h.view.render();
  assert.deepEqual(under, [true, true]);
  // On a big or slow map a step of a run draws only the header again (step-paint.ts): the lines are new there too.
  h.view.stepPaint.topEl = h.contentEl.add('div');
  const before = h.view.paintCount;
  h.view.redrawHeader();
  assert.equal(h.view.paintCount, before, 'the map itself was not drawn again');
  assert.deepEqual(under, [true, true, true]);
});

test('P1 C2: a focused leaf card is focused again as the NEW element (same data-node-id), restoringFocus true only during that focus', async () => {
  const h = await harness();
  h.view.render();
  const old = leafCard(h); old.focus(); h.focused.length = 0;
  h.view.render();
  const now = leafCard(h);
  assert.ok(now !== old);
  assert.ok(h.active() === now);
  assert.equal(now.dataset.nodeId, h.ids.leaf);
  assert.equal(h.view.mapCanvas.focusNodeId, null);
  assert.deepEqual(h.focused.filter(f => f.el === now).map(f => f.restoring), [true]);
  assert.equal(h.view.mapCanvas.restoringFocus, false);
});

test('P1 C3: a focused resize handle returns to the same-axis handle of the new card; focusResizeNodeId is cleared', async () => {
  for (const [cls, axis] of [['vam-card-resize', 'width'], ['vam-card-resize-y', 'height']]) {
    const h = await harness();
    h.view.render();
    const handle = leafCard(h).querySelector('.' + cls); handle.focus();
    h.focused.length = 0;
    h.view.render();
    const now = leafCard(h).querySelector('.' + cls);
    assert.ok(now !== handle, axis);
    assert.ok(h.active() === now, `${axis} handle`);
    assert.equal(h.view.mapCanvas.focusResizeNodeId, null);
    assert.equal(h.view.mapCanvas.focusNodeId, null, 'the card itself is not what gets focus');
    assert.deepEqual(h.focused.map(f => f.restoring), [true]);
  }
});

test('P1 C4: renderCanvasItems clearing focusNodeId (text editor owns focus, 7d1382eb) means paint hands no card focus back', async () => {
  const h = await harness();
  h.view.canvasImageLayer.renderCanvasItems = () => { h.view.mapCanvas.focusNodeId = null; };
  h.view.render();
  leafCard(h).focus(); h.focused.length = 0;
  h.view.render();
  assert.ok(h.active() === h.doc.body);
  assert.equal(h.focused.length, 0);
});

test('P1 C5: a non-card control (map title button) is handed back by holdMapFocus as the new button', async () => {
  const h = await harness();
  h.view.render();
  const old = h.contentEl.querySelector('.vam-map-title-button'); old.focus();
  h.view.render();
  const now = h.contentEl.querySelector('.vam-map-title-button');
  assert.ok(now !== old);
  assert.ok(h.active() === now);
  assert.ok(h.log.includes('keepMapFocus'));
});

// The owner looked for 資料來源 at the top left and could not find it: a change had moved it to the right end and, in a narrow pane,
// into ⋯, without asking him. This fails when it leaves the top left again.
test('資料來源 stands at the top left of the drawn view: right after the title, before 新增心智圖, in every pane width', async () => {
  const h = await harness();
  h.view.render();
  const toolbar = h.contentEl.querySelector('.vam-toolbar'), button = toolbar.querySelector('.vam-sources-button');
  assert.ok(button, 'it is drawn');
  const at = selector => toolbar.children.indexOf(toolbar.querySelector(selector));
  assert.deepEqual([at('.vam-map-switcher'), at('.vam-header-sources'), at('.vam-new-map-button')], [0, 1, 2]);
  assert.equal(button.parent, toolbar.querySelector('.vam-header-sources'));
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const hiding = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector, body]) => /vam-(header-sources|sources-button)(?![\w-])/.test(selector) && /display: none|visibility: hidden|opacity: 0[;\s]/.test(body));
  assert.deepEqual(hiding.map(([, selector]) => selector.trim()), [], 'no width of the pane hides it');
  assert.ok(!/vam-header-(wide|fold)/.test(button.className ?? ''), 'and it is not one of the tools that fold away');
});

test('P1 C6: with a text editor open (editingTextId) holdMapFocus does not restore; focus ends on the body', async () => {
  const h = await harness();
  h.view.render();
  h.contentEl.querySelector('.vam-map-title-button').focus();
  h.view.textNodes.editingTextId = 'text-1';
  h.view.render();
  assert.ok(h.active() === h.doc.body);
});

test('P1 C7: the map\'s own redraw (renderPreservingFocus) restores even when activeWindow is another window; nothing is left pending', async () => {
  const h = await harness();
  h.view.render();
  const old = h.contentEl.querySelector('.vam-map-title-button'); old.focus();
  goOther(h);
  h.view.mapCanvas.renderPreservingFocus();
  const now = h.contentEl.querySelector('.vam-map-title-button');
  assert.ok(now !== old);
  assert.ok(h.active() === now);
  assert.equal(h.view.mapCanvas.focusRestorePending, false, '07c0070c: only refreshFromPlugin is gated');
});

// Each start returns the element to focus; `setup` runs once before the first render.
function starts(h) {
  return {
    'title button': { pick: () => h.contentEl.querySelector('.vam-map-title-button') },
    'card': { pick: () => leafCard(h) },
    'search input': {
      setup: () => { h.view.mapFind.mapSearch = { query: 'le', currentId: null, announceTimer: null }; },
      pick: () => { const i = h.view.mapFind.mapSearchBar.input; i.setSelectionRange(2, 4); return i; }
    }
  };
}

test('P1 C8: refreshFromPlugin while another window is active moves no map focus, remembers it, and gives it back once on window focus', async () => {
  for (const name of Object.keys(starts(await harness()))) {
    const h = await harness();
    const s = starts(h)[name];
    s.setup?.();
    h.view.render();
    const el = s.pick(); assert.ok(el, name);
    el.focus();
    const id = ident(el);
    goOther(h);
    h.focused.length = 0;
    await h.view.refreshFromPlugin();
    assert.equal(inMap(h) && h.active() !== h.contentEl, false, `${name}: no map element focused`);
    assert.equal(h.view.mapCanvas.focusRestorePending, true, name);
    assert.equal(h.view.externalRefresh, false, name);
    assert.equal(h.focused.length, 0, `${name}: no focus event at all`);
    goMap(h);
    h.view.onMapWindowFocus();
    assert.equal(h.view.mapCanvas.focusRestorePending, false, name);
    assert.equal(ident(h.active()), id, `${name}: same identity, new element`);
    assert.ok(h.active() !== el, name);
    const after = h.active(); const count = h.focused.length;
    h.view.onMapWindowFocus();
    assert.ok(h.active() === after, `${name}: a second window focus is a no-op`);
    assert.equal(h.focused.length, count);
  }
});

test('P1 C9: refreshFromPlugin with the map window active returns focus to the same identity in every start', async () => {
  for (const name of Object.keys(starts(await harness()))) {
    const h = await harness();
    const s = starts(h)[name];
    s.setup?.();
    h.view.render();
    const el = s.pick(); el.focus();
    const id = ident(el);
    await h.view.refreshFromPlugin();
    assert.ok(h.active() !== el, `${name}: a new element`);
    assert.equal(ident(h.active()), id, name);
    assert.equal(h.view.mapCanvas.focusRestorePending, false, name);
  }
});

test('P1 C10: an open search box keeps focus and its 2-4 selection; the marks are applied after the presentation marks', async () => {
  const h = await harness();
  h.view.mapFind.mapSearch = { query: 'le', currentId: null, announceTimer: null };
  h.view.render();
  const input = h.view.mapFind.mapSearchBar.input; input.focus(); input.setSelectionRange(2, 4);
  h.log.length = 0;
  h.view.render();
  const now = h.view.mapFind.mapSearchBar.input;
  assert.ok(now !== input);
  assert.ok(h.active() === now);
  assert.deepEqual(now.selection, [2, 4]);
  assert.ok(h.log.indexOf('applyPresentationMarks') < h.log.indexOf('restoreSearch'));
  assert.ok(h.log.indexOf('restoreSearch') < h.log.indexOf('applySearchMarks'), 'applySearchMarks runs inside the search restorer, after the presentation marks');
});

test('P1 C11: in presentation mode the leaf card is marked, the new leaf card is focused, and the marks see every card', async () => {
  const h = await harness();
  h.view.mapCamera.focusNode = () => {};
  h.view.render();
  h.view.presentationSession.presentation = { order: [], currentId: h.ids.leaf, viewport: { x: 0, y: 0, zoom: 1 }, returnNodeId: null, returnEl: null };
  leafCard(h).focus();
  let seen = 0;
  const real = h.view.presentationSession.applyPresentationMarks;
  h.view.presentationSession.applyPresentationMarks = function (...a) { seen = h.view.mapCanvas.cardEls.size; return real.apply(this, a); };
  h.view.render();
  assert.equal(seen, 2);
  assert.ok(leafCard(h).classes.has('is-presenting'));
  assert.equal(h.contentEl.dataset.presenting, 'true');
  assert.ok(h.active() === leafCard(h));
});

function fakeChat(h) {
  const chat = {
    button: h.contentEl.add('button', { cls: 'vam-chat-send' }),
    isInput: () => false, holdsFocus: el => el === chat.button, relabel() {}, refreshReplyUndo() {}, detach() { chat.button.detach(); },
    captureFocus: () => () => { chat.button = h.contentEl.add('button', { cls: 'vam-chat-send' }); h.log.push('chat.restore'); chat.button.focus(); }
  };
  return chat;
}

test('P1 C12a: a held chat button gets focus back after render; under an external refresh with another window active it does not (8663ed4a)', async () => {
  const h = await harness();
  h.view.chat = fakeChat(h);
  h.view.render();
  h.view.chat.button.focus();
  h.view.render();
  assert.ok(h.active() === h.view.chat.button);
  assert.ok(h.log.includes('chat.restore'));
  const h2 = await harness();
  h2.view.chat = fakeChat(h2);
  h2.view.render();
  h2.view.chat.button.focus();
  goOther(h2);
  h2.log.length = 0;
  await h2.view.refreshFromPlugin();
  assert.ok(!h2.log.includes('chat.restore'));
  assert.equal(h2.active(), h2.doc.body);
  assert.equal(h2.view.mapCanvas.focusRestorePending, true);
});

test('P1 C12b: a focused card removed from map.nodes leaves focus on the body; restoreMapFocus(null) then lands on contentEl', async () => {
  const h = await harness();
  h.view.render();
  leafCard(h).focus();
  h.view.map.nodes = h.view.map.nodes.filter(n => n.id !== h.ids.leaf);
  h.view.render();
  assert.ok(h.active() === h.doc.body);
  h.view.mapCanvas.restoreMapFocus(null);
  assert.ok(h.active() === h.contentEl);
});

// Observed inconsistency, recorded as-is: only some restore paths consult mapWindowIsActive. The card handoff in paint reads
// activeDocument (not the gate), so when activeDocument is still the map's document but activeWindow is another window, an external
// refresh still takes focus for the card, which the gated paths (title button, search, chat) would not.
test('P1 observed: the card handoff is not gated by mapWindowIsActive (title button is)', async () => {
  const h = await harness();
  h.view.render();
  leafCard(h).focus();
  globalWin.activeWindow = other().win;
  await h.view.refreshFromPlugin();
  assert.ok(h.active() === leafCard(h), 'ungated: the card took focus although another window is active');
  h.contentEl.querySelector('.vam-map-title-button').focus();
  await h.view.refreshFromPlugin();
  assert.ok(h.active() === h.doc.body, 'gated: the title button did not');
});


// Typing on the map while research ends (2026-12-20): the redraw waits, so the field and the composition in it stay.
const nextTask = () => new Promise(resolve => setTimeout(resolve, 5));
// The notes are read again in the write queue: waited for itself, however long a busy machine takes. The pause after it is for what must not follow.
const runEnd = async h => {
  const { mutate } = h.plugin;
  let read;
  h.plugin.mutate = work => (read = mutate(work));
  h.view.reloadAfterAiRun();
  h.plugin.mutate = mutate;
  assert.ok(read, 'the end of a run reads the notes in the write queue');
  await read;
  await new Promise(resolve => setTimeout(resolve, 60));
};
/** The map counts as quick to draw, also on a machine that took over 0.1 s for it: a slow one is drawn later on purpose (paint-pace.ts). */
const quickToDraw = async h => {
  await new Promise(resolve => setTimeout(resolve, 0)); // after the map's own last look at how long it took
  h.view.mapCanvas.pace.drew(Date.now());
};
/** A research result for the leaf card, written to its note. */
const writeLeaf = async h => {
  const { path } = h.view.map.nodes.find(node => node.id === h.ids.leaf);
  await h.repo.app.vault.process({ path }, text => text.replaceAll('No conclusion yet', 'The result'));
};
test('a redraw waits for an input method composing in a field of the map, then happens once', async () => {
  const h = await harness();
  h.view.mapFind.mapSearch = { query: 'le', currentId: null, announceTimer: null };
  h.view.render();
  const input = h.view.mapFind.mapSearchBar.input; input.focus();
  h.view.mapCanvas.composingStarts(input);
  const before = h.view.paintCount;
  h.view.render(); h.view.render(); await runEnd(h);
  assert.equal(h.view.paintCount, before, 'no redraw during the composition');
  assert.ok(h.active() === input, 'the same field');
  h.view.mapCanvas.composingEnds(); await nextTask();
  assert.equal(h.view.paintCount, before + 1, 'one redraw for all of them');
  h.view.mapCanvas.composingStarts(h.active()); h.view.mapCanvas.composingEnds(); await nextTask();
  assert.equal(h.view.paintCount, before + 1, 'a composition with no redraw waiting draws nothing');
  leafCard(h).focus(); // the redraw of the run's end waits until the field is left
});

test('a composition whose field lost focus holds no redraw back', async () => {
  const h = await harness();
  h.view.mapFind.mapSearch = { query: 'le', currentId: null, announceTimer: null };
  h.view.render();
  const input = h.view.mapFind.mapSearchBar.input; input.focus();
  h.view.mapCanvas.composingStarts(input);
  leafCard(h).focus();
  const before = h.view.paintCount;
  h.view.render();
  assert.equal(h.view.paintCount, before + 1);
});

test('the end of a run keeps the name field being typed in, shows the cards and redraws after the typing', async () => {
  const h = await harness();
  h.view.render();
  h.view.cardTextEdit.startMapTitleEdit();
  const field = h.view.cardTextEdit.inlineNameInput; field.focus();
  const cards = []; h.view.refreshCard = node => cards.push(node.id);
  const before = h.view.paintCount;
  const meter = () => h.contentEl.querySelectorAll('.vam-research-progress-label').map(el => el.textContent);
  let done = 0; h.view.researchAll.progress = () => ({ done, total: 2 }); // 全部研究 is on
  h.view.researchPaint.follow(false, h.contentEl, null);
  assert.deepEqual(meter(), ['0 / 2 cards done']);
  await writeLeaf(h); done = 1;
  const { path } = h.view.map.nodes.find(node => node.id === h.ids.leaf);
  await h.repo.updateNote(path, { status: 'completed' });
  await runEnd(h);
  assert.equal(h.view.paintCount, before, 'not redrawn under the field');
  assert.deepEqual(meter(), ['1 / 2 cards done'], 'the header counts the result at once, in one meter');
  assert.ok(h.active() === field && field.isConnected);
  assert.deepEqual(cards, [h.ids.leaf], 'the card with the result shows it at once, no other card is touched');
  // A machine that drew the first map slowly paces the next redraw (paint-pace.ts, tested on its own below).
  h.view.mapCanvas.pace.drew(Date.now());
  h.view.cardTextEdit.inlineName = null; leafCard(h).focus();
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(h.view.paintCount, before + 1, 'the full redraw follows');
});

test('the end of a run leaves a hidden map whose notes did not change until it is shown', async () => {
  const h = await harness();
  h.view.render();
  await quickToDraw(h);
  h.view.mapCanvas.hiddenTab = () => true;
  let drawn = 0; h.view.render = () => { drawn++; };
  await runEnd(h);
  assert.equal(drawn, 0, 'nothing is drawn for it');
  assert.equal(h.view.renderWhenShown, true, 'but it is when the tab is shown');
  await writeLeaf(h);
  await runEnd(h);
  assert.equal(drawn, 1, 'a map whose notes changed goes the usual way');
});

// Performance audit 2 (2026-12-20): a redraw of a 200-card map froze typing for up to a second while research ran.
const PAUSE = 600;
test('a redraw that comes while the user types happens once, after they pause', async () => {
  const h = await harness();
  h.view.render();
  const field = h.contentEl.add('input', { cls: 'typed' }); field.focus();
  h.view.mapCanvas.typedIn(field);
  const before = h.view.paintCount;
  h.view.render(); h.view.render();
  assert.equal(h.view.paintCount, before, 'not between two key presses');
  await new Promise(resolve => setTimeout(resolve, 300));
  h.view.mapCanvas.typedIn(field);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(h.view.paintCount, before, 'typing on keeps it waiting');
  await new Promise(resolve => setTimeout(resolve, PAUSE));
  assert.equal(h.view.paintCount, before + 1, 'one redraw for all of them');
});

test('what the user did themselves is drawn at once: after a press or Enter, out of the field, and in the map search', async () => {
  const h = await harness();
  h.view.render();
  const type = field => { h.contentEl.children.includes(field) || h.contentEl.children.push(field); field.focus(); h.view.mapCanvas.typedIn(field); };
  const drawn = () => { const before = h.view.paintCount; h.view.render(); return h.view.paintCount - before; };
  type(h.contentEl.add('input', { cls: 'typed' }));
  h.view.mapCanvas.typingOver();
  assert.equal(drawn(), 1, 'a press or a key that confirms');
  type(h.contentEl.add('input', { cls: 'typed' })); leafCard(h).focus();
  assert.equal(drawn(), 1, 'the field is left');
  const search = h.contentEl.add('div', { cls: 'vam-map-search' }).add('input');
  search.focus(); h.view.mapCanvas.typedIn(search);
  assert.equal(drawn(), 1, 'the map answers to its own search');
  for (const own of [{ tagName: 'SELECT' }, { tagName: 'INPUT', type: 'checkbox' }]) {
    const choice = Object.assign(h.contentEl.add('input', { cls: 'choice' }), own);
    type(choice);
    assert.equal(drawn(), 1, 'a choice is not typing');
  }
});

test('the end of a run takes the running mark off a card whose result was already shown, while the user types', async () => {
  const h = await harness();
  h.view.render();
  h.view.cardTextEdit.startMapTitleEdit();
  h.view.cardTextEdit.inlineNameInput.focus();
  await writeLeaf(h);
  await h.view.mapWrite.hydrate(); // read back by the write itself, while the run still held the card
  h.view.mapCanvas.cardEls.get(h.ids.leaf).dataset.status = 'running';
  // Another card is still being researched: what its run draws on it stays.
  const other = h.view.map.nodes.find(node => node.id !== h.ids.leaf && h.view.mapCanvas.cardEls.has(node.id));
  h.view.mapCanvas.cardEls.get(other.id).dataset.status = 'running';
  h.view.cardRuns.startingTasks.set(other.path, new AbortController());
  const cards = []; h.view.refreshCard = node => cards.push(node.id);
  await runEnd(h);
  assert.deepEqual(cards, [h.ids.leaf]);
  h.view.cardRuns.startingTasks.clear();
  h.view.cardTextEdit.inlineName = null; leafCard(h).focus(); // ends the wait for the typing
});

test('the end of a run redraws at once when nobody types', async () => {
  const h = await harness();
  h.view.render();
  await quickToDraw(h);
  const before = h.view.paintCount;
  await runEnd(h);
  assert.equal(h.view.paintCount, before + 1);
});

test('on a map that is slow to draw the steps of a run wait, are all shown by one redraw, and never hold back the user', async () => {
  const h = await harness();
  h.view.render();
  const slow = () => h.view.mapCanvas.pace.drew(Date.now() - 120);
  slow();
  const before = h.view.paintCount;
  await writeLeaf(h);
  await runEnd(h); await runEnd(h);
  assert.equal(h.view.paintCount, before, 'the run goes on without a redraw');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(h.view.paintCount, before + 1, 'then one redraw shows both steps');
  slow();
  await runEnd(h);
  h.view.render();
  assert.equal(h.view.paintCount, before + 2, 'what the user does is drawn at once');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(h.view.paintCount, before + 2, 'and shows the step too: no second redraw');
});

test('a press that ends the composition keeps its button until the click is over', async () => {
  const h = await harness();
  h.view.mapFind.mapSearch = { query: 'le', currentId: null, announceTimer: null };
  h.view.render();
  const input = h.view.mapFind.mapSearchBar.input; input.focus();
  h.view.mapCanvas.composingStarts(input); h.view.render();
  const before = h.view.paintCount;
  h.view.cardTextEdit.onPointerPress(true);
  h.view.mapCanvas.composingEnds(); h.view.researchPaint.scheduleResearchRender();
  leafCard(h).focus();
  await new Promise(resolve => setTimeout(resolve, 220));
  assert.equal(h.view.paintCount, before, 'nothing is redrawn while the button is down');
  h.view.cardTextEdit.onPointerPress(false);
  await new Promise(resolve => setTimeout(resolve, 220));
  assert.ok(h.view.paintCount > before, 'redrawn after the release');
});

test('the line in the header that a run or a check left keeps the button being pressed until the click is over', async () => {
  const h = await harness();
  h.view.render();
  const paint = h.view.researchPaint, drawn = () => paint.meter.el, before = drawn(), id = h.view.map.id;
  assert.ok(before.isConnected);
  h.view.cardTextEdit.onPointerPress(true);
  paint.followDone(id);
  paint.followDone(id);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(drawn(), before, 'not drawn again under the pressed button');
  h.view.cardTextEdit.onPointerPress(false);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.notEqual(drawn(), before, 'drawn after the release');
});

test('a repaint that could not wait ends the hold: later redraws are not blocked', async () => {
  const h = await harness();
  h.view.mapFind.mapSearch = { query: 'le', currentId: null, announceTimer: null };
  h.view.render();
  const input = h.view.mapFind.mapSearchBar.input; input.focus();
  h.view.mapCanvas.composingStarts(input); h.view.render();
  h.view.paint(); // a chat batch that needs the cards measured paints directly
  const before = h.view.paintCount;
  h.view.render();
  assert.equal(h.view.paintCount, before + 1);
});

// Owner 2026-12-23: "已研究 n/n" and "研究中 n" are gone; what is left (owner 2026-12-22) stays.
test('the header shows no count of researched cards, only what is left: failed cards', async () => {
  const h = await harness();
  const { root, leaf } = h.ids;
  const set = (id, fields) => h.view.notes.set(id, { ...h.view.notes.get(id), ...fields });
  const revealed = [];
  h.view.revealPath = async path => { revealed.push(path); return true; };
  const text = cls => h.contentEl.querySelectorAll(cls).map(el => el.textContent);
  const header = () => { h.view.render(); return [text('.vam-research-progress-label'), text('.vam-research-progress-open')]; };
  const press = () => h.contentEl.querySelectorAll('.vam-research-progress-open')[0].fire('click');
  const pathOf = id => h.view.map.nodes.find(node => node.id === id).path;
  const asks = n => '### Open questions\n\n' + Array.from({ length: n }, (_, i) => `- Question ${i}?\n`).join('');

  // Owner 2026-12-24: suggested cards are no questions left open; they are offered on their card and in the map's menu.
  set(root, { status: 'completed', detail: asks(2) });
  assert.deepEqual(header(), [[], []]);
  assert.equal(h.contentEl.querySelectorAll('.vam-research-progress-track').length, 0, 'and no full bar');
  set(leaf, { status: 'error', detail: '' });
  assert.deepEqual(header(), [[], ['1 to look at']]);
  const windows = []; h.view.uiParts.openMapModal = modal => { windows.push(modal); };
  press(); assert.equal(windows[0].items.map(item => `${item.kind}:${item.id}`).join(), `failed:${leaf}`, 'a list with why and what next');
  windows[0].actions.show(leaf); assert.deepEqual(revealed.splice(0), [pathOf(leaf)], 'a press on the card goes there');

  set(leaf, { status: 'completed' });
  assert.deepEqual(header(), [[], []], 'nothing left: nothing said');

  const track = () => h.contentEl.querySelectorAll('.vam-research-progress-track').length;
  const { runAvailability, researchAllRuns } = h.view;
  const { expansionBatches } = h.view.plugin;
  const key = runAvailability.researchAllKey(), [, , knowledge] = runAvailability.researchAllBatchKeys();
  const controller = researchAllRuns.begin(key);
  expansionBatches.set(knowledge, { status: 'running', total: 5, completed: 3, succeeded: 2 });
  assert.deepEqual(header()[0], ['2 / 5 cards done'], 'while 全部研究 runs: the cards it wrote; not the one that failed');
  assert.equal(track(), 1);
  const cards = { path: h.view.session.path, wanted: new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g']), written: new Set(['a']) };
  h.view.researchAll.inWork = cards;
  assert.deepEqual(header()[0], ['3 / 7 cards done'], 'the batch and the cards written before it; a card already completed (an earlier 整合) is not in it');
  h.view.researchAll.inWork = null;
  expansionBatches.set(knowledge, { status: 'running', total: 5, completed: 5, succeeded: 5 });
  assert.deepEqual([header()[0], track()], [[], 0], 'never a full count while it still runs');
  expansionBatches.delete(knowledge); researchAllRuns.end(key, controller);
  assert.deepEqual(header()[0], [], 'gone with the run');
});

test('B19: a change that takes every card off the screen brings one back into view; a place the user went to stays', async t => {
  const h = await harness(), { view } = h, renderNode = view.renderNode, canvas = { clientWidth: 1000, clientHeight: 600 };
  for (const [name, value] of Object.entries(canvas)) Object.defineProperty(El.prototype, name, { configurable: true, get: () => value });
  t.after(() => { for (const name of Object.keys(canvas)) delete El.prototype[name]; });
  view.renderNode = node => { renderNode(node); Object.assign(view.mapCanvas.cardEls.get(node.id).style, { left: `${node.x}px`, top: `${node.y}px` }); };
  h.plugin.settings.mapView = 'all';
  const [root, leaf] = view.map.nodes, shown = node => { const { x, y, zoom } = view.map.viewport; return node.x * zoom + x >= 0 && node.x * zoom + x < 1000 && node.y * zoom + y >= 0 && node.y * zoom + y < 600; };
  leaf.y = 5000;
  view.render();
  assert.ok(shown(root)); assert.ok(!shown(leaf));
  view.map.nodes = [leaf];
  view.render();
  assert.ok(shown(leaf), 'the card on the screen was removed: the one left is shown');
  Object.assign(view.map.viewport, { x: -9000, y: 0 }); view.mapCamera.sight?.moved(view.map.viewport);
  view.render();
  assert.equal(view.map.viewport.x, -9000);
});
