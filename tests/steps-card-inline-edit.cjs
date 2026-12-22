// Click-to-edit on map cards: a click on the title or summary text turns it into a field in place; Enter or leaving saves,
// Esc cancels, a drag or a locked mode never opens one. Real view + repository; the DOM is the stand-in from tests/support-dom.cjs.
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
  insertBefore(node, ref) { if (node.parent) node.parent.children = node.parent.children.filter(c => c !== node); node.parent = this; this.children.splice(this.children.indexOf(ref), 0, node); return node; },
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
  // Like the real render's tail: the live field takes focus once the cards are drawn.
  view.render = () => { renders++; view.cardTextEdit.suspendInlineName?.(); view.cardTextEdit.suspendInlineSummary?.(); build(); view.cardTextEdit.focusInlineName(); view.cardTextEdit.focusInlineSummary(); };
  const build = () => { view.mapCanvas.cardEls.clear(); stage.children = []; view.selection.resetTabStop(view.map.nodes.map(n => ({ id: n.id, parentId: n.parentId ?? null }))); for (const n of view.map.nodes) view.renderNode(n); };
  await reload(); build();
  const added = [];
  view.topicCreate.addNode = async (parent, title) => { added.push(parent ? parent.id : null); };
  const card = key => stage.children.find(c => c.dataset.nodeId === ids[key]);
  return { repo, app, contents, view, plugin, ids, notices, modals, stage, card, added, renders: () => renders, map: () => view.map, saved: () => repo.readMap(MAP), Notice, build };
}


const TITLE = { left: 20, right: 120, top: 30, bottom: 50 }, SUMMARY = { left: 20, right: 120, top: 60, bottom: 100 }, HINT = SUMMARY, ELSEWHERE = { x: 300, y: 300 };
const centre = r => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
const part = (h, key, cls) => findAll(h.card(key), i => i.classes.has(cls))[0];
const withSummary = async (h, key, summary) => { await h.repo.updateNote(h.view.map.nodes.find(n => n.id === h.ids[key]).path, { summary }); await h.view.mapWrite.hydrate(); h.build(); };
// Rects for the title and (when drawn) the summary or the add-summary line of one card.
const place = (h, key) => {
  const title = part(h, key, 'vam-card-title'); title.getBoundingClientRect = () => TITLE;
  for (const cls of ['vam-card-summary', 'vam-card-summary-add']) { const el = part(h, key, cls); if (el) el.getBoundingClientRect = () => SUMMARY; }
};
// A real press-and-release on the card (the pointer is captured by the card, so the target is the card itself).
const press = (h, key, at, { moveTo = null, mods = {} } = {}) => {
  const card = h.card(key);
  card.handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: at.x, clientY: at.y });
  const end = moveTo ?? at;
  if (moveTo) card.handlers.get('pointermove')({ type: 'pointermove', clientX: end.x, clientY: end.y });
  card.handlers.get('pointerup')({ type: 'pointerup', target: card, clientX: end.x, clientY: end.y, metaKey: false, ctrlKey: false, ...mods });
  return end;
};
// A press on the title only selects the card; the double-click that follows opens the title field.
const editTitle = (h, key) => {
  const end = press(h, key, centre(TITLE));
  h.card(key).handlers.get('dblclick')({ target: h.card(key), clientX: end.x, clientY: end.y, preventDefault() {} });
  return end;
};
const titleField = (h, key) => findAll(h.card(key), i => i.classes.has('vam-card-title-input'))[0];
const summaryField = (h, key) => findAll(h.card(key), i => i.classes.has('vam-card-summary-input'))[0];
const keys = (field, key, init = {}) => { const event = { key, isComposing: false, shiftKey: false, stopPropagation() {}, preventDefault() { this.prevented = true; }, ...init }; field.handlers.get('keydown')(event); return event; };
const noteOf = (h, key) => h.repo.readNote(h.view.map.nodes.find(n => n.id === h.ids[key]).path);
const spyWrites = h => { const calls = []; const real = h.repo.updateNote.bind(h.repo); h.repo.updateNote = (...args) => { calls.push(args); return real(...args); }; return calls; };
const nothingOpen = (h, key) => !titleField(h, key) && !summaryField(h, key) && !h.view.cardTextEdit.inlineName && !h.view.cardTextEdit.inlineSummary;

test('double-click on the title opens the title field in place with the caret at the end; Enter saves a changed title (one undo step) and reads back from the note', async () => {
  const h = await harness(); place(h, 'leaf');
  const past = h.view.history.past.length;
  editTitle(h, 'leaf');
  const field = titleField(h, 'leaf');
  assert.ok(field, 'the title became a field'); assert.equal(field.value, 'Leaf'); assert.equal(make.last, field, 'DOM focus is on the field');
  assert.equal(h.view.cardTextEdit.inlineName.fresh, false, 'not select-all'); assert.equal(field.selectionStart, 4, 'caret at the end'); assert.equal(field.selectionEnd, 4);
  assert.deepEqual(modalNames(h), [], 'no rename dialog');
  field.value = 'Leaf renamed'; keys(field, 'Enter');
  await until(() => h.view.notes.get(h.ids.leaf).title === 'Leaf renamed'); await tick(); await tick();
  assert.equal((await noteOf(h, 'leaf')).title, 'Leaf renamed'); assert.equal(h.view.history.past.length, past + 1);
  assert.equal(nothingOpen(h, 'leaf'), true);
});

test('no key hint line under either field: the card holds only the field, and the hint strings are gone from every language', async () => {
  const h = await harness(); place(h, 'leaf');
  editTitle(h, 'leaf');
  assert.ok(titleField(h, 'leaf'), 'title field open');
  assert.equal(part(h, 'leaf', 'vam-card-edit-hint'), undefined, 'no hint under the title field');
  keys(titleField(h, 'leaf'), 'Escape'); await tick(); await tick();
  await withSummary(h, 'leaf', 'Some summary'); place(h, 'leaf');
  press(h, 'leaf', centre(SUMMARY));
  assert.ok(summaryField(h, 'leaf'), 'summary field open');
  assert.equal(part(h, 'leaf', 'vam-card-edit-hint'), undefined, 'no hint under the summary field');
  const { translate } = load('i18n.ts');
  for (const lang of ['en', 'zh-TW', 'zh-CN']) for (const key of ['ui.card_edit_title_keys', 'ui.card_edit_summary_keys']) assert.equal(translate(lang, key), key, `${lang} ${key} no longer defined`);
});

test('a single click on the title selects the card and opens no field; Enter on the focused card opens the title field', async () => {
  const h = await harness(); place(h, 'leaf');
  press(h, 'leaf', centre(TITLE));
  assert.equal(nothingOpen(h, 'leaf'), true, 'a click only selects');
  assert.equal(h.view.selection.state.selected, h.ids.leaf, 'the card is selected');
  h.card('leaf').handlers.get('click')({ target: h.card('leaf'), clientX: centre(TITLE).x, clientY: centre(TITLE).y, metaKey: false, ctrlKey: false });
  assert.equal(nothingOpen(h, 'leaf'), true, 'the click event that follows opens nothing either');
  const event = { key: 'Enter', target: h.card('leaf'), isComposing: false, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() { this.prevented = true; } };
  h.card('leaf').handlers.get('keydown')(event);
  assert.ok(titleField(h, 'leaf'), 'Enter opens the title field'); assert.equal(event.prevented, true);
});

test('click on the summary opens a textarea with the whole summary; Enter saves it to the note; Shift+Enter is a new line and saves nothing', async () => {
  const h = await harness(); const long = '第一行很長的摘要。'.repeat(12);
  await withSummary(h, 'leaf', long); place(h, 'leaf');
  press(h, 'leaf', centre(SUMMARY));
  const area = summaryField(h, 'leaf');
  assert.ok(area, 'the summary became a textarea'); assert.equal(area.value, long, 'the full text, not the 3-line clamp'); assert.equal(make.last, area);
  const writes = spyWrites(h);
  area.value = `${long}x`; const shiftEnter = keys(area, 'Enter', { shiftKey: true });
  assert.equal(shiftEnter.prevented, undefined, 'Shift+Enter is left to the field (a newline)'); await tick(); await tick();
  assert.equal(writes.length, 0, 'Shift+Enter writes nothing'); assert.ok(summaryField(h, 'leaf'), 'still editing');
  const past = h.view.history.past.length; keys(area, 'Enter');
  await until(() => h.view.notes.get(h.ids.leaf).summary === `${long}x`); await tick(); await tick();
  assert.equal((await noteOf(h, 'leaf')).summary, `${long}x`); assert.equal(h.view.history.past.length, past + 1);
  assert.equal(nothingOpen(h, 'leaf'), true);
});

