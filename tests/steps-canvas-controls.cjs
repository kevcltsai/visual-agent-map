// Canvas controls cleanup P2: the S and T keys, the Drag | Select switch, the header ⋯ menu groups, the Layout menu and the
// shortcut list. A view built over the prototype with stubbed collaborators; no Obsidian window.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { load, loadSource } = require('./support-replay.cjs');
const NoticeClass = dom.makeNotice([]);
const { VisualAgentMapView } = load(
  'experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {}, Notice: NoticeClass } },
  { activeDocument: { activeElement: null }, window: { setTimeout, clearTimeout, createFragment: dom.createFragment }, CSS: { escape: s => s }, createDiv: o => dom.element('div', o), createEl: (tag, o) => dom.element(tag, o), createFragment: dom.createFragment }
);
const { History } = load('map-history.ts');
const { TopicSelection } = load('experiences/visual-map/topic-selection.ts');
const { MAP_KEYBOARD_SHORTCUTS } = load('ui/modals/keyboard-shortcuts-modal.ts', { obsidian: S.obsidian });
const { translate } = load('i18n.ts');
const en = key => translate('en', key);

const node = (id, parentId = null, extra = {}) => ({ id, parentId, path: `${id}.md`, x: 7, y: 9, collapsed: false, ...extra });
const messy = () => [node('root', null, { x: 80, y: 80 }), node('a', 'root'), node('b', 'root'), node('a1', 'a')];
function harness({ nodes = messy(), aim = false } = {}) {
  NoticeClass.all.length = 0;
  const view = Object.create(VisualAgentMapView.prototype);
  Object.assign(view, {
    map: { id: 'm', title: 'M', version: 1, nodes, viewport: { x: 0, y: 0, zoom: 1 }, ...(aim ? { aim: true } : {}) },
    path: 'a.md', closed: false, presentation: false, history: new History(), selection: new TopicSelection(),
    notes: new Map(), canPresent: () => true,
    plugin: { settings: { ...S.DEFAULT_SETTINGS, autoTidyOnFold: false } }
  });
  view.uiParts.showMenuUnder = () => {};
  view.noteLoading.notesLoading = () => false;
  view.writes = 0; view.queue = []; view.selectionCalls = 0;
  view.mapQueue.enqueue = work => { view.queue.push(work()); };
  view.historyTravel.travel = async () => {};
  view.mapWrite.mapChange = async change => { change(view.map); view.writes++; view.history.push({ label: 'tidy', undo: async () => {}, redo: async () => {} }); };
  view.settled = () => Promise.all(view.queue);
  view.selectionState.applySelectionChange = () => { view.selectionCalls++; };
  view.uiParts.menuHint = (item, text) => { item.row.hint = text; };
  return view;
}
/** A menu stand-in that records its rows in order: items (title, icon, hint, flags), separators and group labels. */
function menuOf(view) {
  const rows = [];
  const menu = {
    rows,
    addItem(build) {
      const row = { kind: 'item' };
      const chain = {
        setTitle(v) { row.title = v; return chain; }, setIcon(v) { row.icon = v; return chain; }, onClick(fn) { row.run = fn; return chain; },
        setDisabled(v) { row.disabled = v; return chain; }, setChecked(v) { row.checked = v; return chain; }, setWarning(v) { row.warning = v; return chain; },
        setIsLabel(v) { row.label = v; return chain; }
      };
      chain.row = row;
      rows.push(row);
      build(chain);
      return menu;
    },
    addSeparator() { rows.push({ kind: 'sep' }); return menu; }
  };
  view.uiParts.newMenu = () => menu;
  return menu;
}
const rowsText = rows => rows.map(r => (r.kind === 'sep' ? '---' : r.label ? `[${r.title}]` : r.title));
const key = (k, extra = {}, target = { closest: () => null }) => {
  const event = { key: k, target, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, repeat: false, defaultPrevented: false, prevented: 0, preventDefault() { this.prevented++; }, stopPropagation() {}, ...extra };
  return event;
};
const closestFor = token => ({ closest: selector => (selector.includes(token) ? {} : null) });

