// 0.25 A4: keyboard flow on map cards. Delete/Backspace remove (leaf with Undo, branch with the confirmation),
// Tab adds a subcard, Enter a card beside it, F6 goes into the card's tools, double-clicking a title renames, and Mod+Z / Mod+Shift+Z run from
// the view's scope. Real view + repository; the DOM is the stand-in from tests/support-dom.cjs.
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
const make = (tag, init = {}) => ({ tag, children: [], dataset: {}, style: {}, attrs: {}, handlers: new Map(), classes: new Set(String(init.cls ?? '').split(' ').filter(Boolean)), text: init.text, tabIndex: init.tabIndex, checked: false, focused: 0, isConnected: true,
  createDiv(value) { return this.createEl('div', typeof value === 'string' ? { cls: value } : value); },
  createSpan(value) { return this.createEl('span', typeof value === 'string' ? { cls: value } : value); },
  createEl(name, value = {}) { const child = make(name, value); child.parent = this; this.children.push(child); return child; },
  setAttr(name, value) { this.attrs[name] = value; }, addClass(...names) { names.forEach(name => this.classes.add(name)); }, removeClass(name) { this.classes.delete(name); },
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); }, addEventListener(name, handler) { this.handlers.set(name, handler); }, removeEventListener() {},
  setPointerCapture() {}, focus() { this.focused++; make.last = this; },
  select() { this.selectionStart = 0; this.selectionEnd = String(this.value ?? '').length; }, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }, remove() { this.removed = true; }, getBoundingClientRect() { return { left: 0, right: 10, top: 0, bottom: 10 }; },
  querySelector() { return null; }, querySelectorAll() { return []; }, replaceWith() {} });
const findAll = (root, predicate) => [...(predicate(root) ? [root] : []), ...root.children.flatMap(c => findAll(c, predicate))];

class Setting {
  constructor(el) { this.el = el; }
  setName() { return this; } setDesc() { return this; }
  addButton(callback) { const b = { setButtonText(text) { this.text = text; return this; }, onClick(fn) { this.run = fn; return this; }, setDestructive() { return this; }, setWarning() { return this; } }; callback(b); (this.el.choiceButtons ??= []).push(b); return this; }
}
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
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice, Setting, setTooltip() {} } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: async work => { await work(); await view.mapWrite.hydrate(); }
  });
  const view = new VisualAgentMapView({ app }, plugin);
  const stage = make('div');
  view.path = MAP; view.map = await repo.readMap(MAP); view.mapCanvas.stageEl = stage; view.contentEl = element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {};
  const reload = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  let renders = 0;
  view.mapWrite.hydrate = reload;
  view.render = () => { renders++; build(); };
  const build = () => { view.mapCanvas.cardEls.clear(); stage.children = []; view.selection.resetTabStop(view.map.nodes.map(n => ({ id: n.id, parentId: n.parentId ?? null }))); for (const n of view.map.nodes) view.renderNode(n); };
  await reload(); build();
  const added = [];
  view.topicCreate.addNode = async (parent, title) => { added.push(parent ? parent.id : null); };
  const card = key => stage.children.find(c => c.dataset.nodeId === ids[key]);
  return { repo, app, contents, view, plugin, ids, notices, modals, stage, card, added, renders: () => renders, map: () => view.map, saved: () => repo.readMap(MAP), Notice, build };
}

// The stub DOM in tests/support-dom.cjs keeps listeners in arrays on `.listeners`; send an event to the card.
const send = (h, cardKey, key, init = {}) => {
  const target = h.card(cardKey);
  const event = { key, target, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  target.handlers.get('keydown')?.(event);
  return event;
};
const unassignedHas = (h, title) => [...h.contents.entries()].some(([p, text]) => p.includes('/Unassigned/') && text.includes(title));
const modalNames = h => h.modals.map(m => m.constructor.name);

test('A4: Delete on a leaf moves it to Unassigned with one history entry and an Undo notice; Undo restores it', async () => {
  const h = await harness();
  const before = h.view.history.past.length;
  const event = send(h, 'leaf', 'Delete');
  assert.equal(event.defaultPrevented, true);
  await until(() => !h.map().nodes.some(n => n.id === h.ids.leaf));
  await tick(); await tick();
  assert.equal(h.view.history.past.length, before + 1, 'exactly one history entry');
  assert.equal(h.map().nodes.some(n => n.id === h.ids.leaf), false, 'the card left the map');
  assert.ok([...h.contents.keys()].some(p => p.includes('/Unassigned/')), 'its note is in Unassigned');
  const notice = h.Notice.all.at(-1);
  assert.match(String(notice.message), /Leaf/); assert.deepEqual(notice.actions.map(b => b.text), ['Undo']);
  assert.equal(modalNames(h).length, 0, 'no confirmation for a leaf');
  notice.actions[0].click();
  await until(() => h.map().nodes.some(n => n.id === h.ids.leaf));
  await tick(); await tick();
  assert.equal(h.view.history.canRedo, true);
  assert.equal(h.map().nodes.some(n => n.id === h.ids.leaf), true, 'Undo brings the card back');
  assert.equal([...h.contents.keys()].some(p => p.includes('/Unassigned/')), false, 'Unassigned is empty again');
});

test('A4: a held or doubled Delete removes the card once: one history entry, one Undo notice', async () => {
  const h = await harness();
  // One write at a time, like the plugin's own queue: the second press runs after the first removal has landed.
  let queue = Promise.resolve();
  h.plugin.mutate = work => (queue = queue.then(async () => { await work(); await h.view.mapWrite.hydrate(); }));
  const before = h.view.history.past.length, notices = h.Notice.all.length;
  send(h, 'leaf', 'Delete');
  // The card stays on screen until the save and repaint, so a key repeat and a second press both reach it.
  assert.equal(send(h, 'leaf', 'Delete', { repeat: true }).defaultPrevented, true, 'the repeat is still swallowed');
  send(h, 'leaf', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.leaf));
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(h.view.history.past.length, before + 1, 'exactly one history entry');
  assert.equal(h.Notice.all.length, notices + 1, 'exactly one Undo notice');
});

test('A4: removals in a row share one notice with the count and "Undo all", which brings every card back', async () => {
  const h = await harness();
  const before = h.view.history.past.length;
  send(h, 'leaf', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.leaf)); await tick(); await tick();
  const first = h.Notice.all.at(-1);
  send(h, 'kid', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.kid)); await tick(); await tick();
  const merged = h.Notice.all.at(-1);
  assert.equal(first.hidden, true, 'the first notice gives way');
  assert.equal(merged.hidden, false);
  assert.equal(String(merged.message), 'Removed 2 cards (Leaf, Kid). Undo to bring them back.');
  assert.deepEqual(merged.actions.map(b => b.text), ['Undo all']);
  assert.equal(h.view.history.past.length, before + 2, 'Mod+Z still has one step per card');
  merged.actions[0].click();
  await until(() => h.map().nodes.some(n => n.id === h.ids.leaf) && h.map().nodes.some(n => n.id === h.ids.kid));
  await tick(); await tick();
  assert.equal(h.view.history.past.length, before, 'both steps undone');
  const { translate } = load('i18n.ts');
  assert.equal(translate('zh-TW', 'ui.removed_0_cards_1_undo_available', '2', 'Leaf、Kid'), '已移除 2 張卡片（Leaf、Kid），可復原');
  assert.equal(translate('zh-TW', 'ui.undo_all'), '全部復原');
});

