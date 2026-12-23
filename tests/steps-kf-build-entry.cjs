// KF-T9a: Build Analysis Tree entry (KF01 scope label, KF20 pre-commit abort, KF23 labels and keyboard). The modal runs on the DOM
// stand-in; the view's host runs on a plain object that has only what it reads. Nothing is ever written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, obsidian, root } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const Modal = dom.makeModal();
const modalMod = load('experiences/visual-map/analysis-draft-modal.ts', { obsidian: { ...obsidian, Modal } });
const { AnalysisDraftModal, frameworkLines } = modalMod;
const { t } = load('i18n.ts');

const CHOICES = [{ id: 'r', title: 'Root', depth: 0 }, { id: 'a', title: 'Alpha', depth: 1 }];
const RESULT = { draft: { nodes: [{ draftId: 'x', parentDraftId: null, title: 'T' }] }, validation: { ok: true, issues: [], warnings: [] } };
function open(over = {}) {
  const calls = { generate: [], described: [] };
  const host = {
    choices: () => CHOICES, initialRootId: 'r',
    describe: id => { calls.described.push(id); const c = CHOICES.find(x => x.id === id); return c ? { title: c.title, nodes: id === 'r' ? 5 : 2 } : null; },
    generate: async (input, signal) => { calls.generate.push({ input, signal }); return RESULT; },
    ...over
  };
  const modal = new AnalysisDraftModal({}, host);
  modal.open();
  return { modal, host, calls, el: modal.contentEl, bar: modal.modalEl };
}
const goalBox = m => dom.byLabel(m.modal.contentEl, t('ui.analysis_build_goal_label'));
const fwBox = m => dom.byLabel(m.modal.contentEl, t('ui.analysis_build_framework_label'));
const btn = (m, key) => dom.button(m.modal.modalEl, t(key));
const statusText = m => dom.find(m.modal.modalEl, i => i.hasClass('vam-next-status')).text;
const settle = () => dom.tick();
const flushTimers = () => new Promise(resolve => setTimeout(resolve, 5));

test('KF01: the scope label names the root title and its node count; Change scope shows the picker', () => {
  const m = open();
  assert.match(dom.texts(m.el).join('|'), /Alpha|Root · 5|Scope: Root · 5 topics/);
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_build_scope_0_1', 'Root', 5)), true);
  const picker = dom.byLabel(m.el, t('ui.analysis_build_scope_select'));
  assert.equal(picker.hidden, true);
  btn(m, 'ui.analysis_build_change_scope').click();
  assert.equal(picker.hidden, false);
  picker.value = 'a'; picker.change();
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_build_scope_0_1', 'Alpha', 2)), true);
});

test('no default scope: the picker is open, the label says not chosen and Generate refuses with a plain reason', async () => {
  const m = open({ initialRootId: null });
  const picker = dom.byLabel(m.el, t('ui.analysis_build_scope_select'));
  assert.equal(picker.hidden, false);
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_build_scope_none')), true);
  goalBox(m).value = 'goal';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(statusText(m), t('ui.analysis_build_choose_scope'));
  assert.equal(m.calls.generate.length, 0);
});

test('empty goal: plain message, focus returns to the goal, no AI call', async () => {
  const m = open();
  goalBox(m).value = '   ';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(statusText(m), t('error.analysis_draft_empty_goal'));
  assert.equal(dom.focusedNow(), goalBox(m));
  assert.equal(m.calls.generate.length, 0);
});

test('Generate passes the trimmed goal and framework lines (blanks dropped); success reports a draft and writes nothing', async () => {
  const m = open();
  goalBox(m).value = '  Why churn?  ';
  fwBox(m).value = 'Cause\n\n  Cost \r\nFix\n';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(m.calls.generate[0].input)), { rootId: 'r', goal: 'Why churn?', framework: ['Cause', 'Cost', 'Fix'] });
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_build_ready_one')), true);
  assert.equal(btn(m, 'ui.analysis_build_generate').hidden, false);
  assert.deepEqual(JSON.parse(JSON.stringify(frameworkLines(' a \n\n b'))), ['a', 'b']);
});

