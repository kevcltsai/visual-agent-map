// Map structure proposals (Phase C): the proposal list's kinds, the AI outline generator in the import window and
// in quick-explore, and applying tree and title suggestions. Dialogs run against tests/support-dom.cjs; the AI is a fake.
const assert = require('node:assert/strict');
const { test, integrationTest, load, plain, obsidian } = require('../support.cjs');
const dom = require('../support-dom.cjs');
const { hasCls, element, find, findAll, button, tick } = dom;

// ---- C1: proposal kinds ----------------------------------------------------------------------------------------
const proposals = () => load('experiences/visual-map/modals.ts', { obsidian });

test('proposal list: add, move, merge and remove each show their kind and reason', () => {
  const { renderProposalList } = proposals();
  const parent = element('div');
  renderProposalList(parent, [
    { kind: 'add', title: 'Sleep stages', task: 't', contribution: '', parentTitle: '', reason: 'The branch lacks the basics.' },
    { kind: 'move', title: 'Naps', task: '', contribution: '', parentTitle: '', reason: 'Belongs under habits.', destination: 'Habits' },
    { kind: 'merge', title: 'REM', task: '', contribution: '', parentTitle: '', reason: 'Same as dreaming.', destination: 'Dreaming' },
    { kind: 'remove', title: 'Misc', task: '', contribution: '', parentTitle: '', reason: 'Adds nothing.' }
  ], () => {});
  const rows = findAll(parent, i => hasCls(i, 'vam-proposal'));
  assert.deepEqual(rows.map(row => find(row, i => hasCls(i, 'vam-proposal-kind')).text), ['Add', 'Move', 'Merge', 'Remove']);
  assert.deepEqual(rows.map(row => find(row, i => hasCls(i, 'vam-proposal-kind')).cls.split(' ')[1]), ['vam-proposal-kind-add', 'vam-proposal-kind-move', 'vam-proposal-kind-merge', 'vam-proposal-kind-remove']);
  assert.deepEqual(rows.map(row => find(row, i => hasCls(i, 'vam-proposal-reason')).text), ['The branch lacks the basics.', 'Belongs under habits.', 'Same as dreaming.', 'Adds nothing.']);
  assert.equal(find(rows[1], i => hasCls(i, 'vam-proposal-destination')).text, 'To: Habits');
  assert.equal(find(rows[2], i => hasCls(i, 'vam-proposal-destination')).text, 'Into: Dreaming');
  // Only a new topic can be renamed or given a task; the others name an existing card.
  assert.deepEqual(rows.map(row => find(row, i => hasCls(i, 'vam-proposal-title')).readOnly), [false, true, true, true]);
  assert.deepEqual(rows.map(row => !!find(row, i => hasCls(i, 'vam-proposal-more'))), [true, false, false, false]);
});

test('proposal list: an add-only list renders as before, with no kind badge or reason', () => {
  const { renderProposalList } = proposals();
  const parent = element('div');
  const list = renderProposalList(parent, [{ title: 'Heat', task: 'Why', contribution: 'Base', parentTitle: '' }], () => {});
  assert.equal(find(parent, i => hasCls(i, 'vam-proposal-kind') || hasCls(i, 'vam-proposal-reason') || hasCls(i, 'vam-proposal-destination')), undefined);
  assert.ok(find(parent, i => hasCls(i, 'vam-proposal-more')));
  assert.equal(JSON.stringify(list.selected()), JSON.stringify([{ title: 'Heat', task: 'Why', contribution: 'Base', parentTitle: '' }]));
});

test('proposal list: keyed rows link children by key, so repeated titles stay in their own branch', () => {
  const { renderProposalList } = proposals();
  const parent = element('div');
  const list = renderProposalList(parent, [
    { key: '1', parentKey: '', title: 'Body', task: '', contribution: '' },
    { key: '2', parentKey: '1', title: 'Definition', task: '', contribution: '' },
    { key: '3', parentKey: '', title: 'Mind', task: '', contribution: '' },
    { key: '4', parentKey: '3', title: 'Definition', task: '', contribution: '' }
  ], () => {}, { compact: true });
  const rows = findAll(parent, i => hasCls(i, 'vam-proposal'));
  assert.deepEqual(rows.map(row => find(row, i => hasCls(i, 'vam-proposal-title')).value), ['Body', 'Definition', 'Mind', 'Definition']);
  assert.equal(find(parent, i => hasCls(i, 'vam-proposal-more')), undefined, 'compact rows have no details');
  const checks = findAll(parent, i => i.type === 'checkbox');
  checks[2].checked = false; checks[2].change();
  assert.deepEqual(checks.map(c => c.checked), [true, true, false, false], 'only the second Definition follows its parent');
  assert.equal(JSON.stringify(list.selected().map(item => [item.key, item.parentKey, item.title, item.parentTitle])), JSON.stringify([['1', '', 'Body', ''], ['2', '1', 'Definition', 'Body']]));
});

test('proposal list: review mode has no checkboxes and hands each row to the caller', () => {
  const { renderProposalList } = proposals();
  const parent = element('div');
  const handed = [];
  renderProposalList(parent, [
    { kind: 'remove', title: 'Misc', task: '', contribution: '', reason: 'r' },
    { kind: 'add', title: 'New', task: '', contribution: '', reason: 'r' }
  ], () => {}, { compact: true, apply: (item, row) => { handed.push(item.title); row.head.createEl('button', { text: 'Apply' }); } });
  assert.deepEqual(handed, ['Misc', 'New']);
  assert.ok(findAll(parent, i => i.type === 'checkbox').every(c => c.hidden && !c.checked));
  assert.equal(find(parent, i => hasCls(i, 'vam-proposal-toolbar')).hidden, true);
  assert.equal(findAll(parent, i => i.tag === 'button' && i.text === 'Apply').length, 2);
});

integrationTest('the plugin constructs the outline generator next to reframing', () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const plugin = new Plugin();
  assert.equal(plugin.outlineGeneration.constructor.name, 'OutlineGenerationService');
  assert.equal(typeof plugin.outlineGeneration.generate, 'function');
});


// ---- C2: AI outline in the import window ------------------------------------------------------------------------
function importHarness({ generate, presets = [], initialTopic = 'Sleep', language = 'en', prefill } = {}) {
  const Modal = dom.makeModal();
  const notices = [];
  const mod = load('experiences/visual-map/outline-import-modal.ts', { obsidian: { ...obsidian, Modal, Notice: class { constructor(m) { notices.push(m); } } } });
  const host = { settings: { language, promptPresets: presets }, saves: 0, async saveSettings() { this.saves++; } };
  const requests = [], created = [], startedInputs = [];
  // Owner decision 2026-10-19: the host calls `started` once AI starts (usage confirmed); the window then hides itself.
  const generator = { presets: host, initialTopic, ...(prefill ? { prefill } : {}), generate: generate ?? (async (request, _signal, started) => { requests.push(request); startedInputs.push(started()); return '# Sleep\n## Stages\n### REM\n'; }) };
  // T6 P2: the user's own styles are style files (file:<name>) in the one-line style choice.
  const part = name => ({ name });
  const styles = { refresh: async () => {}, recipes: () => [{ ref: 'file:Template one', kind: 'file', name: 'Template one', fileName: 'Template one.md', structure: part('Standard'), voice: part('Academic rigor'), format: part('Standard'), update: 'merge', issues: [] }], openRecipe: async () => {} };
  const modal = new mod.OutlineImportModal({}, async request => { created.push(request); }, { map: 'editable', selected: { id: 'n1', title: 'Sleep' } }, 'under', generator, { styles });
  modal.open();
  const ai = find(modal.contentEl, i => i.tag === 'details' && hasCls(i, 'vam-outline-ai'));
  const status = () => find(ai, i => hasCls(i, 'vam-outline-ai-status')).text;
  const textarea = () => find(modal.contentEl, i => hasCls(i, 'vam-outline-text'));
  return { modal, host, mod, requests, created, startedInputs, ai, status, textarea, notices };
}
const byLabel = (root, label) => find(root, i => i.attrs['aria-label'] === label);