test('A4: a removal after another change starts a new notice instead of joining the last one', async () => {
  const h = await harness();
  send(h, 'leaf', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.leaf)); await tick(); await tick();
  const first = h.Notice.all.at(-1);
  await h.plugin.mutate(() => h.view.mapWrite.mapChange(map => { map.title = 'Renamed'; }));
  send(h, 'kid', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.kid)); await tick(); await tick();
  const second = h.Notice.all.at(-1);
  assert.equal(String(second.message), 'Removed "Kid". Undo to bring it back.');
  assert.deepEqual(second.actions.map(b => b.text), ['Undo']);
  assert.equal(first.hidden, true, 'only one removal notice shows at a time');
});

test('A4: Backspace removes the same way; the notice is translated', async () => {
  const h = await harness();
  const event = send(h, 'leaf', 'Backspace');
  assert.equal(event.defaultPrevented, true);
  await until(() => !h.map().nodes.some(n => n.id === h.ids.leaf)); await tick(); await tick();
  assert.equal(String(h.Notice.all.at(-1).message), 'Removed "Leaf". Undo to bring it back.');
  const { translate } = load('i18n.ts');
  assert.equal(translate('zh-TW', 'ui.removed_0_undo_available', 'Leaf'), '已移除「Leaf」，可復原');
});

test('A4: Delete on a card with subtopics asks nothing and takes the whole branch (steps-removed-branch.cjs has what is offered then)', async () => {
  const h = await harness();
  send(h, 'branch', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.branch)); await tick(); await tick();
  assert.deepEqual(modalNames(h), []);
  assert.equal(h.map().nodes.some(n => n.id === h.ids.kid), false);
});

test('A4: a merging card is refused with the merge Notice and nothing is removed', async () => {
  const h = await harness();
  h.view.mergeFlow.mergeDrafts.tasks.set(MAP, { mapPath: MAP, sources: [{ id: h.ids.leaf }], controller: new AbortController() });
  send(h, 'leaf', 'Delete'); await tick(); await tick();
  assert.equal(h.map().nodes.some(n => n.id === h.ids.leaf), true);
  assert.equal(String(h.Notice.all.at(-1).message), 'Merging; try again when it finishes');
  assert.equal(h.view.history.past.length, 0);
});

test('A4: keys typed in a field or during IME composition never reach a card action', async () => {
  const h = await harness();
  const input = element('input');
  // Backspace in an input inside the card: the card handler ignores events whose target is not the card.
  for (const key of ['Backspace', 'Delete']) { const event = send(h, 'leaf', key, { target: input }); assert.equal(event.defaultPrevented, false); }
  send(h, 'leaf', 'Enter', { target: input }); send(h, 'leaf', 'Tab', { target: input });
  // IME composition on the card itself.
  for (const [key, init] of [['Delete', {}], ['Backspace', {}], ['Enter', {}], ['Tab', {}]]) {
    const event = send(h, 'leaf', key, { ...init, isComposing: true });
    assert.equal(event.defaultPrevented, false, `${key} during composition is left alone`);
  }
  await tick();
  assert.equal(h.map().nodes.length, 4); assert.deepEqual(h.added, []); assert.deepEqual(modalNames(h), []);
});

test('A4: Tab adds a subcard and Enter a card beside it; a root has none beside it, so Enter adds a subcard; a held key adds one', async () => {
  const h = await harness();
  assert.equal(send(h, 'leaf', 'Tab').defaultPrevented, true);
  assert.deepEqual(h.added, [h.ids.leaf], 'Tab: child of the card');
  h.added.length = 0;
  assert.equal(send(h, 'kid', 'Enter').defaultPrevented, true);
  assert.deepEqual(h.added, [h.ids.branch], 'Enter: under the card\'s own parent');
  h.added.length = 0;
  send(h, 'root', 'Enter');
  assert.deepEqual(h.added, [h.ids.root], 'Enter on a root: a subcard, not a second root');
  h.added.length = 0;
  for (const key of ['Tab', 'Enter']) assert.equal(send(h, 'leaf', key, { repeat: true }).defaultPrevented, true, `held ${key}: taken`);
  assert.deepEqual(h.added, [], 'a held key adds nothing more');
});

test('A4: the old keys add nothing and Shift+Tab leaves the card natively', async () => {
  const h = await harness(); const rec = recordHost(h);
  for (const [key, init] of [['Enter', { ctrlKey: true }], ['Enter', { metaKey: true }], ['Enter', { shiftKey: true }], ['Enter', { altKey: true }], ['Tab', { shiftKey: true }], ['Tab', { ctrlKey: true }]])
    assert.equal(send(h, 'leaf', key, init).defaultPrevented, false, `${key} ${JSON.stringify(init)}`);
  assert.deepEqual(h.added, []); assert.deepEqual(rec.ids, []); assert.equal(h.view.cardTextEdit.inlineName, null, 'no title field either');
  assert.deepEqual(h.view.scope.keys.filter(k => k.key === 'Enter'), [], 'the view scope takes no Enter: Obsidian keeps its own');
});

test('A4: F6 goes from the card to its first usable tool, Esc on a tool goes back to the card', async () => {
  const h = await harness();
  const card = h.card('leaf'), focused = [];
  const tool = { focus: () => focused.push('tool') };
  let asked = '', has = true;
  card.querySelector = selector => { asked = selector; return has ? tool : null; };
  assert.equal(send(h, 'leaf', 'F6').defaultPrevented, true);
  assert.deepEqual(focused, ['tool']); assert.match(asked, /vam-node-tools button:not\(\[disabled\]\)/);
  has = false;
  assert.equal(send(h, 'leaf', 'F6').defaultPrevented, false, 'a card without tools leaves the key alone');
  const button = { closest: selector => (selector.startsWith('button') ? button : selector.startsWith('.vam-node') ? { focus: () => focused.push('card') } : null) };
  const event = { key: 'Escape', target: button, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  h.view.contentEl.ownerDocument = { querySelector: () => null };
  h.view.selection.setSelected(h.ids.leaf);
  h.view.onMapKeydown(event);
  assert.equal(event.defaultPrevented, true); assert.deepEqual(focused, ['tool', 'card']);
  assert.equal(h.view.selection.state.selected, h.ids.leaf, 'this Esc does not clear the selection');
  h.view.uiParts.menuClosedByKey = true; h.view.onMapKeydown({ ...event, defaultPrevented: false });
  assert.deepEqual(focused, ['tool', 'card'], 'the Esc that closed a menu stays on the tool');
  // Tab goes on from the tools to the width and height handles; they are no buttons.
  const handle = { closest: selector => (selector.includes('[role=separator]') ? handle : button.closest(selector)) };
  h.view.uiParts.menuClosedByKey = false; h.view.onMapKeydown({ ...event, target: handle, defaultPrevented: false });
  assert.deepEqual(focused, ['tool', 'card', 'card'], 'Esc on a resize handle goes back to the card too');
});

test('A4: selection mode ignores the new keys and the title double-click', async () => {
  for (const mode of ['select']) {
    const h = await harness();
    if (mode === 'select') setSelection(h.view, true);
    h.build();
    for (const [key, init] of [['Delete', {}], ['Backspace', {}], ['Tab', {}], ['F6', {}]]) {
      const event = send(h, 'leaf', key, init);
      assert.equal(event.defaultPrevented, false, `${mode}: ${key} is not handled`);
    }
    assert.equal(h.card('leaf').handlers.has('dblclick'), false, `${mode}: no card dblclick`);
    assert.deepEqual(h.added, [], `${mode}: nothing added`); assert.equal(h.map().nodes.length, 4); assert.deepEqual(modalNames(h), []);
  }
});

test('A4: Mod+Z / Mod+Shift+Z live on the view scope, run travel once from any focus, and pass through in a text field', async () => {
  const h = await harness();
  const scope = h.view.scope;
  assert.ok(scope && scope.keys.length, 'the view has its own scope');
  assert.equal(scope.parent, h.app.scope, 'chained to the app scope');
  const travels = [];
  h.view.historyTravel.travel = async redo => { travels.push(redo); };
  const fire = (modifiers, key, init = {}) => {
    const handlers = scope.keys.filter(k => k.key === key && k.modifiers.length === modifiers.length && modifiers.every(m => k.modifiers.includes(m)));
    const event = { key, target: element('div'), isComposing: false, ...init };
    return handlers.map(k => k.func(event, {}));
  };
  assert.deepEqual(fire(['Mod'], 'z'), [false]); await tick();
  assert.deepEqual(travels, [false], 'undo from the map with focus on the body');
  fire(['Mod', 'Shift'], 'z'); await tick();
  assert.deepEqual(travels, [false, true], 'redo');
  // The same key event reaching both registered shift variants undoes one step only.
  travels.length = 0;
  const shared = { key: 'Z', target: element('div'), isComposing: false };
  for (const k of scope.keys.filter(k => k.modifiers?.includes('Shift'))) k.func(shared, {});
  await tick();
  assert.deepEqual(travels, [true], 'no double undo');
  // A text control keeps its own undo: not handled, no travel.
  travels.length = 0;
  for (const tag of ['input', 'textarea', 'select']) {
    const field = element(tag); field.closest = selector => (selector.includes(tag) ? field : null);
    assert.equal(fire(['Mod'], 'z', { target: field })[0], true, `${tag}: passed through`);
  }
  const typing = element('div'); typing.closest = selector => (selector.includes('contenteditable') ? typing : null);
  assert.equal(fire(['Mod'], 'z', { target: typing })[0], true, 'contenteditable: passed through');
  assert.equal(fire(['Mod'], 'z', { isComposing: true })[0], true, 'IME composition: passed through');
  await tick();
  assert.deepEqual(travels, []);
});

test('A4: the old contentEl Mod+Z branch is gone (no double undo with the scope)', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  assert.equal(/key\.toLowerCase\(\) === "z"/.test(source), false);
  assert.equal(source.slice(source.indexOf('async onOpen()'), source.indexOf('private installUndoScope')).includes('installUndoScope'), false, 'onOpen does not replace the scope');
  assert.match(source.slice(source.indexOf('constructor(\n    leaf: WorkspaceLeaf'), source.indexOf('async onOpen()')), /this\.installUndoScope\(\)/, 'the constructor installs the scope once');
  assert.equal((source.match(/this\.historyTravel\.travel\(redo\)/g) ?? []).length, 1, 'one undo/redo entry point from the keyboard');
});