test('generating state: inputs read-only, Stop replaces Generate and holds the focus; Stop aborts and says stopped', async () => {
  await flushTimers(); // the previous test's window still has its B6 focus timer pending; let it fire before this window takes the focus
  let release;
  const m = open({ generate: (input, signal) => new Promise((resolve, reject) => { release = resolve; signal.addEventListener('abort', () => reject(new Error('x'))); }) });
  goalBox(m).value = 'g';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(goalBox(m).disabled, true); assert.equal(fwBox(m).disabled, true);
  assert.equal(btn(m, 'ui.analysis_build_generate').hidden, true);
  assert.equal(btn(m, 'ui.analysis_build_stop').hidden, false);
  assert.equal(dom.focusedNow(), btn(m, 'ui.analysis_build_stop'));
  assert.equal(statusText(m), t('ui.analysis_build_generating'));
  btn(m, 'ui.analysis_build_stop').click(); await settle();
  assert.equal(statusText(m), t('error.analysis_draft_stopped'));
  assert.equal(goalBox(m).disabled, false);
  assert.equal(btn(m, 'ui.analysis_build_generate').hidden, false);
  release?.(RESULT);
});

test('KF20 pre-commit: Cancel mid-run aborts the signal and closes; a late reply is dropped (no draft, no callback)', async () => {
  let release, signalSeen, drafted = 0;
  const m = open({ generate: (input, signal) => new Promise(resolve => { release = resolve; signalSeen = signal; }), onDraft: () => { drafted++; } });
  goalBox(m).value = 'g';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  btn(m, 'ui.cancel').click();
  assert.equal(signalSeen.aborted, true);
  assert.equal(m.modal.closeCount, 1);
  release(RESULT); await settle();
  assert.equal(drafted, 0); assert.equal(m.modal.draft, null);
});

test('Stop then a late reply: the stopped run does not show a draft', async () => {
  let release, drafted = 0;
  const m = open({ generate: () => new Promise(resolve => { release = resolve; }), onDraft: () => { drafted++; } });
  goalBox(m).value = 'g';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  btn(m, 'ui.analysis_build_stop').click();
  release(RESULT); await settle();
  assert.equal(drafted, 0); assert.equal(m.modal.draft, null);
  assert.equal(statusText(m), t('error.analysis_draft_stopped'));
});

test('failure: the host error message is shown as is, the inputs are enabled again with the goal kept', async () => {
  const m = open({ generate: async () => { throw new Error('Plain words.'); } });
  goalBox(m).value = 'keep me';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(statusText(m), 'Plain words.');
  assert.equal(goalBox(m).value, 'keep me'); assert.equal(goalBox(m).disabled, false);
});

test('usage declined (host resolves null): says it did not start, no draft', async () => {
  const m = open({ generate: async () => null });
  goalBox(m).value = 'g';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(statusText(m), t('ui.analysis_build_not_started'));
  assert.equal(m.modal.draft, null);
});

test('double press of Generate starts one run', async () => {
  let started = 0;
  const m = open({ generate: () => { started++; return new Promise(() => {}); } });
  goalBox(m).value = 'g';
  const generate = btn(m, 'ui.analysis_build_generate');
  generate.click(); generate.click(); await settle();
  assert.equal(started, 1);
});

test('KF23: keyboard order is goal, then More options (mode choice, scope, change scope, picker, framework), Cancel, Stop, Generate; every field has an aria-label', () => {
  const m = open();
  const order = dom.findAll(m.modal.modalEl, i => ['button', 'select', 'textarea'].includes(i.tag)).map(i => i.attrs['aria-label'] ?? i.text);
  assert.deepEqual(order, [
    t('ui.analysis_build_goal_label'), t('ui.analysis_build_mode_material'), t('ui.analysis_build_mode_goal'), t('ui.analysis_build_change_scope'), t('ui.analysis_build_scope_select'),
    t('ui.analysis_build_framework_label'), t('ui.cancel'), t('ui.analysis_build_stop'), t('ui.analysis_build_generate')
  ]);
  assert.equal(dom.focusedNow(), goalBox(m), 'opens on the goal');
  const status = dom.find(m.modal.modalEl, i => i.hasClass('vam-next-status'));
  assert.equal(status.attrs['aria-live'], 'polite');
});

