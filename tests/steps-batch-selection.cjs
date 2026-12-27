// V3.3 P1.9 (ticket B19a): a topic selection holding an AI-locked or merging card refuses its batch actions as a whole, and a
// batch move keeps the moved cards' distances. A real view over a fake vault (as tests/steps-layout-direction.cjs); no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const MAP = 'Agent Workspace/Topics/map-b/Map.md';

/** `spec` is [title, parentTitle|null, x, y] per node. */
async function harness(spec, language = 'en') {
  const { repo, app, contents } = support.fixture(language, { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language, cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-b', title: 'Batch', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-b');
  const byTitle = new Map();
  for (const [title, parentTitle, x, y] of spec) {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    Object.assign(created, { parentId: parentTitle ? byTitle.get(parentTitle).id : null, x, y });
    byTitle.set(title, created);
    mapDoc.nodes.push(created);
  }
  await app.vault.create(MAP, support.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const notices = [];
  const Base = dom.makeModal();
  class Modal extends Base { open() { super.open(); dom.dismiss(this); } }
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Modal, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, createSvg: dom.createSvg });
  let pending = Promise.resolve();
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => (pending = pending.catch(() => {}).then(work)) // one at a time, as the real queue
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {}; view.mapCamera.fit = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  view.mapLayout.cardHeightOf = () => 80;
  const named = title => view.map.nodes.find(n => view.notes.get(n.id)?.title === title);
  const select = titles => { if (!view.selection.state.multiSelectMode) view.selection.toggleMultiSelect(); view.selection.replaceMulti(titles.map(title => named(title).id)); };
  const bar = () => view.selectionBar.renderSelectionBar(dom.element('div'));
  const files = () => new Map([...contents].filter(([path]) => path.startsWith('Agent Workspace/Topics/map-b/')));
  return { repo, view, named, select, bar, notices, files, settled: () => pending };
}
const buttonOf = (bar, text) => bar.children.find(child => child.tag === 'button' && child.text === text);

const { translate } = support.load('i18n.ts');
const SPEC = [['Root', null, 1000, 80], ['A', 'Root', 1360, 0], ['A1', 'A', 1720, 0], ['B', 'Root', 1360, 300], ['C', 'Root', 1360, 600]];

const LOCKED_ZH = '△ 「研究摘要」已鎖定，不能用 AI 合併。要合併，按「⋯」→「不用 AI，直接接起來」，或先解除鎖定。';
test('B19a: a locked card in the selection refuses only the merge by AI: aria-disabled, the reason names the card, a click writes nothing; Move to stays on', async () => {
  const h = await harness(SPEC);
  await h.repo.writeAiLocked(h.named('B').path, true);
  await h.view.mapWrite.hydrate();
  h.select(['A', 'B', 'C']);
  const before = h.files(), history = h.view.history.past.length;
  const bar = h.bar();
  const reason = translate('en', 'ui.selection_locked_one_0', 'B');
  const merge = buttonOf(bar, 'Merge');
  assert.equal(merge.attrs['aria-disabled'], 'true'); assert.equal(merge.disabled, false, 'stays focusable');
  assert.equal(merge.attrs.title, reason);
  for (const text of ['Move to…', 'Color ▾', 'Size ▾', 'Research']) assert.equal(buttonOf(bar, text).attrs['aria-disabled'], undefined, text);
  const why = bar.children.filter(child => child.cls.includes('vam-selection-why'));
  assert.equal(why.length, 1); assert.equal(why[0].text, reason);
  let merged = 0, moved = 0; h.view.mergeFlow.openMerge = () => { merged++; }; h.view.topicMove.chooseSelectedParent = () => { moved++; };
  merge.fire('click'); buttonOf(bar, 'Move to…').fire('click');
  await h.settled();
  assert.deepEqual([merged, moved], [0, 1], 'the move dialog opens, the merge does not');
  assert.deepEqual(h.notices, [reason], 'the refused click says why');
  assert.deepEqual(h.files(), before, 'Map.md and every note are byte-identical');
  assert.equal(h.view.history.past.length, history, 'no history entry');
  // Taken out of the selection, the rest merges again.
  h.select(['A', 'C']);
  const free = h.bar();
  assert.equal(buttonOf(free, 'Merge').attrs['aria-disabled'], undefined);
  assert.equal(free.children.some(child => child.cls.includes('vam-selection-why')), false);
  assert.equal(translate('zh-TW', 'ui.selection_locked_one_0', '研究摘要'), LOCKED_ZH);
});

