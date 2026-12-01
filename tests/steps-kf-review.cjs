// KF-T9b: draft review and create in the Build window (KF02, KF13, KF16, KF17, KF18, KF19, KF20, KF23). DOM stand-in; the host is a plain object.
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
  { draftId: 'r', parentDraftId: null, title: 'Root question', savedPrompt: 'Answer the root.' },
  { draftId: 'a', parentDraftId: 'r', title: 'Cost', savedPrompt: 'Analyse cost.' },
  { draftId: 'b', parentDraftId: 'r', title: 'Risk', savedPrompt: 'Analyse risk.', evidenceNeeds: ['sales data'], warnings: ['thin source'] }
];
const makeDraft = (extra = {}) => {
  const draft = draftApi.createDraft({ proposedMapTitle: 'Analysis', analysisGoal: 'goal', nodes: NODES(), requiredFrameworkCoverage: ['Cost'], warnings: ['Coverage is partial'], ...extra });
  return { draft, validation: draftApi.validateDraft(draft) };
};
const plain = value => JSON.parse(JSON.stringify(value));

async function open({ create, openMap, unavailable = null, result = makeDraft() } = {}) {
  const calls = { create: [], open: [], notify: [], generate: 0 };
  const host = {
    choices: () => [{ id: 'r', title: 'Root', depth: 0 }], initialRootId: 'r',
    describe: () => ({ title: 'Root', nodes: 3 }),
    generate: async () => { calls.generate++; return result; },
    review: {
      unavailable: () => unavailable,
      create: async (request, isCancelled) => { calls.create.push({ ...request, isCancelled }); return create ? create(request, isCancelled) : { mapPath: 'New/Map.md', mapId: 'm', replayed: false }; },
      open: async path => { calls.open.push(path); if (openMap) await openMap(path); },
      notify: message => calls.notify.push(message)
    }
  };
  const modal = new AnalysisDraftModal({}, host);
  modal.open();
  dom.byLabel(modal.contentEl, t('ui.analysis_build_goal_label')).value = 'goal';
  dom.button(modal.modalEl, t('ui.analysis_build_generate')).click();
  await dom.tick();
  const m = { modal, calls, el: modal.contentEl };
  return m;
}
const rows = m => dom.findAll(m.el, i => i.attrs.role === 'treeitem');
const rowByTitle = (m, title) => rows(m).find(r => r.text === title);
const label = (m, key) => dom.byLabel(m.el, t(key));
const btn = (m, key) => dom.button(m.el, t(key));
const banner = m => dom.find(m.el, i => i.hasClass('vam-analysis-banner')).text;
const issues = m => dom.findAll(m.el, i => i.hasClass('vam-analysis-issue')).map(i => i.text);
const typeInto = (box, value) => { box.value = value; box.input(); };
const select = (m, title) => rowByTitle(m, title).click();
const createButton = m => btn(m, 'ui.analysis_review_create');

test('review shows the outline, per-node editor, warnings and evidence needs; nothing is created yet', async () => {
  const m = await open();
  assert.deepEqual(rows(m).map(r => [r.text, r.attrs['aria-level']]), [['Root question', '1'], ['Cost', '2'], ['Risk', '2']]);
  assert.equal(label(m, 'ui.analysis_review_tree').attrs.role, 'tree');
  assert.equal(label(m, 'ui.analysis_review_node_title').value, 'Root question');
  const notes = dom.texts(m.el);
  assert.ok(notes.includes('Coverage is partial'));
  assert.ok(notes.includes(t('ui.analysis_review_evidence_0_1', 'Risk', 'sales data')));
  assert.ok(notes.includes(t('ui.analysis_review_warning_0_1', 'Risk', 'thin source')));
  assert.equal(createButton(m).disabled, false);
  assert.equal(m.calls.create.length, 0);
});

