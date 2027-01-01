// Opening another map draws its cards before the notes are read (grey bars for the summaries), reads on in the queue,
// writes nothing until the last note is read, and ends with the same state a one-shot open leaves.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const nodePath = require('node:path');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-o/Map.md`;
const FRAME_MS = 150;

// A fake clock and animation-frame queue the view reaches through `window` (support.cjs puts windowValues on it).
const clock = { timers: [], raf: [], next: 1 };
const resetClock = () => { clock.timers = []; clock.raf = []; };
const windowValues = {
  createFragment: dom.createFragment,
  setTimeout: (fn, ms) => { const id = clock.next++; clock.timers.push({ id, fn, ms }); return id; },
  clearTimeout: id => { clock.timers = clock.timers.filter(timer => timer.id !== id); },
  requestAnimationFrame: fn => { const id = clock.next++; clock.raf.push({ id, fn }); return id; },
  cancelAnimationFrame: id => { clock.raf = clock.raf.filter(frame => frame.id !== id); },
  activeDocument: { activeElement: null },
  createDiv: value => make('div', typeof value === 'string' ? { cls: value } : value),
  createSvg: tag => ({ tag, attrs: {}, classes: [], children: [], setAttribute(n, v) { this.attrs[n] = v; }, getAttribute(n) { return this.attrs[n]; }, addClass(n) { this.classes.push(n); }, appendChild(c) { this.children.push(c); } })
};
const MODULES = load('main.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice([]) } }, windowValues);
const { VisualAgentMapView } = MODULES;
const Plugin = MODULES.default;
const frameTimers = () => clock.timers.filter(timer => timer.ms === FRAME_MS);
const fireFrame = () => { const due = frameTimers(); clock.timers = clock.timers.filter(timer => timer.ms !== FRAME_MS); for (const timer of due) timer.fn(); };
const flushRaf = () => { const due = clock.raf; clock.raf = []; for (const frame of due) frame.fn(); };
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)); };

// A DOM stand-in just big enough for renderNode: cards are plain objects.
const make = (tag, init = {}) => ({ tag, children: [], dataset: {}, style: { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } }, attrs: {}, handlers: new Map(), classes: new Set(String(init.cls ?? '').split(' ').filter(Boolean)), text: init.text, tabIndex: init.tabIndex, checked: false, focused: 0, isConnected: true,
  createDiv(value) { return this.createEl('div', typeof value === 'string' ? { cls: value } : value); },
  createSpan(value) { return this.createEl('span', typeof value === 'string' ? { cls: value } : value); },
  createEl(name, value = {}) { const child = make(name, value); child.parent = this; this.children.push(child); return child; },
  setAttr(name, value) { this.attrs[name] = value; }, addClass(...names) { names.forEach(name => this.classes.add(name)); }, removeClass(name) { this.classes.delete(name); },
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); }, hasClass(name) { return this.classes.has(name); }, addEventListener(name, handler) { this.handlers.set(name, handler); }, removeEventListener() {},
  appendChild(child) { child.parent = this; this.children.push(child); return child; }, insertBefore(child, ref) { child.parent = this; const at = this.children.indexOf(ref); this.children.splice(at < 0 ? this.children.length : at, 0, child); return child; },
  setPointerCapture() {}, focus() { this.focused++; }, remove() { this.removed = true; }, getBoundingClientRect() { return { left: 0, right: 10, top: 0, bottom: 10 }; },
  querySelector() { return null; }, querySelectorAll() { return []; } });
// A card is rebuilt with replaceWith: the new one (appended last by createDiv) takes the old one's place.
make.replace = (old, fresh) => { const siblings = old.parent.children; const at = siblings.indexOf(old); siblings.splice(siblings.indexOf(fresh), 1); siblings.splice(at, 1, fresh); old.isConnected = false; };
const wrapReplace = el => { el.replaceWith = function (fresh) { make.replace(this, fresh); }; return el; };
const findAll = (el, test, out = []) => { if (test(el)) out.push(el); for (const child of el.children ?? []) findAll(child, test, out); return out; };
const hasCls = cls => el => el.classes?.has(cls);
const textOf = el => [el.text ?? '', ...(el.children ?? []).map(textOf)].join(' ');