test('B19a: a merging card in the selection refuses Move to and Merge as a whole; the reason lists the merging cards only', async () => {
  const h = await harness(SPEC);
  await h.repo.writeAiLocked(h.named('C').path, true);
  await h.view.mapWrite.hydrate();
  const merging = h.named('A').id;
  h.view.runAvailability.isMerging = id => id === merging;
  h.select(['A', 'B', 'C']);
  const bar = h.bar();
  const reason = translate('en', 'ui.selection_merging_0', 'A');
  for (const text of ['Move to…', 'Merge']) assert.equal(buttonOf(bar, text).attrs.title, reason, text);
  assert.equal(bar.children.filter(child => child.cls.includes('vam-selection-why')).length, 1, 'said once for both buttons');
});

test('B19a: a selection with a card and its grandchild-level relative keeps Merge off with the current ancestor reason; Move to stays on', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'A1', 'B']);
  const bar = h.bar();
  const merge = buttonOf(bar, 'Merge');
  assert.equal(merge.attrs['aria-disabled'], 'true'); assert.equal(merge.attrs.title, translate('en', 'ui.merge_ancestor_selected'));
  assert.equal(buttonOf(bar, 'Move to…').attrs['aria-disabled'], undefined);
});

// B19b (P1.9): the selection bar's Color popover. One swatch colours every selected card in one write and one undo step.
const NOTE = title => `Agent Workspace/Topics/map-b/Notes/${title}.md`;
const withoutColor = text => text.replace(/^topic-color: .*\n/m, '');
/** Clicks Color in a fresh bar and returns the popover (null when none opened). */
function openColor(h) {
  const bar = h.bar();
  const button = buttonOf(bar, 'Color ▾');
  // The shared DOM stand-in has `parent`; the view finds the bar through parentElement, as in Obsidian.
  Object.defineProperty(button, 'parentElement', { configurable: true, get() { return this.parent; } });
  button.fire('click');
  return { bar, button, pop: bar.children.find(child => child.cls.includes('vam-batch-popover')) ?? null };
}
const swatches = pop => dom.findAll(pop, item => item.tag === 'button' && item.cls.includes('vam-style-popover-color'));
const swatch = (pop, id) => swatches(pop).find(item => item.dataset.styleChoice === `color-${id}`);

test('B19b: mixed colours show "Mixed" beside the title and press no swatch; one colour presses only that one', async () => {
  const h = await harness(SPEC);
  await h.repo.writeTopicColor(h.named('A').path, 'blue');
  await h.repo.writeTopicColor(h.named('C').path, 'blue');
  await h.view.mapWrite.hydrate();
  h.select(['A', 'B', 'C']);
  const { button, pop } = openColor(h);
  assert.ok(pop, 'the popover opens inside the selection bar'); assert.equal(button.attrs['aria-haspopup'], 'dialog');
  assert.ok(pop.cls.includes('vam-style-popover'), 'the Style popover swatches');
  assert.equal(swatches(pop).length, 7, 'none plus six colours');
  assert.ok(dom.findAll(pop, item => item.cls.includes('vam-batch-popover-mixed') && item.text === 'Mixed').length === 1);
  assert.deepEqual(swatches(pop).filter(item => item.attrs['aria-pressed'] === 'true'), [], 'nothing pre-selected');
  assert.equal(translate('zh-TW', 'ui.batch_color_mixed'), '未統一');
  h.select(['A', 'C']);
  const same = openColor(h).pop;
  assert.equal(dom.findAll(same, item => item.cls.includes('vam-batch-popover-mixed')).length, 0);
  assert.deepEqual(swatches(same).filter(item => item.attrs['aria-pressed'] === 'true').map(item => item.dataset.styleChoice), ['color-blue']);
});

test('B19b: one swatch colours the whole selection in one write: only topic-color changes; one undo restores all, redo colours again', async () => {
  const h = await harness(SPEC);
  await h.repo.writeTopicColor(h.named('A').path, 'blue');
  await h.view.mapWrite.hydrate();
  h.select(['A', 'B', 'C']);
  const before = h.files(), history = h.view.history.past.length;
  const { bar, pop } = openColor(h);
  swatch(pop, 'green').fire('click');
  assert.equal(bar.children.includes(pop), false, 'a pick closes the popover');
  await h.settled();
  const after = h.files();
  for (const title of ['A', 'B', 'C']) {
    assert.match(after.get(NOTE(title)), /^topic-color: "green"$/m, title);
    assert.equal(withoutColor(after.get(NOTE(title))), withoutColor(before.get(NOTE(title))), `${title}: every other byte is the same`);
  }
  for (const title of ['Root', 'A1']) assert.equal(after.get(NOTE(title)), before.get(NOTE(title)), `${title} is not selected`);
  assert.equal(after.get(MAP), before.get(MAP), 'Map.md unchanged');
  assert.equal(h.view.history.past.length, history + 1, 'one history step');
  await h.view.history.undo().undo();
  assert.deepEqual(h.files(), before, 'one undo restores every note byte for byte');
  await h.view.history.redo().redo();
  for (const title of ['A', 'B', 'C']) assert.match(h.files().get(NOTE(title)), /^topic-color: "green"$/m, `redo: ${title}`);
});