test('leaving the field (blur) saves like Enter', async () => {
  const h = await harness(); place(h, 'leaf');
  editTitle(h, 'leaf'); const field = titleField(h, 'leaf'); field.value = 'By blur'; field.handlers.get('blur')();
  await until(() => h.view.notes.get(h.ids.leaf).title === 'By blur');
  await withSummary(h, 'leaf', 'old'); place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY));
  const area = summaryField(h, 'leaf'); area.value = 'new by blur'; area.handlers.get('blur')();
  await until(() => h.view.notes.get(h.ids.leaf).summary === 'new by blur');
});

test('negative: a drag (pointer moved) that ends on the title or summary never opens a field, even when the click event follows', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf');
  // The click follows the release at once (no await between), so the 250ms click-suppress window cannot lapse in between; the window is asserted open.
  for (const spot of [centre(TITLE), centre(SUMMARY)]) {
    place(h, 'leaf');
    press(h, 'leaf', spot, { moveTo: { x: spot.x + 80, y: spot.y + 80 } });
    assert.ok(h.view.canvasHold.suppressClickUntil > Date.now(), 'the click-suppress window is open when the click arrives');
    h.card('leaf').handlers.get('click')({ target: h.card('leaf'), clientX: spot.x, clientY: spot.y, metaKey: false, ctrlKey: false });
    assert.equal(nothingOpen(h, 'leaf'), true, 'no field after a drag');
    await tick(); await tick();
  }
});

test('negative: a press elsewhere on the card, with Cmd/Ctrl held, or on a button opens no field (it still selects)', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf');
  press(h, 'leaf', ELSEWHERE); assert.equal(nothingOpen(h, 'leaf'), true); assert.equal(h.view.selection.state.selected, h.ids.leaf, 'a click elsewhere still selects');
  press(h, 'leaf', centre(TITLE), { mods: { metaKey: true } }); assert.equal(nothingOpen(h, 'leaf'), true);
  const tool = element('button'); tool.closest = sel => (sel.includes('button') ? tool : null);
  h.card('leaf').handlers.get('click')({ target: tool, clientX: centre(TITLE).x, clientY: centre(TITLE).y, metaKey: false, ctrlKey: false });
  assert.equal(nothingOpen(h, 'leaf'), true);
});

test('negative: presentation and selection mode never open a field from a click, F2 or the command', async () => {
  for (const mode of ['presentation', 'select']) {
    const h = await harness(); await withSummary(h, 'leaf', 'some summary');
    if (mode === 'select') setSelection(h.view, true);
    if (mode === 'presentation') { h.view.selection.setSelected(h.ids.root); h.view.presentationSession.startPresentation(); }
    h.build(); place(h, 'leaf');
    for (const spot of [centre(TITLE), centre(SUMMARY)]) { try { press(h, 'leaf', spot); } catch { /* the mode's own pointer handling may differ */ } h.card('leaf').handlers.get('click')?.({ target: h.card('leaf'), clientX: spot.x, clientY: spot.y, metaKey: false, ctrlKey: false }); }
    h.view.cardTextEdit.startCardTitleEdit(h.view.map.nodes.find(n => n.id === h.ids.leaf)); h.view.cardTextEdit.startCardSummaryEdit(h.view.map.nodes.find(n => n.id === h.ids.leaf));
    assert.equal(nothingOpen(h, 'leaf'), true, `${mode}: nothing opens`); assert.deepEqual(modalNames(h), [], mode);
  }
});

test('negative: Enter while an input method is composing saves nothing, in the title and in the summary', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'abc'); place(h, 'leaf'); const writes = spyWrites(h);
  editTitle(h, 'leaf'); const field = titleField(h, 'leaf'); field.value = 'ㄕㄡˇ'; keys(field, 'Enter', { isComposing: true }); await tick(); await tick();
  assert.equal(writes.length, 0); assert.equal(titleField(h, 'leaf'), field, 'the same field stays');
  keys(field, 'Escape'); await tick(); place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY));
  const area = summaryField(h, 'leaf'); area.value = 'ㄕㄡˇ'; keys(area, 'Enter', { isComposing: true }); await tick(); await tick();
  assert.equal(writes.length, 0); assert.equal(summaryField(h, 'leaf'), area, 'the same textarea stays');
});

test('negative: Enter or blur with an unchanged (or blank) value writes nothing and adds no history entry', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'keep me'); place(h, 'leaf'); const writes = spyWrites(h); const past = h.view.history.past.length;
  editTitle(h, 'leaf'); keys(titleField(h, 'leaf'), 'Enter'); await tick(); await tick();
  assert.equal(nothingOpen(h, 'leaf'), true); place(h, 'leaf');
  editTitle(h, 'leaf'); const blank = titleField(h, 'leaf'); blank.value = '   '; blank.handlers.get('blur')(); await tick(); await tick();
  place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); summaryField(h, 'leaf').handlers.get('blur')(); await tick(); await tick();
  place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); keys(summaryField(h, 'leaf'), 'Enter'); await tick(); await tick();
  assert.equal(writes.length, 0, 'no updateNote call'); assert.equal(h.view.history.past.length, past, 'no undo step'); assert.equal(nothingOpen(h, 'leaf'), true);
});

test('negative: Esc drops what was typed; the note is unchanged', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'keep me'); place(h, 'leaf'); const before = h.contents.get((await noteOf(h, 'leaf')).path ?? ''); const writes = spyWrites(h);
  editTitle(h, 'leaf'); const field = titleField(h, 'leaf'); field.value = 'typed'; keys(field, 'Escape'); await tick(); await tick();
  place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); const area = summaryField(h, 'leaf'); area.value = 'typed too'; keys(area, 'Escape'); await tick(); await tick();
  assert.equal(writes.length, 0); assert.equal((await noteOf(h, 'leaf')).title, 'Leaf'); assert.equal((await noteOf(h, 'leaf')).summary, 'keep me');
  assert.equal(nothingOpen(h, 'leaf'), true); void before;
});

test('a card with no summary offers "Click to add a summary" (shown while selected); a click opens the textarea empty and saving writes the summary', async () => {
  const h = await harness(); place(h, 'leaf');
  const hint = part(h, 'leaf', 'vam-card-summary-add');
  assert.ok(hint, 'the add-summary line exists'); assert.equal(hint.text, 'Click to add a summary…'); assert.equal(part(h, 'leaf', 'vam-card-summary'), undefined, 'no empty summary paragraph');
  const { translate } = load('i18n.ts'); assert.equal(translate('zh-TW', 'ui.card_summary_add_hint'), '點這裡加摘要…');
  press(h, 'leaf', centre(HINT)); assert.equal(summaryField(h, 'leaf'), undefined, 'the first press only selects: the line was invisible');
  assert.equal(h.view.selection.state.selected, h.ids.leaf); place(h, 'leaf'); press(h, 'leaf', centre(HINT));
  const area = summaryField(h, 'leaf'); assert.ok(area, 'the editor opened'); assert.equal(area.value, '');
  const writes = spyWrites(h); area.handlers.get('blur')(); await tick(); await tick(); assert.equal(writes.length, 0, 'leaving it empty writes nothing');
  place(h, 'leaf'); press(h, 'leaf', centre(HINT)); const again = summaryField(h, 'leaf'); again.value = '新的摘要'; keys(again, 'Enter');
  await until(() => h.view.notes.get(h.ids.leaf).summary === '新的摘要'); assert.equal((await noteOf(h, 'leaf')).summary, '新的摘要');
});