// Ticket 36: the real addNode (NameModal and all). Only the camera (focusNode) stays a stub, counted per call.
const realAdd = h => { delete h.view.topicCreate.addNode; h.cameraMoves = []; h.view.mapCamera.focusNode = (node, persist) => { h.cameraMoves.push([node.id, persist]); }; };
const nameModal = h => h.modals.filter(m => m.constructor.name === 'NameModal').at(-1);
const typeAndSave = (modal, text) => { const input = findAll(modal.contentEl, i => i.tag === 'input')[0]; input.value = text; input.keydown({ key: 'Enter', isComposing: false }); };
const cardOf = (h, id) => h.stage.children.find(c => c.dataset.nodeId === id);
const noteCount = h => [...h.contents.keys()].filter(p => p.endsWith('.md') && !p.endsWith('Map.md')).length;

// Ticket 21: a new card needs no name first. It appears at once as "New card" (1, 2, ...) with its title open for typing.
const nameField = (h, id) => findAll(cardOf(h, id), i => i.classes.has('vam-card-title-input'))[0];
const press = (field, key, init = {}) => field.handlers.get('keydown')({ key, isComposing: false, stopPropagation() {}, preventDefault() {}, ...init });
const freshCard = h => h.map().nodes.find(n => !Object.values(h.ids).includes(n.id));

test('21: Tab makes a card named "New card" at once (no dialog); its title field is focused with the name selected, and one undo step removes the card (redo restores it)', async () => {
  const h = await harness(); realAdd(h);
  const notesBefore = noteCount(h), past = h.view.history.past.length;
  send(h, 'leaf', 'Tab');
  await until(() => h.map().nodes.length === 5); await tick(); await tick();
  assert.equal(h.modals.filter(m => m.constructor.name === 'NameModal').length, 0, 'no name dialog');
  const fresh = freshCard(h);
  assert.equal(fresh.parentId, h.ids.leaf, 'a child of the focused card');
  assert.equal(h.view.notes.get(fresh.id).title, 'New card');
  assert.equal(h.view.history.past.length, past + 1, 'one history entry');
  const field = nameField(h, fresh.id);
  assert.ok(field, 'the card shows a title field'); assert.equal(field.value, 'New card');
  assert.equal(make.last, field, 'DOM focus is on the title field'); assert.equal(h.view.cardTextEdit.inlineName.fresh, true, 'the name stays selected until the user types');
  await h.view.historyTravel.travel(false); await tick();
  assert.equal(h.map().nodes.some(n => n.id === fresh.id), false, 'one undo removes the whole card');
  await h.view.historyTravel.travel(true); await tick();
  assert.equal(h.map().nodes.some(n => n.id === fresh.id), true, 'redo brings the card back');
  assert.equal(noteCount(h), notesBefore + 1);
});

test('21: typing in the field and Enter or Tab renames the card (one more undo step); the type row is gone once the edit ends', async () => {
  for (const end of ['Enter', 'Tab']) {
  const h = await harness(); realAdd(h);
  await h.view.topicCreate.addNode(h.map().nodes.find(n => n.id === h.ids.leaf));
  const fresh = freshCard(h), past = h.view.history.past.length;
  const field = nameField(h, fresh.id); field.value = '手機設計';
  press(field, end);
  await until(() => h.view.notes.get(fresh.id).title === '手機設計'); await tick(); await tick();
  assert.equal(h.view.history.past.length, past + 1);
  assert.equal(h.view.cardTextEdit.inlineName, null, 'the edit ended');
  assert.equal(nameField(h, fresh.id), undefined);
  }
});

// V3.3 P1.3 / A6 spec change (was: "a blank name keeps the default name"): a blank name on a new card cancels it, like Esc,
// for every way of adding (Tab, Enter, toolbar, edge entry). Enter and leaving (blur) both count.
test('21 (V3.3 P1.3): a blank name on a new card, by Enter or by blur, takes the add back: no card, no Map.md node, no note, no redo', async () => {
  for (const how of ['Enter', 'blur']) {
    const h = await harness(); realAdd(h);
    await h.view.topicCreate.addNode(h.map().nodes.find(n => n.id === h.ids.leaf));
    const fresh = freshCard(h), notes = noteCount(h);
    const trashFile = h.app.fileManager.trashFile;
    h.app.fileManager.trashFile = async file => { await trashFile(file); h.contents.delete(file.path); };
    const field = nameField(h, fresh.id); field.value = '   ';
    if (how === 'Enter') press(field, 'Enter'); else field.handlers.get('blur')();
    await until(() => h.map().nodes.length === 4); await tick(); await tick();
    assert.equal(h.view.notes.get(fresh.id), undefined, `${how}: the card is gone`);
    assert.equal(h.map().nodes.some(n => n.id === fresh.id), false, `${how}: no node in the map`);
    assert.equal((await h.saved()).nodes.some(n => n.id === fresh.id), false, `${how}: no node in Map.md`);
    assert.equal(noteCount(h), notes - 1, `${how}: the note is gone`);
    assert.equal(h.view.history.canRedo, false, `${how}: no redo`);
    assert.equal(h.view.cardTextEdit.inlineName, null);
    assert.equal(h.view.mapCanvas.focusNodeId, h.ids.leaf, `${how}: focus is handed back to the parent card, as Esc does`);
  }
});