test('B19b: a locked card is coloured with the rest and stays locked; one undo restores it', async () => {
  const h = await harness(SPEC);
  await h.repo.writeAiLocked(h.named('B').path, true);
  await h.view.mapWrite.hydrate();
  h.select(['A', 'B', 'C']);
  const before = h.files(), history = h.view.history.past.length;
  const { button, pop } = openColor(h);
  assert.equal(button.attrs['aria-disabled'], undefined); assert.ok(pop);
  swatch(pop, 'red').fire('click');
  await h.settled();
  const after = h.files();
  for (const title of ['A', 'B', 'C']) assert.match(after.get(NOTE(title)), /^topic-color: "red"$/m, title);
  assert.equal(withoutColor(after.get(NOTE('B'))), withoutColor(before.get(NOTE('B'))), 'nothing else of the locked note changes');
  assert.equal((await h.repo.readNote(h.named('B').path)).aiLocked, true);
  assert.equal(h.view.history.past.length, history + 1);
  await h.view.history.undo().undo();
  assert.deepEqual(h.files(), before);
});

test('B19b: a merging card in the selection turns Color off with the group reason; neither the click nor the write entry writes', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B', 'C']);
  const ids = ['A', 'B', 'C'].map(title => h.named(title).id);
  const before = h.files(), history = h.view.history.past.length;
  h.view.runAvailability.isMerging = id => id === h.named('C').id;
  const reason = translate('en', 'ui.selection_merging_0', 'C');
  const { button, pop } = openColor(h);
  assert.equal(button.attrs['aria-disabled'], 'true'); assert.equal(button.disabled, false); assert.equal(button.attrs.title, reason);
  assert.equal(pop, null, 'no popover');
  await h.view.topicProperties.changeSelectionColor(ids, 'red');
  assert.deepEqual(h.files(), before, 'Map.md and every note are byte-identical');
  assert.equal(h.view.history.past.length, history);
  assert.deepEqual(h.notices, [reason, reason], 'the click and the refused write each say why');
});

test('B19b: while the notes load Color is off with the loading reason and neither the click nor the write entry writes', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'C']);
  const ids = ['A', 'C'].map(title => h.named(title).id);
  const before = h.files();
  h.view.noteLoading.notesLoading = () => true;
  const loading = openColor(h);
  assert.equal(loading.button.attrs['aria-disabled'], 'true'); assert.equal(loading.button.attrs.title, translate('en', 'ui.card_action_off_notes_loading'));
  assert.equal(loading.pop, null);
  await h.view.topicProperties.changeSelectionColor(ids, 'red');
  assert.deepEqual(h.files(), before);
});

test('B19b (parent ruling: the picture-book structure lock covers parent and order only): under the book locks Color stays on and colours the selection, only topic-color changes, Map.md unchanged', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'C']);
  const before = h.files();
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: true });
  const { bar, button, pop } = openColor(h);
  assert.equal(button.attrs['aria-disabled'], undefined, 'neither hidden nor off'); assert.ok(pop);
  assert.equal(buttonOf(bar, 'Move to…'), undefined, 'control: Move to still leaves the bar under the structure lock');
  assert.equal(bar.children.some(child => child.cls.includes('vam-selection-why')), false);
  swatch(pop, 'red').fire('click');
  await h.settled();
  const after = h.files();
  for (const title of ['A', 'C']) {
    assert.match(after.get(NOTE(title)), /^topic-color: "red"$/m, title);
    assert.equal(withoutColor(after.get(NOTE(title))), withoutColor(before.get(NOTE(title))), `${title}: every other byte is the same`);
  }
  for (const title of ['Root', 'A1', 'B']) assert.equal(after.get(NOTE(title)), before.get(NOTE(title)), `${title} is not selected`);
  assert.equal(after.get(MAP), before.get(MAP), 'Map.md unchanged');
});

// B19c (P1.9): the selection bar's Size popover. Width and height fields write only what was typed (or reset), in one Map.md
// write and one undo step; the notes are not touched.
/** Clicks Size in a fresh bar and returns the popover (null when none opened). */
function openSize(h) {
  const bar = h.bar();
  const button = buttonOf(bar, 'Size ▾');
  if (!button) return { bar, button, pop: null };
  Object.defineProperty(button, 'parentElement', { configurable: true, get() { return this.parent; } });
  button.fire('click');
  return { bar, button, pop: bar.children.find(child => child.cls.includes('vam-batch-size-popover')) ?? null };
}
const inputs = pop => dom.findAll(pop, item => item.tag === 'input');
const popButton = (pop, text) => dom.findAll(pop, item => item.tag === 'button' && item.text === text);
const type = (input, value) => { input.value = value; input.fire('input'); };
const sizes = async (h, titles) => { const map = await h.repo.readMap(MAP); return titles.map(title => { const node = map.nodes.find(n => n.id === h.named(title).id); return [title, node.width, node.height]; }); };