test('a card whose note has an empty summary is a card without a summary, on the original and on a tab; only a missing note says the file is gone', async () => {
  const h = await harness(); const gone = /moved or deleted/;
  const text = key => findAll(h.card(key), () => true).flatMap(e => [e.text, e.attrs?.title]).filter(Boolean).join(' | ');
  const like = key => [!!part(h, key, 'vam-card-summary'), part(h, key, 'vam-card-summary-add')?.text];
  const check = label => {
    for (const blank of ['', '  \n']) {
      h.view.notes.get(h.ids.leaf).summary = blank; h.view.render();
      assert.doesNotMatch(text('leaf'), gone, `${label}: the note is there`);
      assert.deepEqual(like('leaf'), like('branch'), `${label}: the same as a card with the placeholder`);
    }
    const note = h.view.notes.get(h.ids.leaf); h.view.notes.delete(h.ids.leaf); h.view.render();
    assert.match(part(h, 'leaf', 'vam-card-summary').text, gone, `${label}: the note is missing`);
    assert.match(part(h, 'leaf', 'vam-card-summary').attrs.title, gone);
    h.view.notes.set(h.ids.leaf, note);
  };
  check('original');
  const plainView = h.view.treeProof.plain;
  await plainView.addTab(h.ids.root, { name: 'Kid', instruction: 'for a kid' }); plainView.display(h.view.map.nodes);
  assert.ok(plainView.holds(h.ids.leaf)); check('tab');
});

test('F2, the title double-click and the rename command all open the inline title field, never the rename dialog', async () => {
  const h = await harness(); place(h, 'leaf'); const f2 = h.view.scope.keys.find(k => k.key === 'F2' && k.modifiers.length === 0);
  h.view.contentEl.ownerDocument = { activeElement: h.card('leaf') };
  assert.equal(f2.func({ key: 'F2', isComposing: false, defaultPrevented: false }, {}), false); assert.ok(titleField(h, 'leaf'), 'F2'); assert.equal(h.view.cardTextEdit.inlineName.fresh, true, 'F2 selects the whole title');
  titleField(h, 'leaf').handlers.get('keydown')({ key: 'Escape', isComposing: false, stopPropagation() {}, preventDefault() {} });
  place(h, 'leaf'); h.card('leaf').handlers.get('dblclick')({ target: h.card('leaf'), clientX: centre(TITLE).x, clientY: centre(TITLE).y, preventDefault() {} });
  assert.ok(titleField(h, 'leaf'), 'double-click'); titleField(h, 'leaf').handlers.get('keydown')({ key: 'Escape', isComposing: false, stopPropagation() {}, preventDefault() {} });
  h.view.selection.setSelected(h.ids.leaf); assert.equal(h.view.mapCommand('rename', false), true); assert.ok(titleField(h, 'leaf'), 'command');
  assert.deepEqual(modalNames(h), [], 'no rename dialog at all');
});

test('F2 on a card while the notes load opens no title field (as Enter), and claims the key so Obsidian does not rename the file (decision #35)', async () => {
  const h = await harness(); place(h, 'leaf'); const f2 = h.view.scope.keys.find(k => k.key === 'F2' && k.modifiers.length === 0);
  h.view.contentEl.ownerDocument = { activeElement: h.card('leaf') };
  h.view.noteLoading.noteLoad = {};
  assert.equal(f2.func({ key: 'F2', isComposing: false, defaultPrevented: false }, {}), false, 'the key is claimed');
  assert.equal(titleField(h, 'leaf'), undefined, 'no title field while the notes load');
  h.view.noteLoading.noteLoad = null;
  assert.equal(f2.func({ key: 'F2', isComposing: false, defaultPrevented: false }, {}), false); assert.ok(titleField(h, 'leaf'), 'F2 works once the notes are read');
});

test('the card right-click menu, the selected card toolbar and its More list never list Rename', async () => {
  const h = await harness(); const items = [];
  const menu = { addItem(cb) { const it = { setTitle(t) { this.title = t; return this; }, setIcon() { return this; }, onClick() { return this; }, setDisabled() { return this; }, setSection() { return this; } }; cb(it); items.push(it.title); return menu; }, addSeparator() { return menu; } };
  h.view.cardMenu.addCardMenuActions(menu, h.view.map.nodes.find(n => n.id === h.ids.leaf));
  assert.ok(items.length > 3 && !items.includes('Rename'), `right-click items: ${items.join(', ')}`);
  const tools = findAll(h.card('leaf'), i => i.tag === 'button' && i.classes.has('vam-card-tool'));
  const labels = tools.map(i => i.attrs['aria-label'] ?? i.text);
  assert.ok(labels.length > 0 && !labels.includes('Rename'), `card toolbar has no Rename: ${labels.join(', ')}`);
  const more = [];
  const real = h.view.uiParts.newMenu.bind(h.view.uiParts);
  h.view.uiParts.newMenu = () => { const m = real(); const add = m.addItem.bind(m); m.addItem = cb => add(item => { const title = item.setTitle.bind(item); item.setTitle = t => { more.push(t); return title(t); }; cb(item); }); m.showAtPosition ??= () => {}; return m; };
  h.view.cardMenu.openCardMoreMenu({ getBoundingClientRect: () => ({ left: 0, bottom: 0 }) }, h.view.map.nodes.find(n => n.id === h.ids.leaf));
  assert.ok(more.length > 0 && !more.includes('Rename'), `More list has no Rename: ${more.join(', ')}`);
});

// Accessible name of an edit field: aria-label, or the text of the element aria-labelledby points to.
const accessibleName = (h, key, field) => field.attrs['aria-label'] ?? findAll(h.card(key), i => i.id && i.id === field.attrs['aria-labelledby'])[0]?.text;

test('bug bash #27 (moved from map-chat): the existing card\'s title field is named 重新命名 (zh-TW) by ui.rename_topic, not the new-topic label; the summary field has its own name; neither uses aria-label (no hover tooltip over the hint)', async () => {
  const h = await harness({ language: 'zh-TW' }); const { translate } = load('i18n.ts'); place(h, 'leaf');
  h.view.cardTextEdit.startCardTitleEdit(h.view.map.nodes.find(n => n.id === h.ids.leaf), { select: true });
  const title = titleField(h, 'leaf'); assert.ok(title, 'the title field is open');
  assert.equal(accessibleName(h, 'leaf', title), '重新命名'); assert.equal(accessibleName(h, 'leaf', title), translate('zh-TW', 'ui.rename_topic'));
  assert.notEqual(accessibleName(h, 'leaf', title), translate('zh-TW', 'ui.new_topic'), 'not the new-topic label');
  assert.equal(title.attrs['aria-label'], undefined, 'no aria-label: Obsidian would show it as a tooltip over the key hint');
  keys(title, 'Escape');
  h.view.cardTextEdit.startCardSummaryEdit(h.view.map.nodes.find(n => n.id === h.ids.leaf));
  const area = summaryField(h, 'leaf'); assert.equal(accessibleName(h, 'leaf', area), translate('zh-TW', 'ui.card_edit_summary_label')); assert.equal(area.attrs['aria-label'], undefined);
});

test('zoomed out to titles only, a click on a card does not open the hidden summary; closer in it does', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf');
  h.view.mapCanvas.zoomTier = 'overview';
  press(h, 'leaf', centre(SUMMARY));
  assert.equal(h.view.cardTextEdit.inlineSummary, null);
  h.view.mapCanvas.zoomTier = 'normal';
  press(h, 'leaf', centre(SUMMARY));
  assert.equal(h.view.cardTextEdit.inlineSummary?.id, h.ids.leaf);
});

test('a summary typed on a tab is saved to that tab, also when another one is shown by the time the field closes', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf');
  const node = h.view.map.nodes.find(n => n.id === h.ids.leaf), saved = [];
  h.view.treeProof.tabSummary = () => ({ text: 'tab text', save: async value => { saved.push(value); } });
  h.view.cardTextEdit.startCardSummaryEdit(node);
  const area = summaryField(h, 'leaf');
  h.view.treeProof.tabSummary = () => undefined;
  area.value = 'typed on the tab'; keys(area, 'Enter');
  await h.view.mapQueue.drain?.(); await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(saved, ['typed on the tab']);
  assert.equal(summaryField(h, 'leaf'), undefined, 'the field closes once the tab saved it, as on the original');
  assert.equal((await h.repo.readNote(node.path, h.view.map)).summary, 'some summary');
});