test('outline import: Generate hides the window once AI starts; the result comes back by reopening, and nothing is added until the user confirms (a, e)', async () => {
  const h = importHarness({ presets: [{ id: 'mine', kind: 'outline', name: 'Mine', text: 'Short tree for {research topic}' }, { id: 'tone', kind: 'tone', name: 'Tone', text: 'x' }] });
  assert.equal(find(h.ai, i => i.tag === 'summary').text, 'Generate an outline with AI');
  assert.equal(byLabel(h.ai, 'Research topic').value, 'Sleep', 'the selected topic is offered');
  const select = byLabel(h.ai, 'Outline preset');
  assert.deepEqual(plain(select.children.map(o => o.text)), ['Knowledge tree generator', 'Mine'], 'outline presets only');
  assert.equal(select.value, 'knowledge-tree');
  // Unsaved preset text, a research choice and the placement are all part of the run.
  byLabel(h.ai, 'Preset instructions').value = 'Unsaved wording';
  find(h.modal.contentEl, i => i.type === 'checkbox' && hasCls(i.parent ?? {}, 'vam-outline-check')).checked = true;
  button(h.ai, 'Generate outline').click(); await tick();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].topic, 'Sleep');
  assert.match(h.requests[0].presetText, /Unsaved wording/);
  assert.equal(h.modal.closeCount, 1, 'the window hid itself once the host said AI started');
  assert.equal(h.textarea().value, '', 'the hidden window is not written');
  assert.deepEqual(h.created, [], 'generating writes nothing');
  assert.deepEqual(plain(h.startedInputs[0]), { topic: 'Sleep', presetId: 'knowledge-tree', presetText: 'Unsaved wording', placement: 'under', target: { map: 'editable', selected: { id: 'n1', title: 'Sleep' } }, shallow: true });
  // Reopened by the host with the result: every input is back and the box is filled.
  const reopened = importHarness({ prefill: { inputs: h.startedInputs[0], markdown: '# Sleep\n## Stages\n### REM\n' } });
  assert.equal(byLabel(reopened.ai, 'Research topic').value, 'Sleep');
  assert.equal(byLabel(reopened.ai, 'Preset instructions').value, 'Unsaved wording', 'the unsaved preset text is restored');
  assert.equal(find(reopened.modal.contentEl, i => i.type === 'checkbox' && hasCls(i.parent ?? {}, 'vam-outline-check')).checked, true, 'shallow research is restored');
  assert.equal(reopened.textarea().value, '# Sleep\n## Stages\n### REM');
  assert.ok(find(reopened.modal.contentEl, i => i.text === '3 cards, 3 levels'), 'previewed like pasted text');
  assert.equal(reopened.status(), '3 headings filled in below. Edit them before adding.');
  assert.deepEqual(reopened.created, [], 'reopening writes nothing');
  // The user edits the result before adding it.
  reopened.textarea().value = '# Sleep\n## Stages'; reopened.textarea().fire('input');
  button(reopened.modal.modalEl, 'Add to mind map').click(); await tick();
  assert.deepEqual(plain(reopened.created[0].nodes.map(node => node.title)), ['Sleep', 'Stages']);
  assert.equal(reopened.created[0].source, null);
});

test('outline import: the note style chosen when AI starts is kept in the draft inputs as noteStyle and restored on the reopened window (was: template and tone inputs and a Custom: X · Y entry; Q18, D2)', async () => {
  const h = importHarness();
  find(h.modal.contentEl, i => i.type === 'checkbox' && hasCls(i.parent ?? {}, 'vam-outline-check')).checked = true;
  const open = root => { button(root, 'Use another style this time').click(); return byLabel(root, 'Note style for this run'); };
  const style = open(h.modal.contentEl); style.value = 'file:Template one'; style.fire('change');
  button(h.ai, 'Generate outline').click(); await tick();
  assert.equal(h.startedInputs[0].noteStyle, 'file:Template one');
  assert.equal('template' in h.startedInputs[0], false); assert.equal('tone' in h.startedInputs[0], false);
  const reopened = importHarness({ prefill: { inputs: h.startedInputs[0], markdown: '# Sleep\n## Stages' } });
  assert.equal(byLabel(reopened.modal.contentEl, 'Note style for this run').value, 'file:Template one');
  assert.equal(button(reopened.modal.contentEl, 'Go back to the original style').attrs['aria-expanded'], 'true', 'the choice comes back opened');
  // A style that is gone is not selected: the line falls back to "Follow the card type".
  const gone = importHarness({ prefill: { inputs: { ...h.startedInputs[0], noteStyle: 'file:Gone' }, markdown: '# Sleep\n## Stages' } });
  assert.equal(byLabel(gone.modal.contentEl, 'Note style for this run').value, '');
  // Nothing chosen: the draft inputs carry no style.
  const none = importHarness(); button(none.ai, 'Generate outline').click(); await tick();
  assert.equal('noteStyle' in none.startedInputs[0], false);
});

test('outline import: an empty topic, a failure before AI starts and Stop each leave the outline box alone and say why; the window stays open', async () => {
  const empty = importHarness({ initialTopic: '' });
  button(empty.ai, 'Generate outline').click(); await tick();
  assert.equal(empty.requests.length, 0); assert.equal(empty.status(), 'Enter a research topic before generating an outline.');
  // A decline or any failure before AI starts never calls `started`: the window stays with the reason.
  const bad = importHarness({ generate: async () => { throw new Error('The outline generation did not start.'); } });
  bad.textarea().value = '# Mine'; bad.textarea().fire('input');
  button(bad.ai, 'Generate outline').click(); await tick();
  assert.equal(bad.textarea().value, '# Mine');
  assert.match(bad.status(), /did not start/);
  assert.equal(bad.modal.closeCount, 0);
  let signal;
  const stop = importHarness({ generate: (_request, s) => { signal = s; return new Promise((_resolve, reject) => s.addEventListener('abort', () => reject(new Error('aborted')))); } });
  button(stop.ai, 'Generate outline').click(); await tick();
  assert.equal(stop.status(), 'AI is writing the outline…');
  button(stop.ai, 'Stop').click(); await tick();
  assert.equal(signal.aborted, true); assert.equal(stop.status(), 'Outline generation stopped.');
  assert.ok(button(stop.ai, 'Generate outline'), 'ready to run again');
  const closing = importHarness({ generate: (_request, s) => { signal = s; return new Promise(() => {}); } });
  button(closing.ai, 'Generate outline').click(); closing.modal.close();
  assert.equal(signal.aborted, true, 'closing the window before AI started stops the generation');
  // After AI started the window hid itself; closing it again does not stop the run (c) and a late result is not written.
  let late, hiddenSignal;
  const hidden = importHarness({ generate: (_request, s, started) => { hiddenSignal = s; started(); return new Promise(resolve => { late = resolve; }); } });
  button(hidden.ai, 'Generate outline').click(); await tick();
  assert.equal(hidden.modal.closeCount, 1); hidden.modal.close();
  assert.equal(hiddenSignal.aborted, false, 'the hidden run is stopped from the status bar, not by the window');
  late('# Late\n'); await tick(); await tick();
  assert.equal(hidden.textarea().value, ''); assert.equal(hidden.status(), 'AI is writing the outline…', 'nothing is written into the hidden window');
});