test('B19c: mixed widths show "Mixed" and an unset height "Auto"; one width shows that width', async () => {
  const h = await harness(SPEC);
  await h.view.cardResize.resizeCard(h.named('A').id, { width: 360 });
  h.select(['A', 'B', 'C']);
  const { button, pop } = openSize(h);
  assert.ok(pop, 'the popover opens inside the selection bar'); assert.equal(button.attrs['aria-haspopup'], 'dialog');
  const [width, height] = inputs(pop);
  assert.equal(width.placeholder, 'Mixed'); assert.equal(width.value, '', 'nothing pre-filled');
  assert.equal(height.placeholder, 'Auto'); assert.equal(height.value, '');
  assert.equal(popButton(pop, 'Apply to 3 cards').length, 1); assert.equal(popButton(pop, 'Cancel').length, 1);
  assert.equal(popButton(pop, 'Reset').length, 2, 'each field has its own Reset');
  assert.equal(translate('zh-TW', 'ui.batch_size_mixed'), '未統一'); assert.equal(translate('zh-TW', 'ui.batch_size_auto'), '自動');
  assert.equal(translate('zh-TW', 'ui.batch_size_apply_0', 3), '套用到 3 張');
  h.select(['B', 'C']);
  assert.equal(inputs(openSize(h).pop)[0].placeholder, '280', 'one width: that width');
});

test('B19c: Apply writes only the typed width to every selected card, the heights stay; one undo restores Map.md, redo writes again', async () => {
  const h = await harness(SPEC);
  await h.view.cardResize.resizeCard(h.named('A').id, { height: 200 });
  h.select(['A', 'B', 'C']);
  const before = h.files(), history = h.view.history.past.length;
  const { bar, pop } = openSize(h);
  type(inputs(pop)[0], '400');
  popButton(pop, 'Apply to 3 cards')[0].fire('click');
  assert.equal(bar.children.includes(pop), false, 'Apply closes the popover');
  await h.settled();
  assert.deepEqual(await sizes(h, ['A', 'B', 'C', 'Root', 'A1']), [['A', 400, 200], ['B', 400, undefined], ['C', 400, undefined], ['Root', undefined, undefined], ['A1', undefined, undefined]]);
  const after = h.files();
  for (const [path, text] of before) if (path !== MAP) assert.equal(after.get(path), text, `${path}: notes are not written`);
  assert.equal(h.view.history.past.length, history + 1, 'one history step');
  await h.view.history.undo().undo();
  assert.deepEqual(h.files(), before, 'one undo restores Map.md byte for byte');
  await h.view.history.redo().redo();
  assert.deepEqual(await sizes(h, ['A', 'B', 'C']), [['A', 400, 200], ['B', 400, undefined], ['C', 400, undefined]], 'redo');
});

test('B19c: Reset on height alone puts the heights back to Auto and keeps the widths; nothing typed writes nothing', async () => {
  const h = await harness(SPEC);
  await h.view.cardResize.resizeCard(h.named('A').id, { width: 360, height: 200 });
  h.select(['A', 'B']);
  const held = h.files(), history = h.view.history.past.length;
  let { pop } = openSize(h);
  popButton(pop, 'Apply to 2 cards')[0].fire('click');
  await h.settled();
  assert.deepEqual(h.files(), held, 'Apply with nothing typed writes nothing'); assert.equal(h.view.history.past.length, history);
  ({ pop } = openSize(h));
  const [, height] = inputs(pop);
  popButton(pop, 'Reset')[1].fire('click');
  assert.equal(height.placeholder, 'Auto');
  popButton(pop, 'Apply to 2 cards')[0].fire('click');
  await h.settled();
  assert.deepEqual(await sizes(h, ['A', 'B']), [['A', 360, undefined], ['B', undefined, undefined]]);
  assert.equal(h.view.history.past.length, history + 1);
});

test('B19c: a locked card is resized with the rest', async () => {
  const h = await harness(SPEC);
  await h.repo.writeAiLocked(h.named('B').path, true);
  await h.view.mapWrite.hydrate();
  h.select(['A', 'B']);
  assert.ok(openSize(h).pop);
  await h.view.topicProperties.changeSelectionSize(['A', 'B'].map(title => h.named(title).id), { width: 400 });
  assert.deepEqual(await sizes(h, ['A', 'B']), [['A', 400, undefined], ['B', 400, undefined]]);
  assert.deepEqual(h.notices, []);
});

