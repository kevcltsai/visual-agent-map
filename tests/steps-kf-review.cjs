// KF-T9b / analysis-tree v2 T3b: the title-outline confirmation and create in the Build window (A3; KF02, KF13, KF16, KF17, KF18, KF19, KF20, KF23). DOM stand-in; the host is a plain object.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const Modal = dom.makeModal();
const { AnalysisDraftModal } = load('experiences/visual-map/analysis-draft-modal.ts', { obsidian: { ...obsidian, Modal } });
const commit = load('core/analysis-commit.ts', { obsidian });
const draftApi = load('core/analysis-draft.ts');
const { t } = load('i18n.ts');

const NODES = () => [
  { draftId: 'r', parentDraftId: null, title: 'Root question' },
  { draftId: 'a', parentDraftId: 'r', title: 'Cost' },
  { draftId: 'b', parentDraftId: 'r', title: 'Risk', warnings: ['thin source'] }
];
const makeDraft = (extra = {}) => {
  const draft = draftApi.createDraft({ proposedMapTitle: 'Analysis', analysisGoal: 'goal', nodes: NODES(), requiredFrameworkCoverage: ['Cost'], warnings: ['Coverage is partial'], ...extra });
  return { draft, validation: draftApi.validateDraft(draft) };
};
const plain = value => JSON.parse(JSON.stringify(value));

async function open({ create, openMap, unavailable = null, result = makeDraft(), hostExtra = {}, place } = {}) {
  const calls = { create: [], open: [], focus: [], notify: [], generate: 0 };
  const host = {
    choices: () => [{ id: 'r', title: 'Root', depth: 0 }], initialRootId: 'r',
    describe: () => ({ title: 'Root', nodes: 3 }),
    generate: async () => { calls.generate++; return result; },
    review: {
      unavailable: () => unavailable,
      create: async (request, isCancelled) => { calls.create.push({ ...request, isCancelled }); return create ? create(request, isCancelled) : { mapPath: 'New/Map.md', mapId: 'm', replayed: false }; },
      open: async (path, focusNodeId) => { calls.open.push(path); calls.focus.push(focusNodeId); if (openMap) await openMap(path); },
      notify: message => calls.notify.push(message)
    },
    ...hostExtra
  };
  const modal = new AnalysisDraftModal({}, host);
  modal.open();
  dom.byLabel(modal.contentEl, t('ui.analysis_build_goal_label')).value = 'goal';
  if (place) { const radio = dom.byLabel(modal.contentEl, t(place === 'here' ? 'ui.analysis_placement_here' : 'ui.analysis_placement_new')); radio.checked = true; radio.change(); }
  dom.button(modal.modalEl, t('ui.analysis_build_generate')).click();
  await dom.tick();
  const m = { modal, calls, el: modal.contentEl };
  return m;
}
const inputs = m => dom.findAll(m.el, i => i.tag === 'input' && i.dataset.draftId);
const rows = m => inputs(m).map(i => i.value);
const levels = m => inputs(m).map(i => i.attrs['aria-label']);
const rowInput = (m, title) => inputs(m).find(i => i.value === title);
const label = (m, key, ...args) => dom.byLabel(m.el, t(key, ...args));
const btn = (m, key) => dom.button(m.modal.modalEl, t(key));
const banner = m => dom.find(m.el, i => i.hasClass('vam-analysis-banner')).text;
const issues = m => dom.findAll(m.el, i => i.hasClass('vam-analysis-issue')).map(i => i.text);
const typeInto = (box, value) => { box.value = value; box.input(); };
const key = (input, k, extra = {}) => input.keydown({ key: k, ...extra });
const removeButtons = m => dom.findAll(m.el, i => i.hasClass('vam-analysis-remove'));
const createButton = m => btn(m, 'ui.analysis_review_create');
const addTopic = m => btn(m, 'ui.analysis_review_add_topic');
const levelOf = (m, title) => rowInput(m, title).attrs['aria-label'];