// A stand-in for the geometry the tool row is placed by: a card jammed in a corner of the canvas, where no spot fits, so a real placement pans.
const jam = h => {
  const view = h.view, card = h.card('leaf');
  const tools = { style: { removeProperty() {}, setProperty() {} }, getBoundingClientRect: () => ({ width: 170, height: 34, left: 0, top: 0, right: 170, bottom: 34 }), toggleClass() {} };
  const search = card.querySelector.bind(card); card.matches = () => false;
  card.querySelector = selector => (selector === ':scope > .vam-node-tools' ? tools : search(selector));
  // The card sits where the viewport puts it: panning moves it, so a placement settles after a pan or two, as in the app. Each repaint also changes where the row fits.
  card.getBoundingClientRect = () => { const dy = view.map.viewport.y + 290 - 10 * h.renders(); return { left: 5, right: 990, top: 20 + dy, bottom: 790 + dy }; };
  for (const other of h.stage.children) if (other !== card) other.getBoundingClientRect = () => ({ left: 2000, right: 2010, top: 0, bottom: 10 });
  view.mapCanvas.viewportEl = { toggleClass() {}, getBoundingClientRect: () => ({ left: 0, right: 1000, top: 0, bottom: 800 }) };
  view.keyboardNav.floatingControlRects = () => [];
  view.map.viewport = { x: -197, y: -290, zoom: 0.62 };
  view.mapCamera.transform = () => {};
  // The browser focuses the field inside the card -> the card's focusin handler measures the tool row (the pan the UI test saw).
  make.onFocus = el => { if (el.tag === 'input' || el.tag === 'textarea') card.handlers.get('focusin')({ target: el }); };
  return card;
};

test('F1 regression: opening and closing the title or summary field (Esc, Enter, blur) does not move the canvas', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport);
    const start = at();
    // The control: the user selecting this card pans the canvas (twice here) until the tool row fits; then it is stable.
    for (let i = 0; i < 4; i++) card.handlers.get('focusin')({ target: card });
    const before = at(); assert.notEqual(before, start, 'the jammed card pans when the user selects it'); card.handlers.get('focusin')({ target: card }); assert.equal(at(), before, 'and then it is settled');
    editTitle(h, 'leaf'); assert.ok(titleField(h, 'leaf'), 'title field open'); assert.equal(at(), before, 'opening the title field');
    keys(titleField(h, 'leaf'), 'Escape'); assert.equal(at(), before, 'Esc on the title');
    place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); assert.ok(summaryField(h, 'leaf'), 'summary field open'); assert.equal(at(), before, 'opening the summary field');
    keys(summaryField(h, 'leaf'), 'Escape'); assert.equal(at(), before, 'Esc on the summary');
    place(h, 'leaf'); editTitle(h, 'leaf'); const input = titleField(h, 'leaf'); input.value = 'Leaf 2'; keys(input, 'Enter'); await tick(); await tick();
    assert.equal(at(), before, 'Enter on the title (saved)');
    place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); const area = summaryField(h, 'leaf'); area.value = 'changed'; keys(area, 'Enter'); await tick(); await tick();
    assert.equal(at(), before, 'Enter on the summary (saved)');
    place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); summaryField(h, 'leaf').handlers.get('blur')(); await tick(); await tick(); assert.equal(at(), before, 'blur');
  } finally { make.onFocus = null; }
});

test('negative (F1 consumers): a plain focus restore that is not a field open/close (Alt+arrow reorder, delete moving focus, restoreMapFocus) still pans the canvas so the tool row fits', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    // What render's focusNodeId restore does: focus the card while restoringFocus is set (but no field is opening or closing).
    h.view.mapCanvas.restoringFocus = true; try { card.handlers.get('focusin')({ target: card }); } finally { h.view.mapCanvas.restoringFocus = false; }
    assert.notEqual(at(), start, 'the restored focus on a jammed card pans');
    // The field open/close repaint keeps the canvas still, and clears its flag afterwards.
    for (let i = 0; i < 4; i++) card.handlers.get('focusin')({ target: card }); const settled = at(); editTitle(h, 'leaf'); keys(titleField(h, 'leaf'), 'Escape'); assert.equal(at(), settled, 'field open and close do not pan');
    assert.equal(h.view.canvasHold.keepCanvasOnFieldRestore, false, 'the flag is cleared');
  } finally { make.onFocus = null; }
});

// Invariant: hover never moves the viewport; keyboard focus (focusin / focus returning to a card) still pans so the toolbar fits.
for (const chosen of [false, true]) {
  test(`hover jump: the real mouseenter on a jammed ${chosen ? 'selected' : 'unselected'} card never moves the viewport`, async () => {
    const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
    try {
      if (chosen) h.view.selection.setSelected(h.ids.leaf);
      const at = () => JSON.stringify(h.view.map.viewport); const start = at();
      card.handlers.get('mouseenter')({ target: card });
      h.view.hoverPreview.clearHoverTimer();
      assert.equal(at(), start, 'first hover does not move the viewport');
    } finally { make.onFocus = null; }
  });
}

// Invariant: pressing or starting a drag on any card never changes the viewport; the browser's focus that follows the press (focusin) must not pan the tool row into view under the pointer.
test('press jump: a real pointerdown on a jammed card, then the focusin the browser fires, leaves the viewport where it was; releasing and keyboard focus afterwards still pan', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    card.handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    card.handlers.get('focusin')({ target: card });
    assert.equal(at(), start, 'pressing the card does not move the viewport');
    card.handlers.get('pointermove')({ type: 'pointermove', clientX: 140, clientY: 140 });
    card.handlers.get('focusin')({ target: card });
    assert.equal(at(), start, 'starting a drag does not move the viewport');
    card.handlers.get('pointerup')({ type: 'pointerup', target: card, clientX: 140, clientY: 140, metaKey: false, ctrlKey: false });
    for (let i = 0; i < 6; i++) await tick();
    card.handlers.get('focusin')({ target: card });
    assert.notEqual(at(), start, 'control: keyboard focus after the press ended still pans');
  } finally { make.onFocus = null; }
});

test('press jump (tool button / handle): a real mousedown inside a jammed card, then the focusin the browser fires on the pressed control, leaves the viewport where it was; later keyboard focus pans', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    const button = make('button');
    card.handlers.get('mousedown')({ target: button, button: 0 });
    card.handlers.get('focusin')({ target: button });
    assert.equal(at(), start, 'pressing a control inside the card does not move the viewport');
    await new Promise(resolve => setTimeout(resolve, 5));
    card.handlers.get('focusin')({ target: button });
    assert.notEqual(at(), start, 'control: keyboard focus on the same control afterwards still pans');
  } finally { make.onFocus = null; }
});

test('click pan: a real press and release without movement (mousedown, focusin, pointerup in the same task) selects the card and pans once so the tool row fits', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    card.handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    card.handlers.get('mousedown')({ target: card, button: 0 });
    card.handlers.get('focusin')({ target: card });
    assert.equal(at(), start, 'pressing does not move the viewport');
    card.handlers.get('pointerup')({ type: 'pointerup', target: { closest: () => null }, clientX: 100, clientY: 100, metaKey: false, ctrlKey: false });
    assert.notEqual(at(), start, 'the completed click pans the tool row into view, even before the press hold timer has run');
  } finally { make.onFocus = null; }
});

// A document that keeps every capture listener (the view's held click pan and a card drag both listen on it).
const fakeDoc = h => {
  const doc = { handlers: new Map(), addEventListener(n, fn) { if (!this.handlers.has(n)) this.handlers.set(n, new Set()); this.handlers.get(n).add(fn); }, removeEventListener(n, fn) { this.handlers.get(n)?.delete(fn); }, fire(n, e) { for (const fn of [...(this.handlers.get(n) ?? [])]) fn(e); } };
  h.view.contentEl.ownerDocument = doc; return doc;
};
// A real mouse click on the card, in the browser's order: document capture first, then the card (which captured the pointer).
const realClick = (h, doc, card, at, detail = 1) => {
  const down = { target: card, button: 0, pointerId: 1, clientX: at.x, clientY: at.y };
  doc.fire('pointerdown', down); card.handlers.get('pointerdown')({ ...down, target: { closest: () => null } });
  card.handlers.get('mousedown')({ target: card, button: 0 });
  card.handlers.get('focusin')({ target: card });
  const up = { type: 'pointerup', target: card, pointerId: 1, clientX: at.x, clientY: at.y, metaKey: false, ctrlKey: false };
  doc.fire('pointerup', up); card.handlers.get('pointerup')(up);
  card.handlers.get('click')({ target: card, detail, clientX: at.x, clientY: at.y, metaKey: false, ctrlKey: false });
};
// The title moves with the canvas, as on screen: a pan between the two clicks takes it out from under the pointer.
const titleMovesWithCanvas = (h, key) => {
  const title = part(h, key, 'vam-card-title'), y0 = h.view.map.viewport.y, x0 = h.view.map.viewport.x;
  title.getBoundingClientRect = () => { const dx = h.view.map.viewport.x - x0, dy = h.view.map.viewport.y - y0; return { left: TITLE.left + dx, right: TITLE.right + dx, top: TITLE.top + dy, bottom: TITLE.bottom + dy }; };
};