// UI audit bugfix-2 (add-topic-esc-keeps-card): Esc cancels the add, so the new topic leaves the map and its note is gone.
test('21: Esc in the name field of a new topic takes the add back: no card, no Map.md node, no note', async () => {
  const h = await harness(); realAdd(h);
  await h.view.topicCreate.addNode(h.map().nodes.find(n => n.id === h.ids.leaf));
  const fresh = freshCard(h), notes = noteCount(h);
  // The fixture's trashFile only records the path; Obsidian also removes the file, so the trash here does too.
  const trashed = [], trashFile = h.app.fileManager.trashFile;
  h.app.fileManager.trashFile = async file => { trashed.push(file.path); await trashFile(file); h.contents.delete(file.path); };
  press(nameField(h, fresh.id), 'Escape');
  await until(() => h.map().nodes.length === 4); await tick(); await tick();
  assert.equal(h.view.notes.get(fresh.id), undefined, 'the card is gone');
  assert.equal(noteCount(h), notes - 1, 'the note is gone');
  assert.equal(trashed.length, 1, 'only the new note is trashed');
  assert.match(trashed[0], /\/Unassigned\//, 'it is the note undo had parked in Unassigned');
  assert.equal(h.view.cardTextEdit.inlineName, null);
  // The keyboard goes back to the parent card (stand-in DOM: the render's focus target is the parent id).
  assert.equal(h.view.mapCanvas.focusNodeId, h.ids.leaf, 'focus is handed back to the parent card');
  assert.equal(h.view.canvasHold.keepCanvasOnFieldRestore, true, 'the repaint does not pan');
});

test('21b: Esc on a new topic whose note was written to meanwhile keeps that note (parked in Unassigned), never trashes it', async () => {
  const h = await harness(); realAdd(h);
  await h.view.topicCreate.addNode(h.map().nodes.find(n => n.id === h.ids.leaf));
  const fresh = freshCard(h);
  await h.repo.updateNote(fresh.path, { detail: 'Text the owner wrote into the new note.' });
  const trashed = [], trashFile = h.app.fileManager.trashFile;
  h.app.fileManager.trashFile = async file => { trashed.push(file.path); await trashFile(file); h.contents.delete(file.path); };
  press(nameField(h, fresh.id), 'Escape');
  await until(() => h.map().nodes.length === 4); await tick(); await tick();
  assert.equal(h.map().nodes.some(n => n.id === fresh.id), false, 'the card is gone');
  assert.deepEqual(trashed, [], 'the written note is not trashed');
  assert.ok(unassignedHas(h, 'Text the owner wrote into the new note.'), 'its text is still in Unassigned');
});

// V3.3 B29: the name field only appears after the note and Map.md are written, so keys typed right after the pick
// ("+ Add the first topic" → Topic) used to be lost and the card kept "New card". They are held and handed to the field.
const earlyWindow = h => {
  const win = { listeners: [], addEventListener(name, fn, capture) { this.listeners.push({ name, fn, capture }); }, removeEventListener(name, fn) { this.listeners = this.listeners.filter(l => l.fn !== fn); } };
  h.view.contentEl.win = win;
  const key = (k, init = {}) => {
    const event = { key: k, target: { closest: () => null }, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    for (const l of win.listeners.filter(l => l.name === 'keydown')) l.fn(event);
    return event;
  };
  return { win, key };
};
test('21 (B29): keys typed before the new root\'s name field appears go into it; Enter typed early saves that name', async () => {
  const h = await harness(); realAdd(h);
  const { win, key } = earlyWindow(h);
  const adding = h.view.topicCreate.addNode(null);
  const typed = ['手', '機', ' ', 'x', 'Backspace', 'A'].map(k => key(k));
  assert.equal(typed.every(e => e.defaultPrevented && e.stopped), true, 'held keys do not reach the canvas');
  const composing = key('Process', { isComposing: true });
  assert.equal(composing.defaultPrevented, false, 'a composing key is left alone');
  const shortcut = key('z', { metaKey: true });
  assert.equal(shortcut.defaultPrevented, false, 'a shortcut is left alone');
  key('Enter');
  await adding;
  const fresh = freshCard(h);
  await until(() => h.view.notes.get(fresh.id)?.title === '手機 A'); await tick(); await tick();
  assert.equal(h.view.cardTextEdit.inlineName, null, 'the early Enter ended the edit');
  assert.equal(win.listeners.length, 0, 'the key catcher is gone');
});

test('21 (B29): Esc typed before the new root\'s name field appears cancels the add: no card, no note', async () => {
  const h = await harness(); realAdd(h);
  const { win, key } = earlyWindow(h);
  const notes = noteCount(h);
  const trashFile = h.app.fileManager.trashFile;
  h.app.fileManager.trashFile = async file => { await trashFile(file); h.contents.delete(file.path); };
  const adding = h.view.topicCreate.addNode(null);
  key('a'); key('Escape');
  await adding;
  await until(() => h.map().nodes.length === 4); await tick(); await tick();
  assert.equal(noteCount(h), notes, 'no note is left');
  assert.equal(h.view.cardTextEdit.inlineName, null);
  assert.equal(h.view.history.canRedo, false, 'no redo');
  assert.equal(win.listeners.length, 0, 'the key catcher is gone');
});

test('21: Enter while an input method is composing does not end the edit', async () => {
  const h = await harness(); realAdd(h);
  await h.view.topicCreate.addNode(null);
  const fresh = freshCard(h), field = nameField(h, fresh.id); field.value = 'ㄕㄡˇ';
  press(field, 'Enter', { isComposing: true }); await tick(); await tick();
  assert.ok(h.view.cardTextEdit.inlineName, 'still editing'); assert.equal(h.view.notes.get(fresh.id).title, 'New card'); assert.equal(h.view.history.past.length > 0, true);
  assert.equal(nameField(h, fresh.id), field, 'the same field stays');
});

test('21: new cards of one map are "New card", "New card 1", "New card 2" in order', async () => {
  const h = await harness(); realAdd(h);
  const leaf = h.map().nodes.find(n => n.id === h.ids.leaf);
  for (let n = 0; n < 3; n++) { h.view.cardTextEdit.inlineName = null; await h.view.topicCreate.addNode(leaf); }
  const titles = h.map().nodes.filter(n => !Object.values(h.ids).includes(n.id)).map(n => h.view.notes.get(n.id).title);
  assert.equal(JSON.stringify(titles), JSON.stringify(['New card', 'New card 1', 'New card 2']));
});

test('21: "Add first card" and the "+" of a text block add an ordinary card at once; a double press adds one; "Add another type" still lists six types and a text block', async () => {
  const h = await harness(); realAdd(h);
  const menus = [];
  h.view.uiParts.newMenu = () => { menus.push(1); throw new Error('no list opens'); };
  const leaf = h.map().nodes.find(n => n.id === h.ids.leaf);
  h.view.cardMenu.addCard(leaf); h.view.cardMenu.addCard(leaf);
  await until(() => h.map().nodes.length === 5); await tick(); await tick();
  assert.equal(h.map().nodes.length, 5, 'the second press of a double press adds nothing');
  assert.equal(menus.length, 0);
  assert.equal(h.modals.filter(m => m.constructor.name === 'NameModal').length, 0);
  const fresh = freshCard(h);
  assert.equal(fresh.parentId, h.ids.leaf); assert.equal(h.view.notes.get(fresh.id).title, 'New card'); assert.ok(h.view.cardTextEdit.inlineName, 'the title is open for typing');
  const rows = []; const menu = { addSeparator() { return menu; }, addItem(cb) { const it = { setTitle(t) { this.title = t; return this; }, setIcon() { return this; }, onClick(f) { this.run = f; return this; } }; cb(it); rows.push(it); return menu; } };
  h.view.canvasItemEdits.canEditText = () => true;
  const textUnder = []; h.view.textNodes.addTextNodeUnder = parent => textUnder.push(parent?.id ?? null);
  h.view.cardMenu.fillAddMenu(menu, leaf);
  assert.equal(rows.length, 7, 'six types, then the text block'); assert.equal(rows[0].title, 'Card'); assert.equal(rows.at(-1).title, 'Add text');
  rows.at(-1).run(); await tick();
  assert.equal(JSON.stringify(textUnder), JSON.stringify([h.ids.leaf]), 'the text block goes under the card');
});

test('21: the undo key in a pristine new-card field removes the card in one step; after typing it is left to the field', async () => {
  const h = await harness(); realAdd(h);
  await h.view.topicCreate.addNode(h.map().nodes.find(n => n.id === h.ids.leaf));
  const fresh = freshCard(h), field = nameField(h, fresh.id);
  const undo = h.view.scope.keys.find(k => k.key === 'z' && k.modifiers.length === 1);
  field.closest = selector => (selector.includes('vam-card-title-input') || selector.includes('input') ? field : null);
  h.view.cardTextEdit.inlineName.draft = 'typed';
  assert.equal(undo.func({ key: 'z', isComposing: false, target: field }, {}), true, 'typed text: native undo');
  h.view.cardTextEdit.inlineName.draft = 'New card';
  assert.equal(undo.func({ key: 'z', isComposing: false, target: field }, {}), false, 'pristine: handled');
  await until(() => !h.map().nodes.some(n => n.id === fresh.id)); await tick();
  assert.equal(h.map().nodes.length, 4); assert.equal(h.view.cardTextEdit.inlineName, null);
});

test('21: Enter adds a card beside this one, named "New card", and its field has the focus; a key still held from the add neither ends the name nor leaves the field', async () => {
  const h = await harness(); realAdd(h);
  send(h, 'kid', 'Enter');
  await until(() => h.map().nodes.length === 5); await tick(); await tick();
  const fresh = freshCard(h);
  assert.equal(fresh.parentId, h.ids.branch);
  const field = nameField(h, fresh.id);
  assert.equal(make.last, field); assert.equal(h.view.notes.get(fresh.id).title, 'New card');
  assert.equal(h.modals.filter(m => m.constructor.name === 'NameModal').length, 0);
  for (const key of ['Enter', 'Tab']) {
    let stopped = false;
    press(field, key, { repeat: true, preventDefault() { stopped = true; } });
    assert.equal(stopped, true, `held ${key}`); assert.equal(h.view.cardTextEdit.inlineName?.id, fresh.id, `held ${key}: still naming`);
  }
  press(field, 'Enter'); await tick(); await tick();
  assert.equal(h.view.cardTextEdit.inlineName, null, 'a fresh Enter ends it'); assert.equal(h.map().nodes.length, 5);
});

// F21: the field's real selection (not just the "fresh" flag) must cover the whole default name after every entry point settles.
const assertAllSelected = (h, label) => {
  const field = nameField(h, freshCard(h).id);
  assert.equal(make.last, field, `${label}: the title field has the focus`);
  assert.equal(field.value, 'New card');
  assert.deepEqual([field.selectionStart, field.selectionEnd], [0, 'New card'.length], `${label}: the whole default name is selected, so typing replaces it`);
};

test('F21: Tab, Enter and the "+" all leave the new card\'s whole name selected after the repaints settle', async () => {
  for (const entry of ['tab', 'enter', 'plus']) {
    const h = await harness(); realAdd(h);
    if (entry === 'plus') {
      h.view.cardMenu.addCard(h.map().nodes.find(n => n.id === h.ids.leaf));
    } else if (entry === 'tab') send(h, 'leaf', 'Tab');
    else send(h, 'kid', 'Enter');
    await until(() => h.map().nodes.length === 5); await tick(); await tick();
    assertAllSelected(h, entry);
    // Every later focus of the field (addNode focuses it again after the paint, so does each repaint) must keep the untouched default name selected.
    h.view.cardTextEdit.focusInlineName(); await tick(); await tick();
    assertAllSelected(h, entry + ' after a second focus');
    // Once the user types, a re-focus keeps the caret at the end instead of selecting again.
    const field = nameField(h, freshCard(h).id);
    field.value = 'New topic!'; field.handlers.get('input')({});
    h.view.cardTextEdit.focusInlineName(); await tick();
    const typed = nameField(h, freshCard(h).id);
    assert.deepEqual([typed.selectionStart, typed.selectionEnd], [10, 10], entry + ': after typing the caret stays at the end');
  }
});

test('36: addNode with focus=false (AI suggestion, outline import, map chat) does not take focus', async () => {
  const h = await harness(); realAdd(h);
  const last = make.last;
  await h.view.topicCreate.addNode(h.map().nodes.find(n => n.id === h.ids.leaf), 'Quiet', true, false);
  await tick(); assert.equal(h.map().nodes.length, 5);
  assert.equal(make.last, last, 'focus unchanged'); assert.deepEqual(h.cameraMoves, [], 'camera unchanged');
});

test('36 R1 F1: the structure review "strengthen" apply adds the card without taking DOM focus (its dialog stays open)', async () => {
  const h = await harness(); realAdd(h);
  const last = make.last;
  const leaf = h.card('leaf'); h.view.contentEl.ownerDocument = { activeElement: leaf };
  const ok = await h.view.reviewControl.applyStructureSuggestion({ kind: 'strengthen', targetId: h.ids.leaf, title: 'Reinforce', reason: 'Thin.', basis: {} }, 'Reinforce', () => null);
  await tick(); await tick();
  assert.equal(ok, true); assert.equal(h.map().nodes.length, 5, 'the card was added');
  assert.equal(make.last, last, 'no card took DOM focus');
  assert.equal(h.view.contentEl.ownerDocument.activeElement, leaf, 'activeElement unchanged');
  assert.equal(h.cameraMoves.length, 1, 'the camera still moved to the new card');
});

// The card handler checks isComposing for Delete/Enter; F2 (and the edit it starts) is not covered by that check.
test('A8 gap K2: F2 on the card during IME composition does not open the title field', async () => {
  const h = await harness();
  const card = h.card('leaf');
  card.handlers.get('keydown')({ key: 'F2', target: card, isComposing: true, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, preventDefault() {} });
  await tick();
  assert.equal(h.view.cardTextEdit.inlineName, null, 'no title edit started during composition');
});

// Delete on a branch was only tested up to the dialog; the chosen removal must be one undoable step.
test('A8 coverage K3: Delete on a branch: one history entry, Undo restores the card and its child under it', async () => {
  const h = await harness();
  const before = h.view.history.past.length;
  send(h, 'branch', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.branch)); await tick(); await tick();
  assert.equal(h.view.history.past.length, before + 1, 'one history entry');
  await h.view.historyTravel.travel(false); await tick();
  assert.equal(h.map().nodes.find(n => n.id === h.ids.kid).parentId, h.ids.branch, 'Undo restores the child under the branch');
});

// V3.3 B10: the map keys run the card action list, as the card menus and the palette do.
const recordHost = h => {
  const calls = [], ids = [];
  const context = h.view.cardActionContext.bind(h.view), keyAction = h.view.keyboardNav.cardKeyAction.bind(h.view.keyboardNav);
  const host = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, args[0]?.id ?? null]); } });
  h.view.cardActionContext = target => ({ ...context(target), host });
  h.view.keyboardNav.cardKeyAction = (id, ...rest) => { const run = keyAction(id, ...rest); return run ? () => { ids.push(id); run(); } : run; };
  return { calls, ids, reset() { calls.length = 0; ids.length = 0; } };
};
const scopeKey = (h, modifiers, key) => h.view.scope.keys.find(k => k.key === key && k.modifiers.length === modifiers.length && modifiers.every(m => k.modifiers.includes(m)));
const contextItems = (h, key) => {
  const items = [];
  const menu = { addItem(cb) { const it = {}; cb({ setTitle(t) { it.title = t; return this; }, setIcon() { return this; }, onClick(fn) { it.run = fn; return this; }, setDisabled(d) { it.disabled = d; return this; }, setWarning() { return this; }, setChecked() { return this; }, setSection() { return this; }, setSubmenu() { return menu; } }); items.push(it); return menu; }, addSeparator() { return menu; } };
  h.view.cardMenu.addCardMenuActions(menu, h.view.map.nodes.find(n => n.id === h.ids[key]), true);
  return items;
};