test('B19c: a merging card in the selection turns Size off with the group reason; neither the click nor the write entry writes', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B', 'C']);
  const ids = ['A', 'B', 'C'].map(title => h.named(title).id);
  const before = h.files(), history = h.view.history.past.length;
  h.view.runAvailability.isMerging = id => id === h.named('C').id;
  const reason = translate('en', 'ui.selection_merging_0', 'C');
  const { button, pop } = openSize(h);
  assert.equal(button.attrs['aria-disabled'], 'true'); assert.equal(button.disabled, false); assert.equal(button.attrs.title, reason);
  assert.equal(pop, null, 'no popover');
  await h.view.topicProperties.changeSelectionSize(ids, { width: 400 });
  assert.deepEqual(h.files(), before, 'Map.md and every note are byte-identical'); assert.equal(h.view.history.past.length, history);
  assert.deepEqual(h.notices, [reason, reason], 'the click and the refused write each say why');
});

test('B19c: an old AIM map has no Size button and its write entry writes nothing; the picture-book locks leave Size on', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'C']);
  const ids = ['A', 'C'].map(title => h.named(title).id);
  const before = h.files();
  h.view.map.aim = { version: 1 };
  assert.equal(openSize(h).button, undefined, 'no Size on an AIM map');
  assert.ok(buttonOf(h.bar(), 'Color ▾'), 'control: Color stays');
  await h.view.topicProperties.changeSelectionSize(ids, { width: 400 });
  assert.deepEqual(h.files(), before);
  delete h.view.map.aim;
  // A size changes neither parent, order nor another card's place: the structure lock (decision #62) leaves it on.
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: true });
  const { button, pop } = openSize(h);
  assert.equal(button.attrs['aria-disabled'], undefined); assert.ok(pop);
  type(inputs(pop)[0], '320');
  popButton(pop, 'Apply to 2 cards')[0].fire('click');
  await h.settled();
  assert.deepEqual(await sizes(h, ['A', 'B', 'C']), [['A', 320, undefined], ['B', undefined, undefined], ['C', 320, undefined]]);
});

// B19c follow-ups: the English reason picks its singular for one card, and no reason on the bar, under it or in its ⋯ menu
// keeps a raw {0}.
test('B19c: one locked card is named, two are counted, in all three languages', async () => {
  const h = await harness(SPEC);
  await h.repo.writeAiLocked(h.named('B').path, true);
  await h.view.mapWrite.hydrate();
  h.select(['A', 'B', 'C']);
  const why = bar => bar.children.find(child => child.cls.includes('vam-selection-why'))?.text;
  assert.match(why(h.bar()), /^△ B is locked, so AI cannot merge this group\..* or unlock it first\.$/);
  await h.repo.writeAiLocked(h.named('C').path, true);
  await h.view.mapWrite.hydrate();
  assert.match(why(h.bar()), /^△ 2 of them are locked \(B, C\), so AI cannot merge this group\..* or unlock them first\.$/);
  for (const language of ['en', 'zh-TW', 'zh-CN']) {
    // The way out it names is the menu row's own name.
    const row = translate(language, 'ui.merge_no_ai');
    for (const text of [translate(language, 'ui.selection_locked_one_0', 'B'), translate(language, 'ui.selection_locked_0_1', 2, 'B, C'), translate(language, 'ui.selection_merging_0', 'B')])
      assert.doesNotMatch(text, /\{\d+\}/, language);
    assert.ok(translate(language, 'ui.selection_locked_one_0', 'B').includes(row) && translate(language, 'ui.selection_locked_0_1', 2, 'B, C').includes(row), language);
  }
});