test('double-click pan: a real double-click on an unselected card whose tool row must pan into view opens the title field; the canvas does not move under the second press', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h); titleMovesWithCanvas(h, 'leaf');
  try {
    const doc = fakeDoc(h); const at = () => JSON.stringify(h.view.map.viewport); const start = at(); const point = centre(TITLE);
    realClick(h, doc, card, point);
    assert.equal(h.view.selection.state.selected, h.ids.leaf, 'the first click selects the card');
    assert.equal(at(), start, 'the first click does not pan yet: a second click may follow at the same spot');
    for (let i = 0; i < 4; i++) await tick();
    doc.fire('pointermove', { clientX: point.x + 2, clientY: point.y + 1 });
    assert.equal(at(), start, "a double-click's jitter does not run the pan");
    realClick(h, doc, card, point, 2);
    assert.equal(at(), start, 'the second press does not pan either');
    card.handlers.get('dblclick')({ target: card, clientX: point.x, clientY: point.y, preventDefault() {} });
    assert.ok(titleField(h, 'leaf'), 'the double-click opened the title field');
  } finally { make.onFocus = null; }
});

test('double-click pan (editing): once the double-click has opened the title field, moving the pointer away does not pan the canvas under the field', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h); titleMovesWithCanvas(h, 'leaf');
  try {
    const doc = fakeDoc(h); const point = centre(TITLE);
    realClick(h, doc, card, point); realClick(h, doc, card, point, 2);
    card.handlers.get('dblclick')({ target: card, clientX: point.x, clientY: point.y, preventDefault() {} });
    assert.ok(titleField(h, 'leaf'), 'the double-click opened the title field');
    // The field's repaint drew a new card element: give it the same jammed geometry, so a pan would show.
    jam(h); const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    for (let i = 0; i < 4; i++) await tick();
    doc.fire('pointermove', { clientX: point.x + 40, clientY: point.y + 30 });
    assert.equal(at(), start, 'the canvas stays where it is while the title is being edited');
    assert.ok(titleField(h, 'leaf') && h.view.cardTextEdit.inlineName, 'and the title field stays open');
  } finally { make.onFocus = null; }
});

test('double-click pan (control): after a single click the tool row pans into view once the pointer moves away, not before', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const doc = fakeDoc(h); const at = () => JSON.stringify(h.view.map.viewport); const start = at(); const point = centre(TITLE);
    realClick(h, doc, card, point);
    assert.equal(at(), start, 'held while the pointer rests where it clicked');
    doc.fire('pointermove', { clientX: point.x + 40, clientY: point.y });
    assert.notEqual(at(), start, 'moving away runs the pan');
    assert.ok(!h.view.canvasHold.clickPan, 'and the hold is over');
  } finally { make.onFocus = null; }
});

test('double-click pan (tool button): a press on a tool button while the pan is held lands before anything moves; the pan runs after that press, once the pointer moves', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const doc = fakeDoc(h); const at = () => JSON.stringify(h.view.map.viewport); const start = at(); const point = centre(TITLE);
    realClick(h, doc, card, point);
    const button = make('button'), spot = { clientX: 30, clientY: 15 };
    doc.fire('pointerdown', { target: button, button: 0, ...spot });
    card.handlers.get('mousedown')({ target: button, button: 0 });
    card.handlers.get('focusin')({ target: button });
    for (let i = 0; i < 4; i++) await tick();
    doc.fire('pointermove', { clientX: 300, clientY: 300 });
    assert.equal(at(), start, 'nothing moves while the button is pressed, even when the pointer moves');
    doc.fire('pointerup', { type: 'pointerup', target: button, ...spot });
    assert.equal(at(), start, 'nor on its release');
    doc.fire('pointermove', { clientX: spot.clientX + 40, clientY: spot.clientY });
    assert.notEqual(at(), start, 'the held pan runs once the pointer moves away after the press');
  } finally { make.onFocus = null; }
});

test('double-click pan (keyboard): a key press after the click drops the held pan, and keyboard focus pans as before', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const doc = fakeDoc(h); const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    realClick(h, doc, card, centre(TITLE));
    for (let i = 0; i < 4; i++) await tick();
    doc.fire('keydown', { key: 'Tab' });
    assert.ok(!h.view.canvasHold.clickPan, 'the key press ends the hold');
    card.handlers.get('focusin')({ target: card });
    assert.notEqual(at(), start, 'keyboard focus pans the tool row into view');
  } finally { make.onFocus = null; }
});

test('drop jump: the repaint and focus restore a drop causes (the write it queues, and the render held back during the drag) leave the viewport where it was; keyboard focus afterwards still pans', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    const seen = []; const real = h.view.mapWrite.mapChange.bind(h.view.mapWrite);
    // What the render inside the drop's write does: hands focus back to the card (restoringFocus), which re-fits the tool row.
    h.view.mapWrite.mapChange = async (...args) => { const out = await real(...args); h.view.mapCanvas.restoringFocus = true; try { card.handlers.get('focusin')({ target: card }); } finally { h.view.mapCanvas.restoringFocus = false; } seen.push(at()); return out; };
    card.handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    card.handlers.get('pointermove')({ type: 'pointermove', clientX: 160, clientY: 170 });
    card.handlers.get('pointerup')({ type: 'pointerup', target: card, clientX: 160, clientY: 170, metaKey: false, ctrlKey: false });
    for (let i = 0; i < 6; i++) await tick();
    assert.ok(seen.length >= 1, 'the drop wrote through mapChange');
    assert.equal(seen[0], start, 'the focus restore inside the drop write does not move the viewport');
    assert.equal(h.view.canvasHold.dropHoldsCanvas, 0, 'the hold is released');
    card.handlers.get('focusin')({ target: card });
    assert.notEqual(at(), start, 'control: keyboard focus after the drop still pans');
  } finally { make.onFocus = null; }
});