test('A3 the confirmation is one indented outline of title inputs: no prompt, revision, notes or up/down; Create is enabled', async () => {
  const m = await open();
  assert.deepEqual(rows(m), ['Root question', 'Cost', 'Risk']);
  assert.deepEqual(levels(m), [t('ui.analysis_review_row_0', 1), t('ui.analysis_review_row_0', 2), t('ui.analysis_review_row_0', 2)]);
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_review_heading')), false, 'D: no heading above the outline; the step bar names the page');
  assert.equal(dom.texts(m.el).includes(t('ui.analysis_review_hint')), true);
  assert.equal(dom.findAll(m.el, i => i.tag === 'textarea' && i.attrs['aria-label'] !== t('ui.analysis_build_goal_label') && i.attrs['aria-label'] !== t('ui.analysis_build_framework_label')).length, 0, 'no prompt box');
  const all = dom.texts(m.el).join('|');
  assert.doesNotMatch(all, /Coverage is partial|thin source|Revision|revision/);
  assert.equal(removeButtons(m).length, 2, 'every non-root row has a delete button');
  assert.equal(removeButtons(m)[0].text, '×');
  assert.deepEqual(['ui.analysis_review_create', 'ui.analysis_review_rebuild', 'ui.analysis_review_add_topic'].map(k => !!btn(m, k)), [true, true, true]);
  assert.equal(createButton(m).disabled, false);
  assert.equal(m.calls.create.length, 0);
});

test('A4 the framework check is for the AI reply only: renaming a framework topic does not block Create', async () => {
  const m = await open();
  typeInto(rowInput(m, 'Cost'), 'Spending');
  assert.equal(createButton(m).disabled, false);
  assert.deepEqual(issues(m), []);
});

test('KF02: with no edit a second Create is the same operation (same id, same approval)', async () => {
  let fail = true;
  const m = await open({ create: async () => { if (fail) { fail = false; throw new commit.CommitRejectedError('reserve_failed'); } return { mapPath: 'N/Map.md', mapId: 'x', replayed: false }; } });
  createButton(m).click(); await dom.tick();
  assert.equal(banner(m), t('ui.analysis_review_rejected_reserve_failed'));
  createButton(m).click(); await dom.tick();
  const [first, second] = m.calls.create;
  assert.equal(first.opId, second.opId);
  assert.deepEqual(plain(first.approval), plain(second.approval));
  assert.equal(draftApi.approvalCurrent(first.draft, second.approval), true);
});

test('KF02: an edit after a failed create gets a new operation id, revision and approval', async () => {
  const m = await open({ create: async () => { throw new commit.CommitRejectedError('receipt_unavailable'); } });
  createButton(m).click(); await dom.tick();
  typeInto(rowInput(m, 'Risk'), 'Risks');
  createButton(m).click(); await dom.tick();
  const [a, b] = m.calls.create;
  assert.notEqual(a.opId, b.opId);
  assert.equal(b.approval.revision, a.approval.revision + 1);
  assert.notEqual(a.approval.digest, b.approval.digest);
  assert.equal(b.draft.nodes.find(n => n.draftId === 'b').title, 'Risks');
});

test('KF13: an empty title or reference syntax blocks Create in plain words; the new row starts empty with the focus', async () => {
  const m = await open();
  addTopic(m).click();
  assert.deepEqual(rows(m), ['Root question', 'Cost', 'Risk', '']);
  assert.equal(dom.focusedNow().dataset.draftId, 'new-1');
  assert.equal(createButton(m).disabled, true);
  assert.deepEqual(issues(m), [t('ui.analysis_issue_empty_title')]);
  createButton(m).click(); await dom.tick();
  assert.equal(m.calls.create.length, 0);
  typeInto(dom.focusedNow(), 'See [[Secret note]]');
  assert.equal(createButton(m).disabled, true);
  typeInto(dom.focusedNow(), 'Fine title');
  assert.equal(createButton(m).disabled, false);
  assert.equal(dom.focusedNow().value, 'Fine title', 'typing keeps the row and the caret in place');
});