test('outline import: presets can be edited for one run, saved as a new preset, saved and deleted (asks twice)', async () => {
  const h = importHarness();
  const select = byLabel(h.ai, 'Outline preset');
  const editor = find(h.ai, i => hasCls(i, 'vam-outline-ai-editor'));
  assert.equal(editor.hidden, true);
  button(h.ai, 'Edit').click();
  assert.equal(editor.hidden, false);
  const text = byLabel(editor, 'Preset instructions'), name = byLabel(editor, 'Preset name');
  assert.equal(button(editor, 'Save').disabled, true, 'a built-in cannot be overwritten');
  assert.equal(button(h.ai, 'Delete').disabled, true, 'nor deleted');
  assert.equal(name.value, 'Knowledge tree generator copy');
  // An unsaved edit is used for the next run only.
  text.value = 'Edited for {research topic}';
  button(h.ai, 'Generate outline').click(); await tick();
  assert.equal(h.requests[0].presetText, 'Edited for {research topic}');
  assert.equal(h.host.saves, 0);
  // Save as a new custom preset; it becomes the selection.
  name.value = 'Brief tree';
  button(editor, 'Save as new preset').click(); await tick();
  assert.deepEqual(plain(h.host.settings.promptPresets.map(p => [p.kind, p.name, p.text])), [['outline', 'Brief tree', 'Edited for {research topic}']]);
  const id = h.host.settings.promptPresets[0].id;
  assert.equal(select.value, id); assert.equal(h.status(), 'Preset saved.');
  // Edit and save the custom one.
  assert.equal(button(editor, 'Save').disabled, false);
  byLabel(editor, 'Preset instructions').value = 'Tighter'; byLabel(editor, 'Preset name').value = 'Brief';
  button(editor, 'Save').click(); await tick();
  assert.deepEqual(plain(h.host.settings.promptPresets[0]), { id, kind: 'outline', name: 'Brief', text: 'Tighter' });
  // Delete asks twice.
  const remove = button(h.ai, 'Delete');
  remove.click(); await tick();
  assert.equal(h.host.settings.promptPresets.length, 1, 'the first press only arms');
  assert.equal(remove.text, 'Delete preset?');
  assert.match(h.status(), /Press again within 5 seconds/);
  remove.click(); await tick();
  assert.deepEqual(plain(h.host.settings.promptPresets), []);
  assert.equal(select.value, 'knowledge-tree');
  assert.equal(h.host.saves, 3);
  h.modal.close();
});

test('built-in outline presets put the topic into their placeholder in both languages', () => {
  const presets = load('ai/prompt-presets.ts');
  const outline = load('core/outline-generation-service.ts', { obsidian });
  for (const language of ['en', 'zh-TW']) {
    const [preset] = presets.builtinPresets(language, 'outline');
    const text = outline.applyTopicToPreset(preset.text, 'Sleep', language);
    assert.ok(text.includes('"Sleep"'), language);
    assert.equal(text.includes(outline.OUTLINE_TOPIC_PLACEHOLDERS[language === 'en' ? 1 : 0]), false, `${language}: no placeholder left`);
  }
});

const outlineNodes = (markdown) => plain(load('experiences/visual-map/outline-import.ts', { obsidian }).parseOutline(markdown).nodes);









test('outline proposals round-trip: the root is dropped, keys keep repeated titles apart, parents come first', () => {
  const { outlineProposals, proposalOutline } = load('experiences/visual-map/modals.ts', { obsidian });
  const items = outlineProposals(outlineNodes('# Root\n## A\n### Same\n## B\n### Same'));
  assert.equal(JSON.stringify(items.map(i => [i.key, i.parentKey, i.title])), JSON.stringify([['1', '', 'A'], ['2', '1', 'Same'], ['3', '', 'B'], ['4', '3', 'Same']]));
  const nodes = proposalOutline([items[2], items[3]]);
  assert.equal(JSON.stringify(nodes.map(n => [n.index, n.title, n.parent, n.level])), JSON.stringify([[0, 'B', null, 1], [1, 'Same', 0, 2]]));
  assert.throws(() => proposalOutline([items[3]]), /parent/);
});

// ---- C3: applying suggestions -------------------------------------------------------------------------------------
const { fixture, core, DEFAULT_SETTINGS, withExpansionCoordinator, until } = require('../support.cjs');

// The title suggestion window alone, against a fake host.
function windowHarness({ stale = () => null, apply, keep } = {}) {
  const Modal = dom.makeModal();
  const mod = load('experiences/visual-map/structure-review-modal.ts', { obsidian: { ...obsidian, Modal } });
  const calls = { apply: [], keep: [], highlight: [] };
  const titles = { root: 'Sleep', a: 'Body', b: 'Mind' };
  const host = {
    suggestions: renameSuggestions,
    keep: keep ?? (async suggestion => { calls.keep.push(suggestion.targetId); }),
    titleOf: id => titles[id] ?? '',
    staleReason: suggestion => stale(suggestion),
    apply: apply ?? (async (suggestion, title) => { calls.apply.push([suggestion.kind, title]); }),
    highlight: ids => calls.highlight.push([...ids])
  };
  const modal = new mod.StructureReviewModal({}, host);
  modal.open();
  const rows = () => findAll(modal.contentEl, i => hasCls(i, 'vam-proposal'));
  const applyOf = row => find(row, i => i.tag === 'button' && hasCls(i, 'vam-structure-apply'));
  const noteOf = row => find(row, i => hasCls(i, 'vam-structure-note')).text;
  return { modal, host, calls, rows, applyOf, noteOf };
}

const renameSuggestions = [
  { kind: 'rename', targetId: 'a', title: 'Body is not the cause', reason: 'The run found the claim does not hold.', basis: { targetTitle: 'Body', targetParentId: 'root' } },
  { kind: 'rename', targetId: 'b', title: 'Mind in sleep', reason: 'The findings are about the mind.', basis: { targetTitle: 'Mind', targetParentId: 'root' } }
];
test('title suggestion window: its own heading, Apply and Keep per row naming the card, no AI hint; Apply sends the (editable) new title, Keep drops the suggestion', async () => {
  const h = windowHarness();
  assert.equal(h.modal.titleEl.text, 'Title suggestions');
  const [first, second] = h.rows();
  assert.deepEqual(h.rows().map(row => find(row, i => hasCls(i, 'vam-proposal-kind')).text.length > 0), [true, true]);
  assert.deepEqual(h.rows().map(row => find(row, i => hasCls(i, 'vam-proposal-title')).value), ['Body is not the cause', 'Mind in sleep']);
  assert.deepEqual(h.rows().map(row => find(row, i => hasCls(i, 'vam-proposal-reason')).text), ['The run found the claim does not hold.', 'The findings are about the mind.']);
  const keepOf = row => find(row, i => i.tag === 'button' && hasCls(i, 'vam-structure-keep'));
  assert.equal(h.applyOf(first).attrs['aria-label'], 'Apply title suggestion: Body');
  assert.equal(keepOf(first).attrs['aria-label'], 'Keep title: Body');
  assert.equal(keepOf(first).text, 'Keep title');
  assert.equal(find(first, i => hasCls(i, 'vam-proposal-title')).readOnly, false, 'the suggested title can be edited first');
  assert.deepEqual(h.calls.highlight.at(-1), ['a', 'b']);
  const input = find(first, i => hasCls(i, 'vam-proposal-title'));
  input.value = '   '; h.applyOf(first).click(); await tick();
  assert.deepEqual(h.calls.apply, [], 'an empty title is not sent'); assert.ok(h.noteOf(first).length > 0);
  input.value = 'Body is not enough'; h.applyOf(first).click(); await tick(); await tick();
  assert.deepEqual(h.calls.apply, [['rename', 'Body is not enough']]);
  assert.equal(h.applyOf(first).disabled, true); assert.equal(keepOf(first).disabled, true, 'a settled row has no Keep');
  keepOf(second).click(); await tick(); await tick();
  assert.deepEqual(h.calls.keep, ['b']); assert.deepEqual(h.calls.apply.length, 1, 'Keep applies nothing');
  assert.ok(hasCls(second, 'is-applied')); assert.equal(h.applyOf(second).disabled, true); assert.equal(keepOf(second).disabled, true);
  assert.equal(h.noteOf(second), 'Kept the title. Undo reverts this change.');
  assert.deepEqual(h.calls.highlight.at(-1), [], 'settled rows are no longer marked');
});