for (const end of ['release', 'Esc']) test(`drop jump (deferred repaint, ${end}): the repaint a drag asked for (renderAfterDrag), run after the drop with a pending focus target, leaves the viewport where it was`, async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
  try {
    const at = () => JSON.stringify(h.view.map.viewport); const start = at();
    // The real render hands focus to the pending card; the browser's focusin on it re-fits the (jammed) tool row.
    let focused = 0; make.onFocus = el => { if (el === card) { focused++; card.handlers.get('focusin')({ target: card }); } };
    // Keep the drop's own write (and its hold) out of the way, so the repaint under test is the deferred one.
    h.view.mapQueue.enqueueDrop = () => {};
    const doc = { handlers: new Map(), addEventListener(n, fn) { this.handlers.set(n, fn); }, removeEventListener() {} }; h.view.contentEl.ownerDocument = doc;
    card.handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    card.handlers.get('pointermove')({ type: 'pointermove', clientX: 160, clientY: 170 });
    // The harness's render is a stub; this one keeps view.render's focusNodeId tail (restoringFocus, focus the card, clear) so the deferred repaint restores focus the way the real one does.
    h.view.render = () => { h.view.mapCanvas.restoringFocus = true; try { card.focus(); } finally { h.view.mapCanvas.restoringFocus = false; } h.view.mapCanvas.focusNodeId = null; };
    h.view.canvasHold.renderAfterDrag = true; h.view.mapCanvas.focusNodeId = h.ids.leaf;
    if (end === 'Esc') doc.handlers.get('keydown')({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    else card.handlers.get('pointerup')({ type: 'pointerup', target: card, clientX: 160, clientY: 170, metaKey: false, ctrlKey: false });
    for (let i = 0; i < 4; i++) await tick();
    assert.equal(h.view.canvasHold.renderAfterDrag, false, 'the deferred repaint ran');
    assert.ok(focused >= 1, 'the deferred repaint restored focus to the card');
    assert.equal(at(), start, 'the deferred repaint after a drop does not move the viewport');
  } finally { make.onFocus = null; }
});

test('hover jump (control): the real focusin, and a focus returning to the card, still pan a jammed unselected card', async () => {
  for (const restoring of [false, true]) {
    const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf'); const card = jam(h);
    try {
      const at = () => JSON.stringify(h.view.map.viewport); const start = at();
      h.view.mapCanvas.restoringFocus = restoring;
      try { card.handlers.get('focusin')({ target: card }); } finally { h.view.mapCanvas.restoringFocus = false; }
      assert.notEqual(at(), start, `keyboard focus pans so the toolbar fits (restoringFocus=${restoring})`);
    } finally { make.onFocus = null; }
  }
});

test('a fixed-height card is not clipped while its summary is being typed: no height, no fade; saving or Esc brings the height back', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'some summary'); place(h, 'leaf');
  const node = h.view.map.nodes.find(n => n.id === h.ids.leaf); node.height = 120; h.build();
  assert.equal(h.card('leaf').style.height, '120px', 'the set height shows normally'); assert.ok(findAll(h.card('leaf'), i => i.classes.has('vam-card-fade')).length, 'with its fade');
  place(h, 'leaf'); press(h, 'leaf', centre(SUMMARY)); assert.ok(summaryField(h, 'leaf'), 'editing');
  assert.equal(h.card('leaf').style.height, undefined, 'the card grows with the field'); assert.equal(findAll(h.card('leaf'), i => i.classes.has('vam-card-fade')).length, 0, 'no fade over the text');
  keys(summaryField(h, 'leaf'), 'Escape'); assert.equal(h.card('leaf').style.height, '120px', 'height is back after Esc');
  place(h, 'leaf'); editTitle(h, 'leaf'); assert.equal(h.card('leaf').style.height, '120px', 'a title edit leaves the height alone');
});

test('while a card is being edited its hover preview is not shown (it would float over the neighbours)', async () => {
  const h = await harness(); place(h, 'leaf'); let shown = 0;
  h.view.contentEl = { querySelector: () => { shown++; return null; } };
  const note = h.view.notes.get(h.ids.leaf);
  h.view.hoverPreview.showHoverCard(h.card('leaf'), note); assert.equal(shown, 1, 'without an edit the preview looks for its canvas');
  h.view.cardTextEdit.startCardTitleEdit(h.view.map.nodes.find(n => n.id === h.ids.leaf)); h.view.hoverPreview.showHoverCard(h.card('leaf'), note); assert.equal(shown, 1, 'title edit: no preview');
  keys(titleField(h, 'leaf'), 'Escape'); h.view.cardTextEdit.startCardSummaryEdit(h.view.map.nodes.find(n => n.id === h.ids.leaf)); h.view.hoverPreview.showHoverCard(h.card('leaf'), note); assert.equal(shown, 1, 'summary edit: no preview');
});

test('Enter or Esc in the summary field hands focus back to the card; leaving by blur does not claim it', async () => {
  const h = await harness(); place(h, 'leaf');
  for (const [how, expected] of [['Escape', h.ids.leaf], ['Enter', h.ids.leaf], ['blur', null]]) {
    h.view.mapCanvas.focusNodeId = null; place(h, 'leaf'); press(h, 'leaf', centre(HINT)); press(h, 'leaf', centre(HINT));
    const area = summaryField(h, 'leaf'); assert.ok(area, `editing before ${how}`); h.view.mapCanvas.focusNodeId = null;
    let seen; const render = h.view.render; h.view.render = function () { seen = h.view.mapCanvas.focusNodeId; return render.call(this); };
    if (how === 'blur') area.handlers.get('blur')(); else keys(area, how);
    await tick(); await tick(); h.view.render = render;
    assert.equal(seen ?? null, expected, `focus target at the repaint after ${how}`);
  }
});