test('the window opens with one field; the More options line says what is used and opens by itself only when a choice is missing', async () => {
  const more = m => dom.find(m.modal.contentEl, i => i.hasClass('vam-more-options'));
  const m = open();
  assert.ok(!more(m).open, 'folded');
  assert.match(dom.find(m.modal.contentEl, i => i.hasClass('vam-more-options-now')).textContent, /\S/);
  assert.ok(more(open({ initialRootId: null })).open, 'no card to start from: the choice is shown');
});

const modeBtn = (m, key) => dom.button(m.modal.contentEl, t(key));
const scopeRowOf = m => dom.find(m.modal.contentEl, i => i.hasClass('vam-analysis-scope'));

test('A2 mode choice: material is the default and shows the Material row; goal-only hides it and sends rootId null without a scope check', async () => {
  const m = open({ initialRootId: null });
  const material = modeBtn(m, 'ui.analysis_build_mode_material'), goal = modeBtn(m, 'ui.analysis_build_mode_goal');
  assert.equal(material.attrs['aria-checked'], 'true'); assert.equal(goal.attrs['aria-checked'], 'false');
  assert.equal(scopeRowOf(m).hidden, false);
  goal.click();
  assert.equal(goal.attrs['aria-checked'], 'true'); assert.equal(material.attrs['aria-checked'], 'false');
  assert.equal(scopeRowOf(m).hidden, true);
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_build_goal_intro')), true);
  goalBox(m).value = 'Should we add a membership?';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(m.calls.generate[0].input)), { rootId: null, goal: 'Should we add a membership?', framework: [] });
  assert.equal(statusText(m) === t('ui.analysis_build_choose_scope'), false);
  material.click();
  assert.equal(scopeRowOf(m).hidden, false);
});

test('A2 empty map: only the goal-only mode is available and it generates', async () => {
  const m = open({ choices: () => [], initialRootId: null });
  assert.equal(modeBtn(m, 'ui.analysis_build_mode_material').disabled, true);
  assert.equal(modeBtn(m, 'ui.analysis_build_mode_goal').attrs['aria-checked'], 'true');
  assert.equal(scopeRowOf(m).hidden, true);
  goalBox(m).value = 'g';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(m.calls.generate[0].input.rootId, null);
});

test('mode choice is locked while a run is going', async () => {
  const m = open({ generate: () => new Promise(() => {}) });
  goalBox(m).value = 'g';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(modeBtn(m, 'ui.analysis_build_mode_goal').disabled, true);
  assert.equal(modeBtn(m, 'ui.analysis_build_mode_material').disabled, true);
});

test('KF23: the labels exist in all three locales and differ from each other', () => {
  const keys = ['ui.command_build_analysis_tree', 'ui.analysis_build_title', 'ui.analysis_build_goal_label', 'ui.analysis_build_generate', 'ui.analysis_build_stop', 'ui.analysis_build_change_scope'];
  const read = f => fs.readFileSync(path.join(root, 'i18n', f), 'utf8');
  for (const file of ['en.ts', 'zh-TW.ts', 'zh-CN.ts']) for (const key of keys) assert.match(read(file), new RegExp(`"${key}": "[^"]+"`), `${file} ${key}`);
  assert.match(read('zh-TW.ts'), /"ui.analysis_build_title": "建立問題樹"/);
  assert.match(read('zh-CN.ts'), /"ui.analysis_build_title": "新建问题树"/);
});