test('A3 Enter adds a sibling right below, Tab / Shift+Tab change the level, Alt+Arrow moves, the delete button removes the subtree', async () => {
  const m = await open();
  key(rowInput(m, 'Cost'), 'Enter');
  assert.deepEqual(rows(m), ['Root question', 'Cost', '', 'Risk']);
  assert.equal(dom.focusedNow().dataset.draftId, 'new-1');
  typeInto(dom.focusedNow(), 'Demand');
  key(rowInput(m, 'Demand'), 'Tab');
  assert.equal(levelOf(m, 'Demand'), t('ui.analysis_review_row_0', 3), 'indented under Cost');
  assert.equal(dom.focusedNow().dataset.draftId, 'new-1', 'the focus stays on the moved row');
  key(rowInput(m, 'Demand'), 'Tab', { shiftKey: true });
  assert.equal(levelOf(m, 'Demand'), t('ui.analysis_review_row_0', 2));
  key(rowInput(m, 'Demand'), 'ArrowUp', { altKey: true });
  assert.deepEqual(rows(m), ['Root question', 'Demand', 'Cost', 'Risk']);
  key(rowInput(m, 'Demand'), 'ArrowDown', { altKey: true });
  assert.deepEqual(rows(m), ['Root question', 'Cost', 'Demand', 'Risk']);
  // The root: Enter adds a child (a root has no sibling); Tab and Shift+Tab do nothing there.
  key(rowInput(m, 'Root question'), 'Enter');
  assert.equal(rows(m).length, 5);
  let prevented = 0;
  rowInput(m, 'Root question').keydown({ key: 'Tab', preventDefault() { prevented++; } });
  assert.equal(prevented, 0, 'Tab that cannot indent keeps its normal focus move');
  key(rowInput(m, 'Cost'), 'Tab'); // nothing above Cost under the root's first child? Cost is the first child: no change
  assert.equal(levelOf(m, 'Cost'), t('ui.analysis_review_row_0', 2));
  // Delete takes the subtree with it.
  key(rowInput(m, 'Demand'), 'Tab');
  assert.equal(levelOf(m, 'Demand'), t('ui.analysis_review_row_0', 3));
  removeButtons(m)[0].click();
  assert.deepEqual(rows(m), ['Root question', 'Risk', ''], 'Cost and its child Demand are gone');
  assert.equal(dom.focusedNow().dataset.draftId, 'r');
});

test('A3 ArrowUp / ArrowDown move between rows; an IME composition Enter adds nothing', async () => {
  const m = await open();
  key(rowInput(m, 'Root question'), 'ArrowDown');
  assert.equal(dom.focusedNow().value, 'Cost');
  key(rowInput(m, 'Cost'), 'ArrowUp');
  assert.equal(dom.focusedNow().value, 'Root question');
  key(rowInput(m, 'Cost'), 'Enter', { isComposing: true });
  assert.equal(rows(m).length, 3);
});

test('KF16: the user edit wins: the created request carries the edited titles, order and map title', async () => {
  const m = await open();
  typeInto(label(m, 'ui.analysis_review_map_title'), 'My map');
  key(rowInput(m, 'Risk'), 'ArrowUp', { altKey: true });
  assert.deepEqual(rows(m), ['Root question', 'Risk', 'Cost']);
  typeInto(rowInput(m, 'Risk'), 'Risks');
  key(rowInput(m, 'Risks'), 'Enter'); typeInto(dom.focusedNow(), 'Mitigation'); key(dom.focusedNow(), 'Tab');
  assert.deepEqual(rows(m), ['Root question', 'Risks', 'Mitigation', 'Cost']);
  assert.equal(levelOf(m, 'Mitigation'), t('ui.analysis_review_row_0', 3));
  createButton(m).click(); await dom.tick();
  const sent = plain(m.calls.create[0].draft);
  assert.equal(sent.proposedMapTitle, 'My map');
  assert.deepEqual(plain(draftApi.draftPreorder(sent.nodes).map(n => n.title)), ['Root question', 'Risks', 'Mitigation', 'Cost']);
  assert.equal(sent.nodes[1].draftId, 'b');
  assert.ok(sent.nodes.every(n => !('savedPrompt' in n)));
});

test('KF17: a stale source makes the draft read-only with a Rebuild; Rebuild builds again', async () => {
  const m = await open({ create: async () => { throw new commit.CommitStaleError({ ok: false, changed: ['x'] }); } });
  createButton(m).click(); await dom.tick();
  assert.equal(banner(m), t('ui.analysis_review_stale'));
  assert.equal(createButton(m).hidden, true);
  assert.equal(label(m, 'ui.analysis_review_map_title').disabled, true);
  assert.ok(inputs(m).every(i => i.disabled), 'every title is read-only');
  assert.ok(removeButtons(m).every(b => b.disabled));
  assert.equal(addTopic(m).disabled, true);
  assert.equal(dom.focusedNow(), btn(m, 'ui.analysis_review_rebuild'));
  assert.equal(m.calls.generate, 1);
  btn(m, 'ui.analysis_review_rebuild').click(); await dom.tick();
  assert.equal(m.calls.generate, 2);
  assert.equal(createButton(m).disabled, false);
});