test('KF02: the framework dimension is kept; renaming it blocks Create in plain words', async () => {
  const m = await open();
  select(m, 'Cost');
  typeInto(label(m, 'ui.analysis_review_node_title'), 'Spending');
  assert.equal(createButton(m).disabled, true);
  assert.deepEqual(issues(m), [t('ui.analysis_issue_framework_missing', 'Cost')]);
  typeInto(label(m, 'ui.analysis_review_node_title'), 'Cost');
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
  select(m, 'Risk'); typeInto(label(m, 'ui.analysis_review_node_prompt'), 'Changed.');
  createButton(m).click(); await dom.tick();
  const [a, b] = m.calls.create;
  assert.notEqual(a.opId, b.opId);
  assert.equal(b.approval.revision, a.approval.revision + 1);
  assert.notEqual(a.approval.digest, b.approval.digest);
  assert.equal(b.draft.nodes.find(n => n.draftId === 'b').savedPrompt, 'Changed.');
});

test('KF13: an invalid draft cannot be created from the UI (empty title, reference syntax in a title); a prompt is no longer required', async () => {
  // Analysis tree v2: topic cards carry no saved prompt, so a new node with an empty prompt is valid (T3b will drop the prompt field).
  const m = await open();
  btn(m, 'ui.analysis_review_add_child').click();
  assert.equal(label(m, 'ui.analysis_review_node_title').value, t('ui.analysis_review_new_topic'));
  assert.equal(createButton(m).disabled, false);
  typeInto(label(m, 'ui.analysis_review_node_title'), '  ');
  assert.equal(createButton(m).disabled, true);
  createButton(m).click(); await dom.tick();
  assert.equal(m.calls.create.length, 0);
  typeInto(label(m, 'ui.analysis_review_node_title'), 'See [[Secret note]]');
  assert.equal(createButton(m).disabled, true);
  typeInto(label(m, 'ui.analysis_review_node_title'), 'Fine title');
  assert.equal(createButton(m).disabled, false);
});

test('KF16: the user edit wins: the created request carries the edited titles, prompts, order and map title', async () => {
  const m = await open();
  typeInto(label(m, 'ui.analysis_review_map_title'), 'My map');
  select(m, 'Risk'); btn(m, 'ui.analysis_review_move_up').click();
  assert.deepEqual(rows(m).map(r => r.text), ['Root question', 'Risk', 'Cost']);
  typeInto(label(m, 'ui.analysis_review_node_title'), 'Risks');
  btn(m, 'ui.analysis_review_add_child').click();
  typeInto(label(m, 'ui.analysis_review_node_title'), 'Mitigation'); typeInto(label(m, 'ui.analysis_review_node_prompt'), 'Mitigate.');
  select(m, 'Cost'); btn(m, 'ui.analysis_review_delete').click();
  assert.deepEqual(rows(m).map(r => [r.text, r.attrs['aria-level']]), [['Root question', '1'], ['Risks', '2'], ['Mitigation', '3']]);
  assert.deepEqual(issues(m), [t('ui.analysis_issue_framework_missing', 'Cost')]);   // the framework dimension was deleted
  select(m, 'Risks'); btn(m, 'ui.analysis_review_add_child').click();               // keep it valid: re-add Cost
  typeInto(label(m, 'ui.analysis_review_node_title'), 'Cost'); typeInto(label(m, 'ui.analysis_review_node_prompt'), 'Cost again.');
  createButton(m).click(); await dom.tick();
  const sent = plain(m.calls.create[0].draft);
  assert.equal(sent.proposedMapTitle, 'My map');
  assert.deepEqual(sent.nodes.map(n => n.title), ['Root question', 'Risks', 'Mitigation', 'Cost']);
  assert.equal(sent.nodes[1].draftId, 'b');
});