test('P2: S toggles multi-select mode and T tidies the whole map; both take the key (preventDefault)', async () => {
  const view = harness();
  const s = key('s');
  view.onMapKeydown(s);
  assert.equal(view.selection.state.multiSelectMode, true);
  assert.equal(s.prevented, 1);
  view.onMapKeydown(key('S'));
  assert.equal(view.selection.state.multiSelectMode, false, 'a second S (even capital) switches it off');
  const t = key('T');
  view.onMapKeydown(t);
  await view.settled();
  assert.equal(t.prevented, 1);
  assert.equal(view.writes, 1);
});

const GUARDS = {
  'Ctrl held': [{ ctrlKey: true }],
  'Meta held': [{ metaKey: true }],
  'Alt held': [{ altKey: true }],
  'IME composing': [{ isComposing: true }],
  'an input': [{}, closestFor('input')],
  'a textarea': [{}, closestFor('textarea')],
  'a contenteditable': [{}, closestFor('contenteditable')],
  'the map chat': [{}, closestFor('.vam-map-chat')]
};
for (const [name, [extra, target]] of Object.entries(GUARDS)) {
  for (const k of ['s', 't']) {
    test(`P2 guard: ${k.toUpperCase()} with ${name}: no mode or map change, no preventDefault`, async () => {
      const view = harness();
      const event = key(k, extra, target);
      view.onMapKeydown(event);
      assert.equal(view.selectTools.onMapLetterKey(key(k, extra, target)), false, 'the letter handler itself refuses');
      await view.settled();
      assert.equal(view.selection.state.multiSelectMode, false);
      assert.equal(view.writes, 0);
      assert.equal(event.prevented, 0);
      assert.equal(NoticeClass.all.length, 0);
    });
  }
}
for (const k of ['s', 't']) {
  test(`P2 guard: ${k.toUpperCase()} in presentation mode does nothing and is not taken`, async () => {
    const view = harness();
    view.presentationSession.presentation = true;
    const event = key(k);
    view.onMapKeydown(event);
    await view.settled();
    assert.equal(view.selection.state.multiSelectMode, false);
    assert.equal(view.writes, 0);
    assert.equal(event.prevented, 0);
  });
}

test('P2: T pressed twice through the key path: the second says nothing to move and history grows by 1 step only', async () => {
  const view = harness();
  view.onMapKeydown(key('t'));
  await view.settled();
  const second = key('t');
  view.onMapKeydown(second);
  await view.settled();
  assert.equal(view.writes, 1);
  assert.equal(view.history.past.length, 1);
  assert.equal(String(NoticeClass.all.at(-1).message), en('ui.tidy_nothing_to_move'));
  assert.equal(second.prevented, 1, 'the second T is still taken');
});

test('P2: an empty map: S does nothing and is not taken', () => {
  const view = harness({ nodes: [] });
  const event = key('s');
  view.onMapKeydown(event);
  assert.equal(view.selection.state.multiSelectMode, false);
  assert.equal(view.selectionCalls, 0);
  assert.equal(event.prevented, 0);
});

test('P2: an empty map draws no Drag | Select switch (the render only calls it when the map has cards)', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(source, /if \(this\.map\.nodes\.length\) this\.selectTools\.renderSelectToggle\(zoom\);\s*this\.layoutControls\.renderLayoutButton\(zoom, /);
});

test('P2: the Drag | Select switch: aria-pressed follows the mode, the Select segment shows S, pressing the off segment switches, the on one does nothing', () => {
  const view = harness();
  const draw = () => { const zoom = dom.element('div'); view.selectTools.renderSelectToggle(zoom); return zoom.querySelector('.vam-select-toggle'); };
  let group = draw();
  assert.equal(group.attrs.role, 'group');
  let [drag, select] = group.children;
  assert.deepEqual([drag.attrs['aria-pressed'], select.attrs['aria-pressed']], ['true', 'false']);
  assert.equal(select.children.find(c => c.classes.includes('vam-select-toggle-key')).text, 'S');
  assert.equal(drag.children.some(c => c.classes.includes('vam-select-toggle-key')), false, 'only Select shows a key');
  drag.click();
  assert.equal(view.selection.state.multiSelectMode, false, 'pressing the segment that is already on changes nothing');
  select.click();
  assert.equal(view.selection.state.multiSelectMode, true);
  group = draw();
  [drag, select] = group.children;
  assert.deepEqual([drag.attrs['aria-pressed'], select.attrs['aria-pressed']], ['false', 'true']);
  drag.click();
  assert.equal(view.selection.state.multiSelectMode, false);
});