test('KF18: a double click creates once; the button is disabled while running; the new map opens and the window closes', async () => {
  let release;
  const m = await open({ create: () => new Promise(resolve => { release = resolve; }) });
  const create = createButton(m);
  create.click(); create.click();
  assert.equal(create.disabled, true);
  assert.equal(m.calls.create.length, 1);
  assert.equal(dom.byLabel(m.modal.contentEl, t('ui.analysis_build_goal_label')).disabled, true);   // inputs held
  release({ mapPath: 'New/Map.md', mapId: 'm', replayed: false }); await dom.tick(); await dom.tick();
  assert.deepEqual(m.calls.open, ['New/Map.md']);
  assert.equal(m.modal.closeCount, 1);
});

test('open failure keeps the window and offers to open the same map again without a second create', async () => {
  let fails = 1;
  const m = await open({ openMap: async () => { if (fails-- > 0) throw new Error('nope'); } });
  createButton(m).click(); await dom.tick(); await dom.tick();
  assert.equal(banner(m), t('ui.analysis_review_open_failed'));
  assert.equal(m.modal.closeCount, 0);
  btn(m, 'ui.analysis_review_open').click(); await dom.tick(); await dom.tick();
  assert.equal(m.calls.create.length, 1);
  assert.deepEqual(m.calls.open, ['New/Map.md', 'New/Map.md']);
  assert.equal(m.modal.closeCount, 1);
});

test('KF19: a partial commit names the folder and explains the source rule; Retry reuses the operation id; a changed source blocks the retry in words', async () => {
  let n = 0;
  const m = await open({ create: async request => {
    n++;
    if (n === 1) throw new commit.CommitPartialError('Maps/Analysis', request.opId, ['a.md'], 'disk full');
    throw new commit.CommitStaleError({ ok: false, changed: ['x'] });
  } });
  createButton(m).click(); await dom.tick();
  assert.match(banner(m), /Maps\/Analysis/);
  assert.ok(banner(m).includes(t('ui.analysis_review_partial_rule')));
  assert.equal(btn(m, 'ui.analysis_review_retry').hidden, false);
  assert.equal(createButton(m).hidden, true);
  assert.ok(inputs(m).every(i => i.disabled), 'a partial commit makes the outline read-only');
  assert.equal(dom.byLabel(m.modal.contentEl, t('ui.analysis_build_goal_label')).disabled, true);
  btn(m, 'ui.analysis_review_retry').click(); await dom.tick();
  assert.equal(m.calls.create[1].opId, m.calls.create[0].opId);
  assert.equal(banner(m), t('ui.analysis_review_retry_blocked_0', 'Maps/Analysis'));
  assert.equal(btn(m, 'ui.analysis_review_retry').hidden, true);
  assert.equal(btn(m, 'ui.analysis_review_rebuild').hidden, false);
});

test('KF19: Retry that succeeds opens the map', async () => {
  let n = 0;
  const m = await open({ create: async request => { if (n++ === 0) throw new commit.CommitPartialError('F', request.opId, [], 'x'); return { mapPath: 'F/Map.md', mapId: 'm', replayed: false }; } });
  createButton(m).click(); await dom.tick();
  btn(m, 'ui.analysis_review_retry').click(); await dom.tick(); await dom.tick();
  assert.deepEqual(m.calls.open, ['F/Map.md']);
});

test('KF20: Cancel before Create writes nothing; closing while the commit runs passes isCancelled and a late result only notifies', async () => {
  const m = await open();
  dom.button(m.modal.modalEl, t('ui.cancel')).click();
  assert.equal(m.calls.create.length, 0);
  let release;
  const m2 = await open({ create: () => new Promise(resolve => { release = resolve; }) });
  createButton(m2).click();
  assert.equal(m2.calls.create[0].isCancelled(), false);
  dom.button(m2.modal.modalEl, t('ui.cancel')).click();
  assert.equal(m2.calls.create[0].isCancelled(), true);
  release({ mapPath: 'Late/Map.md', mapId: 'm', replayed: false }); await dom.tick(); await dom.tick();
  assert.deepEqual(m2.calls.open, []);
  assert.deepEqual(m2.calls.notify, [t('ui.analysis_review_late_0', 'Late/Map.md')]);
});