async function harness({ count = 3, running = [], gate = true, heights = 100, mapView = 'all' } = {}) {
  resetClock();
  const { repo, app } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', mapView };
  repo.settings = settings;
  const doc = { id: 'map-o', title: 'O', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-o`);
  await app.vault.create(MAP, core.serializeMap(doc));
  for (let i = 0; i < count; i++) {
    const n = await repo.createNote(`Topic ${i}`, 'gpt-6-luna', doc, MAP, 'workspace');
    await repo.updateNote(n.path, { summary: `Summary ${i}`, detail: `Detail ${i}`, status: running.includes(i) ? 'running' : 'idea' });
    Object.assign(n, { x: 0, y: i * 60 });
    doc.nodes.push(n);
  }
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  const nodes = doc.nodes;
  // Titles the metadata cache knows before the note is read: a level-1 heading, a frontmatter title, nothing (file name).
  const caches = { [nodes[0]?.path]: { headings: [{ level: 2, heading: 'Not this' }, { level: 1, heading: 'Heading Zero' }], frontmatter: { title: 'Ignored' } }, [nodes[1]?.path]: { frontmatter: { title: 'FM One' } } };
  const cache = app.metadataCache ?? (app.metadataCache = {});
  const baseCache = cache.getFileCache?.bind(cache);
  cache.getFileCache = file => caches[file.path] ?? baseCache?.(file) ?? null;
  // Every read waits for its own release; reads and writes are logged in order.
  const log = [], waits = new Map();
  const baseRead = repo.readNote.bind(repo);
  const reads = [];
  repo.readNote = async (path, ...rest) => {
    reads.push(path);
    if (gate) { if (!waits.has(path)) { let release; const promise = new Promise(resolve => (release = resolve)); waits.set(path, { promise, release }); } await waits.get(path).promise; }
    log.push(`read:${path}`);
    return baseRead(path, ...rest);
  };
  const release = (...indexes) => { for (const i of indexes) { const key = nodes[i].path; if (!waits.has(key)) { let r; const promise = new Promise(resolve => (r = resolve)); waits.set(key, { promise, release: r }); } waits.get(key).release(); } };
  const writes = [];
  for (const host of [app.vault, app.vault.adapter]) for (const name of ['modify', 'create', 'process', 'append', 'delete', 'rename', 'trash', 'write', 'writeBinary', 'remove'])
    if (typeof host?.[name] === 'function') { const base = host[name].bind(host); host[name] = (...args) => { writes.push(name); return base(...args); }; }
  const marks = [];
  const baseMark = repo.markInterruptedRun.bind(repo);
  repo.markInterruptedRun = async (...args) => { marks.push(args[0]); log.push(`mark:${args[0]}`); return baseMark(...args); };
  let chain = Promise.resolve(), mutateCalls = 0;
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(),
    releaseOutline() {}, setOutlineActive() {}, detailsShown: () => true, closeStaleDetails() {}, syncOutline() {},
    mutate: work => { mutateCalls++; return (chain = chain.then(work)); }
  });
  const view = new VisualAgentMapView({ app }, plugin);
  const stage = wrapReplace(make('div'));
  Object.assign(view, { contentEl: dom.element('div') });
  Object.assign(view.mapCanvas ??= {}, { stageEl: stage });
  view.app.workspace = { requestSaveLayout() {} };
  const wrapDiv = el => { const base = el.createEl.bind(el); el.createEl = (name, value) => wrapReplace(base(name, value)); return el; };
  wrapDiv(stage);
  view.mapCanvas.hiddenTab = () => false;
  view.mapLayout.cardHeightOf = () => 180;
  let edgeDraws = 0, opened = 0, menus = 0;
  view.edgeLayer.drawEdges = () => { edgeDraws++; };
  view.openDetails = () => { opened++; };
  view.uiParts.newMenu = () => { menus++; return { addItem() { return this; }, addSeparator() { return this; }, showAtMouseEvent() { return this; }, showAtPosition() { return this; } }; };
  view.renders = [];
  const cards = () => stage.children.filter(c => c.dataset?.nodeId);
  const snapshot = () => cards().map(c => ({ id: c.dataset.nodeId, loading: c.classes.has('vam-node-loading'), status: c.dataset.status, text: textOf(c) }));
  let heightNow = heights;
  const setHeights = value => { heightNow = value; for (const c of cards()) c.offsetHeight = value; };
  view.render = () => {
    view.paintCount++;
    stage.children = []; view.mapCanvas.cardEls.clear();
    const shown = view.keyboardNav.canvasNodes();
    view.selection.resetTabStop(shown.map(node => ({ id: node.id, parentId: node.parentId ?? null })));
    for (const node of shown) view.renderNode(node);
    for (const c of cards()) c.offsetHeight = heightNow;
    view.renders.push(snapshot());
    view.noteLoading.lockWhileLoading();
    view.cardFit.settleCardHeights();
  };
  const open = () => { chain = chain.then(() => view.openMapInMutation(MAP)); return chain; };
  return { repo, app, plugin, view, nodes, doc, open, release, log, reads, writes, marks, snapshot, cards, setHeights, stage,
    mutateCalls: () => mutateCalls, edgeDraws: () => edgeDraws, opened: () => opened, menus: () => menus, chainDone: () => chain };
}
const flush = async () => { await tick(); flushRaf(); await tick(); };

// Use the real refresh entry point with the suite's deterministic clock and a controlled mutation queue.
function refreshFixture() {
  resetClock();
  const view = Object.create(VisualAgentMapView.prototype);
  const queue = [], calls = { hydrate: 0, render: 0, history: 0, rebuild: 0 };
  Object.assign(view, { path: MAP, map: { nodes: [{ path: 'Note.md' }], title: 'Original' }, closed: false, dragging: false, refreshTimer: null, history: { clear: () => calls.history++ }, plugin: { repo: { readMap: async () => ({ nodes: [], title: 'Read' }) }, rebuildDerivedData: async () => { calls.rebuild++; } }, render: () => calls.render++ }); Object.assign(view.mapWrite ??= {}, { hydrate: async current => { assert.ok(current()); calls.hydrate++; } });
  Object.assign(view.mapCanvas ??= {}, { typingInField: () => false });
  Object.assign(view.mapQueue, { mapOpenEpoch: 1, enqueue: work => queue.push(work) });
  const fire = () => {
    const timer = clock.timers.find(t => t.ms === 400);
    assert.ok(timer);
    clock.timers = clock.timers.filter(t => t !== timer);
    timer.fn();
  };
  return { view, queue, calls, fire };
}

test('map refresh: same-session note change hydrates and renders, even after the first timer was replaced', async () => {
  const f = refreshFixture();
  f.view.mapSync.changed({ path: 'Note.md' });
  const stale = clock.timers[0].fn;
  f.view.mapSync.changed({ path: 'Note.md' });
  stale();
  assert.equal(f.queue.length, 0);
  assert.equal(clock.timers.length, 1);
  f.fire();
  assert.equal(f.view.mapSync.refreshTimer, null);
  // The read finds another text in the note (an equal one needs no paint).
  const hydrate = f.view.mapWrite.hydrate;
  f.view.mapWrite.hydrate = async (...args) => { await hydrate(...args); f.view.notes.set('n', { summary: 'new' }); };
  await f.queue[0]();
  assert.deepEqual(f.calls, { hydrate: 1, render: 1, history: 0, rebuild: 0 });
});

test('map refresh: a card note that changes right after Map.md does not hide the map change; the rebuild names only this map', async () => {
  const f = refreshFixture(), scopes = [];
  f.view.map.id = 'old-id';
  f.view.plugin.repo.readMap = async () => ({ id: 'new-id', nodes: [{ path: 'Note.md' }], title: 'Read' });
  f.view.plugin.rebuildDerivedData = async scope => { scopes.push(scope); };
  f.view.mapSync.changed({ path: MAP });
  f.view.mapSync.changed({ path: 'Note.md' });
  f.fire();
  await f.queue[0]();
  assert.equal(f.view.map.title, 'Read', 'the outside map change is taken over');
  assert.equal(JSON.stringify(scopes), JSON.stringify([{ roots: [], paths: ['Note.md'], mapIds: ['old-id', 'new-id'] }]));
  // The map was read: the next note change alone does not read it again.
  f.view.mapSync.changed({ path: 'Note.md' });
  f.fire();
  await f.queue[1]();
  assert.equal(scopes.length, 1);
});

test('map refresh: closed or replaced sessions drop pending timer and queued work', async () => {
  const f = refreshFixture();
  f.view.mapSync.changed({ path: 'Note.md' });
  f.view.mapQueue.mapOpenEpoch++;
  f.fire();
  assert.equal(f.queue.length, 0);
  f.view.mapSync.changed({ path: 'Note.md' });
  f.fire();
  f.view.path = 'Other.md';
  await f.queue[0]();
  assert.deepEqual(f.calls, { hydrate: 0, render: 0, history: 0, rebuild: 0 });
  f.view.closed = true;
  f.view.mapSync.changed({ path: 'Note.md' });
  assert.equal(clock.timers.length, 0);
});

test('map refresh: a map read returning after close cannot adopt stale state', async () => {
  const f = refreshFixture();
  const before = f.view.map;
  let release;
  f.view.plugin.repo.readMap = () => new Promise(resolve => { release = resolve; });
  f.view.mapSync.changed({ path: MAP });
  f.fire();
  const done = f.queue[0]();
  f.view.closed = true;
  release({ nodes: [], title: 'Late' });
  await done;
  assert.equal(f.view.map, before);
  assert.deepEqual(f.calls, { hydrate: 0, render: 0, history: 0, rebuild: 0 });
});

test('map refresh: cancelled hydration cannot render, and explicit timer cancellation drops a late callback', async () => {
  const f = refreshFixture();
  let release, current;
  f.view.mapWrite.hydrate = fence => { current = fence; return new Promise(resolve => { release = resolve; }); };
  f.view.mapSync.changed({ path: 'Note.md' });
  f.fire();
  const done = f.queue[0]();
  f.view.mapQueue.mapOpenEpoch++;
  assert.equal(current(), false);
  release();
  await done;
  assert.equal(f.calls.render, 0);
  f.view.mapSync.changed({ path: 'Note.md' });
  const late = clock.timers[0].fn;
  f.view.mapSync.cancelPendingRefresh();
  late();
  assert.equal(clock.timers.length, 0);
  assert.equal(f.view.mapSync.refreshTimer, null);
  assert.equal(f.queue.length, 1);
});

test('a: no frame before the delay; then unread cards are grey placeholders titled from the cache or the file name', async () => {
  const h = await harness();
  const done = h.open();
  await tick();
  assert.equal(h.view.renders.length, 0, 'nothing is drawn before the delay');
  assert.equal(frameTimers().length, 1, 'one delayed frame is waiting');
  fireFrame();
  assert.equal(h.view.renders.length, 1);
  const frame = h.cards();
  assert.equal(frame.length, 3);
  for (const card of frame) {
    assert.ok(card.classes.has('vam-node-loading'));
    assert.equal(card.attrs['aria-busy'], 'true');
    const bars = findAll(card, hasCls('vam-card-loading-bars'));
    assert.equal(bars.length, 1);
    assert.equal(bars[0].attrs['aria-hidden'], 'true');
    assert.equal(findAll(bars[0], hasCls('vam-loading-bar')).length, 2);
    assert.notEqual(card.dataset.status, 'error');
    assert.equal(findAll(card, hasCls('vam-status')).length, 0, 'no status chip, no "note missing"');
    assert.doesNotMatch(textOf(card), /moved or deleted|missing/i);
  }
  const titles = frame.map(c => findAll(c, hasCls('vam-card-title'))[0].text);
  assert.deepEqual(titles, ['Heading Zero', 'FM One', h.nodes[2].path.split('/').pop().replace(/\.md$/, '')]);
  h.release(0, 1, 2);
  await done;
});

test('a2: in "Read" the first frame waits for the topics and the cards right below them, for a while at most', async () => {
  const { readOrder, topCards } = load('experiences/visual-map/note-loading.ts', { obsidian }, windowValues);
  const nodes = [{ id: 'deep', parentId: 'kid' }, { id: 'kid', parentId: 'root' }, { id: 'root', parentId: null }, { id: 'alone' }];
  assert.deepEqual([...topCards(nodes)], ['kid', 'root', 'alone']);
  assert.deepEqual([...readOrder(nodes)], [1, 2, 3, 0], 'the top of each tree is read first');
  const h = await harness({ mapView: 'levels' });
  const done = h.open();
  await tick(); fireFrame();
  assert.equal(h.view.renders.length, 0, 'no card stands there with its name alone');
  h.release(0, 1);
  await flush(); fireFrame();
  assert.equal(h.view.renders.length, 0);
  for (let i = 0; i < 4; i++) fireFrame();
  assert.equal(h.view.renders.length, 1, 'a slow disk still shows the cards before their notes');
  h.release(2);
  await done;
});

test('b: a note arriving rebuilds only its own card in place; the lines are drawn once per batch; read counts follow', async () => {
  const h = await harness({ count: 4 });
  const done = h.open();
  await tick(); fireFrame();
  const before = h.cards();
  const draws = h.edgeDraws();
  h.release(1);
  await flush();
  assert.equal(h.view.renders.length, 1, 'no full repaint');
  const after = h.cards();
  assert.equal(after[0], before[0]); assert.equal(after[2], before[2]); assert.equal(after[3], before[3]);
  assert.notEqual(after[1], before[1], 'card 1 was rebuilt');
  assert.equal(after[1].classes.has('vam-node-loading'), false);
  assert.equal(findAll(after[1], hasCls('vam-card-title'))[0].text, 'Topic 1');
  assert.match(textOf(after[1]), /Summary 1/);
  assert.equal(h.edgeDraws(), draws + 1);
  assert.equal(h.view.noteLoading.noteLoad.read, 1);
  h.release(0, 2);
  await flush();
  assert.equal(h.edgeDraws(), draws + 2, 'two notes in one frame batch redraw the lines once');
  assert.equal(h.cards().filter(c => c.classes.has('vam-node-loading')).length, 1);
  assert.equal(h.view.noteLoading.noteLoad.read, 3);
  h.release(3);
  await done;
});

test('c: nothing is written before the last note is read (settle, cover resize, drop, interrupted-run mark)', async () => {
  const h = await harness({ running: [2] });
  const done = h.open();
  await tick(); fireFrame();
  h.release(0, 1);
  await flush();
  // Cards grow and overlap while the notes are still being read: nothing may tidy or save.
  h.setHeights(300);
  h.view.cardCoverLayer.afterCoverSized(h.cards()[0]);
  flushRaf();
  h.view.cardFit.settleCardHeights();
  h.view.mapQueue.enqueueDrop(async () => { h.writes.push('drop'); });
  await tick();
  assert.deepEqual(h.writes, []);
  assert.equal(h.mutateCalls(), 1, 'only the fenced drop waits in the queue; settling queued no tidy');
  assert.deepEqual(h.marks, [], 'the interrupted run is marked only after every read');
  assert.equal(h.view.cardFit.heights.looked, false, 'heights are not recorded while reading');
  h.release(2);
  await done;
  const lastRead = Math.max(...h.nodes.map(n => h.log.indexOf(`read:${n.path}`))), mark = h.log.indexOf(`mark:${h.nodes[2].path}`);
  assert.ok(lastRead >= 0 && mark > lastRead, `mark after the last read: ${h.log.join(' | ')}`);
  assert.equal(h.view.cardFit.heights.looked, true);
});

test('d: while reading, the edit switches are off and edit keys, menus, details and chat do nothing', async () => {
  const h = await harness();
  const done = h.open();
  await tick(); fireFrame();
  const { view } = h;
  assert.equal(view.cardTextEdit.cardTextEditable(), false);
  assert.equal(view.summaries.canEditSummary(), false);
  assert.equal(view.canvasItemEdits.canEditCanvasItems(), false);
  assert.equal(view.presentationSession.canPresent(), false);
  let ran = 0;
  view.whenEditing(() => { ran++; }, []);
  assert.equal(ran, 0);
  const card = h.cards()[0];
  const key = (name, extra = {}) => card.handlers.get('keydown')({ target: card, key: name, preventDefault() {}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...extra });
  key('Delete'); key('Backspace'); key('Enter', { ctrlKey: true }); key('Enter', { shiftKey: true }); key('ArrowDown', { altKey: true });
  key('Enter');
  card.handlers.get('click')({ target: { closest: () => null }, metaKey: false, ctrlKey: false });
  view.onCanvasContextMenu({ target: { closest: sel => (sel === '.vam-node' ? card : null) }, preventDefault() {}, clientX: 1, clientY: 1 });
  let draftRead = false;
  view.chat = { isBusy: false, refreshPlan() {}, get draft() { draftRead = true; return 'hello'; } };
  await view.chatTurns.control.sendMapChat();
  assert.equal(draftRead, false, 'the chat message is not even read');
  assert.equal(view.mapFind.searchKey({ isComposing: false, defaultPrevented: false }), false, 'Mod+F is swallowed');
  assert.equal(view.mapFind.mapSearch, null);
  await tick();
  assert.equal(h.mutateCalls(), 0);
  assert.equal(h.opened(), 0, 'no details sidebar for a card that is not read');
  assert.equal(h.menus(), 1, 'only the right-click opens a menu: its rows are greyed while reading (decision #35)');
  h.release(0, 1, 2);
  await done;
  assert.equal(view.summaries.canEditSummary(), true);
  assert.equal(view.canvasItemEdits.canEditCanvasItems(), true);
  assert.equal(view.cardTextEdit.cardTextEditable(), true);
});

test('e: after the last note the loading state is gone, one full render follows, and the first look only records heights', async () => {
  const h = await harness();
  const done = h.open();
  await tick(); fireFrame();
  assert.equal(h.view.cardFit.heights.looked, false);
  h.release(0, 1, 2);
  await flush();
  // The cards were first drawn short (grey bars) and end up tall and overlapping: opening still moves nothing.
  h.setHeights(300);
  await done;
  assert.equal(h.view.noteLoading.noteLoad, null);
  assert.equal(h.view.renders.length, 2, 'one frame and one final render');
  assert.equal(h.view.renders[1].some(c => c.loading), false);
  assert.equal(h.view.cardFit.heights.looked, true);
  assert.equal(h.view.cardFit.heights.last.size, 3);
  assert.equal(h.mutateCalls(), 0, 'no tidy for a map that was just opened');
  assert.deepEqual(h.writes, []);
  assert.equal(h.view.notes.size, 3);
  assert.equal(h.view.summaries.canEditSummary(), true);
  assert.equal(frameTimers().length, 0); assert.equal(clock.raf.length, 0);
});

test('f: closing the view while reading: no card, no render, no new read, no timer', async () => {
  const h = await harness({ count: 10 });
  const done = h.open();
  await tick();
  assert.equal(h.reads.length, 8, 'eight reads in flight');
  h.view.closed = true; h.view.mapQueue.viewEpoch++; h.view.mapQueue.mapOpenEpoch++; h.view.noteLoading.endNoteLoad();
  assert.equal(frameTimers().length, 0, 'the delayed frame was cancelled');
  fireFrame();
  h.release(...h.nodes.keys());
  await done;
  flushRaf();
  assert.equal(h.reads.length, 8, 'no further note is read');
  assert.equal(h.view.renders.length, 0);
  assert.deepEqual(h.writes, []);
  assert.equal(h.view.noteLoading.noteLoad, null);
});

test('f2: a frame batch queued before the close does nothing after it', async () => {
  const h = await harness();
  const done = h.open();
  await tick(); fireFrame();
  h.release(0);
  await tick();
  assert.equal(clock.raf.length, 1);
  const rebuilt = h.cards()[0];
  h.view.closed = true; h.view.mapQueue.mapOpenEpoch++; h.view.noteLoading.endNoteLoad();
  flushRaf();
  assert.equal(h.cards()[0], rebuilt);
  h.release(1, 2);
  await done;
});

test('g: opening the map that is already on screen keeps its cards and does not use the loading frame', async () => {
  const h = await harness({ gate: false });
  await h.open();
  assert.equal(h.view.renders.length, 1);
  const notes = h.view.notes;
  const gated = await harness();
  gated.view.paintCount = 1; gated.view.path = MAP; gated.view.notes = notes;
  const done = gated.open();
  await tick();
  assert.equal(gated.view.noteLoading.noteLoad, null);
  assert.equal(frameTimers().length, 0);
  assert.equal(gated.view.notes, notes, 'the cards stay until the read ends');
  gated.release(0, 1, 2);
  await done;
  assert.equal(gated.view.renders.length, 1);
});

test('h: a note left at running is a grey placeholder in every frame, never "AI running"', async () => {
  const h = await harness({ running: [1] });
  const done = h.open();
  await tick(); fireFrame();
  const seen = [...h.snapshot()];
  h.release(1);
  await flush();
  seen.push(...h.snapshot());
  const runningCard = h.snapshot()[1];
  assert.equal(runningCard.loading, true, 'still a placeholder although its note is read');
  h.release(0, 2);
  await flush();
  seen.push(...h.snapshot());
  for (const card of seen) {
    assert.notEqual(card.status, 'running');
    assert.doesNotMatch(card.text, /AI running/i);
  }
  await done;
  seen.push(...h.view.renders.flat());
  for (const card of seen) assert.notEqual(card.status, 'running');
  assert.equal(h.view.notes.get(h.nodes[1].id).status, 'error');
  assert.equal(h.view.renders.at(-1)[1].status, 'error');
});

test('i: a fast read draws once, as before, and leaves no timer or frame behind', async () => {
  const h = await harness({ gate: false });
  await h.open();
  assert.equal(h.view.renders.length, 1);
  assert.equal(frameTimers().length, 0);
  assert.equal(clock.raf.length, 0);
  assert.equal(h.view.noteLoading.noteLoad, null);
  assert.equal(h.view.renders[0].some(c => c.loading), false);
});

test('j: a card dropped while reading is written after the read, unless the view was closed or moved to another map', async () => {
  const closed = await harness();
  let ran = 0;
  const done = closed.open();
  await tick(); fireFrame();
  closed.view.mapQueue.enqueueDrop(async () => { ran++; });
  closed.release(0, 1, 2);
  closed.view.closed = true; closed.view.mapQueue.mapOpenEpoch++;
  await done;
  await closed.chainDone();
  assert.equal(ran, 0, 'closed: not written');
  const live = await harness();
  const done2 = live.open();
  await tick(); fireFrame();
  live.view.mapQueue.enqueueDrop(async () => { ran++; });
  assert.equal(ran, 0, 'waits for the read');
  live.release(0, 1, 2);
  await done2;
  await live.chainDone();
  assert.equal(ran, 1, 'still the same map: written once the read has ended');
  const other = await harness();
  const done3 = other.open();
  await tick(); fireFrame();
  other.view.mapQueue.enqueueDrop(async () => { ran++; });
  other.view.path = 'Agent Workspace/Topics/other/Map.md';
  other.release(0, 1, 2);
  await done3;
  await other.chainDone();
  assert.equal(ran, 1, 'another map: not written');
});

test('k: a failing read ends the loading state, draws what is known and passes the error on', async () => {
  const h = await harness();
  h.view.mapWrite.hydrate = async () => { throw new Error('boom'); };
  const done = h.open();
  await assert.rejects(done, /boom/);
  assert.equal(h.view.noteLoading.noteLoad, null);
  assert.equal(frameTimers().length, 0);
  assert.equal(h.view.renders.length, 1, 'the map is drawn once, not left half read');
});

test('l: the previous map\'s sources are gone before the first frame', async () => {
  const h = await harness();
  Object.assign(h.view, { path: 'Agent Workspace/Topics/other/Map.md' });
  h.view.mapSourcesControl.mapSources = [{ id: 'x' }];
  const done = h.open();
  await tick(); fireFrame();
  assert.equal(h.view.mapSourcesControl.mapSources.length, 0);
  h.release(0, 1, 2);
  await done;
});

test('m: wiring: the outline waits, settle returns first, the open clears its state in finally, onClose cancels it', () => {
  const source = ['view', 'card-fit'].map(name => fs.readFileSync(nodePath.join(__dirname, '..', 'experiences', 'visual-map', `${name}.ts`), 'utf8')).join('\n');
  assert.match(source, /if \(!this\.noteLoading\.noteLoad\) this\.plugin\.syncOutline\(this\.map, this\.notes, this\);/);
  const settle = source.slice(source.indexOf('  settleCardHeights(\n'));
  assert.ok(settle.indexOf('if (this.noteLoading.noteLoad) return;') > 0 && settle.indexOf('if (this.noteLoading.noteLoad) return;') < settle.indexOf('this.heights.look('));
  const open = source.slice(source.indexOf('private async openMapInMutation('), source.indexOf('private async recoverInterruptedNotes('));
  assert.ok(open.indexOf('await this.mapWrite.hydrate(') < open.indexOf('await this.recoverInterruptedNotes(isCurrent)'));
  assert.ok(open.indexOf('await this.recoverInterruptedNotes(isCurrent)') < open.indexOf('this.noteLoading.endNoteLoad(load);\n      this.render();'));
  assert.match(open, /finally \{\s*this\.noteLoading\.endNoteLoad\(load\);\s*\}/);
  const close = source.slice(source.indexOf('async onClose('), source.indexOf('async onClose(') + 5000);
  assert.match(close, /this\.mapQueue\.mapOpenEpoch\+\+;\s*this\.noteLoading\.endNoteLoad\(\);/);
});

// contentEl is the support-dom element: give the status line the connected flag Obsidian's elements have.
const trackConnected = h => {
  const host = h.view.contentEl, base = host.createDiv.bind(host);
  host.createDiv = value => { const el = base(value); el.isConnected = true; const remove = el.remove.bind(el); el.remove = () => { el.isConnected = false; el.removed = true; remove(); }; return el; };
};
const statusEls = h => { const out = []; const walk = el => { if (String(el.cls ?? '').split(/\s+/).includes('vam-map-load-status')) out.push(el); el.children.forEach(walk); }; walk(h.view.contentEl); return out; };

test('n: the progress line shows N / M as reads arrive (failed reads count), is role=status, and is gone after the load', async () => {
  const h = await harness();
  trackConnected(h);
  const done = h.open();
  await tick();
  assert.equal(statusEls(h).length, 0, 'no line before the loading frame (fast open shows none)');
  fireFrame();
  let [el] = statusEls(h);
  assert.equal(el.text, 'Reading card notes 0 / 3');
  assert.equal(el.attrs.role, 'status');
  h.release(1);
  await flush();
  assert.equal(statusEls(h).length, 1);
  assert.equal(statusEls(h)[0].text, 'Reading card notes 1 / 3');
  h.release(0, 2);
  await done;
  assert.equal(statusEls(h).filter(e => !e.removed).length, 0);
  assert.equal(h.view.noteLoading.loadStatusEl, null);
});

test('o: a repaint during the load recreates the line; closing mid-load removes it', async () => {
  const h = await harness();
  trackConnected(h);
  const done = h.open();
  await tick(); fireFrame();
  h.release(0);
  await flush();
  h.view.noteLoading.loadStatusEl.isConnected = false; h.view.contentEl.children = [];
  h.view.render();
  const els = statusEls(h);
  assert.equal(els.length, 1);
  assert.equal(els[0].text, 'Reading card notes 1 / 3');
  const shown = h.view.noteLoading.loadStatusEl;
  await h.view.onClose();
  assert.equal(shown.removed, true);
  assert.equal(h.view.noteLoading.loadStatusEl, null);
  h.release(1, 2);
  await done;
});

test('p: a fast open never creates the progress line', async () => {
  const h = await harness({ gate: false });
  trackConnected(h);
  await h.open();
  assert.equal(statusEls(h).length, 0);
  assert.equal(h.view.noteLoading.loadStatusEl, null);
});

// ---- Fix batch 1: nothing edits, runs AI or writes while the notes are read -----------------------------------------
const loadingHarness = async () => {
  const h = await harness();
  const done = h.open();
  await tick(); fireFrame();
  assert.equal(h.view.noteLoading.notesLoading(), true);
  return { h, done, finish: async () => { h.release(0, 1, 2); await done; } };
};
const guardSource = name => {
  const source = ['view.ts', 'synthesis-dialog.ts', 'selection-synthesis.ts'].map(f => fs.readFileSync(nodePath.join(__dirname, '..', 'experiences', 'visual-map', f), 'utf8')).join('\n');
  const at = source.search(new RegExp(`\\n  (private )?(async )?${name}\\(`));
  assert.ok(at > 0, name);
  return source.slice(at, at + 400);
};

test('q (B1): a card rebuilt in place is locked again, and no card action starts AI while reading', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  let locks = 0;
  const lock = view.noteLoading.lockWhileLoading.bind(view);
  view.noteLoading.lockWhileLoading = () => { locks++; lock(); };
  h.release(0);
  await flush();
  assert.ok(locks > 0, 'the rebuild re-applies the lock');
  assert.equal(view.rerunStandard, undefined, 'the re-run with Standard entry is gone');
  let multi = 0;
  view.multiResearch.startMultiResearch = async () => { multi++; };
  await view.researchStatus.retryWithOtherProvider([h.nodes[0]], 'gpt-6-luna');
  assert.equal(multi, 0);
  assert.equal(view.selection.state.multiSelected.size, 0);
  // The remaining entry points start with the same guard.
  for (const name of ['discardSynthesis', 'retrySynthesis', 'openSelectionSynthesis', 'retrySelectionSynthesis'])
    assert.match(guardSource(name), /\{\n    if \(this\.(noteLoading\.)?notesLoading\(\)\) return;/, name);
  await finish();
});

test('q2 (B1): lockWhileLoading disables card buttons', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  const card = view.contentEl.createDiv('vam-node');
  const button = card.createDiv('vam-node-tools').createEl('button', { text: 'Rerun' });
  button.closest = () => null;
  view.noteLoading.lockWhileLoading();
  assert.equal(button.disabled, true);
  await finish();
});

test('s (B3): copy, cut and paste do nothing while reading', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  view.selection.state.selected = h.nodes[0].id;
  let set = 0, prevented = 0, pasted = 0;
  view.mapClipboard.pasteFromClipboard = () => { pasted++; };
  view.mapClipboard.copyToClipboard = () => { set++; };
  const target = view.contentEl.createDiv('vam-node');
  target.closest = () => null;
  const event = { defaultPrevented: false, target, clipboardData: { setData() { set++; }, getData: () => 'text', items: [], files: [] }, preventDefault() { prevented++; } };
  for (const kind of ['copy', 'cut', 'paste']) view.mapClipboard.onClipboardEvent(kind, event);
  assert.deepEqual([set, prevented, pasted], [0, 0, 0]);
  assert.equal(view.clipboardReadOnly(), true);
  assert.equal(h.mutateCalls(), 0);
  await finish();
});

test('t (M1): the share snapshot is "none" while reading', async () => {
  const { h, finish } = await loadingHarness();
  assert.equal(h.view.mapExport.shareSnapshot(), 'none');
  await h.view.mapExport.prepareShare();
  await finish();
  assert.notEqual(h.view.mapExport.shareSnapshot(), 'none');
});

test('u (M2): the toolbar clearing waits for the final render, so the viewport equals a non-progressive open', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  let real = false;
  view.mapCamera.canvasInset = () => 50;
  view.mapCamera.topsUnderToolbar = () => (real ? [10] : []);
  view.mapCamera.applyInitialViewport();
  assert.notEqual(view.mapCamera.toolbarClearedFor, view.path, 'the loading frame does not mark the clearing done');
  await finish();
  real = true;
  view.mapCamera.applyInitialViewport();
  assert.equal(view.mapCamera.toolbarClearedFor, view.path);
  assert.equal(view.map.viewport.y, 40, 'cleared once with real heights, as a non-progressive open does (inset 50 minus the card top 10)');
});

test('v (M3): a repaint when reading ends during a drag waits for the drop', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  await finish();
  assert.equal(view.noteLoading.notesLoading(), false);
  view.canvasHold.dragging = true; view.canvasHold.dragOrigin = { id: view.map.id, path: view.path };
  let cleaned = 0;
  view.canvasHold.dragCleanup = () => { cleaned++; };
  const paints = view.paintCount;
  VisualAgentMapView.prototype.paint.call(view);
  assert.equal(view.canvasHold.renderAfterDrag, true);
  assert.equal(cleaned, 0, 'the drag is not cancelled');
  assert.equal(view.paintCount, paints);
});

test('w (M4): a pan or zoom while reading marks the clearing done, so the final render does not shift the view; no move still clears once', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  view.mapCamera.canvasInset = () => 50;
  view.mapCamera.topsUnderToolbar = () => [10];
  view.mapCamera.applyInitialViewport();
  view.mapCamera.saveViewport();
  assert.notEqual(view.mapCamera.toolbarClearedFor, view.path, 'a save without a move leaves the clearing for the final render');
  view.map.viewport = { x: -40, y: -10, zoom: 1 };
  view.mapCamera.saveViewport();
  assert.equal(view.mapCamera.toolbarClearedFor, view.path, 'the user moved the view while reading');
  await finish();
  view.mapCamera.applyInitialViewport();
  assert.deepEqual({ ...view.map.viewport }, { x: -40, y: -10, zoom: 1 }, 'the final render leaves the panned view alone');
});

test('x (D1): the progress line is lifted above the zoom controls only when they would cover it', async () => {
  const { h, finish } = await loadingHarness();
  const { view } = h;
  const props = new Map(), classes = new Set();
  const el = { getBoundingClientRect: () => ({ left: 396, right: 532, top: 749, bottom: 765 }), removeClass: n => classes.delete(n), toggleClass: (n, on) => (on ? classes.add(n) : classes.delete(n)), style: { setProperty: (k, v) => props.set(k, v) } };
  let zoom = { getBoundingClientRect: () => ({ left: 462, right: 748, top: 723, bottom: 763, height: 40 }) };
  view.contentEl.querySelector = sel => (sel === '.vam-zoom-controls' ? zoom : null);
  view.noteLoading.liftLoadStatus(el);
  assert.equal(classes.has('is-lifted'), true);
  assert.equal(props.get('--vam-load-lift'), '46px', 'its bottom 4px above the controls');
  zoom = { getBoundingClientRect: () => ({ left: 560, right: 748, top: 723, bottom: 763, height: 40 }) };
  view.noteLoading.liftLoadStatus(el);
  assert.equal(classes.has('is-lifted'), false, 'a wide canvas keeps the line at the bottom');
  assert.equal(props.get('--vam-load-lift'), '0px');
  const help = { getBoundingClientRect: () => ({ left: 396, right: 500, top: 735, bottom: 763 }) };
  view.contentEl.querySelector = sel => ({ '.vam-map-legend': help, '.vam-zoom-controls': zoom })[sel] ?? null;
  view.noteLoading.liftLoadStatus(el);
  assert.equal(props.get('--vam-load-lift'), '34px', 'nor does it stand behind the help buttons');
  const css = fs.readFileSync(nodePath.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.ok(css.indexOf('.vam-view .vam-map-load-status.is-lifted') > 0 && css.indexOf('.vam-view .vam-map-load-status.is-lifted') < css.indexOf('/* Map search'));
  await finish();
});

test('y (P1): the research progress in the header is not drawn while reading', async () => {
  const source = fs.readFileSync(nodePath.join(__dirname, '..', 'experiences', 'visual-map', 'view.ts'), 'utf8');
  const call = source.indexOf('this.researchPaint.renderResearchProgress(toolbar');
  assert.ok(call > 0);
  assert.match(source.slice(call - 160, call), /!this\.noteLoading\.notesLoading\(\)/);
});

// A cover picture arrives after the first look (a fresh start, or a tab Obsidian restores, knows no picture shape yet): the card
// grows and covers its neighbour, yet opening is no user action, so Map.md keeps its bytes. A picture painted later still tidies.
test('z (map drift): a cover that arrives for the first look moves no card and leaves Map.md byte for byte', async () => {
  const h = await harness();
  await h.app.vault.create('img/drift.png', 'png');
  h.app.vault.getResourcePath = file => `app://res/${file.path}`;
  const cache = h.app.metadataCache, base = cache.getFileCache;
  cache.getFileCache = file => (file.path === h.nodes[0].path ? { frontmatter: { 'topic-cover': '[[img/drift.png]]' } } : base(file));
  const done = h.open();
  await tick(); fireFrame();
  h.release(0, 1, 2);
  await done;
  await tick();
  const bytes = await h.app.vault.adapter.read(MAP);
  const before = h.mutateCalls(), writes = h.writes.length;
  const card = h.cards()[0];
  const img = findAll(card, el => el.tag === 'img')[0];
  assert.ok(img, 'the card paints a cover that waits for its picture');
  Object.assign(img, { naturalWidth: 100, naturalHeight: 150 });
  card.offsetHeight = 400;
  img.handlers.get('load')();
  flushRaf();
  await tick();
  assert.equal(h.mutateCalls(), before, 'no tidy is queued for a picture of the first look');
  assert.equal(h.writes.length, writes);
  assert.equal(await h.app.vault.adapter.read(MAP), bytes);
  assert.equal(h.view.cardFit.heights.seenHeight(card.dataset.nodeId), 400, 'the picture height is the recorded one now');
  // Counter-case: the same picture shape arriving again (no first look behind it) is ordinary growth and still tidies.
  card.offsetHeight = 500;
  h.view.cardCoverLayer.afterCoverSized(card);
  flushRaf();
  await h.chainDone();
  assert.equal(h.mutateCalls(), before + 1, 'a cover that grows later still pushes what it covers');
});

test('AI highlight: old callbacks cannot clear a newer highlight or its timer', () => {
  resetClock();
  const view = Object.create(VisualAgentMapView.prototype);
  let fades = 0;
  Object.assign(view, {
    closed: false, map: { id: 'a' }, highlightFadeTimer: null,
    selection: { state: { multiSelectMode: false, multiSelected: new Set(['a']) }, isPureHighlight: () => true, clearMulti() {} },
    plugin: {}
  });
  view.selectionState.applySelectionChange = () => { fades++; };
  view.chatTurns.state.aiTargets = ['a'];
  const arm = () => view.chatHighlight.armHighlightFade(Date.now() - 6000);
  arm();
  const old = clock.timers[0].fn;
  arm();
  const next = view.chatHighlight.highlightFadeTimer;
  old();
  assert.equal(view.chatHighlight.highlightFadeTimer, next);
  assert.equal(fades, 0);
  const late = clock.timers[0].fn;
  view.chatHighlight.clearChatHighlight();
  assert.equal(view.chatTurns.state.aiTargets, null);
  assert.equal(view.chatHighlight.highlightFadeTimer, null);
  assert.equal(clock.timers.length, 0);
  view.map = { id: 'b' }; view.chatTurns.state.aiTargets = ['b'];
  late();
  assert.equal(fades, 0);
  assert.deepEqual(view.chatTurns.state.aiTargets, ['b']);
  arm();
  const due = clock.timers.shift();
  due.fn();
  assert.equal(fades, 1);
  view.closed = true;
  view.chatHighlight.armHighlightFade();
  assert.equal(clock.timers.length, 0);
});

// R2: a layout run before a picture arrived put the next card exactly the usual space (24) under the card without its picture.
// The picture then covers it, and opening recorded the height and moved nothing, so the overlap stayed for good.
async function pictureOver(name, nextY, before) {
  const h = await harness({ count: 2 });
  await h.app.vault.create(`img/${name}.png`, 'png');
  h.app.vault.getResourcePath = file => `app://res/${file.path}`;
  const cache = h.app.metadataCache, base = cache.getFileCache;
  cache.getFileCache = file => (file.path === h.nodes[0].path ? { frontmatter: { 'topic-cover': `[[img/${name}.png]]` } } : base(file));
  const saved = await h.repo.readMap(MAP);
  saved.nodes[1].y = nextY;
  await h.repo.saveMap(MAP, saved);
  const done = h.open();
  await tick(); fireFrame();
  h.release(0, 1);
  await done;
  await tick();
  before?.(h);
  const card = h.cards()[0];
  const img = findAll(card, el => el.tag === 'img')[0];
  Object.assign(img, { naturalWidth: 100, naturalHeight: 150 });
  // Drawn without its picture the card was 200 high (a 96 frame); with it the frame is 249 and the card 353.
  card.offsetHeight = 353;
  const frame = findAll(card, hasCls('vam-card-cover'))[0];
  frame.offsetHeight = 249;
  card.querySelector = selector => (selector === '.vam-card-cover' ? frame : null);
  h.view.mapLayout.cardHeightOf = id => (id === card.dataset.nodeId ? 353 : 100);
  img.handlers.get('load')();
  flushRaf();
  await tick();
  await h.chainDone();
  const nextCardY = async () => (await h.repo.readMap(MAP)).nodes[1].y;
  return { h, card, nextCardY };
}

test('R2: a saved place made for the card without its picture is pushed apart once, with no undo step', async () => {
  const { h, card, nextCardY } = await pictureOver('under', 224);
  assert.ok((await nextCardY()) >= 353, `the next card is clear of the picture (${await nextCardY()})`);
  assert.equal(h.view.history.undoEntry, undefined, 'opening adds nothing to undo');
  const writes = h.writes.length;
  h.view.cardCoverLayer.afterCoverSized(card);
  flushRaf();
  await h.chainDone();
  assert.equal(h.writes.length, writes, 'a second look writes nothing');
});

test('R2: a card the user put over a picture card stays where it was put', async () => {
  const { nextCardY } = await pictureOver('by-hand', 231);
  assert.equal(await nextCardY(), 231);
});

test('R2: after a new layout, a picture still on its way is ordinary growth', async () => {
  const { h, nextCardY } = await pictureOver('relaid', 231, h => { h.view.cardFit.heights.layOutAgain(); });
  assert.ok((await nextCardY()) >= 353);
  assert.ok(h.mutateCalls() > 0);
});

test('while Obsidian starts, the tab says it is there once the cards are drawn; later it waits for all of it', async () => {
  const h = await harness(), { view } = h, { noteLoading } = view;
  view.app.workspace.layoutReady = false;
  const order = [];
  const open = h.open().then(() => { order.push('read'); });
  const shown = noteLoading.shown(open).then(() => { order.push('shown'); });
  await tick();
  assert.deepEqual(order, [], 'nothing to see yet');
  fireFrame(); await shown;
  assert.deepEqual(order, ['shown'], 'the notes are still being read');
  assert.equal(noteLoading.notesLoading(), true, 'and nothing may be written until then');
  h.release(0, 1, 2); await open;
  view.app.workspace.layoutReady = true;
  let end; const later = noteLoading.shown(new Promise(done => { end = done; })).then(() => { order.push('later'); });
  await tick();
  assert.deepEqual(order, ['shown', 'read']);
  end(); await later;
});

test('a card dropped while reading keeps its place when the tab is closed at once: each drop counts, what moved since stays', async () => {
  const h = await harness(), { view } = h;
  const done = h.open();
  await tick(); fireFrame();
  const { path } = view, stored = JSON.parse(JSON.stringify(view.map)), [a, b, c] = stored.nodes;
  view.plugin.repo.readableMaps = async () => [];
  view.plugin.repo.updateMap = async (at, change) => { assert.equal(at, path); h.writes.push('late'); change(stored); };
  const move = (id, x, y) => map => { Object.assign(map.nodes.find(node => node.id === id), { x, y }); };
  const drop = edit => view.mapQueue.enqueueDrop(async () => { h.writes.push('drop'); }, () => view.mapWrite.laterPlaces(edit));
  drop(move(a.id, 500, 600)); drop(move(b.id, 700, 800)); drop(move(a.id, 510, 610)); drop(move(c.id, 1, 2));
  c.x = 9000;
  view.closed = true; view.mapQueue.mapOpenEpoch++;
  h.release(0, 1, 2);
  await done; await h.chainDone();
  assert.deepEqual(h.writes, ['late'], 'one write, not from the closed tab');
  assert.deepEqual([a.x, a.y, b.x, b.y, c.x], [510, 610, 700, 800, 9000]);
});