test('B19c: no disabled reason on the selection bar, under it, or under a greyed row of its ⋯ menu keeps a raw {0}', async () => {
  const h = await harness(SPEC);
  const texts = [];
  const collect = () => {
    const bar = h.bar();
    for (const child of bar.children) {
      if (child.attrs?.title) texts.push(child.attrs.title);
      if (child.cls.includes('vam-selection-why')) texts.push(child.text);
    }
    const reasons = [];
    h.view.uiParts.newMenu = () => { const m = { addItem(build) { const chain = { setTitle() { return chain; }, setIcon() { return chain; }, setWarning() { return chain; }, setDisabled() { return chain; }, onClick() { return chain; } }; chain.dom = { setAttr(name, value) { if (name === 'title') reasons.push(value); }, addClass() {}, createDiv(v) { reasons.push(v.text); return {}; } }; build(chain); return m; }, addSeparator() { return m; }, showAtMouseEvent() {} }; return m; };
    h.view.selectionBar.openSelectionMoreMenu({}, h.view.selection.state.multiSelected.size);
    texts.push(...reasons);
  };
  h.select(['A', 'A1', 'B']);
  collect(); // the ancestor merge reason
  await h.repo.writeAiLocked(h.named('B').path, true);
  await h.view.mapWrite.hydrate();
  collect();
  h.view.runAvailability.isMerging = id => id === h.named('C').id;
  h.select(['A', 'B', 'C']);
  collect();
  h.view.noteLoading.notesLoading = () => true;
  collect();
  h.view.noteLoading.notesLoading = () => false;
  h.select(['Root']);
  collect(); // one topic: Synthesize and Merge need two
  assert.ok(texts.length >= 6, `reasons were collected: ${texts.length}`);
  for (const text of texts) assert.doesNotMatch(text, /\{\d+\}/, text);
  // Every view entry that turns an action's reason into text fills its {0}, {1}… from reasonArgs.
  const view = ['view.ts', 'card-toolbar.ts', 'card-menu.ts', 'selection-bar.ts'].map(name => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', `experiences/visual-map/${name}`), 'utf8')).join('\n');
  const calls = view.match(/\bt\((availability|state)\.reasonKey[^)]*\)/g) ?? [];
  assert.ok(calls.length >= 4, `the reason entries were found: ${calls.length}`);
  for (const call of calls) assert.match(call, /reasonArgs/, call);
});

// B19c (decision #62 extended): under the picture-book structure lock, the actions that add no card and change no parent or
// order stay on and write only their own field. The registry rows (tests/steps-card-actions.cjs TABLE, last column) pin
// add-frame, summary-add(-selected), tidy-branch and note-style as available under bookStructure; these drive the real writes.
const mapNodes = async h => (await h.repo.readMap(MAP)).nodes;
const structure = nodes => JSON.stringify(nodes.map(node => [node.id, node.parentId, node.path]));
const notesOf = files => [...files].filter(([path]) => path !== MAP);

test('B19c structure lock: the selection ⋯ keeps Add frame and Add summary on; a frame writes only Map.md canvasItems', async () => {
  const h = await harness(SPEC);
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: true });
  h.select(['A', 'B']);
  const entries = [];
  h.view.uiParts.newMenu = () => { const m = { addItem(build) { const it = {}; const chain = { setTitle(v) { it.text = v; return chain; }, setIcon() { return chain; }, setWarning() { return chain; }, setDisabled(v) { it.disabled = !!v; return chain; }, onClick() { return chain; } }; build(chain); entries.push(it); return m; }, addSeparator() { return m; }, showAtMouseEvent() {} }; return m; };
  h.view.selectionBar.openSelectionMoreMenu({}, 2);
  for (const text of ['Add frame', 'Add summary bracket']) {
    const entry = entries.find(item => item.text === text);
    assert.ok(entry, `${text} is listed: ${entries.map(item => item.text)}`); assert.equal(entry.disabled, false, text);
  }
  const before = h.files(), nodes = await mapNodes(h);
  const id = await h.view.summaries.addBoundary([h.named('A').id, h.named('B').id], 'Frame');
  assert.ok(id);
  const map = await h.repo.readMap(MAP);
  assert.deepEqual(map.nodes, nodes, 'no card, parent, order or place changes');
  assert.deepEqual([...map.canvasItems.filter(item => item.kind === 'boundary').map(item => item.members.length)], [2]);
  assert.deepEqual(notesOf(h.files()), notesOf(before), 'notes are not written');
});

test('B19c structure lock: a summary bracket is a canvas item, not a card: it writes only canvasItems', async () => {
  const h = await harness(SPEC);
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: true });
  h.select(['A', 'B']);
  const before = h.files(), nodes = await mapNodes(h);
  h.view.summaries.addSummaryOver([h.named('A').id, h.named('B').id]);
  const pending = h.view.summaries.pendingSummary;
  assert.ok(pending, 'the bracket starts (no refusal under the lock)');
  await h.view.summaries.saveSummaryItem(pending.id, 'Both', pending.members);
  const map = await h.repo.readMap(MAP);
  assert.deepEqual(map.nodes, nodes, 'no card is added and no parent, order or place changes');
  assert.deepEqual([...map.canvasItems.filter(item => item.kind === 'summary').map(item => item.text)], ['Both']);
  assert.deepEqual(notesOf(h.files()), notesOf(before), 'notes are not written');
});

test('B19c structure lock: Tidy this branch moves cards only: parents, paths and order stay, notes are not written', async () => {
  const h = await harness(SPEC);
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: true });
  const before = h.files(), nodes = await mapNodes(h);
  const history = h.view.history.past.length;
  h.view.layoutControls.runTidy(h.named('Root').id);
  await h.settled();
  assert.equal(h.view.history.past.length, history + 1, 'Tidy writes at once, in one step, under the lock');
  const after = await mapNodes(h);
  assert.notEqual(JSON.stringify(after), JSON.stringify(nodes), 'some card moved');
  assert.equal(structure(after), structure(nodes), 'parents, paths and order unchanged');
  const strip = list => list.map(({ x: _x, y: _y, ...rest }) => rest);
  assert.deepEqual(strip(after), strip(nodes), 'only x and y may change');
  assert.deepEqual(notesOf(h.files()), notesOf(before), 'notes are not written');
});