test('operation record unavailable: Create is disabled with the reason', async () => {
  const m = await open({ unavailable: t('ui.analysis_review_unavailable') });
  assert.equal(createButton(m).disabled, true);
  assert.equal(banner(m), t('ui.analysis_review_unavailable'));
  createButton(m).click(); await dom.tick();
  assert.equal(m.calls.create.length, 0);
});

test('regenerate after a goal edit drops the review and its approval', async () => {
  const m2 = await open({ create: async () => { throw new commit.CommitRejectedError('receipt_unavailable'); } });
  createButton(m2).click(); await dom.tick();
  const firstOp = m2.calls.create[0].opId;
  dom.byLabel(m2.modal.contentEl, t('ui.analysis_build_goal_label')).value = 'another goal';
  dom.button(m2.modal.modalEl, t('ui.analysis_build_generate')).click(); await dom.tick();
  assert.equal(m2.calls.generate, 2);
  createButton(m2).click(); await dom.tick();
  assert.notEqual(m2.calls.create[1].opId, firstOp);
  assert.equal(dom.findAll(m2.el, i => i.hasClass('vam-analysis-review')).length, 1);
});

test('KF23: same-title topics are distinct by id; every row and control has a text label', async () => {
  const same = makeDraft({ nodes: [
    { draftId: 'r', parentDraftId: null, title: 'Root' },
    { draftId: 'a', parentDraftId: 'r', title: 'Cost' },
    { draftId: 'b', parentDraftId: 'r', title: 'Cost' }
  ], requiredFrameworkCoverage: [] });
  const m = await open({ result: same });
  assert.deepEqual(rows(m), ['Root', 'Cost', 'Cost']);
  typeInto(inputs(m)[2], 'Cost edited');
  assert.deepEqual(plain(m.modal.draft.result.draft.nodes).map(n => n.title), ['Root', 'Cost', 'Cost'], 'the original draft object is untouched');
  assert.ok(inputs(m).every(i => i.attrs['aria-label']));
  assert.ok(removeButtons(m).every(b => b.attrs['aria-label'].length > 1 && b.attrs.title));
  for (const k of ['ui.analysis_review_map_title']) assert.ok(label(m, k), k);
  assert.equal(dom.byLabel(m.el, t('ui.analysis_review_tree')).attrs.role, 'group');
  createButton(m).click(); await dom.tick();
  assert.deepEqual(plain(m.calls.create[0].draft.nodes).map(n => n.title), ['Root', 'Cost', 'Cost edited']);
});

test('closing with an edited, uncreated draft warns first (Cancel and Escape); a second request discards; no write', async () => {
  const m = await open();
  typeInto(rowInput(m, 'Risk'), 'Edited and not created.');
  const cancel = dom.button(m.modal.modalEl, t('ui.cancel'));
  cancel.click();
  assert.equal(m.modal.closeCount, 0);
  assert.equal(m.modal.isOpen, true);
  assert.equal(cancel.text, t('ui.discard_confirm'));
  assert.ok(dom.texts(m.modal.modalEl).includes(t('ui.discard_confirm_hint')));
  assert.equal(rowInput(m, 'Edited and not created.').value, 'Edited and not created.', 'the edit is still there after the warning');
  cancel.click();
  assert.equal(m.modal.closeCount, 1);
  assert.equal(m.calls.create.length, 0);
  const e = await open();
  typeInto(rowInput(e, 'Risk'), 'Edited.');
  e.modal.scope.press('Escape');
  assert.equal(e.modal.isOpen, true);
  e.modal.close();
  assert.equal(e.modal.isOpen, false);
});

test('after a successful create the window closes itself without the discard warning', async () => {
  const m = await open();
  createButton(m).click(); await dom.tick(); await dom.tick();
  assert.deepEqual(m.calls.open, ['New/Map.md']);
  assert.equal(m.modal.closeCount, 1);
  assert.equal(m.modal.isOpen, false);
});

// Spec section 6: a zero-child root is accepted only as an explicitly approved single evidence task.
const ROOT_ONLY = () => [{ draftId: 'r', parentDraftId: null, title: 'Single evidence' }];
const singleResult = () => makeDraft({ nodes: ROOT_ONLY(), requiredFrameworkCoverage: [], warnings: [] });