// ---- the entry points and the view's host --------------------------------------------------------------------------------
test('entry: a command and the map ⋯ menu both open the window (first level)', () => {
  const view = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.match(view, /fillMapActions\(menu, extra, \{[^}]*analysis: \(\) => this\.openAnalysisBuild\(\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/map-actions-menu.ts'), 'utf8'), /add\(t\("ui\.analysis_build_title"\), "network", run\.analysis\)/);
  assert.match(main, /addLocalizedCommand\("build-analysis-tree", "ui\.command_build_analysis_tree"/);
  assert.match(main, /analysisDraft = new AnalysisDraftService\(providerAnalysisDraftRunner\(this\.aiCalls\)\)/);
});

// The view host: scope resolution, usage consent, abort wiring, error words. The view is a plain object with what the host reads.
const notices = [];
class Notice { constructor(message) { notices.push(message); } }
const MODULES = load('main.ts', { obsidian: { ...obsidian, Notice, Modal } }, { createFragment: dom.createFragment });
const { VisualAgentMapView } = MODULES;
const MAP = { id: 'm1', nodes: [
  { id: 'r', path: 'r.md', parentId: null }, { id: 'a', path: 'a.md', parentId: 'r' }, { id: 'b', path: 'b.md', parentId: 'a' }, { id: 'c', path: 'c.md', parentId: 'r' }, { id: 'r2', path: 'r2.md', parentId: null }
] };
function fakeView(over = {}) {
  const calls = { read: [], draft: [], confirmed: 0 };
  const notes = new Map([['r', { title: 'Root' }], ['a', { title: 'Alpha' }], ['b', { title: 'Beta' }], ['c', { title: 'Gamma' }], ['r2', { title: 'Second root' }]]);
  const view = {
    closed: false, path: 'M.vam', map: MAP, notes, selection: { state: { selected: null } },
    mapQueue: new (load('experiences/visual-map/map-queue.ts', { obsidian }).MapQueue)({ session: () => view, closed: () => view.closed }),
    cardContext: { usageMapField: () => ({ usageMapPath: 'M.vam' }) },
    plugin: {
      settings: { language: 'en' }, currentModelChoice: () => ({ model: 'claude:haiku', reasoning: 'low' }),
      repo: { readNote: async path => { calls.read.push(path); return { title: path.toUpperCase(), summary: 's ' + path, prompt: '' }; } },
      confirmAiUsage: async (model, run) => { calls.confirmed++; if (view.decline) return false; await run(); return true; },
      analysisDraft: { generate: async (request, signal) => { calls.draft.push(request); if (view.draftFails) throw view.draftFails; return RESULT; } }
    },
    ...over
  };
  const tree = () => Reflect.get(VisualAgentMapView.prototype, 'analysisTree', view);
  return { view, calls, tree, host: (id = 'r') => tree().buildHost(id) };
}
const live = () => new AbortController().signal;

test('host: titles, indented choices, node counts of the subtree', () => {
  const { host } = fakeView();
  const h = host('a');
  assert.deepEqual(JSON.parse(JSON.stringify(h.choices())), [
    { id: 'r', title: 'Root', depth: 0 }, { id: 'a', title: 'Alpha', depth: 1 }, { id: 'b', title: 'Beta', depth: 2 }, { id: 'c', title: 'Gamma', depth: 1 }, { id: 'r2', title: 'Second root', depth: 0 }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.describe('a'))), { title: 'Alpha', nodes: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(h.describe('r'))), { title: 'Root', nodes: 4 });
  assert.equal(h.describe('gone'), null);
  assert.equal(h.initialRootId, 'a');
});

test('openAnalysisBuild: selection beats root; one root is the default; several roots and no selection means choose; empty map says so', () => {
  const picks = [];
  const run = (map, selected) => {
    picks.length = 0;
    const { tree } = fakeView({ map, selection: { state: { selected } }, app: {} });
    tree().buildHost = id => { picks.push(id); return { initialRootId: id, choices: () => [], describe: () => null }; };
    tree().open();
    return picks[0];
  };
  assert.equal(run(MAP, 'b'), 'b');
  assert.equal(run(MAP, null), null, 'two roots and no selection: choose');
  assert.equal(run({ id: 'm', nodes: [MAP.nodes[0], MAP.nodes[1]] }, null), 'r', 'the only root');
  notices.length = 0;
  assert.equal(run({ id: 'm', nodes: [] }, null), null, 'an empty map still opens the window (goal-only)');
  assert.deepEqual(notices, []);
  assert.equal(run(null, null), undefined);
  assert.deepEqual(notices, [t('ui.analysis_build_no_topics')]);
});

test('generate: consent first, then scope read of the subtree only, then one draft call; no write method exists on the double', async () => {
  const { host, calls } = fakeView();
  const result = await host('a').generate({ rootId: 'a', goal: 'g', framework: ['X'] }, live());
  assert.equal(result, RESULT);
  assert.equal(calls.confirmed, 1);
  assert.deepEqual([...calls.read].sort(), ['a.md', 'b.md']);
  const req = calls.draft[0];
  assert.equal(req.goal, 'g'); assert.deepEqual(JSON.parse(JSON.stringify(req.userFramework)), ['X']);
  assert.equal(req.scope.scopeRootId, 'a'); assert.equal(req.scope.coverage.read, 2);
  assert.equal(req.model, 'claude:haiku'); assert.equal(req.usageMapPath, 'M.vam');
});

test('generate: usage declined reads nothing and calls no AI', async () => {
  const { view, host, calls } = fakeView({ decline: true });
  assert.equal(await host('r').generate({ rootId: 'r', goal: 'g', framework: [] }, live()), null);
  assert.equal(calls.read.length, 0); assert.equal(calls.draft.length, 0);
  void view;
});

test('generate: already aborted, or the map changed under the window, starts nothing', async () => {
  const { view, host, calls } = fakeView();
  const ac = new AbortController(); ac.abort();
  await assert.rejects(host('r').generate({ rootId: 'r', goal: 'g', framework: [] }, ac.signal));
  const h = host('r');
  view.mapQueue.backgroundEpoch++;
  await assert.rejects(h.generate({ rootId: 'r', goal: 'g', framework: [] }, live()));
  assert.equal(calls.confirmed, 0); assert.equal(calls.draft.length, 0);
});

test('generate: an over-budget scope and a vanished scope root say plain words; an unknown error becomes plain words', async () => {
  const f = fakeView();
  const big = { ...MAP, nodes: Array.from({ length: 101 }, (_, i) => ({ id: 'n' + i, path: 'n' + i + '.md', parentId: i ? 'n0' : null })) };
  f.view.map = big;
  await assert.rejects(f.host('n0').generate({ rootId: 'n0', goal: 'g', framework: [] }, live()), e => e.message === t('error.analysis_draft_over_budget'));
  f.view.map = MAP;
  await assert.rejects(f.host('r').generate({ rootId: 'zzz', goal: 'g', framework: [] }, live()), e => e.message === t('ui.analysis_build_scope_gone'));
  f.view.draftFails = new Error('ECONNRESET socket hang up');
  await assert.rejects(f.host('r').generate({ rootId: 'r', goal: 'g', framework: [] }, live()), e => !/ECONNRESET/.test(e.message) && e.message.length > 0);
  assert.equal(f.calls.draft.length, 1);
});

test('generate (goal only): consent, then one draft call with no scope; no note is read', async () => {
  const { host, calls } = fakeView();
  const result = await host(null).generate({ rootId: null, goal: 'g', framework: [] }, live());
  assert.equal(result, RESULT);
  assert.equal(calls.confirmed, 1);
  assert.deepEqual(calls.read, []);
  assert.equal('scope' in calls.draft[0], false);
  assert.equal(calls.draft[0].goal, 'g');
});

test('goal only on an empty map: the commit recheck passes without a snapshot (cancel is reached, not stale); material mode with a vanished source is stale', async () => {
  const drafts = load('core/analysis-draft.ts');
  const draft = drafts.createDraft({ proposedMapTitle: 'T', analysisGoal: 'g', nodes: [{ draftId: 'r', parentDraftId: null, title: 'Root' }, { draftId: 'c', parentDraftId: 'r', title: 'Kid' }] });
  const approval = drafts.approve(draft, draft.revision).approval;
  const create = (h) => h.review.create({ opId: 'op1', draft, approval }, () => true).then(() => 'done', e => e.name);
  const mk = (over) => {
    const f = fakeView(over);
    f.view.plugin.kfOperations = { get: () => undefined };
    f.view.plugin.repo.publishedMapId = async () => null;
    return f;
  };
  const goal = mk({ map: { id: 'e', nodes: [] } });
  const gh = goal.host(null);
  await gh.generate({ rootId: null, goal: 'g', framework: [] }, live());
  assert.equal(await create(gh), 'CommitCancelledError');
  const mat = mk();
  const mh = mat.host('r');
  await mh.generate({ rootId: 'r', goal: 'g', framework: [] }, live());
  mat.view.map = { id: 'm1', nodes: [{ id: 'r2', path: 'r2.md', parentId: null }] };
  assert.equal(await create(mh), 'CommitStaleError');
});

// ---- analysis-tree v3 Slice B ----
const radio = (m, key) => dom.byLabel(m.modal.contentEl, t(key));

test('B5 the framework box splits on newlines, 、 ， and commas; blanks dropped', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(frameworkLines('成本、風險，時程,人力\n 品質 \n\n'))), ['成本', '風險', '時程', '人力', '品質']);
});