test('B10: every map key runs the same card action id, through the same host call, as its right-click item or command', async () => {
  const h = await harness();
  const rec = recordHost(h);
  const doc = { activeElement: null }; h.view.contentEl.ownerDocument = doc;
  const viaKey = (key, cardKey, init = {}) => { rec.reset(); const event = send(h, cardKey, key, init); h.view.canvasHold.onSpaceKeyUp(); return { prevented: event.defaultPrevented, ids: [...rec.ids], calls: rec.calls.map(c => [...c]) }; };
  const viaScope = (modifiers, key, cardKey) => { rec.reset(); doc.activeElement = h.card(cardKey); const handled = scopeKey(h, modifiers, key).func({ key, isComposing: false, defaultPrevented: false }, {}) === false; doc.activeElement = null; return { handled, ids: [...rec.ids], calls: rec.calls.map(c => [...c]) }; };
  const viaMenu = (title, cardKey) => { const item = contextItems(h, cardKey).find(i => i.title === title); assert.ok(item?.run, title); rec.reset(); item.run(); return rec.calls.map(c => [...c]); };
  const viaCommand = (action, cardKey) => { rec.reset(); h.view.selection.setSelected(h.ids[cardKey]); assert.equal(h.view.mapCommand(action, false), true, action); return rec.calls.map(c => [...c]); };
  const leaf = h.ids.leaf, branch = h.ids.branch;
  const rows = [
    // [key on the card, init, card, action id, host call, the same action from a menu or the palette]
    ['Tab', {}, 'leaf', 'add-child', [['addChild', leaf]], () => viaMenu('Add subcard', 'leaf')],
    ['Tab', {}, 'leaf', 'add-child', [['addChild', leaf]], () => viaCommand('add-subtopic', 'leaf')],
    ['Enter', {}, 'leaf', 'add-sibling', [['addSibling', leaf]], () => viaCommand('add-sibling', 'leaf')],
    ['F2', {}, 'leaf', 'rename', [['rename', leaf]], () => viaCommand('rename', 'leaf')],
    ['Delete', {}, 'leaf', 'remove', [['remove', leaf]], () => viaMenu('Remove from map', 'leaf')],
    ['Backspace', {}, 'leaf', 'remove', [['remove', leaf]], () => viaMenu('Remove from map', 'leaf')],
    [' ', { code: 'Space' }, 'branch', 'toggle-collapse', [['toggleCollapse', branch]], () => viaMenu('Collapse subcards', 'branch')],
    ['ArrowDown', { altKey: true }, 'leaf', 'reorder-sibling', [['reorderSibling', leaf]], null]
  ];
  for (const [key, init, cardKey, id, calls, other] of rows) {
    const label = `${key} ${JSON.stringify(init)}`;
    const got = viaKey(key, cardKey, init);
    assert.equal(got.prevented, true, `${label}: taken`);
    assert.deepEqual(got.ids, [id], `${label}: runs ${id}`);
    assert.deepEqual(got.calls, calls, `${label}: the action's host call`);
    if (other) assert.deepEqual(other(), calls, `${label}: the menu / palette entry makes the same call`);
  }
  // The view scope's key (F2 is Obsidian's Rename file).
  assert.deepEqual(viaScope([], 'F2', 'leaf'), { handled: true, ids: ['rename'], calls: [['rename', leaf]] });
  // The dialog lists the same keys the action list names.
  const fs = require('node:fs'), path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/card-actions.ts'), 'utf8');
  for (const [id, row] of [['rename', 'ui.shortcut_rename'], ['add-child', 'ui.shortcut_add_subtopic'], ['add-sibling', 'ui.shortcut_add_sibling'], ['toggle-collapse', 'ui.shortcut_toggle_collapse'], ['remove', 'ui.shortcut_remove'], ['reorder-sibling', 'ui.shortcut_reorder_sibling']]) {
    const at = source.indexOf(`id: "${id}"`);
    assert.match(source.slice(at, source.indexOf('\n  },', at)), new RegExp(`shortcut: "${row.replace(/\./g, '\\.')}"[\\s\\S]*surfaces: \\[[^\\]]*"key"`), id);
  }
});