test('spec 6 zero-child root: the warning says the map would be one card; the first Create asks to confirm and writes nothing', async () => {
  const m = await open({ result: singleResult() });
  assert.ok(dom.texts(m.el).includes(t('ui.analysis_issue_root_has_no_children')));
  assert.match(t('ui.analysis_issue_root_has_no_children'), /only a top-level card/i);
  btn(m, 'ui.analysis_review_create').click();
  await dom.tick();
  assert.equal(m.calls.create.length, 0, 'the first click is not an approval');
  assert.equal(banner(m), t('ui.analysis_review_single_confirm'));
  assert.equal(btn(m, 'ui.analysis_review_create_single').disabled, false);
});

test('spec 6 zero-child root: the confirming click creates once with the same approval', async () => {
  const m = await open({ result: singleResult() });
  btn(m, 'ui.analysis_review_create').click();
  btn(m, 'ui.analysis_review_create_single').click();
  await dom.tick();
  assert.equal(m.calls.create.length, 1);
  assert.equal(m.calls.create[0].draft.nodes.length, 1);
});

test('spec 6 zero-child root: an edit after the first click drops the confirmation', async () => {
  const m = await open({ result: singleResult() });
  btn(m, 'ui.analysis_review_create').click();
  typeInto(rowInput(m, 'Single evidence'), 'Single evidence 2023');
  assert.equal(banner(m), '');
  btn(m, 'ui.analysis_review_create').click();
  await dom.tick();
  assert.equal(m.calls.create.length, 0, 'asks again after the edit');
});

test('spec 6 one-node map: a draft with children is created with one click (no extra confirmation)', async () => {
  const m = await open();
  createButton(m).click();
  await dom.tick();
  assert.equal(m.calls.create.length, 1);
});

test('A3 the delete button names the topic as it is typed now, not as it was rendered', async () => {
  const m = await open();
  const costInput = rowInput(m, 'Cost');
  const costRemove = () => removeButtons(m)[0];
  typeInto(costInput, 'Pricing');
  assert.equal(costRemove().attrs['aria-label'], t('ui.analysis_review_remove_0', 'Pricing'));
  assert.equal(costRemove().attrs.title, t('ui.analysis_review_remove_0', 'Pricing'));
  typeInto(costInput, '');
  assert.equal(costRemove().attrs['aria-label'], t('ui.analysis_review_remove_0', t('ui.analysis_review_new_topic')));
});

// ---- analysis-tree v3 Slice B: one page per step, one primary button, undo, regenerate confirm, placement ----
const ctaButtons = m => dom.findAll(m.modal.modalEl, i => i.tag === 'button' && i.hasClass('mod-cta') && !i.hidden);
const mapTitleRow = m => dom.find(m.el, i => i.hasClass('vam-analysis-review-map-title-row'));
const stepBar = m => dom.findAll(m.modal.modalEl, i => i.hasClass('vam-analysis-step'));
const formEl = m => dom.find(m.modal.modalEl, i => i.hasClass('vam-analysis-form'));
const undoKey = (m, title) => key(rowInput(m, title), 'z', { metaKey: true });

test('D1 exactly one primary button on each page; the step bar marks the page and the form is hidden on page 2', async () => {
  const m = await open();
  assert.deepEqual(ctaButtons(m).map(b => b.text), [t('ui.analysis_review_create')]);
  assert.equal(formEl(m).hidden, true);
  assert.deepEqual(stepBar(m).map(s => s.attrs['aria-current'] ?? null), [null, 'step']);
  assert.equal(btn(m, 'ui.analysis_build_generate').hidden, true);
  assert.equal(dom.findAll(m.el, i => i.tag === 'h3').length, 0, 'no heading inside the page');
});

test('D3 Regenerate: an untouched outline starts at once; after an edit the first press only asks (mod-warning), the second within the window runs', async () => {
  const m = await open();
  btn(m, 'ui.analysis_review_rebuild').click(); await dom.tick();
  assert.equal(m.calls.generate, 2, 'untouched: one press regenerates');
  typeInto(rowInput(m, 'Cost'), 'Spending');
  const rebuild = btn(m, 'ui.analysis_review_rebuild');
  rebuild.click(); await dom.tick();
  assert.equal(m.calls.generate, 2, 'first press after an edit does not regenerate');
  assert.equal(rebuild.hasClass('mod-warning'), true);
  assert.equal(rebuild.text, t('ui.analysis_review_rebuild_confirm'));
  rebuild.click(); await dom.tick();
  assert.equal(m.calls.generate, 3, 'second press regenerates');
});

