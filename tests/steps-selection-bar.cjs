// Canvas controls cleanup P3: the selection bar order, dividers, plain Merge with its reason shown above the bar, Esc as Done, and the
// slimmed ⋯ menu. A real view over a fake vault (as tests/steps-batch-selection.cjs); no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const MAP = 'Agent Workspace/Topics/map-b/Map.md';
const { translate } = support.load('i18n.ts');
const en = key => translate('en', key);

async function harness(spec) {
  const { repo, app, contents } = support.fixture('en', { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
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
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, createSvg: dom.createSvg });
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => Promise.resolve().then(work)
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.contentEl.ownerDocument = { querySelector: () => null };
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {}; view.mapCamera.fit = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  view.mapLayout.cardHeightOf = () => 80;
  const named = title => view.map.nodes.find(n => view.notes.get(n.id)?.title === title);
  const select = titles => { if (!view.selection.state.multiSelectMode) view.selection.toggleMultiSelect(); view.selection.replaceMulti(titles.map(title => named(title).id)); };
  const bar = () => view.selectionBar.renderSelectionBar(dom.element('div'));
  return { view, select, bar, notices, named };
}
const SPEC = [['Root', null, 1000, 80], ['A', 'Root', 1360, 0], ['A1', 'A', 1720, 0], ['B', 'Root', 1360, 300], ['C', 'Root', 1360, 600]];
const kinds = bar => bar.children.map(child => (child.classes.includes('vam-selection-sep') ? '|' : child.tag === 'button' ? child.text : `(${child.text})`));
const buttonOf = (bar, text) => bar.children.find(child => child.tag === 'button' && child.text === text);
const menuRows = view => {
  const rows = [];
  const menu = { rows, addItem(build) { const row = {}; const chain = { setTitle(v) { row.title = v; return chain; }, setIcon() { return chain; }, setDisabled(v) { row.disabled = !!v; return chain; }, setWarning(v) { row.warning = v; return chain; }, onClick() { return chain; } }; rows.push(row); build(chain); return menu; }, addSeparator() { rows.push({ sep: true }); return menu; }, showAtMouseEvent() {} };
  view.uiParts.newMenu = () => menu;
  return rows;
};

test('P3: the bar order and dividers: count | Merge, Research | Color, Size, Move to | ⋯, Done', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B', 'C']);
  assert.deepEqual(kinds(h.bar()), ['(3 selected)', 'Merge', 'Research', 'Check against the web', '|', 'Color ▾', 'Size ▾', 'Move to…', '|', '⋯', 'Done']);
});

test('P3: Merge is a plain label, with no count in its name; Done shows the Esc key', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B', 'C']);
  const bar = h.bar();
  const merge = buttonOf(bar, 'Merge');
  assert.equal(merge.attrs['aria-label'], undefined, 'no "Merge 3 topics"');
  assert.ok(merge.classes.includes('mod-cta'), 'Merge is the primary button for two or more');
  const done = buttonOf(bar, 'Done');
  assert.ok(done.children.some(child => child.classes.includes('vam-selection-key') && child.text === 'Esc'));
});

test('P3 counterexample: one card selected: Merge is disabled with its reason shown in the bar, and Research is the primary button', async () => {
  const h = await harness(SPEC);
  h.select(['A']);
  const bar = h.bar();
  const merge = buttonOf(bar, 'Merge');
  assert.equal(merge.attrs['aria-disabled'], 'true');
  const why = bar.children.find(child => child.classes.includes('vam-selection-why'));
  assert.equal(why.text, en('ui.merge_needs_two'), 'the reason is on the page, not only in a tooltip');
  assert.ok(buttonOf(bar, 'Research').classes.includes('mod-cta'));
  assert.equal(merge.classes.includes('mod-cta'), false);
  const before = h.view.map.nodes.length;
  merge.click();
  assert.equal(h.notices.at(-1), en('ui.merge_needs_two'));
  assert.equal(h.view.map.nodes.length, before, 'a click on the disabled Merge changes nothing');
});

test('P3 counterexample: topics under different parents: Merge is disabled and the same-parent reason shows', async () => {
  const h = await harness(SPEC);
  h.select(['A1', 'B']);
  const bar = h.bar();
  assert.equal(buttonOf(bar, 'Merge').attrs['aria-disabled'], 'true');
  assert.equal(bar.children.find(child => child.classes.includes('vam-selection-why')).text, en('ui.merge_needs_same_parent'));
});

test('P3: a mergeable selection shows no reason line and Merge is enabled', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B']);
  const bar = h.bar();
  assert.equal(buttonOf(bar, 'Merge').attrs['aria-disabled'], undefined);
  assert.equal(bar.children.some(child => child.classes.includes('vam-selection-why')), false);
});

test('P3: the reason line sits above the bar buttons (CSS order) and the dividers and Esc key are styled', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-selection-bar > \.vam-selection-why \{[^}]*order: -1;/);
  assert.match(css, /\.vam-selection-bar > \.vam-selection-sep \{/);
  assert.match(css, /\.vam-selection-bar \.vam-selection-key \{/);
});

test('P3: Esc in selection mode does what Done does: the mode ends and the selection is empty', async () => {
  const done = await harness(SPEC);
  done.select(['A', 'B']);
  buttonOf(done.bar(), 'Done').click();
  const esc = await harness(SPEC);
  esc.select(['A', 'B']);
  const event = { key: 'Escape', target: { closest: () => null, classList: { contains: () => false } }, defaultPrevented: false, ctrlKey: false, metaKey: false, altKey: false, prevented: 0, preventDefault() { this.prevented++; }, stopPropagation() {} };
  esc.view.onMapKeydown(event);
  const state = view => [view.selection.state.multiSelectMode, [...view.selection.state.multiSelected], view.selection.state.selected];
  assert.deepEqual(state(esc.view), state(done.view));
  assert.deepEqual(state(esc.view), [false, [], null]);
  assert.equal(event.prevented, 1, 'the key is taken');
});

test('P3 counterexample: the selection ⋯ menu has its rows, a separator, then the warning Remove last; no Clear and no Selection help', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B']);
  const rows = menuRows(h.view);
  h.view.selectionBar.openSelectionMoreMenu({}, 2);
  assert.deepEqual(rows.map(row => (row.sep ? '---' : row.title)), ['Synthesize 2 cards into a new card', 'Synthesize into a new card, choose a direction first…', 'Join them as they are, without AI', 'Copy to…', 'Add frame', 'Add summary bracket', 'Lock from AI', '---', 'Delete notes, keep titles and summaries', 'Delete selected']);
  assert.equal(rows.at(-1).warning, true);
  assert.equal(rows.slice(0, -2).some(row => row.warning), false);
  for (const gone of ['Clear', 'Selection help']) assert.equal(rows.some(row => row.title === gone), false, gone);
});

test('P3: clear-selection and selection-help are gone from the action table and its view host', () => {
  const root = path.join(__dirname, '..');
  const actions = fs.readFileSync(path.join(root, 'experiences/visual-map/card-actions.ts'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  for (const word of ['clear-selection', 'selection-help', 'clearSelection', 'selectionHelp']) {
    assert.equal(actions.includes(word), false, `card-actions ${word}`);
    assert.equal(view.includes(`${word}:`), false, `view host ${word}`);
  }
});