test('B10: a key whose card action cannot run now runs nothing and leaves the event alone (no preventDefault)', async () => {
  const h = await harness();
  const rec = recordHost(h);
  const keys = [['Tab', {}, 'leaf'], ['Enter', {}, 'leaf'], ['F2', {}, 'leaf'], ['Delete', {}, 'leaf'], ['Backspace', {}, 'leaf'], [' ', { code: 'Space' }, 'branch'], ['ArrowDown', { altKey: true }, 'leaf']];
  const none = why => {
    for (const [key, init, cardKey] of keys) {
      const event = send(h, cardKey, key, init); h.view.canvasHold.onSpaceKeyUp();
      assert.equal(event.defaultPrevented, false, `${why}: ${key} ${JSON.stringify(init)} left alone`);
    }
    assert.deepEqual(rec.calls, [], `${why}: nothing ran`); assert.deepEqual(rec.ids, []);
  };
  h.view.noteLoading.noteLoad = {}; none('notes loading'); h.view.noteLoading.noteLoad = null;
  h.view.presentationSession.presentation = { order: [], currentId: 'x' }; none('presenting'); h.view.presentationSession.presentation = null;
  // Picture-book structure lock: adding and removing stop; rename and fold still run.
  h.view.runAvailability.bookLock = () => ({ ai: false, structure: true });
  for (const [key, init] of [['Tab', {}], ['Enter', {}], ['Delete', {}]]) assert.equal(send(h, 'leaf', key, init).defaultPrevented, false, `book lock: ${key}`);
  assert.deepEqual(rec.calls, [], 'book lock: nothing added or removed'); delete h.view.runAvailability.bookLock;
  assert.deepEqual(rec.ids, [], 'book lock: Tab and Enter do not fall through to Rename'); assert.equal(h.view.cardTextEdit.inlineName, null, 'book lock: no title field opened');
  // Not offered at all: Alt+arrow on a root, Space on a leaf, F2 on a card without a read note.
  assert.equal(send(h, 'root', 'ArrowDown', { altKey: true }).defaultPrevented, false, 'a root has no sibling order to change');
  assert.equal(send(h, 'leaf', ' ', { code: 'Space' }).defaultPrevented, false, 'a leaf has nothing to fold'); h.view.canvasHold.onSpaceKeyUp();
  h.view.notes.delete(h.ids.leaf);
  assert.equal(send(h, 'leaf', 'F2').defaultPrevented, false, 'F2 without a note');
  assert.deepEqual(rec.calls, []);
});