test('P2: the Layout button opens the Layout menu and names Tidy map T in its tooltip', () => {
  const view = harness();
  let opened = 0;
  view.layoutControls.openLayoutMenu = () => { opened++; };
  const zoom = dom.element('div');
  view.layoutControls.renderLayoutButton(zoom);
  const button = zoom.querySelector('.vam-layout-button');
  assert.equal(button.text, en('ui.layout'));
  assert.match(button.attrs.title, /T/);
  button.click();
  assert.equal(opened, 1);
});

test('P2: the header ⋯ menu has no Layout, no Select several and no report entry; three groups with separators', () => {
  const view = harness();
  view.plugin.feedback = { available: true, report() {} };
  view.researchAllRuns = { isRunning: () => false };
  view.runAvailability.researchAllKey = () => 'research-all:map';
  const menu = menuOf(view);
  view.openMapActions();
  const text = rowsText(menu.rows);
  assert.ok(!text.includes(en('ui.layout')), text.join('|'));
  assert.ok(!text.includes(en('ui.select_topics')), text.join('|'));
  assert.deepEqual(text, [
    en('ui.presentation_start'), en('ui.open_topic_outline'), en('ui.focus_mode'), '---',
    en('ui.analysis_build_title'), '---',
    en('ui.organize'), en('ui.repair_missing_mind_map'), en('ui.keyboard_shortcuts')
  ], '「回報問題」 stands on the map, beside 說明 (steps-map-legend.cjs)');
  assert.equal(menu.rows.filter(r => r.label).length, 0, 'no setIsLabel rows: a label is bigger than the items and takes keyboard focus');
});