test('the summary field reads like the summary text: same font size and line height (no jump when editing starts)', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8');
  const rule = selector => css.split('\n').find(line => line.startsWith(selector)) ?? '';
  const field = rule('.vam-view .vam-node .vam-card-summary-input'), text = rule('.vam-card-summary {');
  // V3.3 P1.1 moved the summary size onto a token: the field must use the same size as the text, whichever it is.
  const size = rule => /font-size: ([^;]+);/.exec(rule)?.[1];
  assert.ok(size(text), 'summary has a font size');
  assert.equal(size(field), size(text), 'field and summary share one font size');
  for (const decl of ['line-height: 1.55']) { assert.ok(text.includes(decl), `summary has ${decl}`); assert.ok(field.includes(decl), `field has ${decl}`); }
  assert.ok(!/font:\s*inherit/.test(field), 'not the editor font');
});
// UI audit bugfix-2 P2: a card title with [[ ]] or a fence is refused with its reason (never rewritten), and a map that is open in another pane is brought forward.
test('P2: a card title with [[ ]] or a fence is refused with a reason; the field stays open with the typed text and nothing is saved', async () => {
  const h = await harness(); place(h, 'leaf');
  editTitle(h, 'leaf');
  const field = titleField(h, 'leaf');
  assert.ok(field, 'the title became a field');
  const before = (await noteOf(h, 'leaf')).title, past = h.view.history.past.length;
  const typed = 'Bad [[x]] ``` ';
  field.value = typed; keys(field, 'Enter');
  await tick(); await tick();
  assert.equal((await noteOf(h, 'leaf')).title, before, 'nothing saved to the note or its H1');
  assert.equal(h.view.history.past.length, past, 'no undo step');
  assert.equal(h.view.cardTextEdit.inlineName?.draft, typed, 'the field stays open with the typed text');
  assert.ok(titleField(h, 'leaf'), 'the field is still on the card');
  assert.match(h.notices.map(String).join('\n'), /\[\[|```|backtick|反引號/, 'a notice says why');
});

test('P2: switching to a map open in another pane brings that pane forward once the switcher has closed', async () => {
  const h = await harness();
  const leaf = { id: 'other-pane' }, shown = [];
  h.plugin.findMapLeaf = () => leaf;
  h.plugin.showLeaf = async item => { shown.push(item); };
  h.view.mapFiles.switchToMap('Agent Workspace/Topics/map-b/Map.md');
  assert.deepEqual(shown, [], 'not yet: the closing switcher would take the focus back');
  // The show is deferred with setTimeout(0), which is not ordered against setImmediate (tick): wait for it.
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(shown, [leaf]);
});

test('a legacy AI card on a fresh full render is drawn as an ordinary card; a locked one still shows its lock', async () => {
  const h = await harness();
  const path = key => h.view.map.nodes.find(n => n.id === h.ids[key]).path;
  await h.repo.updateNote(path('leaf'), { prompt: 'Why is the sky blue?\nsecond line' }); const flag = key => h.contents.set(path(key), h.contents.get(path(key)).replace(/^---\r?\n/, '---\nai-card: true\n')); flag('leaf');
  await h.repo.updateNote(path('branch'), { prompt: 'Locked?' }); flag('branch'); await h.repo.writeAiLocked(path('branch'), true);
  await h.view.mapWrite.hydrate(); h.build();
  for (const key of ['leaf', 'branch']) {
    assert.equal(h.card(key).dataset.aiCard, undefined, key);
    assert.equal(findAll(h.card(key), i => i.classes.has('vam-ai-star') || i.classes.has('vam-ai-glyph')).length, 0, key);
    assert.equal(part(h, key, 'vam-card-title').afterEls?.[0], undefined, `${key}: no question line`);
  }
  assert.ok(findAll(h.card('branch'), i => [...i.classes].some(c => /lock/.test(c))).length > 0, 'locked: lock shown');
});
// The selected card's toolbar and the slim right-click menu (mind-map simplification, 2026-11-27).
const menuTitles = (h, fill) => {
  const items = [];
  const entry = () => { const it = { sub: null }; const chain = { setTitle(t) { it.title = t; return this; }, setIcon() { return this; }, onClick(fn) { it.run = fn; return this; }, setDisabled(d) { it.disabled = d; return this; }, setWarning() { return this; }, setChecked() { return this; }, setSection() { return this; }, setSubmenu() { it.sub = menu(); return it.sub; } }; return { it, chain }; };
  const menu = () => { const list = []; const m = { list, addItem(cb) { const e = entry(); cb(e.chain); list.push(e.it); return m; }, addSeparator() { list.push({ title: '—' }); return m; }, showAtPosition() {}, showAtMouseEvent() {} }; return m; };
  const root = menu(); fill(root); items.push(...root.list); return items;
};
test('a selected card shows labelled buttons: AI, Style, Note, More (B08: no Add, no Add summary); Add subcard from ⋯ adds a child at once and Cmd/Ctrl-click on Note opens a new tab', async () => {
  const h = await harness();
  const tools = findAll(h.card('leaf'), i => i.tag === 'button' && i.classes.has('vam-card-tool'));
  assert.deepEqual(tools.map(i => i.text), ['AI', 'Style', 'Note', '⋯']);
  assert.ok(!tools.some(i => i.classes.has('vam-add-child-tool') || i.classes.has('vam-card-tool-add-summary')), 'B08: Add and Add summary left the toolbar');
  assert.ok(tools.every(i => (i.text && i.text !== '⋯') || i.attrs['aria-label']), 'every button has a name');
  assert.equal(findAll(h.card('leaf'), i => i.classes.has('vam-add-child') || i.classes.has('vam-node-tool')).length, 0, 'no hover icons and no + circle');
  h.view.whenEditing = run => run();
  const run = (cls, init = {}) => tools.find(i => i.classes.has(cls)).handlers.get('click')({ metaKey: false, ctrlKey: false, stopPropagation() {}, ...init });
  const leafNode = h.view.map.nodes.find(n => n.id === h.ids.leaf);
  const add = menuTitles(h, m => { h.view.uiParts.newMenu = () => m; h.view.cardMenu.openCardMoreMenu({ getBoundingClientRect: () => ({ left: 0, bottom: 0 }) }, leafNode); }).find(i => i.title === 'Add subcard');
  add.run(); await until(() => h.added.length === 1); assert.deepEqual(h.added, [h.ids.leaf], 'Add subcard (⋯) puts a subtopic under the card');
  const opened = []; h.view.openDetails = () => opened.push('details'); h.view.cardMenu.openNoteInTab = () => opened.push('tab');
  run('vam-detail-button'); run('vam-detail-button', { metaKey: true }); run('vam-detail-button', { ctrlKey: true });
  assert.deepEqual(opened, ['details', 'tab', 'tab']);
  setSelection(h.view, true, [h.ids.leaf]); h.build();
  assert.equal(findAll(h.card('leaf'), i => i.classes.has('vam-card-tool')).length, 0, 'no card toolbar in selection mode');
});
// The card menu rows the two tests below are about, in their order ('—' is a separator); a row added later is not their subject.
const MENU_ROWS = ['Style…', 'Open note', 'Card settings…', 'Focus on this branch', 'Add summary', 'Select subcards', 'Add summary bracket', 'Note style…', 'Add subcard', 'Add sibling card', 'Add another type', 'Copy as reference', 'Impact analysis', 'Collapse subcards', 'Picture book', 'Remove from map', '—'];
const knownRows = titles => titles.filter(title => MENU_ROWS.includes(title));
test('More lists card settings, the summary bracket, note style and the other topic types; Select subcards only for a card with open subtopics', async () => {
  const h = await harness();
  const node = key => h.view.map.nodes.find(n => n.id === h.ids[key]);
  const more = key => menuTitles(h, m => { h.view.uiParts.newMenu = () => m; h.view.cardMenu.openCardMoreMenu({ getBoundingClientRect: () => ({ left: 0, bottom: 0 }) }, node(key)); });
  const leaf = more('leaf');
  // B06 (mockup §4): settings, Add summary (B08: off the toolbar; an empty summary), summary bracket, note style |
  // the new topics, Add subcard included (B08: off the toolbar) | remove.
  assert.deepEqual(knownRows(leaf.map(i => i.title)), ['Card settings…', 'Add summary', 'Add summary bracket', 'Note style…', '—', 'Add subcard', 'Add sibling card', 'Add another type', 'Copy as reference', 'Impact analysis', '—', 'Remove from map']);
  assert.ok(leaf.find(i => i.title === 'Add another type').sub.list.length >= 6, 'the topic types are in the submenu');
  assert.deepEqual(knownRows(more('branch').map(i => i.title)).slice(0, 5), ['Card settings…', 'Focus on this branch', 'Add summary', 'Select subcards', 'Add summary bracket']);
});
test('right-click on one card: the toolbar actions, then the ⋯ list in its order, Remove last; Collapse only with subtopics; no picture-book entry on a map without a book', async () => {
  const h = await harness();
  const node = key => h.view.map.nodes.find(n => n.id === h.ids[key]);
  const contextMenu = key => menuTitles(h, m => {
    h.view.uiParts.newMenu = () => m; h.view.summaries.canEditSummary = () => true;
    const card = h.card(key); card.closest = () => card;
    h.view.onCanvasContextMenu({ target: { closest: sel => (sel === '.vam-node' ? card : null) }, preventDefault() {}, clientX: 5, clientY: 5 });
  }).map(i => i.title);
  const leaf = contextMenu('leaf');
  // B07: the toolbar's actions (B08: Style…, Open note), a separator, then the ⋯ list as it is (Copy as reference: F01).
  assert.deepEqual(knownRows(leaf), ['Style…', 'Open note', '—', 'Card settings…', 'Add summary', 'Add summary bracket', 'Note style…', '—', 'Add subcard', 'Add sibling card', 'Add another type', 'Copy as reference', 'Impact analysis', '—', 'Remove from map']);
  for (const gone of ['Research this card', 'This card', 'Select subcards', 'Picture book', 'Collapse subcards']) assert.ok(!leaf.includes(gone), `${gone} is not in a leaf card's menu`);
  assert.ok(contextMenu('branch').includes('Collapse subcards'), 'a card with subtopics offers Collapse');
  node('branch').collapsed = true;
  assert.ok(contextMenu('branch').includes('Expand subcards'), 'a folded card offers Expand');
  let tab = 0; h.view.cardMenu.openNoteInTab = () => tab++;
  const open = menuTitles(h, m => h.view.cardMenu.addCardMenuActions(m, node('leaf'))).find(i => i.title === 'Open note');
  open.run({ metaKey: true }); assert.equal(tab, 1, 'Cmd-click on Open note opens a new tab');
});

test('a press on another control while the summary field is open: leaving the field does not repaint until the click is over, so the pressed button survives to its click', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'Some summary'); place(h, 'leaf');
  press(h, 'leaf', centre(SUMMARY));
  const area = summaryField(h, 'leaf'); assert.ok(area, 'summary field open');
  const before = h.renders();
  h.view.cardTextEdit.onPointerPress(true); // pointerdown on a tool button; the browser then blurs the field
  area.handlers.get('blur')();
  assert.equal(h.renders(), before, 'no repaint between the press and its release');
  h.view.cardTextEdit.onPointerPress(false); // pointerup; the click follows in the same task
  assert.equal(h.renders(), before, 'still none before the click has been delivered');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(h.renders(), before + 1, 'one repaint once the click is over');
  assert.equal(nothingOpen(h, 'leaf'), true);
});

test('real event order on the document (pointerdown, mousedown, field blur, pointerup, mouseup, click): the pressed tool button is still the same connected node at mouseup and its click runs', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'Some summary'); place(h, 'leaf');
  press(h, 'leaf', centre(SUMMARY));
  const area = summaryField(h, 'leaf'); assert.ok(area, 'summary field open');
  // The document the view listens on: it only collects the handlers the view registers, the test then fires them in browser order.
  const doc = { handlers: new Map(), addEventListener(name, fn) { this.handlers.set(name, fn); } };
  h.view.mapWindow.followPresses(doc);
  const card = h.card('leaf'), button = findAll(card, i => i.tag === 'button' && i.classes.has('vam-card-tool'))[0];
  assert.ok(button, 'a tool button is drawn');
  const connected = el => h.stage.children.includes(el) && !el.removed;
  let clicked = 0; button.handlers.set('click', () => { clicked++; });
  doc.handlers.get('pointerdown')({});
  card.handlers.get('mousedown')({ target: button });
  area.handlers.get('blur')(); // the browser blurs the summary field as the button takes the press
  doc.handlers.get('pointerup')({});
  const sameAtMouseup = h.card('leaf') === card && connected(card) && !card.removed;
  assert.ok(sameAtMouseup, 'the pressed card was replaced between mousedown and mouseup, so the click is lost');
  if (sameAtMouseup) button.handlers.get('click')({}); // the browser delivers the click only to a node that is still there
  assert.equal(clicked, 1, 'the click ran');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(nothingOpen(h, 'leaf'), true, 'the deferred repaint then closed the field');
});