test('B10: a merging card refuses Delete and Alt+arrow without taking the key; one merge Notice per press', async () => {
  const h = await harness();
  const rec = recordHost(h);
  h.view.mergeFlow.mergeDrafts.tasks.set(MAP, { mapPath: MAP, sources: [{ id: h.ids.leaf }], controller: new AbortController() });
  const before = h.Notice.all.length;
  assert.equal(send(h, 'leaf', 'Delete').defaultPrevented, false);
  assert.equal(send(h, 'leaf', 'Delete', { repeat: true }).defaultPrevented, false);
  assert.equal(send(h, 'leaf', 'ArrowUp', { altKey: true }).defaultPrevented, false);
  assert.deepEqual(rec.calls, []);
  assert.deepEqual(h.Notice.all.slice(before).map(n => String(n.message)), ['Merging; try again when it finishes', 'Merging; try again when it finishes'], 'the held repeat adds no Notice');
});

test('B10: keys in a field inside the card, during IME composition, or with focus off the card are never taken', async () => {
  const h = await harness();
  const rec = recordHost(h);
  const keys = [['Tab', {}, 'leaf'], ['Enter', {}, 'leaf'], ['F2', {}, 'leaf'], ['Delete', {}, 'leaf'], ['Backspace', {}, 'leaf'], [' ', { code: 'Space' }, 'branch'], ['ArrowDown', { altKey: true }, 'leaf']];
  const input = element('input');
  for (const [key, init, cardKey] of keys) {
    assert.equal(send(h, cardKey, key, { ...init, target: input }).defaultPrevented, false, `field: ${key}`); h.view.canvasHold.onSpaceKeyUp();
    assert.equal(send(h, cardKey, key, { ...init, isComposing: true }).defaultPrevented, false, `IME: ${key}`); h.view.canvasHold.onSpaceKeyUp();
  }
  assert.equal(h.view.cardTextEdit.inlineName, null, 'no title field opened');
  // The view scope: IME, a field in the card, the map chat or another pane (anything but the card itself) pass on.
  const doc = { activeElement: h.card('leaf') }; h.view.contentEl.ownerDocument = doc;
  for (const [mods, key] of [[[], 'F2']]) {
    doc.activeElement = h.card('leaf');
    assert.equal(scopeKey(h, mods, key).func({ key, isComposing: true, defaultPrevented: false }, {}), true, `scope IME: ${key}`);
    for (const other of [input, element('div')]) {
      doc.activeElement = other;
      assert.equal(scopeKey(h, mods, key).func({ key, isComposing: false, defaultPrevented: false }, {}), true, `scope off the card: ${mods.join('+')}${key}`);
    }
  }
  assert.deepEqual(rec.calls, []); assert.deepEqual(rec.ids, []);
});

// 2026-12-20: Remove selected asks nothing first; it shows the same Undo notice as Delete, counting folded subtopics too.
const removePicked = async (h, keys) => {
  setSelection(h.view, true, keys.map(key => h.ids[key]));
  h.view.topicRemoval.removeSelectedNow();
  await until(() => keys.every(key => !h.map().nodes.some(n => n.id === h.ids[key])));
  for (let i = 0; i < 4; i++) await tick();
};

test('Remove selected: no confirmation; one step; the notice counts every card that left and Undo brings them all back', async () => {
  const h = await harness();
  const before = h.view.history.past.length;
  await removePicked(h, ['leaf', 'branch']);
  assert.equal(modalNames(h).length, 0, 'no confirmation');
  assert.equal(h.map().nodes.some(n => n.id === h.ids.kid), false, 'the subtopic under a picked card left too');
  assert.equal(h.view.history.past.length, before + 1, 'one history step');
  assert.ok(unassignedHas(h, 'Kid'), 'its note is in Unassigned');
  const notice = h.Notice.all.at(-1);
  assert.equal(String(notice.message), 'Removed 3 cards (Leaf, Branch). Undo to bring them back.');
  assert.deepEqual(notice.actions.map(b => b.text), ['Undo'], 'one step: Undo, not Undo all');
  notice.actions[0].click();
  await until(() => ['leaf', 'branch', 'kid'].every(key => h.map().nodes.some(n => n.id === h.ids[key])));
  await tick(); await tick();
  assert.equal(h.view.history.past.length, before);
  assert.equal(h.map().nodes.find(n => n.id === h.ids.kid).parentId, h.ids.branch, 'the subtopic is back under its card');
  const { translate } = load('i18n.ts');
  assert.equal(translate('zh-TW', 'ui.removed_0_cards_1_undo_available', '3', 'Leaf、Branch'), '已移除 3 張卡片（Leaf、Branch），可復原');
});

test('Remove selected: one card leaves with the one-card notice', async () => {
  const h = await harness();
  await removePicked(h, ['leaf']);
  assert.equal(String(h.Notice.all.at(-1).message), 'Removed "Leaf". Undo to bring it back.');
});

test('Remove selected after Delete joins its notice: the cards add up and Undo all takes both steps back', async () => {
  const h = await harness();
  const before = h.view.history.past.length;
  setSelection(h.view, false, []);
  send(h, 'leaf', 'Delete');
  await until(() => !h.map().nodes.some(n => n.id === h.ids.leaf)); await tick(); await tick();
  await removePicked(h, ['branch']);
  const merged = h.Notice.all.at(-1);
  assert.equal(String(merged.message), 'Removed 3 cards (Leaf, Branch). Undo to bring them back.');
  assert.deepEqual(merged.actions.map(b => b.text), ['Undo all']);
  merged.actions[0].click();
  await until(() => ['leaf', 'branch', 'kid'].every(key => h.map().nodes.some(n => n.id === h.ids[key])));
  await tick(); await tick();
  assert.equal(h.view.history.past.length, before, 'both steps undone');
});

test('Undo on a removal notice after the map changed says why and undoes nothing', async () => {
  const h = await harness();
  await removePicked(h, ['leaf', 'branch']);
  const notice = h.Notice.all.at(-1);
  await h.plugin.mutate(() => h.view.mapWrite.mapChange(map => { map.title = 'Renamed'; }));
  const steps = h.view.history.past.length, count = h.Notice.all.length;
  notice.actions[0].click();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(h.view.history.past.length, steps, 'nothing undone');
  assert.equal(h.map().nodes.some(n => n.id === h.ids.leaf), false);
  assert.equal(h.Notice.all.length, count + 1);
  assert.equal(String(h.Notice.all.at(-1).message), "The map changed after this removal, so it can't be undone from here. Press Cmd/Ctrl+Z to step back.");
});

test('Remove selected rechecks AI writing when it runs: a card that started research since the menu opened is not removed', async () => {
  const h = await harness();
  // Research on Kid (under the picked Branch) starts after the menu offered the removal.
  h.view.topicRemoval.host.aiWriting = card => card.id === h.ids.kid;
  const steps = h.view.history.past.length;
  setSelection(h.view, true, [h.ids.branch]);
  h.view.topicRemoval.removeSelectedNow();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(h.map().nodes.some(n => n.id === h.ids.kid), true, 'nothing left the map');
  assert.equal(h.view.history.past.length, steps, 'no step');
  assert.equal(String(h.Notice.all.at(-1).message), 'AI is still working on "Kid". Wait until it finishes, or stop it first, then remove the card.');
});