test('title suggestion window: a stale row (card changed, locked or busy) disables Apply and Keep and shows the reason; a failed Keep shows its message and leaves the row open', async () => {
  let reason = null;
  const h = windowHarness({ stale: suggestion => (suggestion.targetId === 'a' ? reason : null), keep: async () => { throw new Error('write refused'); } });
  const [first, second] = h.rows();
  const keepOf = row => find(row, i => i.tag === 'button' && hasCls(i, 'vam-structure-keep'));
  assert.equal(h.applyOf(first).disabled, false); assert.equal(keepOf(first).disabled, false);
  reason = 'This card changed since the suggestion.';
  h.applyOf(first).click(); await tick();
  assert.equal(h.applyOf(first).disabled, true); assert.equal(keepOf(first).disabled, true); assert.equal(h.noteOf(first), reason); assert.ok(hasCls(first, 'is-stale'));
  assert.deepEqual(h.calls.apply, [], 'a stale row sends nothing');
  assert.deepEqual(h.calls.highlight.at(-1), ['b'], 'a stale row is no longer marked');
  keepOf(second).click(); await tick(); await tick();
  assert.equal(h.noteOf(second), 'write refused'); assert.equal(keepOf(second).disabled, false); assert.ok(!hasCls(second, 'is-applied'));
});

test('title suggestion window: the first suggestion takes the focus, a failed Apply leaves it applicable, the applied button names the sent title and closing clears the marks', async () => {
  let fail = true;
  const h = windowHarness({ apply: async () => { if (fail) throw new Error('Disk is read-only'); } });
  const [first] = h.rows();
  assert.equal(h.applyOf(first).focused, true, 'the first suggestion takes the focus');
  h.applyOf(first).click(); await tick(); await tick();
  assert.equal(h.noteOf(first), 'Disk is read-only'); assert.equal(h.applyOf(first).disabled, false); assert.ok(!hasCls(first, 'is-applied'));
  fail = false;
  const name = find(first, i => hasCls(i, 'vam-proposal-title'));
  name.value = 'Body matters'; name.input();
  h.applyOf(first).click(); await tick(); await tick();
  assert.equal(h.applyOf(first).attrs['aria-label'], 'Applied: Body matters');
  h.modal.close();
  assert.deepEqual(h.calls.highlight.at(-1), [], 'closing clears the marks');
});

// The real view and repository.
class Setting {
  constructor(el) { this.el = el; }
  setName() { return this; } setDesc() { return this; }
  addButton(callback) { const b = { setButtonText(text) { this.text = text; return this; }, onClick(fn) { this.run = fn; return this; }, setDestructive() { return this; } }; callback(b); (this.el.choiceButtons ??= []).push(b); return this; }
}
async function viewHarness() {
  const { repo, app } = fixture('en');
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'Sleep map', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  const ids = {};
  const add = async (key, title, parent) => {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, mapPath, parent ? 'inherited' : 'workspace');
    Object.assign(created, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + mapDoc.nodes.length * 200 });
    mapDoc.nodes.push(created); ids[key] = created.id;
    return created;
  };
  await add('root', 'Sleep'); await add('a', 'Body', 'root'); await add('b', 'Mind', 'root'); await add('c', 'REM', 'a');
  await add('d', 'Dreams', 'b'); await add('e', 'Misc', 'root'); await add('f', 'Leftover', 'e');
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const body = mapDoc.nodes.find(n => n.id === ids.a);
  await repo.updateNote(body.path, { summary: 'How the body sleeps.', detail: '### Findings\n\nSECRET FULL NOTE BODY' });
  const opened = [], notices = [];
  const Base = dom.makeModal();
  class Modal extends Base { open() { opened.push(this); super.open(); } }
  const plugin = withExpansionCoordinator({ repo, settings, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, rebuildDerivedData: () => repo.rebuildDerivedData(), mutate: async work => work(), releaseOutline() {}, confirmAiUsage: async (_model, run) => { await run(); return true; } });
  const Notice = class { constructor(m) { notices.push(m); } };
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Modal, Setting, Notice } });
  const view = new VisualAgentMapView({ app }, plugin);
  const reload = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  view.path = mapPath; view.map = await repo.readMap(mapPath); view.render = () => {}; view.mapCamera.focusNode = () => {}; view.mapWrite.hydrate = reload;
  await reload();
  const cards = new Map(view.map.nodes.map(n => [n.id, element('div', 'vam-node')]));
  for (const [id, card] of cards) view.mapCanvas.cardEls.set(id, card);
  const saved = async () => (await repo.readMap(mapPath)).nodes;
  const parentOf = async key => (await saved()).find(n => n.id === ids[key])?.parentId;
  // A suggestion applied the way an accepted tree proposal applies one, stale-checked against the map and titles of now.
  const { buildStructureReviewNodes, isSuggestionStale } = load('core/steps/structure-review/step.ts');
  const staleReason = suggestion => isSuggestionStale(suggestion, buildStructureReviewNodes(view.map.nodes, id => ({ title: view.notes.get(id)?.title ?? '', summary: '', status: '' }), null)) ? 'out of date' : null;
  const suggestion = (kind, key, extra = {}) => ({ kind, targetId: ids[key], reason: 'r', basis: { targetTitle: view.notes.get(ids[key]).title, targetParentId: view.map.nodes.find(n => n.id === ids[key]).parentId }, ...extra });
  const apply = (item, title = '') => view.reviewControl.applyStructureSuggestion(item, title, staleReason);
  const four = () => ({ add: suggestion('strengthen', 'root'), move: suggestion('move', 'c', { newParentId: ids.b }), merge: suggestion('merge', 'e', { mergeIntoId: ids.a }), remove: suggestion('reduce', 'd') });
  const choose = async label => {
    const dialog = opened.at(-1);
    const choice = dialog.contentEl.choiceButtons.find(b => b.text === label || b.text.startsWith(label + ' ('));
    assert.ok(choice, `choice ${label}`); choice.run();
    await until(() => true); await tick(); await tick(); await tick();
  };
  return { repo, app, view, plugin, ids, opened, notices, cards, saved, parentOf, apply, four, choose, mapPath };
}
const diffWorld = (a0, b0) => { const strip = j => JSON.stringify(JSON.parse(j).map(([k, v]) => [k, v.replace(/^updated: .*\n/gm, '').replace(/^updated: .*$/gm, '').replace(/^agent-map-id: .*\n/gm, '')])); const a = strip(a0), b = strip(b0); return diffWorld0(a, b); };
const diffWorld0 = (a, b) => { const A = new Map(JSON.parse(a)), B = new Map(JSON.parse(b)); const out = []; for (const k of new Set([...A.keys(), ...B.keys()])) { if (!A.has(k)) out.push('ADDED ' + k); else if (!B.has(k)) out.push('MISSING ' + k); else if (A.get(k) !== B.get(k)) { const x = A.get(k).split('\n'), y = B.get(k).split('\n'); out.push('CHANGED ' + k + JSON.stringify([A.get(k).slice(0,400), B.get(k).slice(0,400)]) + ': ' + x.filter(l => !y.includes(l)).join(' | ') + ' => ' + y.filter(l => !x.includes(l)).join(' | ')); } } return out.join('\n'); };
const world = async h => { const files = h.app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path)); const out = []; for (const f of files) out.push([f.path, await h.app.vault.read(f)]); return JSON.stringify(out); };
integrationTest('structure suggestions: add, move, merge and remove each apply as one undo step', async () => {
  const h = await viewHarness();
  const before = JSON.stringify((await h.saved()).map(n => [n.id, n.parentId]));
  const { add, move, merge, remove } = h.four();
  // Add: a new child of the root.
  await h.apply(add, 'Sleep hygiene');
  let nodes = await h.saved();
  const added = nodes.find(n => n.parentId === h.ids.root && !Object.values(h.ids).includes(n.id));
  assert.ok(added); assert.equal((await h.repo.readNote(added.path)).title, 'Sleep hygiene');
  await h.view.history.undo().undo();
  assert.equal(JSON.stringify((await h.saved()).map(n => [n.id, n.parentId])), before, 'one undo removes the added topic');
  // Move: REM goes under Mind.
  await h.apply(move);
  assert.equal(await h.parentOf('c'), h.ids.b);
  await h.view.history.undo().undo();
  assert.equal(await h.parentOf('c'), h.ids.a);
  // Merge: through the delete confirmation; Misc's subtopic moves to Body, Misc leaves the map.
  // The added topic's note was parked in Unassigned by its undo (D11a), so count only what the merge adds.
  const parkedBefore = (await h.repo.collectionFiles(h.mapPath, 'Unassigned')).length;
  assert.equal(parkedBefore, 1, 'the undone add parked its note');
  const merged = h.apply(merge); await tick();
  assert.equal(h.opened.at(-1).titleEl.text, 'Merge “Misc” into “Body”');
  await h.choose('Merge and remove “Misc”');
  assert.equal(await merged, true);
  nodes = await h.saved();
  assert.equal(nodes.some(n => n.id === h.ids.e), false);
  assert.equal(await h.parentOf('f'), h.ids.a);
  assert.equal((await h.repo.collectionFiles(h.mapPath, 'Unassigned')).length, parkedBefore + 1);
  await h.view.history.undo().undo();
  assert.equal(await h.parentOf('e'), h.ids.root); assert.equal(await h.parentOf('f'), h.ids.e);
  // Remove: the existing delete confirmation, entire branch.
  const removed = h.apply(remove); await tick();
  assert.equal(h.opened.at(-1).titleEl.text, 'Remove from map');
  await h.choose('Remove entire branch');
  assert.equal(await removed, true);
  assert.equal((await h.saved()).some(n => n.id === h.ids.d), false);
  await h.view.history.undo().undo();
  assert.equal(await h.parentOf('d'), h.ids.b);
  assert.equal(JSON.stringify((await h.saved()).map(n => [n.id, n.parentId])), before, 'every change undone');
});