test('a card title left by blur while a button is held repaints only after the release', async () => {
  const h = await harness(); place(h, 'leaf');
  editTitle(h, 'leaf');
  const field = titleField(h, 'leaf'); assert.ok(field);
  const before = h.renders();
  h.view.cardTextEdit.onPointerPress(true);
  field.handlers.get('blur')(); // unchanged title: no write, only a repaint
  assert.equal(h.renders(), before, 'no repaint while the button is held');
  h.view.cardTextEdit.onPointerPress(false);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(h.renders(), before + 1, 'one repaint after the release');
});

test('leaving the summary field with no button down repaints at once (unchanged behaviour)', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'Some summary'); place(h, 'leaf');
  press(h, 'leaf', centre(SUMMARY));
  const area = summaryField(h, 'leaf'), before = h.renders();
  area.handlers.get('blur')();
  assert.equal(h.renders(), before + 1);
});

test('the focus a press gives a tool button does not re-place the tool row under the pointer (the click would miss it); keyboard focus still places it', async () => {
  const h = await harness(); place(h, 'leaf');
  const card = h.card('leaf'); const aligned = []; card.matches = () => false;
  h.view.cardToolbar.alignCardTools = c => aligned.push(c);
  card.handlers.get('mousedown')({ target: card }); // capture mousedown on the card or a button in it
  assert.equal(h.view.canvasHold.pressHoldsCanvas, true, 'the press is held');
  card.handlers.get('focusin')({ target: { tag: 'button' } }); // the browser focuses the pressed button in the same task
  assert.equal(aligned.length, 0, 'no re-placement between mousedown and mouseup');
  h.view.canvasHold.pressHoldsCanvas = false; // setTimeout(0) after the press
  card.handlers.get('focusin')({ target: card }); // keyboard focus
  assert.equal(aligned.length, 1, 'keyboard focus still places the row');
});

test('a title or summary whose save fails opens its field again with the typed text; another open field is not replaced', async () => {
  const h = await harness(); await withSummary(h, 'leaf', 'Some summary'); place(h, 'leaf');
  const real = h.view.mapWrite.noteChange;
  const fail = async () => { throw new Error('disk full'); };
  h.view.mapWrite.noteChange = fail;
  editTitle(h, 'leaf');
  titleField(h, 'leaf').value = 'A better name'; keys(titleField(h, 'leaf'), 'Enter');
  await tick(); await tick();
  assert.equal(titleField(h, 'leaf')?.value, 'A better name');
  h.view.mapWrite.noteChange = real;
  keys(titleField(h, 'leaf'), 'Enter');
  await until(() => h.view.notes.get(h.ids.leaf).title === 'A better name'); await tick(); await tick();
  assert.equal(nothingOpen(h, 'leaf'), true);
  place(h, 'leaf');
  h.view.mapWrite.noteChange = fail;
  press(h, 'leaf', centre(SUMMARY));
  summaryField(h, 'leaf').value = 'A long new summary'; keys(summaryField(h, 'leaf'), 'Enter');
  await tick(); await tick();
  assert.equal(summaryField(h, 'leaf')?.value, 'A long new summary');
  // The user opened another field before the failure came back: that one is not replaced.
  let failNow;
  h.view.mapWrite.noteChange = () => new Promise((_done, reject) => { failNow = () => reject(new Error('disk full')); });
  keys(summaryField(h, 'leaf'), 'Enter'); await tick();
  h.view.cardTextEdit.startCardTitleEdit(h.view.map.nodes.find(n => n.id === h.ids.kid));
  failNow(); await tick(); await tick();
  assert.equal(h.view.cardTextEdit.inlineName.id, h.ids.kid);
  assert.equal(h.view.cardTextEdit.inlineSummary, null);
});

test('a redraw while a title or summary is typed keeps the text and the caret where they were', async () => {
  const h = await harness(); place(h, 'leaf'); await withSummary(h, 'leaf', 'A summary'); place(h, 'leaf');
  const leaf = h.view.map.nodes.find(n => n.id === h.ids.leaf);
  for (const [open, field] of [['startCardTitleEdit', titleField], ['startCardSummaryEdit', summaryField]]) {
    h.view.cardTextEdit[open](leaf);
    const old = field(h, 'leaf'); old.value = 'abcdef'; old.handlers.get('input')({}); old.setSelectionRange(3, 3);
    h.view.render();
    const now = field(h, 'leaf');
    assert.ok(now !== old, open); assert.equal(now.value, 'abcdef', open);
    assert.deepEqual([now.selectionStart, now.selectionEnd], [3, 3], open);
    keys(now, 'Escape'); await tick();
  }
});

test('a card\'s question is answered or skipped on the card, on every card that asks it, as one undo step; the note stays the AI\'s', async () => {
  const h = await harness({ language: 'zh-TW' });
  const DETAIL = '### 核心結論\n\n- 可以開\n\n### 待確認問題\n\n- [ ] 要你回答：預算上限是多少？\n- 可以接著研究：南部？\n\n### 來源\n\n- x';
  const at = key => h.view.map.nodes.find(n => n.id === h.ids[key]).path;
  for (const key of ['leaf', 'kid']) await h.repo.updateNote(at(key), { detail: DETAIL, status: 'completed', aiDetail: 'rewrite' });
  await h.view.mapWrite.hydrate(); h.build();
  const before = await noteOf(h, 'leaf');
  const buttons = key => findAll(h.card(key), i => i.classes.has('vam-card-tool-question'));
  assert.deepEqual(buttons('leaf').map(b => b.text), ['回答', '略過']);
  const press = async button => { button.handlers.get('click')({ stopPropagation() {} }); await until(() => h.notices.length); await tick(); };
  const steps = h.view.history.past.length; h.notices.length = 0;

  const plainTabs = h.view.treeProof.plain, refuses = plainTabs.refuses, asked = [];
  plainTabs.refuses = ids => { asked.push([...ids]); return true; };
  buttons('leaf')[0].handlers.get('click')({ stopPropagation() {} });
  buttons('leaf')[1].handlers.get('click')({ stopPropagation() {} });
  await until(() => asked.length === 2); await tick();
  assert.equal(asked[1].length, 2, 'every card that asks the same is checked');
  assert.deepEqual(modalNames(h), []);
  assert.equal((await noteOf(h, 'leaf')).detail, before.detail, 'a tree that stands on a tab is left alone');
  plainTabs.refuses = refuses;

  await press(buttons('leaf')[1]);
  for (const key of ['leaf', 'kid']) {
    const note = await noteOf(h, key);
    assert.ok(note.detail.includes('- [x] 要你回答：預算上限是多少？\n'), key);
    assert.equal(buttons(key).length, 0, 'the question is gone from the card');
    assert.equal(load('core/detail-ai-hash.ts').matchesAiHash(note), true, 'a tick is no edit of the text');
  }
  assert.match(String(h.notices[0].message ?? h.notices[0]), /已略過/);
  assert.equal(h.view.history.past.length, steps + 1);
  await h.view.history.past.at(-1).undo(h.repo);
  for (const key of ['leaf', 'kid']) { const back = await noteOf(h, key); assert.equal(back.detail, before.detail); assert.equal(back.detailAiHash, before.detailAiHash); }

  await h.view.mapWrite.hydrate(); h.build(); h.notices.length = 0;
  buttons('leaf')[0].handlers.get('click')({ stopPropagation() {} });
  assert.deepEqual(modalNames(h), ['CardQuestionModal']);
  h.modals[0].submit('30 萬');
  await until(() => h.notices.length); await tick();
  assert.ok((await noteOf(h, 'kid')).detail.includes('- [x] 要你回答：預算上限是多少？（我的回答：30 萬）'));
});