test('a new card that has to wait does not take the user away from another card they went to meanwhile', async () => {
  const add = async (went, slow) => {
    const h = await harness(); realAdd(h);
    const { topicCreate, selection, mapWrite, cardTextEdit } = h.view, node = id => h.map().nodes.find(n => n.id === id);
    let reading = null, go;
    topicCreate.host.readingId = () => reading;
    selection.setSelected(h.ids.leaf);
    const waits = new Promise(done => (go = done));
    if (slow === 'queue') h.view.mapQueue.enqueue = work => void waits.then(work);
    else {
      const write = mapWrite.mapChangeSnapshots;
      mapWrite.mapChangeSnapshots = async (...args) => { await waits; return write.apply(mapWrite, args); };
    }
    const asked = topicCreate.ask(node(h.ids.leaf));
    await tick(); await tick(); await tick();
    went({ choose: id => selection.setSelected(h.ids[id]), read: id => (reading = id && h.ids[id]) });
    const chosen = selection.state.selected;
    go(); await asked;
    const fresh = freshCard(h);
    assert.equal(fresh.parentId, h.ids.leaf, 'the card is made all the same');
    return { opens: cardTextEdit.namingCard === fresh.id, moved: h.cameraMoves.length, kept: selection.state.selected === chosen };
  };
  for (const slow of ['queue', 'write']) {
    assert.deepEqual(await add(() => {}, slow), { opens: true, moved: 1, kept: slow === 'write' }, `${slow}: who waits for it gets its name field`);
    assert.deepEqual(await add(({ choose }) => choose('root'), slow), { opens: false, moved: 0, kept: true }, `${slow}: another card was chosen`);
    assert.equal((await add(({ read }) => read('root'), slow)).opens, false, `${slow}: another card was opened for reading`);
  }
});
test('A4: double-clicking a card title opens the inline title field even though the pointer is captured by the card', async () => {
  const h = await harness();
  const card = h.card('leaf'), title = findAll(card, i => i.tag === 'h3')[0];
  title.getBoundingClientRect = () => ({ left: 20, right: 120, top: 30, bottom: 50 });
  const dbl = (x, y, target = card) => { const event = { target, clientX: x, clientY: y, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; card.handlers.get('dblclick')(event); return event; };
  assert.ok(card.handlers.get('dblclick'), 'the card listens for dblclick');
  assert.equal(dbl(300, 300).defaultPrevented, false, 'outside the title: nothing');
  assert.equal(dbl(60, 70).defaultPrevented, false, 'just below the title: nothing');
  const tool = element('button'); tool.closest = sel => (sel === 'button' ? tool : null);
  dbl(60, 40, tool);
  assert.equal(h.view.cardTextEdit.inlineName, null, 'a tool button never edits');
  assert.equal(dbl(60, 40).defaultPrevented, true, 'inside the title rect, target is the card');
  assert.deepEqual(modalNames(h), [], 'no rename dialog');
  assert.equal(h.view.cardTextEdit.inlineName?.id, h.ids.leaf); assert.equal(h.view.cardTextEdit.inlineName.draft, 'Leaf');
});
test('A4: F2 on the view scope edits the focused card title in place and passes through when no card has focus', async () => {
  const h = await harness();
  const f2 = h.view.scope.keys.filter(k => k.key === 'F2' && k.modifiers.length === 0);
  assert.equal(f2.length, 1, 'F2 is registered on the view scope');
  const doc = { activeElement: null }; h.view.contentEl.ownerDocument = doc;
  const fire = () => f2[0].func({ key: 'F2', isComposing: false, defaultPrevented: false }, {});
  assert.equal(fire(), true, 'no focused card: left to Obsidian'); doc.activeElement = element('div');
  assert.equal(fire(), true, 'focus elsewhere: left to Obsidian'); assert.equal(h.view.cardTextEdit.inlineName, null);
  doc.activeElement = h.card('leaf');
  assert.equal(fire(), false, 'a focused card: handled'); assert.equal(h.view.cardTextEdit.inlineName?.id, h.ids.leaf); assert.deepEqual(modalNames(h), []); h.view.cardTextEdit.inlineName = null;
  setSelection(h.view, true); assert.equal(fire(), true, 'selection mode: passes through'); assert.equal(h.view.cardTextEdit.inlineName, null);
  setSelection(h.view, false); h.view.closed = true; assert.equal(fire(), true, 'closed view: passes through');
  h.view.closed = false;
  const card = h.card('leaf'); card.handlers.get('keydown')({ key: 'F2', target: card, defaultPrevented: true, preventDefault() {} });
  assert.equal(h.view.cardTextEdit.inlineName, null, 'the card handler does not start a second edit when the scope already handled F2');
});

test('Delete with cards picked removes all of them, as Remove selected does; a held key does it once', async () => {
  for (const key of ['Delete', 'Backspace']) {
    const h = await harness(), before = h.view.history.past.length;
    setSelection(h.view, true, [h.ids.leaf, h.ids.branch]);
    assert.equal(send(h, 'leaf', key).defaultPrevented, true, `${key} is taken`);
    send(h, 'leaf', key, { repeat: true });
    await until(() => h.map().nodes.length === 1);
    for (let i = 0; i < 4; i++) await tick();
    assert.equal(h.view.history.past.length, before + 1, 'one history step');
    assert.equal(String(h.Notice.all.at(-1).message), 'Removed 3 cards (Leaf, Branch). Undo to bring them back.');
  }
});

for (const picked of [true, false])
test(`Delete ${picked ? 'with cards picked' : 'on one card'} says why when AI is writing one of them`, async () => {
  const h = await harness();
  h.view.researchPaint; // the context asks the view which cards AI is writing
  h.view.topicRemoval.host.aiWriting = card => card.id === h.ids.kid;
  if (picked) setSelection(h.view, true, [h.ids.branch]);
  send(h, picked ? 'branch' : 'kid', 'Delete');
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(h.map().nodes.length, 4, 'nothing left the map');
  assert.equal(String(h.Notice.all.at(-1).message), 'AI is still working on "Kid". Wait until it finishes, or stop it first, then remove the card.');
});

test('a picture, a text block, a bracket or a frame that is removed says so and offers Undo, as a card does', async () => {
  const h = await harness();
  const items = [
    { id: 'img-1', kind: 'image', path: 'Pictures/shop front.png', x: 900, y: 0, w: 200, h: 100 },
    { id: 'txt-1', kind: 'text', text: 'Ask the landlord first', x: 900, y: 300, parentId: h.ids.leaf },
    { id: 'sum-1', kind: 'summary', parentId: h.ids.root, members: [h.ids.leaf, h.ids.branch], text: 'Both this month' },
    { id: 'frame-1', kind: 'boundary', members: [h.ids.leaf, h.ids.branch] }
  ];
  await h.view.mapWrite.mapChange(map => { map.canvasItems = items; });
  const names = { 'img-1': 'shop front.png', 'txt-1': 'Ask the landlord first', 'sum-1': 'Both this month', 'frame-1': 'Frame' };
  const remove = { 'txt-1': id => h.view.textNodes.removeTextItem(id), 'sum-1': id => h.view.summaries.removeSummaryItem(id) };
  for (const [id, name] of Object.entries(names)) {
    const before = JSON.stringify(h.map().canvasItems);
    await (remove[id] ?? (key => h.view.canvasItemEdits.removeCanvasItem(key)))(id);
    for (let i = 0; i < 4; i++) await tick();
    assert.equal(h.map().canvasItems?.some(item => item.id === id) ?? false, false, `${id} left`);
    const notice = h.Notice.all.at(-1);
    assert.equal(String(notice.message), `Removed "${name}". Undo to bring it back.`);
    await h.view.historyTravel.travel(false);
    assert.equal(JSON.stringify(h.map().canvasItems), before, `${id} is back`);
    assert.equal(notice.hidden, true, 'and the notice, no longer true, is gone');
  }
});