test('B6 the goal box has the focus at open and takes it back on the next turn (after Obsidian moved it)', async () => {
  const m = open();
  assert.equal(dom.focusedNow(), goalBox(m));
  btn(m, 'ui.cancel').focus();
  await flushTimers();
  assert.equal(dom.focusedNow(), goalBox(m));
});

test('B7 typing in the goal clears the last complaint', async () => {
  const m = open();
  goalBox(m).value = '  ';
  btn(m, 'ui.analysis_build_generate').click(); await settle();
  assert.equal(statusText(m), t('error.analysis_draft_empty_goal'));
  goalBox(m).value = 'x'; goalBox(m).input();
  assert.equal(statusText(m), '');
});

test('placement: default is "this map" when available; without hereAvailable it is off, unchecked and explained, and "new" is chosen', () => {
  const on = open({ hereAvailable: () => true });
  assert.equal(radio(on, 'ui.analysis_placement_here').checked, true);
  assert.equal(radio(on, 'ui.analysis_placement_here').disabled, false);
  const off = open();
  assert.equal(radio(off, 'ui.analysis_placement_here').disabled, true);
  assert.equal(radio(off, 'ui.analysis_placement_here').checked, false);
  assert.equal(radio(off, 'ui.analysis_placement_new').checked, true);
  assert.equal(dom.texts(off.el).includes(t('ui.analysis_placement_here_off')), true);
});

test('(a) closing without creating remembers the inputs; the next window restores them; a created tree clears the memory', async () => {
  const saved = [];
  const first = open({ hereAvailable: () => true, remember: x => saved.push(x) });
  goalBox(first).value = 'Why churn?';
  fwBox(first).value = 'Cost、Risk';
  const r = radio(first, 'ui.analysis_placement_new'); r.checked = true; r.change();
  first.modal.close();
  assert.equal(saved.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(saved[0])), { goal: 'Why churn?', framework: 'Cost、Risk', mode: 'material', placement: 'new', rootId: 'r' });
  const second = open({ hereAvailable: () => true, remembered: saved[0], remember: x => saved.push(x) });
  assert.equal(goalBox(second).value, 'Why churn?');
  assert.equal(fwBox(second).value, 'Cost、Risk');
  assert.equal(radio(second, 'ui.analysis_placement_new').checked, true);
  // an empty window remembers nothing
  const empty = open({ remember: x => saved.push(x) });
  empty.modal.close();
  assert.equal(saved.length, 1);
});