// B19c-x: a resize that makes a card taller and so covers the card below pushes it apart in the same Map.md write and the
// same undo step (before: the repaint's height settling wrote a second step, and Undo took two presses).
const layoutApi = support.load('map-layout.ts');
/** Cards drawn as tall as their style height, else as their natural height; the repaint runs the height settling as render does. */
function drawnCards(h, natural = {}, { realHeights = false } = {}) {
  const view = h.view;
  const cardOf = id => {
    const style = { width: '', height: '', padding: '', removeProperty(name) { this[name] = ''; } };
    const node = view.map.nodes.find(n => n.id === id);
    if (node.width) style.width = `${node.width}px`;
    if (node.height) style.height = `${node.height}px`;
    return { style, dataset: { nodeId: id }, get offsetHeight() { return parseFloat(style.height) || natural[id] || 80; }, get offsetWidth() { return parseFloat(style.width) || 280; } };
  };
  view.render = () => { view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => [n.id, cardOf(n.id)])); view.cardFit.settleCardHeights(); };
  if (!realHeights) view.mapLayout.cardHeightOf = id => view.mapCanvas.cardEls.get(id)?.offsetHeight || 80;
  view.render();
  const writes = { n: 0 };
  const begin = view.mapWrite.beginMapTransaction.bind(view.mapWrite);
  view.mapWrite.beginMapTransaction = (...args) => { const tx = begin(...args); const commit = tx.commit.bind(tx); tx.commit = (...c) => { writes.n++; return commit(...c); }; return tx; };
  return writes;
}
const places = async h => Object.fromEntries((await h.repo.readMap(MAP)).nodes.map(n => [h.view.notes.get(n.id)?.title, [n.x, n.y, n.width, n.height]]));
const quiet = async h => { for (let i = 0; i < 6; i++) { await h.settled(); await new Promise(r => setTimeout(r, 0)); } };
const overlapFree = h => assert.equal(layoutApi.cardsOverlapAny(h.view.map.nodes, new Set(h.view.map.nodes.map(n => n.id)), h.view.mapLayout.cardHeightOf), false, 'no two cards overlap');
async function tallerCovers(h, resize) {
  const writes = drawnCards(h);
  const before = h.files(), placed = await places(h), steps = h.view.history.past.length;
  await resize();
  await quiet(h);
  const after = await places(h);
  assert.equal(after.A[3], 400, 'A is 400 high');
  assert.ok(after.B[1] >= 400, `B is pushed below A (y ${after.B[1]})`);
  for (const title of ['Root', 'A', 'A1']) assert.deepEqual(after[title].slice(0, 2), placed[title].slice(0, 2), `${title} keeps its x and y`);
  overlapFree(h);
  assert.equal(writes.n, 1, 'one Map.md write');
  assert.equal(h.view.history.past.length, steps + 1, 'one undo step');
  await h.view.history.undo().undo(); await quiet(h);
  assert.deepEqual(h.files(), before, 'one undo restores the size and every pushed card');
}
test('B19c-x: Size with a height that makes a card cover the one below: one Map.md write, one undo step restores size and places', async () => {
  const h = await harness(SPEC);
  h.select(['A']);
  await tallerCovers(h, async () => {
    const { pop } = openSize(h);
    type(inputs(pop)[1], '400');
    popButton(pop, 'Apply to 1 card')[0].fire('click');
  });
});
test('B19c-x: resizeCard to a height that covers the card below: one Map.md write, one undo step restores size and places', async () => {
  const h = await harness(SPEC);
  await tallerCovers(h, () => h.view.cardResize.resizeCard(h.named('A').id, { height: 400 }));
});
test('B19c-x: a card that grows by itself (a longer summary) and covers another is still pushed apart as its own undo step', async () => {
  const h = await harness(SPEC);
  const natural = {};
  const writes = drawnCards(h, natural);
  const steps = h.view.history.past.length, placed = await places(h);
  natural[h.named('A').id] = 400;
  h.view.notes.get(h.named('A').id).summary = 'A longer summary. '.repeat(20);
  h.view.render(); await quiet(h);
  const after = await places(h);
  assert.ok(after.B[1] >= 400, `B is pushed below A (y ${after.B[1]})`);
  for (const title of ['Root', 'A', 'A1']) assert.deepEqual(after[title].slice(0, 2), placed[title].slice(0, 2), `${title} keeps its x and y`);
  overlapFree(h);
  assert.equal(writes.n, 1); assert.equal(h.view.history.past.length, steps + 1);
});
test('settle: a card that grows while an earlier settle write still waits joins it, so neither card is left covering another', async () => {
  const h = await harness([['Root', null, 1000, 80], ['A', 'Root', 1360, 0], ['B', 'Root', 1360, 300], ['C', 'Root', 1360, 600], ['D', 'Root', 1360, 900]]);
  const natural = {};
  drawnCards(h, natural);
  // Two cover pictures arrive one after the other: A first (covers B), then C (covers D) while A's write is queued.
  natural[h.named('A').id] = 350;
  h.view.render();
  assert.equal(h.view.cardFit.heights.settling, true, 'the first growth queued a write');
  natural[h.named('C').id] = 400;
  h.view.render();
  await quiet(h);
  overlapFree(h);
});
test('settle: a card folded away keeps its last drawn height for the next layout instead of the median guess', async () => {
  const h = await harness(SPEC);
  const a1 = h.named('A1').id;
  drawnCards(h, { [a1]: 260 });
  // A view with the real height lookup (the harness stubs it) and the heights this one has seen.
  const probe = new h.view.constructor({ app: h.view.app }, h.view.plugin);
  probe.map = h.view.map; probe.cardFit.heights = h.view.cardFit.heights;
  Object.assign(probe.mapCanvas ??= {}, { cardEls: new Map(h.view.mapCanvas.cardEls) });
  probe.mapCanvas.cardEls.delete(a1);
  assert.equal(probe.mapLayout.cardHeightOf(a1), 260);
});
test('tidy after fold: the toggled card is laid out at its height in its new state, so a re-unfold is one layout write', async () => {
  const h = await harness(SPEC);
  // The real height lookup (the harness stubs it): a fresh view's, on this one's height ledger.
  const probe = new h.view.constructor({ app: h.view.app }, h.view.plugin);
  h.view.mapLayout.cardHeightOf = id => { probe.map = h.view.map; probe.cardFit.heights = h.view.cardFit.heights;
  Object.assign(probe.mapCanvas ??= {}, { cardEls: h.view.mapCanvas.cardEls, zoomTier: h.view.mapCanvas.zoomTier }); return probe.mapLayout.cardHeightOf(id); };
  h.view.plugin.settings.autoTidyOnFold = true;
  const a = h.named('A').id;
  // A folded card shows a badge: taller folded than open.
  const natural = {};
  Object.defineProperty(natural, a, { enumerable: true, get: () => (h.view.map.nodes.find(n => n.id === a).collapsed ? 104 : 80) });
  drawnCards(h, natural, { realHeights: true });
  const toggle = async () => { h.view.layoutControls.toggleCollapsed(h.view.map.nodes.find(n => n.id === a)); await quiet(h); };
  await toggle(); await toggle(); await toggle();
  let writes = 0;
  const original = h.view.mapWrite.mapChange.bind(h.view.mapWrite);
  h.view.mapWrite.mapChange = (...args) => { writes++; return original(...args); };
  await toggle();
  assert.equal(h.view.map.nodes.find(n => n.id === a).collapsed, false);
  assert.equal(writes, 1, 'both heights are known: the first layout is final');
  overlapFree(h);
});
test('B19c-x: a height handle drag (the card is drawn at its new height before the write) is one Map.md write and one undo step too', async () => {
  const h = await harness(SPEC);
  await tallerCovers(h, () => { h.view.mapCanvas.cardEls.get(h.named('A').id).style.height = '400px'; return h.view.cardResize.resizeCard(h.named('A').id, { height: 400 }); });
});

test('a selection with a card whose note file is gone is still removed: the gone card only leaves the map', async () => {
  const h = await harness(SPEC);
  h.select(['B', 'C']);
  const gone = h.named('B'), kept = h.named('C');
  h.view.app.vault.getAbstractFileByPath(gone.path).parent.children = h.view.app.vault.getAbstractFileByPath(gone.path).parent.children.filter(file => file.path !== gone.path);
  const real = h.view.app.vault.getAbstractFileByPath.bind(h.view.app.vault);
  h.view.app.vault.getAbstractFileByPath = path => (path === gone.path ? null : real(path));
  await h.view.topicRemoval.removeSelected();
  const ids = (await h.repo.readMap(MAP)).nodes.map(node => node.id);
  assert.equal(ids.includes(gone.id), false); assert.equal(ids.includes(kept.id), false);
  assert.equal(h.view.history.past.length, 1);
  assert.ok([...h.files().keys()].some(path => path.includes('/Unassigned/') && path.endsWith('C.md')), 'the note that is there is parked');
});