// Owner 2026-12-03: 全部研究 moved from ⋯ to the toolbar, right after 全部執行.
function researchAllView({ running = false } = {}) {
  const view = harness();
  const state = { running, started: [], stopped: 0, shown: [], windows: 0 };
  view.researchAllRuns = { isRunning: () => state.running };
  view.runAvailability.researchAllKey = () => 'research-all:a.md';
  view.cardRuns = { holds: () => false, treeProofRunning: () => false };
  view.researchAll.startResearchAll = async (...args) => { state.started.push(args.filter(a => a !== undefined && a !== false).length); };
  view.researchAll.stopResearchAll = () => { state.stopped++; };
  view.uiParts.openMapModal = () => { state.windows++; };
  view.uiParts.showMenuUnder = (menu, event) => { state.shown.push({ menu, event }); };
  const menu = menuOf(view);
  const header = dom.element('div');
  view.researchBar.renderResearchAllButton(header);
  const button = dom.find(header, i => i.tag === 'button' && (i.cls ?? '').includes('vam-research-all'));
  return { view, state, menu, header, button };
}
test('toolbar Research all: one press opens the choice of cards, and nothing runs before it (owner 2026-12-23); the label, icon and narrow-hide class', () => {
  const { state, menu, button } = researchAllView();
  assert.ok(dom.hasCls(button, 'vam-header-wide'), 'a narrow header hides it');
  assert.equal(button.attrs['aria-label'], en('ui.research_all')); assert.ok(button.children.some(c => c.text === en('ui.research_all') && (c.cls ?? '').includes('vam-research-all-label')), 'the visible label');
  assert.equal(button.attrs.title, en('ui.research_all'), 'the name is the tooltip too');
  const styles = require('fs').readFileSync(require('path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.doesNotMatch(styles, /\.vam-research-all-label[^{}]*\{[^}]*display: none/, 'its word never hides: a flask alone says nothing');
  assert.match(styles, /@container \(max-width: 900px\) \{ \.vam-new-map-label, \.vam-toolbar \.vam-research-progress:not\(\.has-run\), \.vam-toolbar \.vam-research-progress-track \{ display: none/, 'the secondary things go first; the count, Stop, ✕ and what to look at stay');
  assert.ok(dom.find(button, i => i.iconName === 'flask-conical'), 'the flask icon');
  assert.ok(!dom.hasCls(button, 'is-running'));
  button.click();
  assert.equal(state.windows, 1, 'the window opens'); assert.deepEqual(state.started, [], 'nothing runs yet'); assert.equal(menu.rows.length, 0, 'no menu'); assert.equal(state.shown.length, 0);
});
test('toolbar Research all: a press never opens a web / existing-data menu (D-2026-12-02), even when the map has sources', () => {
  const { state, menu, button } = researchAllView();
  button.fire('click', { currentTarget: button });
  assert.equal(state.windows, 1); assert.equal(state.shown.length, 0, 'no menu is shown'); assert.equal(menu.rows.length, 0);
  assert.equal(en('ui.research_all_local'), 'ui.research_all_local', 'the existing-data key is gone'); assert.equal(en('ui.research_all_web'), 'ui.research_all_web', 'the web key is gone');
});
test('toolbar Research all: while it runs the button reads "Stop research all" with a square and a press stops it; the state is read again on the press', () => {
  const run = researchAllView({ running: true });
  assert.equal(run.button.attrs['aria-label'], en('ui.research_all_stop')); assert.ok(dom.hasCls(run.button, 'is-running'));
  assert.ok(dom.find(run.button, i => i.iconName === 'square'));
  run.button.click(); assert.equal(run.state.stopped, 1); assert.deepEqual(run.state.started, []);
  const stale = researchAllView(); stale.state.running = true; stale.button.click();
  assert.equal(stale.state.stopped, 1, 'drawn idle, running by the press: the press stops'); assert.deepEqual(stale.state.started, []);
  const ended = researchAllView({ running: true }); ended.state.running = false; ended.button.click();
  assert.equal(ended.state.stopped, 0, 'drawn running, ended by the press: the window opens'); assert.equal(ended.state.windows, 1);
});
test('narrow header ⋯: the one Research all entry comes straight after Run all (no second menu); stop while running', () => {
  const narrow = opts => {
    const { view, state, header } = researchAllView(opts);
    view.mapFind.openMapSearch = () => {}; view.startBookPipelineFromUi = () => {}; view.mapExport.openExportMenu = () => {};
    const list = [...view.headerLayout.narrowHeaderItems(header, {})];
    return { view, state, titles: list.map(i => i.title), item: key => list.find(i => i.title === en(key)) };
  };
  const idle = narrow();
  // No research switch: 研究設定… (the settings page) closes the research entries, as in the arrow menu.
  assert.ok(!idle.titles.includes(en('ui.settings_web_research_name')));
  const expected = ['ui.command_map_search', 'ui.redo', 'ui.book_button', 'ui.export_or_share_map', 'ui.research_all', 'ui.research_all_again', 'ui.tree_proof_all', 'ui.research_settings_open'].map(key => en(key));
  assert.deepEqual(idle.titles.filter(title => expected.includes(title)), expected);
  const running = narrow({ running: true }).titles;
  assert.equal(running[running.indexOf(en('ui.research_all_stop')) + 1], en('ui.research_settings_open'), 'while it runs, as in the arrow menu: no level, 全部重新研究 or 全部校對');
  idle.item('ui.research_all').action(); assert.equal(idle.state.windows, 1);
  const stop = narrow({ running: true }); stop.item('ui.research_all_stop').action(); assert.equal(stop.state.stopped, 1);
  const bare = harness(); bare.researchAllRuns = { isRunning: () => false }; bare.runAvailability.researchAllKey = () => 'k';
  assert.ok(!bare.headerLayout.narrowHeaderItems(dom.element('div'), {}).some(i => i.title === en('ui.research_all')), 'no button in the header (no map): no entry');
});
test('P2: Layout menu: Tidy map first with the T hint, the tidy-after-fold switch, then a separator, Direction, Spacing, Expand / collapse', () => {
  const view = harness();
  const menu = menuOf(view);
  view.layoutControls.fillLayoutMenu(menu);
  const [first, second, third] = menu.rows;
  assert.equal(first.title, en('ui.tidy_map'));
  assert.equal(first.hint, 'T');
  assert.equal(second.title, en('ui.tidy_on_fold'));
  assert.equal(second.checked, false);
  assert.equal(third.kind, 'sep');
  const titles = rowsText(menu.rows);
  assert.ok(titles.includes(en('ui.layout_direction')));
  assert.ok(titles.indexOf(en('ui.layout_direction')) < titles.indexOf(en('ui.layout_spacing')));
  assert.ok(titles.indexOf(en('ui.layout_spacing')) < titles.indexOf(en('ui.layout_levels')));
  first.run();
  assert.equal(view.queue.length, 1, 'the row tidies the map');
});

test('P2: an AIM map has no Direction in the Layout menu (Tidy map, Spacing-less, Expand / collapse stay)', () => {
  const view = harness({ aim: true });
  const menu = menuOf(view);
  view.layoutControls.fillLayoutMenu(menu);
  const titles = rowsText(menu.rows);
  assert.equal(titles[0], en('ui.tidy_map'));
  assert.ok(!titles.includes(en('ui.layout_direction')), titles.join('|'));
  assert.ok(titles.includes(en('ui.layout_levels')));
});

test('P2: MAP_KEYBOARD_SHORTCUTS lists S, T, Shift+Drag, Alt+Drag, Space+Drag with translated actions in all languages', () => {
  const want = { S: 'ui.shortcut_select_mode', T: 'ui.shortcut_tidy_map', 'Shift+Drag': 'ui.shortcut_marquee', 'Alt+Drag': 'ui.shortcut_marquee_remove', 'Space+Drag': 'ui.shortcut_pan_space' };
  for (const [keys, action] of Object.entries(want)) {
    const entry = MAP_KEYBOARD_SHORTCUTS.find(item => item.keys.includes(keys));
    assert.ok(entry, keys);
    assert.equal(entry.action, action);
    for (const lang of ['en', 'zh-TW', 'zh-CN']) assert.notEqual(translate(lang, action), action, `${lang} ${action}`);
  }
});

test('P2 guard: S and T while notes are loading are not taken (no preventDefault, no change)', async () => {
  for (const k of ['s', 't']) {
    const view = harness();
    view.noteLoading.notesLoading = () => true;
    const event = key(k);
    view.onMapKeydown(event);
    assert.equal(view.selectTools.onMapLetterKey(key(k)), false);
    await view.settled();
    assert.equal(event.prevented, 0, k);
    assert.equal(view.selection.state.multiSelectMode, false);
    assert.equal(view.writes, 0);
  }
});

test('P2: the "Drag" in Shift+Drag, Alt+Drag and Space+Drag follows the interface language', () => {
  const want = { en: 'Drag', 'zh-TW': '拖曳', 'zh-CN': '拖动' };
  // One bundle, so the modal and the language setter share the same i18n module state.
  const { shortcutLabel, setUiLanguage } = loadSource("export { shortcutLabel } from './ui/modals/keyboard-shortcuts-modal'; export { setUiLanguage } from './i18n';", { obsidian: S.obsidian });
  try {
    for (const [lang, word] of Object.entries(want)) {
      setUiLanguage(lang);
      for (const keys of ['Shift+Drag', 'Alt+Drag', 'Space+Drag']) {
        const label = shortcutLabel(keys, false);
        assert.ok(label.endsWith(`+${word}`), `${lang} ${keys} -> ${label}`);
      }
    }
  } finally {
    setUiLanguage('en');
  }
});

test('P3: a narrow pane lifts the zoom cluster and hints above a wrapping selection bar; wide panes keep the one-row lift', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  const narrow = css.slice(css.indexOf('@container (max-width: 480px) {\n  .vam-selection-bar'));
  assert.ok(css.includes('@container (max-width: 480px) {\n  .vam-selection-bar'), 'the narrow block exists');
  assert.match(narrow, /\.vam-selection-bar \{ flex-wrap: wrap; \}/);
  assert.match(narrow, /has-selection-bar \.vam-zoom-controls[^{]*\{ margin-bottom: 132px; \}/);
  assert.match(narrow, /has-selection-why \.vam-zoom-controls[^{]*\{ margin-bottom: 156px; \}/);
  assert.match(css, /\.vam-canvas\.has-selection-bar \.vam-zoom-controls, \.vam-canvas\.has-selection-bar \.vam-canvas-hint, \.vam-canvas\.has-selection-bar \.vam-map-legend \{ margin-bottom: 44px; \}/, 'wide panes keep 44px');
});