integrationTest('structure suggestions: a stale one is blocked and a cancelled confirmation writes nothing', async () => {
  const h = await viewHarness();
  const before = JSON.stringify(await h.saved());
  const { move, merge, remove } = h.four();
  // REM is renamed after the suggestion was made, so the move is out of date.
  h.view.notes.get(h.ids.c).title = 'REM sleep';
  await assert.rejects(h.apply(move), /out of date/);
  assert.equal(JSON.stringify(await h.saved()), before, 'nothing written');
  // A card removed from the map makes its suggestion stale too.
  h.view.map.nodes = h.view.map.nodes.filter(n => n.id !== h.ids.d);
  await assert.rejects(h.apply(remove), /out of date/);
  h.view.map = await h.repo.readMap(h.mapPath);
  // Cancel the merge confirmation: nothing changes.
  const merged = h.apply(merge); await tick();
  h.opened.at(-1).close(); await tick(); await tick();
  assert.equal(await merged, false);
  assert.equal(JSON.stringify(await h.saved()), before);
  assert.equal(h.view.history.canUndo, false, 'no undo entry was recorded');
});

integrationTest('structure suggestions: a card renamed or moved while the remove or merge confirmation is open is checked again inside the write', async () => {
  const h = await viewHarness();
  const before = JSON.stringify(await h.saved());
  const { merge, remove } = h.four();
  // Remove: the confirmation opens, then Dreams is renamed before the user picks.
  const removed = assert.rejects(h.apply(remove), /out of date/); await tick();
  assert.equal(h.opened.at(-1).titleEl.text, 'Remove from map');
  h.view.notes.get(h.ids.d).title = 'Dream journal';
  await h.choose('Remove entire branch');
  await removed;
  assert.equal(JSON.stringify(await h.saved()), before, 'nothing written');
  // Merge: the confirmation opens, then Misc is moved under Mind before the user picks.
  const merged = assert.rejects(h.apply(merge), /out of date/); await tick();
  assert.equal(h.opened.at(-1).titleEl.text, 'Merge “Misc” into “Body”');
  h.view.map.nodes.find(n => n.id === h.ids.e).parentId = h.ids.b;
  await h.choose('Merge and remove “Misc”');
  await merged;
  assert.equal(JSON.stringify(await h.saved()), before, 'nothing written');
  assert.equal(h.view.history.canUndo, false, 'no undo entry was recorded');
});

integrationTest('structure suggestions: a cancelled remove or merge confirmation leaves the suggestion applicable', async () => {
  const h = await viewHarness();
  const w0 = await world(h);
  const { merge, remove } = h.four();
  for (const item of [remove, merge]) {
    const applied = h.apply(item); await tick();
    h.opened.at(-1).close(); await tick(); await tick();
    assert.equal(await applied, false);
    assert.equal(await world(h), w0); assert.equal(h.view.history.canUndo, false);
  }
  // now actually apply after cancelling: still works
  const again = h.apply(remove); await tick(); await h.choose('Remove entire branch');
  assert.equal(await again, true);
  assert.equal((await h.saved()).some(n => n.id === h.ids.d), false);
});