test('B2 Mod+Z undoes typing, delete, add and indent one step at a time and stops at the generated outline', async () => {
  const m = await open();
  typeInto(rowInput(m, 'Cost'), 'Spending');
  removeButtons(m)[1].click();
  assert.deepEqual(rows(m), ['Root question', 'Spending']);
  undoKey(m, 'Spending');
  assert.deepEqual(rows(m), ['Root question', 'Spending', 'Risk'], 'delete undone');
  undoKey(m, 'Spending');
  assert.deepEqual(rows(m), ['Root question', 'Cost', 'Risk'], 'typing undone');
  addTopic(m).click();
  assert.equal(rows(m).length, 4);
  undoKey(m, 'Cost');
  assert.deepEqual(rows(m), ['Root question', 'Cost', 'Risk'], 'add undone');
  key(rowInput(m, 'Risk'), 'Tab');
  assert.equal(levelOf(m, 'Risk'), t('ui.analysis_review_row_0', 3));
  undoKey(m, 'Risk');
  assert.equal(levelOf(m, 'Risk'), t('ui.analysis_review_row_0', 2), 'indent undone');
  undoKey(m, 'Risk');
  assert.deepEqual(rows(m), ['Root question', 'Cost', 'Risk'], 'nothing before the generated outline');
});

test('placement here: the map-title row is hidden and the request says here; new: the row shows and the request says new', async () => {
  const here = await open({ hostExtra: { hereAvailable: () => true }, place: 'here' });
  assert.equal(mapTitleRow(here).hidden, true);
  createButton(here).click(); await dom.tick();
  assert.equal(here.calls.create[0].placement, 'here');
  const fresh = await open({ hostExtra: { hereAvailable: () => true }, place: 'new' });
  assert.equal(mapTitleRow(fresh).hidden, false);
  createButton(fresh).click(); await dom.tick();
  assert.equal(fresh.calls.create[0].placement, 'new');
});

test('here: a created result carries its focus node to host.open, and the remembered inputs are cleared', async () => {
  const remembered = [];
  const m = await open({ hostExtra: { hereAvailable: () => true, remember: x => remembered.push(x) }, place: 'here', create: async () => ({ mapPath: 'Cur/Map.md', mapId: 'm', replayed: false, focusNodeId: 'root-1' }) });
  createButton(m).click(); await dom.tick(); await dom.tick();
  assert.deepEqual(m.calls.open, ['Cur/Map.md']);
  assert.deepEqual(m.calls.focus, ['root-1']);
  assert.deepEqual(remembered.at(-1), null, 'a created tree forgets the inputs');
});

test('here: a blank proposed map title does not block Create (the row is hidden); new still needs it', async () => {
  const blank = makeDraft({ proposedMapTitle: ' ' });
  const here = await open({ hostExtra: { hereAvailable: () => true }, place: 'here', result: blank });
  assert.equal(createButton(here).disabled, false);
  createButton(here).click(); await dom.tick();
  assert.equal(here.calls.create.length, 1);
  assert.equal(here.calls.create[0].placement, 'here');
  const fresh = await open({ hostExtra: { hereAvailable: () => true }, place: 'new', result: blank });
  assert.equal(createButton(fresh).disabled, true);
});

test('memo: clearing both inputs of a remembered window and closing clears the memo; a late create clears it too', async () => {
  const saved = [];
  const empty = await open({ hostExtra: { remembered: { goal: 'old', framework: '', mode: 'material', placement: 'new', rootId: 'r' }, remember: x => saved.push(x) } });
  dom.byLabel(empty.modal.contentEl, t('ui.analysis_build_goal_label')).value = '';
  empty.modal.close(); empty.modal.close();
  assert.deepEqual(saved.at(-1), null, 'the stale memo is cleared');
  const late = [];
  let release;
  const m2 = await open({ create: () => new Promise(resolve => { release = resolve; }), hostExtra: { remember: x => late.push(x) } });
  createButton(m2).click();
  dom.button(m2.modal.modalEl, t('ui.cancel')).click();
  assert.equal(late.at(-1)?.goal, 'goal', 'closing mid-create keeps the inputs');
  release({ mapPath: 'Late/Map.md', mapId: 'm', replayed: false }); await dom.tick(); await dom.tick();
  assert.deepEqual(late.at(-1), null, 'a create that lands after closing forgets them');
});