test('KF17: a stale source makes the draft read-only with a Rebuild; Rebuild builds again', async () => {
  const m = await open({ create: async () => { throw new commit.CommitStaleError({ ok: false, changed: ['x'] }); } });
  createButton(m).click(); await dom.tick();
  assert.equal(banner(m), t('ui.analysis_review_stale'));
  assert.equal(createButton(m).hidden, true);
  for (const key of ['ui.analysis_review_node_title', 'ui.analysis_review_node_prompt', 'ui.analysis_review_map_title']) assert.equal(label(m, key).disabled, true);
  for (const key of ['ui.analysis_review_add_child', 'ui.analysis_review_delete', 'ui.analysis_review_move_up', 'ui.analysis_review_move_down']) assert.equal(btn(m, key).disabled, true);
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
  assert.equal(label(m, 'ui.analysis_review_node_title').disabled, true);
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

test('KF23: tree is keyboard navigable; same-title topics are distinct by id; labels exist', async () => {
  const same = makeDraft({ nodes: [
    { draftId: 'r', parentDraftId: null, title: 'Root', savedPrompt: 'p' },
    { draftId: 'a', parentDraftId: 'r', title: 'Cost', savedPrompt: 'first' },
    { draftId: 'b', parentDraftId: 'r', title: 'Cost', savedPrompt: 'second' }
  ], requiredFrameworkCoverage: [] });
  const m = await open({ result: same });
  const key = (row, k) => row.keydown({ key: k });
  assert.equal(rows(m)[0].attrs['aria-selected'], 'true');
  assert.equal(rows(m)[0].attrs.tabindex, '0');
  key(rows(m)[0], 'ArrowDown');
  assert.equal(rows(m)[1].attrs['aria-selected'], 'true');
  assert.equal(dom.focusedNow().dataset.draftId, 'a');
  key(rows(m)[1], 'ArrowDown');
  assert.equal(label(m, 'ui.analysis_review_node_prompt').value, 'second');
  typeInto(label(m, 'ui.analysis_review_node_prompt'), 'second edited');
  key(rows(m)[2], 'ArrowUp'); key(rows(m)[1], 'Home');
  assert.equal(label(m, 'ui.analysis_review_node_prompt').value, 'p');
  key(rows(m)[0], 'End');
  assert.equal(dom.focusedNow().dataset.draftId, 'b');
  const prompts = plain(JSON.parse(JSON.stringify(m.modal.draft.result.draft.nodes))).map(n => n.savedPrompt);
  assert.deepEqual(prompts, ['p', 'first', 'second']);   // the original draft object is untouched
  for (const k of ['ui.analysis_review_map_title', 'ui.analysis_review_tree', 'ui.analysis_review_node_title', 'ui.analysis_review_node_prompt']) assert.ok(label(m, k), k);
  createButton(m).click(); await dom.tick();
  assert.deepEqual(plain(m.calls.create[0].draft.nodes).map(n => n.savedPrompt), ['p', 'first', 'second edited']);
});

test('closing with an edited, uncreated draft warns first (Cancel and Escape); a second request discards; no write', async () => {
  const m = await open();
  select(m, 'Risk'); typeInto(label(m, 'ui.analysis_review_node_prompt'), 'Edited and not created.');
  const cancel = dom.button(m.modal.modalEl, t('ui.cancel'));
  cancel.click();
  assert.equal(m.modal.closeCount, 0);
  assert.equal(m.modal.isOpen, true);
  assert.equal(cancel.text, t('ui.discard_confirm'));
  assert.ok(dom.texts(m.modal.modalEl).includes(t('ui.discard_confirm_hint')));
  assert.equal(label(m, 'ui.analysis_review_node_prompt').value, 'Edited and not created.', 'the edit is still there after the warning');
  cancel.click();
  assert.equal(m.modal.closeCount, 1);
  assert.equal(m.calls.create.length, 0);
  const e = await open();
  select(e, 'Risk'); typeInto(label(e, 'ui.analysis_review_node_prompt'), 'Edited.');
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
const ROOT_ONLY = () => [{ draftId: 'r', parentDraftId: null, title: 'Single evidence', savedPrompt: 'Collect the 2024 revenue of Acme from its filings; say when no data exists.' }];
const singleResult = () => makeDraft({ nodes: ROOT_ONLY(), requiredFrameworkCoverage: [], warnings: [] });

test('spec 6 zero-child root: the warning says it is one evidence task with no synthesis; the first Create asks to confirm and writes nothing', async () => {
  const m = await open({ result: singleResult() });
  assert.ok(dom.texts(m.el).includes(t('ui.analysis_issue_root_has_no_children')));
  assert.match(t('ui.analysis_issue_root_has_no_children'), /evidence task/i);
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
  typeInto(label(m, 'ui.analysis_review_node_prompt'), 'Collect the 2023 revenue of Acme; say when no data exists.');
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