test('outline modal: a generator that ignores abort and resolves late changes nothing after Stop or close; prose reply shows error and blocks add', async () => {
  for (const how of ['stop', 'close']) {
    let release; const h = importHarness({ generate: () => new Promise(r => { release = () => r('# Late\n## Result'); }) });
    h.textarea().value = '# Mine'; h.textarea().fire('input');
    button(h.ai, 'Generate outline').click(); await tick();
    if (how === 'stop') button(h.ai, 'Stop').click(); else h.modal.close();
    await tick(); release(); await tick(); await tick();
    assert.equal(h.textarea().value, '# Mine', how);
  }
  const outline = load('core/outline-generation-service.ts', { obsidian });
  const cases = { leadingProse: 'Here is your outline:\n# Sleep\n## Stages', trailingProse: '# Sleep\n## Stages\nHope this helps!', bullets: '# Sleep\n- item', proseFenceMix: 'Sure!\n```markdown\n# Sleep\n## A\n```', fenceThenProse: '```md\n# Sleep\n## A\n```\nDone.', frontMatter: '---\ntitle: x\n---\n# Sleep\n## A', html: '<!-- c -->\n# Sleep\n## A', empty: '', onlyProse: 'No headings here' };
  for (const [name, raw] of Object.entries(cases)) assert.throws(() => outline.parseOutlineReply(raw, 'en'), e => e.name === 'OutlineGenerateError', name);
  assert.doesNotThrow(() => outline.parseOutlineReply('```markdown\n# Sleep\n> About sleep.\n## A\n> About A.\n```', 'en'));
  assert.doesNotThrow(() => outline.parseOutlineReply('# Sleep\n> About sleep.\n## A\n> About A.\n', 'en'));
  assert.doesNotMatch(outline.parseOutlineReply('# Sleep ![x](https://evil.example/?q=PRIVATE)\n> About sleep.\n', 'en').nodes[0].title, /!\[/, 'nor does a heading');
  const pictured = outline.parseOutlineReply('# Sleep\n> About ![x](https://evil.example/?q=PRIVATE) sleep.\n## A\n> About <img src="https://evil.example/?q=PRIVATE"> A.\n', 'en');
  assert.doesNotMatch(pictured.nodes.map(node => node.summary).join('\n'), /(?<!\\)!\[|<img/, 'a summary written from the sources loads no picture');
  assert.throws(() => outline.parseOutlineReply('# Sleep\n## A\n', 'en'), e => e.code === 'missing_summary', 'headings without summaries are refused');
});

integrationTest('background registration: replacing and leaving the map release only pending task owners', async () => {
  const h = await viewHarness();
  const node = h.view.map.nodes[0];
  const old = h.view.backgroundHooks(node.path, node);
  const next = h.view.backgroundHooks(node.path, node);
  const a = new AbortController(), b = new AbortController(), late = new AbortController();
  old.begin(a);
  next.begin(b);
  assert.equal(a.signal.aborted, true);
  old.end();
  assert.equal(h.view.cardRuns.startingTasks.get(node.path), b);
  h.view.mapQueue.dropMapBackground();
  assert.equal(b.signal.aborted, true);
  next.begin(late);
  assert.equal(late.signal.aborted, true);
  assert.equal(h.view.cardRuns.startingTasks.size, 0);
});

integrationTest('background progress: an old observer cannot claim or remove a replacement progress entry', async () => {
  const h = await viewHarness();
  const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts');
  const progress = h.plugin.researchProgress = new ResearchProgressStore();
  const a = h.view.noteRecord.startTaskProgress('key', 'model');
  a.observer.onAttempt('a', 1);
  a.end();
  const b = h.view.noteRecord.startTaskProgress('key', 'model');
  b.observer.onAttempt('b', 1);
  a.observer.onAttempt('obsolete', 2);
  a.end();
  assert.equal(progress.get('key').attemptId, 'b');
  b.end();
  assert.equal(progress.get('key'), undefined);
});

// ---- Tree proposals from a card research: list window, apply, locks, staleness --------------------------------------
const treeProposalsFor = ids => ({
  merge: { kind: 'merge', targetId: ids.e, mergeIntoId: ids.b, reason: 'Misc repeats Mind.', basis: { targetTitle: 'Misc', targetParentId: ids.root } },
  split: { kind: 'split', targetId: ids.a, titles: ['Brain', 'Muscles'], reason: 'Two ideas.', basis: { targetTitle: 'Body', targetParentId: ids.root } },
  move: { kind: 'move', targetId: ids.c, newParentId: ids.b, reason: 'REM is about the mind.', basis: { targetTitle: 'REM', targetParentId: ids.a } },
  add: { kind: 'strengthen', targetId: ids.root, title: 'Habits', reason: 'Habits are missing.', basis: { targetTitle: 'Sleep', targetParentId: null } }
});
async function treeHarness(kinds) {
  const h = await viewHarness();
  const all = treeProposalsFor(h.ids);
  h.store = new Map(); h.plugin.pendingTreeProposals = h.store;
  h.put = list => h.store.set('map-a', list.map(key => (typeof key === 'string' ? { ...all[key] } : key)));
  h.put(kinds);
  h.mapText = () => h.app.vault.adapter.read(h.mapPath);
  h.open = () => { h.view.reviewControl.openTreeProposals(); const modal = h.opened.at(-1); const rows = () => findAll(modal.contentEl, i => hasCls(i, 'vam-proposal')); return { modal, rows, click: (index, label) => button(rows()[index], label).click(), note: index => find(rows()[index], i => hasCls(i, 'vam-structure-note')).text, title: index => find(rows()[index], i => hasCls(i, 'vam-tree-proposal-title')).text }; };
  h.snapshot = async () => JSON.stringify((await h.saved()).map(n => [n.id, n.parentId]));
  h.noteText = async id => (await h.app.vault.adapter.read(h.view.map.nodes.find(n => n.id === id).path)).split('\n').filter(line => !line.includes('Child topics')).join('\n'); // the program's own Child topics links follow the new cards
  h.view.runAvailability.bookLock = () => ({ ai: false, structure: false });
  return h;
}
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

integrationTest('tree proposals: move, add and split each apply as one undo step and redo; the split leaves the card note byte for byte', async () => {
  const h = await treeHarness(['move', 'add', 'split']);
  const mapBefore = await h.mapText(), before = await h.snapshot(), bodyNote = await h.noteText(h.ids.a);
  const w = h.open();
  assert.equal(w.rows().length, 3);
  assert.equal(await h.mapText(), mapBefore, 'opening the window changes nothing');
  assert.equal(w.title(0), 'Move “REM” under “Mind”'); assert.equal(w.title(1), 'Add “Habits” under “Sleep”'); assert.equal(w.title(2), 'Split “Body”');
  for (const [index, check] of [[0, async () => assert.equal((await h.saved()).find(n => n.id === h.ids.c).parentId, h.ids.b)],
    [0, async () => assert.ok((await h.saved()).some(n => n.parentId === h.ids.root && !Object.values(h.ids).includes(n.id)))],
    [0, async () => assert.equal((await h.saved()).filter(n => n.parentId === h.ids.a).length, 2)]]) {
    const was = await h.snapshot();
    w.click(index, 'Apply'); await settle();
    await check();
    assert.notEqual(await h.snapshot(), was);
    const after = await h.snapshot();
    await h.view.history.undo().undo();
    assert.equal(await h.snapshot(), was, 'one undo reverts it whole');
    await h.view.history.redo().redo();
    assert.equal(await h.snapshot(), after, 'one redo applies it again');
    await h.view.history.undo().undo();
    assert.equal(await h.snapshot(), was);
    await h.view.history.redo().redo();
  }
  assert.equal(h.store.has('map-a'), false, 'applied proposals are gone');
  assert.equal(await h.noteText(h.ids.a), bodyNote, 'the split card own note is byte-identical');
  assert.equal(w.rows().length, 0);
  await h.view.history.undo().undo(); await h.view.history.undo().undo(); await h.view.history.undo().undo();
  assert.equal(await h.snapshot(), before);
  assert.equal(h.view.history.canUndo, false, 'exactly three undo steps');
});

integrationTest('tree proposals: Dismiss removes only that row; closing keeps the undecided rows and a new store reads them back', async () => {
  const h = await treeHarness([]);
  const files = {};
  const adapter = { async exists(p) { return p in files; }, async read(p) { return files[p]; }, async write(p, d) { files[p] = d; }, async rename(p, to) { files[to] = files[p]; delete files[p]; }, async remove(p) { delete files[p]; } };
  const { PendingSuggestions } = load('pending-suggestions.ts');
  const { isTreeProposal } = load('core/steps/structure-review/tree-proposals.ts');
  h.store = new PendingSuggestions(adapter, 'p.json', () => {}, isTreeProposal); h.plugin.pendingTreeProposals = h.store;
  h.put(['move', 'add', 'split']);
  const mapBefore = await h.mapText();
  const w = h.open();
  w.click(1, 'Dismiss'); await settle();
  assert.equal(w.rows().length, 2); assert.deepEqual(plain(h.store.get('map-a').map(p => p.kind)), ['move', 'split']);
  w.modal.close(); await h.store.flush();
  const again = new PendingSuggestions(adapter, 'p.json', () => {}, isTreeProposal); await again.load();
  assert.deepEqual(plain(again.get('map-a').map(p => p.kind)), ['move', 'split'], 'undecided rows survive a restart');
  assert.equal(await h.mapText(), mapBefore, 'nothing in the map changed');
  assert.equal(h.view.history.canUndo, false);
});

integrationTest('tree proposals: a stale proposal says why, cannot be applied and goes when the window closes (each reason, at opening)', async () => {
  const cases = {
    'a card is gone': h => { h.view.map.nodes = h.view.map.nodes.filter(n => n.id !== h.ids.c); },
    renamed: h => { h.view.notes.get(h.ids.c).title = 'Renamed'; },
    'moved under another parent': h => { h.view.map.nodes.find(n => n.id === h.ids.c).parentId = h.ids.e; },
    'would make a cycle': h => { h.view.map.nodes.find(n => n.id === h.ids.b).parentId = h.ids.c; }
  };
  for (const [name, change] of Object.entries(cases)) {
    const h = await treeHarness(['move', 'add']);
    change(h);
    const before = await h.mapText();
    const w = h.open();
    assert.ok(hasCls(w.rows()[0], 'is-stale'), name);
    assert.match(w.note(0), /^Out of date: /, name);
    assert.equal(button(w.rows()[0], 'Apply').disabled, true, name);
    assert.equal(button(w.rows()[0], 'Dismiss'), undefined, name);
    assert.equal(hasCls(w.rows()[1], 'is-stale'), false, `${name}: the other row is fine`);
    w.modal.close();
    assert.deepEqual(h.store.get('map-a').map(p => p.kind), ['strengthen'], `${name}: the stale row is removed on close`);
    assert.equal(await h.mapText(), before);
  }
  // Changed note text alone does not make it stale.
  const h = await treeHarness(['move']);
  h.view.notes.get(h.ids.c).detail = 'New text'; h.view.notes.get(h.ids.c).summary = 'New summary';
  assert.equal(hasCls(h.open().rows()[0], 'is-stale'), false);
});

integrationTest('tree proposals: staleness and each lock are checked again at Apply; nothing changes and the row stays', async () => {
  const cases = {
    renamed: [h => { h.view.notes.get(h.ids.c).title = 'Renamed'; }, /^Out of date: /],
    'moved elsewhere': [h => { h.view.map.nodes.find(n => n.id === h.ids.c).parentId = h.ids.e; }, /^Out of date: /],
    'AI lock': [h => { h.view.notes.get(h.ids.c).aiLocked = true; }, /locked/],
    'AI lock on the new parent': [h => { h.view.notes.get(h.ids.b).aiLocked = true; }, /locked/],
    'book structure lock': [h => { h.view.runAvailability.bookLock = () => ({ ai: true, structure: true }); }, /book is being written/],
    'a card that is running': [h => { h.view.cardRuns.holds = (_card, question) => question === 'merge'; }, /being worked on/]
  };
  for (const kind of ['move', 'split', 'add']) for (const [name, [change, message]] of Object.entries(cases)) {
    const h = await treeHarness([kind]);
    const target = kind === 'move' ? h.ids.c : kind === 'split' ? h.ids.a : h.ids.root;
    const w = h.open();
    const mapBefore = await h.mapText(), notes = JSON.stringify([...h.view.notes.keys()]);
    if (/book|running/.test(name)) change(h);
    else if (kind === 'move') change(h);
    else if (/AI lock$/.test(name)) h.view.notes.get(target).aiLocked = true;
    else continue;
    w.click(0, 'Apply'); await settle();
    assert.equal(w.rows().length, 1, `${kind} / ${name}: row kept (${h.notices.join('|')})`);
    const text = w.note(0);
    assert.match(text, message, `${kind} / ${name}: ${text}`);
    assert.equal(await h.mapText(), mapBefore, `${kind} / ${name}: map untouched`);
    assert.equal(h.view.history.canUndo, false, `${kind} / ${name}: no undo entry`);
    assert.equal(h.store.get('map-a').length, 1, `${kind} / ${name}: the proposal stays`);
    assert.equal(JSON.stringify([...h.view.notes.keys()]), notes);
  }
});

integrationTest('tree proposals: merge happens on the press; only its row goes, and one Undo takes it back', async () => {
  const h = await treeHarness(['merge', 'move']);
  const mapBefore = await h.mapText(), w = h.open();
  w.click(0, 'Apply'); await settle(); await settle();
  assert.equal(h.opened.at(-1), w.modal, 'no other window: these cards have no content to put together, so no AI is asked either');
  const nodes = await h.saved();
  assert.equal(nodes.some(n => n.id === h.ids.e), false, 'Misc is merged away');
  assert.deepEqual(h.store.get('map-a').map(p => p.kind), ['move'], 'only the merged row is gone');
  assert.equal(h.view.history.canUndo, true);
  await h.view.history.undo().undo();
  assert.equal(await h.mapText(), mapBefore, 'undone: the map is as before');
});

integrationTest('tree proposals: a fast double click applies once; a second window on the same map and another map apply nothing', async () => {
  const h = await treeHarness(['add', 'move']);
  const w = h.open();
  const apply = button(w.rows()[0], 'Apply');
  apply.click(); apply.click(); await settle();
  assert.equal((await h.saved()).filter(n => n.parentId === h.ids.root && !Object.values(h.ids).includes(n.id)).length, 1, 'one card was added');
  await h.view.history.undo().undo();
  assert.equal(h.view.history.canUndo, false, 'one undo step only');
  // Another window of the same map applies the same proposal after the first did: nothing happens twice.
  const second = await treeHarness(['move', 'add']);
  const [w1, w2] = [second.open(), (() => { const view = second.view; return null; })()];
  const stale = second.store.get('map-a')[0];
  w1.click(0, 'Apply'); await settle();
  second.store.set('map-a', [stale]); // the other window still shows it
  const moved = await second.snapshot();
  await assert.rejects(second.view.reviewControl.applyTreeProposal(stale, () => false), /already handled/);
  assert.equal(await second.snapshot(), moved);
  // Another map opened in the view while the window is open: the action never reaches the other map.
  const third = await treeHarness(['move']);
  const w3 = third.open(); const original = await third.mapText();
  third.view.map = { ...third.view.map, id: 'map-b', nodes: third.view.map.nodes.map(n => ({ ...n })) };
  w3.click(0, 'Apply'); await settle();
  assert.equal(await third.mapText(), original, 'the first map is untouched');
  assert.equal(third.view.history.canUndo, false);
  assert.equal(third.store.get('map-a').length, 1, 'the first map keeps its proposal');
  assert.equal(third.store.has('map-b'), false);
});

integrationTest('tree proposals: Apply all adds, moves and splits in one undo step, says so first, and leaves the merge; undo gives the list back', async () => {
  const h = await treeHarness(['move', 'add', 'split', 'merge']);
  const before = await h.snapshot(), listed = plain(h.store.get('map-a'));
  const w = h.open();
  const bar = () => find(w.modal.contentEl, i => hasCls(i, 'vam-tree-proposals-all'));
  assert.ok(find(bar(), i => i.text === 'Will add cards: 3, move cards: 1. One Undo takes it all back. Merges are not included (1); apply those one by one.'));
  button(bar(), 'Apply all').click(); button(w.rows()[0], 'Apply')?.click(); await settle(); await settle();
  const nodes = await h.saved(), old = new Set(Object.values(h.ids)), names = await Promise.all(nodes.filter(n => !old.has(n.id)).map(async n => [n.parentId, (await h.repo.readNote(n.path)).title]));
  assert.deepEqual(names.sort(), [[h.ids.root, 'Habits'], [h.ids.a, 'Brain'], [h.ids.a, 'Muscles']].sort());
  assert.equal(nodes.find(n => n.id === h.ids.c).parentId, h.ids.b);
  assert.ok(nodes.some(n => n.id === h.ids.e), 'nothing is merged');
  assert.deepEqual(plain(h.store.get('map-a').map(p => p.kind)), ['merge']); assert.equal(w.rows().length, 1);
  assert.equal(bar(), undefined, 'one left: no Apply all');
  const after = await h.snapshot(), step = h.view.history.undo();
  await step.undo();
  assert.equal(await h.snapshot(), before, 'one undo takes all of it back'); assert.equal(h.view.history.canUndo, false);
  assert.deepEqual(new Set(h.store.get('map-a').map(p => JSON.stringify(p))), new Set(listed.map(p => JSON.stringify(p))), 'and they can be decided again');
  await h.view.history.redo().redo();
  assert.equal(await h.snapshot(), after); assert.deepEqual(plain(h.store.get('map-a').map(p => p.kind)), ['merge']);
});

integrationTest('tree proposals: Apply all skips what cannot be done, names the reason in its row, and does the rest', async () => {
  const h = await treeHarness([]);
  const all = treeProposalsFor(h.ids), title = key => h.view.notes.get(h.ids[key]).title;
  const under = (key, to) => ({ kind: 'move', targetId: h.ids[key], newParentId: h.ids[to], reason: 'r', basis: { targetTitle: title(key), targetParentId: h.ids.root } });
  // Mind under Misc and Misc under Mind each fit the map; together they would be a loop. Body is locked on disk only.
  h.put([under('b', 'e'), under('e', 'b'), all.split, all.add, { ...all.add, targetId: h.ids.b, title: 'Naps', basis: { targetTitle: 'Mind', targetParentId: h.ids.root } }]);
  await h.repo.writeAiLocked(h.view.map.nodes.find(n => n.id === h.ids.a).path, true);
  const w = h.open();
  button(w.modal.contentEl, 'Apply all').click(); await settle(); await settle();
  assert.equal(await h.parentOf('b'), h.ids.e); assert.equal(await h.parentOf('e'), h.ids.root);
  const nodes = await h.saved();
  assert.equal(nodes.filter(n => n.parentId === h.ids.b && !Object.values(h.ids).includes(n.id)).length, 1, 'a card moved in the same press still gets its new card');
  assert.equal(nodes.length, Object.keys(h.ids).length + 2);
  assert.deepEqual(w.rows().map((_, i) => w.title(i)), ['Move “Misc” under “Mind”', 'Split “Body”']);
  assert.match(w.note(0), /^Out of date: /); assert.match(w.note(1), /locked/);
  assert.ok(find(w.modal.modalEl, i => i.text === 'Applied: 3. Not applied: 2, each with its reason in the list.'));
  await h.view.history.undo().undo(); assert.equal(h.view.history.canUndo, false);
});

integrationTest('tree proposals: while all are applied the list stays as it was pressed, though the map already changed', async () => {
  const h = await treeHarness(['move', 'add', 'merge']);
  const w = h.open(), read = () => JSON.stringify([w.rows().map((_, i) => [w.title(i), w.note(i)]), find(w.modal.contentEl, i => hasCls(i, 'vam-tree-proposals-all'))?.children.at(-1).text]);
  const pressed = read(), save = h.view.mapWrite.mapChangeSnapshots.bind(h.view.mapWrite);
  let during;
  h.view.mapWrite.mapChangeSnapshots = async (...args) => { await save(...args); w.modal.refresh(); during = read(); };
  button(w.modal.contentEl, 'Apply all').click(); await settle(); await settle();
  assert.equal(during, pressed); assert.equal(w.rows().length, 1);
});

integrationTest('tree proposals: Apply all takes only what was on the screen; one that research adds meanwhile waits on the list', async () => {
  const h = await treeHarness(['move', 'add']);
  const w = h.open(), count = (await h.saved()).length;
  h.put([...h.store.get('map-a'), 'split']);
  button(w.modal.contentEl, 'Apply all').click(); await settle(); await settle();
  assert.equal((await h.saved()).length, count + 1);
  assert.deepEqual(plain(h.store.get('map-a').map(p => p.kind)), ['split']); assert.equal(w.title(0), 'Split “Body”');
});

integrationTest('tree proposals: a merge of a card that Apply all moved can still be decided, and undo puts the list back whole', async () => {
  const h = await treeHarness([]), all = treeProposalsFor(h.ids);
  const merge = { ...all.merge, targetId: all.move.targetId, basis: all.move.basis, mergeIntoId: h.ids.e };
  h.put([merge, 'move', 'add', 'split', { ...all.split, kind: 'strengthen', title: all.split.titles[0], titles: undefined }]);
  const listed = plain(h.store.get('map-a')).map(p => JSON.stringify(p)), w = h.open(), count = (await h.saved()).length;
  button(w.modal.contentEl, 'Apply all').click(); await settle(); await settle();
  assert.equal((await h.saved()).length, count + 3, 'the split and the add ask for the same card: one of it');
  assert.equal(w.rows().length, 1); assert.doesNotMatch(w.note(0), /Out of date/);
  w.modal.close();
  assert.deepEqual(plain(h.store.get('map-a').map(p => p.kind)), ['merge'], 'closing the window keeps it');
  const listNow = () => plain(h.store.get('map-a')).map(p => JSON.stringify(p));
  const after = listNow();
  await h.view.history.undo().undo(); assert.deepEqual(listNow(), listed);
  await h.view.history.redo().redo(); assert.deepEqual(listNow(), after);
});

integrationTest('tree proposals: when the work after saving fails, Apply all says so and a second press adds nothing twice', async () => {
  const h = await treeHarness(['move', 'add', 'split']);
  const before = await h.snapshot(), count = (await h.saved()).length;
  const rebuild = h.plugin.rebuildDerivedData;
  h.plugin.rebuildDerivedData = async () => { throw new Error('rebuild failed'); };
  const w = h.open();
  button(w.modal.contentEl, 'Apply all').click(); await settle(); await settle();
  h.plugin.rebuildDerivedData = rebuild;
  assert.ok(find(w.modal.modalEl, i => i.text === 'rebuild failed'));
  assert.equal((await h.saved()).length, count + 3); assert.equal(button(w.modal.contentEl, 'Apply all'), undefined); assert.equal(w.rows().length, 0);
  await h.view.history.undo().undo(); assert.equal(await h.snapshot(), before); assert.equal(h.store.get('map-a').length, 3);
});

integrationTest('tree proposals: Apply all closes the window when nothing is left; a write that fails changes nothing and keeps the list', async () => {
  const h = await treeHarness(['move', 'add']);
  const before = await h.mapText();
  const save = h.view.mapWrite.mapChangeSnapshots;
  h.view.mapWrite.mapChangeSnapshots = async () => { throw new Error('disk full'); };
  const w = h.open();
  button(w.modal.contentEl, 'Apply all').click(); await settle();
  assert.equal(await h.mapText(), before); assert.equal(h.store.get('map-a').length, 2); assert.equal(h.view.history.canUndo, false);
  assert.ok(find(w.modal.modalEl, i => i.text === 'disk full'));
  h.view.mapWrite.mapChangeSnapshots = save;
  button(w.modal.contentEl, 'Apply all').click(); await settle(); await settle();
  assert.equal(h.store.has('map-a'), false); assert.equal(h.view.reviewControl.treeProposalsWindow, null, 'closed');
  const none = await treeHarness(['merge', 'add']);
  assert.equal(button(none.open().modal.contentEl, 'Apply all'), undefined, 'one to add and one merge: nothing to do at once');
});

integrationTest('tree proposals: the status bar shows only when this map has proposals; text from the AI is shown as text', async () => {
  const h = await treeHarness([]);
  const bars = () => { const parent = element('div'); h.view.backgroundBars.renderBackgroundBars(parent); return findAll(parent, i => hasCls(i, 'vam-background-statusbar')); };
  h.store.delete('map-a');
  assert.equal(bars().length, 0, 'none means no bar');
  h.store.set('other-map', [treeProposalsFor(h.ids).move]);
  assert.equal(bars().length, 0, 'another map proposals do not show here');
  h.put([{ ...treeProposalsFor(h.ids).move, reason: '<img src=x onerror=alert(1)> **bold** [x](y)' }, 'add']);
  const [bar] = bars();
  assert.ok(find(bar, i => i.text === 'Tree suggestions: 2')); assert.ok(button(bar, 'View'));
  const w = h.open();
  assert.equal(w.note(0), '<img src=x onerror=alert(1)> **bold** [x](y)', 'plain text');
  assert.equal(findAll(w.rows()[0], i => i.tag === 'img').length, 0);
});

integrationTest('tree proposals: many-card research tells the count once at the end, nothing when there is none', async () => {
  const h = await treeHarness([]);
  h.store.delete('map-a');
  const report = h.view.reviewControl.treeProposalsReporter();
  const before = h.notices.length; report();
  assert.equal(h.notices.length, before, 'no proposals: nothing shown');
  const { addTreeProposals } = load('core/steps/structure-review/tree-proposals.ts');
  const all = treeProposalsFor(h.ids);
  const counting = h.view.reviewControl.treeProposalsReporter();
  for (const kind of ['move', 'add', 'split']) h.store.set('map-a', addTreeProposals(h.store.get('map-a') ?? [], [{ ...all[kind] }]));
  assert.equal(h.notices.length, before, 'no notice per card');
  counting();
  assert.equal(h.notices.length, before + 1); assert.equal(h.notices.at(-1), 'While researching, the AI suggested 3 changes to the tree.');
});

integrationTest('tree proposals: arriving and opening the window never change the saved map', async () => {
  const h = await treeHarness([]);
  const before = await h.mapText();
  const shown = h.view.map.nodes.map(n => ({ id: n.id, parentId: n.parentId, title: n.id, summary: '', researched: true }));
  h.view.reviewControl.keepTreeProposals([{ kind: 'add', ref: 'n1', toRef: '', titles: ['New'], reason: 'r' }], { n1: h.ids.root }, shown, 'map-a');
  assert.equal(h.store.get('map-a').length, 1);
  assert.equal(await h.mapText(), before);
  const w = h.open(); w.modal.close();
  assert.equal(await h.mapText(), before);
});
