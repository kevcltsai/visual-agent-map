// Tree kinds P7c: 全部校對 in the map view: the entry, the run over the real runner and the real repository (the AI reply is faked), the
// tags, the result panel, the one undo step, 全部復原, and the exclusion with 全部研究.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dom = require('./support-dom.cjs');
const { harness, notices, poll, MAP } = require('./support-research-plan.cjs');

const sync = async h => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
const research = async (h, node, summary, detail) => { await h.repo.updateNote(node.path, { status: 'completed', summary, detail }); };
const raw = (h, node) => h.contents.get(node.path);
const body = text => text.replace(/^updated:.*\n/m, '');
const stripped = (h, node) => body(raw(h, node));
const noAlign = text => text.replace(/aligned-to:\n(  - .*\n)+/, '');

/** A question tree of seven cards: Q (Cost, Revenue, Staff), Cost (Rent, Wages), Revenue (Visits). */
async function tree(options = {}) {
  const h = await harness({ children: 3, ...options });
  const mapDoc = h.view.map;
  const make = async (title, parent) => {
    const node = await h.repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    node.parentId = parent.id;
    mapDoc.nodes.push(node);
    return node;
  };
  const [cost, revenue, staff] = h.kids;
  const rent = await make('Rent', cost), wages = await make('Wages', cost), visits = await make('Visits', revenue);
  mapDoc.nodes.find(node => node.id === h.root.id).treeKind = 'analysis';
  await h.repo.saveMap(MAP, mapDoc);
  const texts = [[h.root, 'The answer is yes.'], [cost, 'Total cost is 40.'], [revenue, 'Revenue is 40.'], [staff, 'Staff is 5.'], [rent, 'Rent is 12.'], [wages, 'Wages is 36.'], [visits, 'Visits are 4.']];
  for (const [node, text] of texts) await research(h, node, 'A short summary.', text);
  Object.assign(h, { cost, revenue, staff, rent, wages, visits, all: texts.map(([node]) => node) });
  h.view.contentEl = dom.element('div');
  h.view.contentEl.createDiv('vam-canvas-overlay');
  h.view.cardContext.readMapSourceGroups = async () => [];
  const backups = [];
  h.backups = backups;
  h.view.noteRecord.bookBackupNote = async (file, content) => { backups.push(file); return { ok: true, path: `backup/${file}` }; };
  h.view.noteRecord.writebackHooks = () => ({ readRaw: async file => h.contents.get(file) });
  h.requests = [];
  h.reply = () => ({ edits: [], missing: [], lookup: [] });
  h.view.plugin.topicRuns.proof.treeProof = async (request, signal) => { h.requests.push(request); return h.reply(request, signal); };
  await sync(h);
  return h;
}
const titles = request => request.cards.map(card => card.title);
const edit = (h, node, old, next, over = {}) => ({ id: node.id, old, new: next, why: 'because', calc: [], answerChanged: false, ...over });
const fixes = h => request => {
  const ids = request.cards.map(card => card.id);
  if (ids.includes(h.rent.id) && ids.includes(h.wages.id))
    return { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] };
  if (ids.includes(h.staff.id) && ids.includes(h.cost.id) && ids.includes(h.root.id))
    return { edits: [edit(h, h.root, 'The answer is yes.', 'The answer is no.', { answerChanged: true })], missing: [{ topic: 'Marketing', why: 'no card' }], lookup: [] };
  return { edits: [], missing: [], lookup: [] };
};
const finish = async h => { const run = h.view.treeProofMenu.startTreeProof(); h.run = run; await run; };
const history = h => h.view.history.past;
const noticesFrom = start => notices.slice(start);

test('entry: the narrow menu offers 全部校對 (with 0 changes too), and not on a map without tree areas', async () => {
  const h = await tree();
  const header = { querySelector: selector => (selector.includes('vam-research-all') ? {} : null) };
  const items = h.view.headerLayout.narrowHeaderItems(header, undefined);
  const entry = items.find(item => item.icon === 'check-check');
  assert.equal(entry.title, 'Proofread all');
  assert.equal(items.findIndex(item => item.icon === 'check-check'), items.findIndex(item => item.icon === 'flask-conical') + 1);
  h.view.map.argumentMap = {};
  assert.equal(h.view.headerLayout.narrowHeaderItems(header, undefined).some(item => item.icon === 'check-check'), false);
  // The arrow is on every map (it holds the research switches); its menu offers 全部校對 only where the trees get areas.
  const bar = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-bar.ts'), 'utf8');
  const button = bar.slice(bar.indexOf('\n  renderResearchAllButton('), bar.indexOf('\n  pressResearchAll('));
  assert.match(button, /vam-research-all-more/);
  assert.match(button, /openTreeProofMenu\(/);
  const menuIcons = () => {
    const icons = [];
    h.view.uiParts.newMenu = () => ({
      addItem: build => {
        const item = { setTitle: () => item, setIcon: icon => { icons.push(icon); return item; }, onClick: () => item, setChecked: () => item, setDisabled: () => item };
        build(item);
      },
      addSeparator: () => {},
      showAtMouseEvent: () => {}
    });
    h.view.treeProofMenu.openTreeProofMenu({}, dom.element('button'));
    return icons;
  };
  assert.deepEqual(menuIcons(), ['globe', 'image', 'video', 'chart-column']);
  delete h.view.map.argumentMap;
  assert.deepEqual(menuIcons(), ['check-check', 'globe', 'image', 'video', 'chart-column']);
  const narrow = h.view.headerLayout.narrowHeaderItems(header, undefined).map(item => item.icon);
  for (const icon of ['globe', 'image', 'video', 'chart-column']) assert.ok(narrow.includes(icon), `narrow ⋯: ${icon}`);
});

test('entry: the number of changed cards is in the title', async () => {
  const h = await tree();
  await h.view.treeAlignment.markAligned([h.root.id, h.cost.id]);
  await h.repo.updateNote(h.rent.path, { detail: 'Rent is 13.' });
  await sync(h);
  assert.equal(h.view.treeProof.treeProofLabel(), 'Proofread all 1');
});

test('picker: two trees open the picker (the selected card tree ticked first), one tree starts at once', async () => {
  const two = await tree({ extraTree: true });
  const starts = [];
  two.view.treeProofMenu.startTreeProof = async roots => { starts.push(roots); };
  two.view.selection.replaceMulti([two.other.id]);
  two.view.researchBar.pressResearchAll(dom.element('button'), true);
  const picker = two.view.treeProofMenu.treePicker;
  assert.ok(picker, 'the picker is open');
  assert.deepEqual(Array.from(picker.picked), [two.other.id]);
  assert.equal(starts.length, 0);
  dom.find(picker.pop.el, item => item.cls?.includes('vam-tree-picker-start')).click();
  assert.deepEqual(starts.map(roots => Array.from(roots)), [[two.other.id]]);
  const one = await tree();
  const alone = [];
  one.view.treeProofMenu.startTreeProof = async roots => { alone.push(roots); };
  one.view.researchBar.pressResearchAll(dom.element('button'), true);
  assert.equal(one.view.treeProofMenu.treePicker, null);
  assert.deepEqual(alone, [undefined]);
});

test('a full seven card question tree: the faked reply is applied by the real runner, the other cards stay byte for byte, the tags and the panel show', async () => {
  const h = await tree();
  h.reply = fixes(h);
  const before = new Map(h.all.map(node => [node.id, raw(h, node)]));
  await finish(h);
  assert.equal(h.requests.length, 3, 'three families');
  assert.match(raw(h, h.cost), /Total cost is 48\./);
  assert.match(raw(h, h.root), /The answer is no\./);
  for (const node of [h.staff, h.rent, h.wages, h.visits]) assert.equal(raw(h, node), before.get(node.id), node.path);
  // Revenue was read and found right: only its aligned-to is new.
  assert.equal(noAlign(body(raw(h, h.revenue))), body(before.get(h.revenue.id)));
  assert.ok(h.backups.includes(h.cost.path) && h.backups.includes(h.root.path));
  assert.equal(h.backups.filter(file => file === h.cost.path).length, 1, 'one backup per card');
  for (const node of [h.root, h.cost, h.revenue]) assert.match(raw(h, node), /aligned-to/, `${node.path} is aligned`);
  assert.doesNotMatch(raw(h, h.rent), /aligned-to/);
  const state = h.view.treeProof.proof;
  assert.equal(state.tags.get(h.root.id), 'answer');
  assert.equal(state.tags.get(h.cost.id), 'checked');
  assert.ok(state.panel, 'the result panel is open');
  assert.match(dom.texts ? JSON.stringify(dom.texts(state.panel.el)) : '', /Proofread done: 2 cards changed/);
  assert.ok(dom.find(state.panel.el, item => item.cls?.includes('is-missing')), 'the missing card is only listed');
  assert.equal(h.view.map.nodes.length, 7, 'no card is added or deleted');
  assert.equal(history(h).length, 1, 'one undo step');
  assert.equal(history(h)[0].label, 'Proofread all');
  // Closing the panel takes the tags away.
  dom.find(state.panel.el, item => item.cls?.includes('vam-tree-proof-close')).click();
  assert.equal(h.view.treeProof.proof, null);
});

test('0 changes: the panel says so and no undo step or button is made', async () => {
  const h = await tree();
  const before = new Map(h.all.map(node => [node.id, raw(h, node)]));
  await finish(h);
  assert.equal(h.requests.length, 3);
  assert.ok(h.view.treeProof.proof.panel);
  assert.ok(h.view.treeProof.proof.panel.el.attrs['aria-label'].includes('Nothing needs changing'));
  assert.equal(history(h).length, 0);
  assert.equal(dom.find(h.view.treeProof.proof.panel.el, item => item.cls?.includes('vam-tree-proof-undo')), undefined);
  // No sentence changed; only the heads' aligned-to is new (and that is no undo step).
  for (const node of h.all) assert.equal(noAlign(stripped(h, node)), body(before.get(node.id)), node.path);
});

test('whole-run undo: body and aligned-to come back; the user\'s edit before and the user\'s edit during the run are kept', async () => {
  const h = await tree();
  h.reply = fixes(h);
  await h.repo.updateNote(h.rent.path, { detail: 'Rent is 12 (edited).' });
  await sync(h);
  const userBefore = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
  userBefore(h.rent.path, { detail: 'Rent is 12.' }, { detail: 'Rent is 12 (edited).' }, ['detail'], 'user edit');
  const snapshot = new Map(h.all.map(node => [node.id, stripped(h, node)]));
  // While the first family is asked, the user edits the cards of the other family (Staff is a lower card of the root's family).
  const reply = h.reply;
  h.reply = async (request, signal) => {
    if (titles(request).includes('Visits')) {
      await h.repo.updateNote(h.staff.path, { detail: 'Staff is 6.' });
      h.view.noteRecord.recordNoteWrite(h.staff.path, { detail: 'Staff is 5.' }, { detail: 'Staff is 6.' }, 'user edit during');
    }
    return reply(request, signal);
  };
  await finish(h);
  assert.equal(history(h).length, 3, 'two user steps and one step of the run');
  assert.equal(history(h)[2].label, 'Proofread all');
  assert.match(raw(h, h.cost), /Total cost is 48\./);
  await history(h)[2].undo();
  for (const node of [h.root, h.cost, h.revenue]) assert.equal(stripped(h, node), snapshot.get(node.id), `${node.path} is back byte for byte`);
  assert.match(raw(h, h.rent), /Rent is 12 \(edited\)\./);
  assert.match(raw(h, h.staff), /Staff is 6\./);
  await history(h)[2].redo();
  assert.match(raw(h, h.cost), /Total cost is 48\./);
  assert.match(raw(h, h.cost), /aligned-to/);
});

test('全部復原 undoes the run as one reversible step, keeps and names a card the user changed since', async () => {
  const h = await tree();
  h.reply = fixes(h);
  const snapshot = new Map(h.all.map(node => [node.id, stripped(h, node)]));
  await finish(h);
  const panel = h.view.treeProof.proof.panel;
  await h.repo.updateNote(h.root.path, { detail: 'The answer is no. Edited later.' });
  dom.find(panel.el, item => item.cls?.includes('vam-tree-proof-undo')).click();
  const status = dom.find(panel.el, item => item.cls?.includes('is-status'));
  await poll(() => status.text, 'status');
  assert.match(status.text, new RegExp(h.root.path.split('/').pop().replace(/\.md$/, '')), 'the kept card is named');
  assert.equal(stripped(h, h.cost), snapshot.get(h.cost.id));
  assert.match(raw(h, h.root), /Edited later/);
  assert.equal(history(h).length, 1, 'the run step was replaced by the step that undoes it');
  assert.equal(history(h)[0].label, 'Proofread all');
  await history(h)[0].undo();
  assert.match(raw(h, h.cost), /Total cost is 48\./, 'undoing the undo gives the change back');
});

test('stop after the first family: it stays, nothing more is written, the panel still shows it', async () => {
  const h = await tree();
  const first = fixes(h);
  let release;
  h.reply = (request, signal) => {
    if (titles(request).includes('Rent')) return first(request);
    return new Promise((resolve, reject) => { release = resolve; signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  };
  const run = h.view.treeProofMenu.startTreeProof();
  await poll(() => h.requests.length >= 2 && /Total cost is 48/.test(raw(h, h.cost)), 'first family written');
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), true);
  h.view.treeProof.stopTreeProof();
  await run;
  assert.match(raw(h, h.cost), /Total cost is 48\./);
  assert.doesNotMatch(raw(h, h.root), /The answer is no/);
  assert.equal(history(h).length, 1, 'what was written has its step');
  assert.ok(h.view.treeProof.proof.panel.el.attrs['aria-label'].startsWith('Stopped'));
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), false);
  assert.equal(typeof release, 'function');
  assert.ok(![...h.view.treeProof.proof.tags.values()].includes('checking'), 'no card is shown as being proofread any more');
});

test('a map switch during a call writes nothing afterwards and opens no panel', async () => {
  const h = await tree();
  const answers = [];
  h.reply = () => new Promise(resolve => { answers.push(() => resolve({ edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] })); });
  const before = new Map(h.all.map(node => [node.id, raw(h, node)]));
  const run = h.view.treeProofMenu.startTreeProof();
  await poll(() => h.requests.length >= 1, 'asked');
  // What openMapInMutation does first: stop, then another map.
  h.view.treeProof.leaveTreeProof();
  h.view.path = 'Agent Workspace/Topics/map-b/Map.md';
  answers.forEach(answer => answer());
  await run;
  for (const node of h.all) assert.equal(raw(h, node), before.get(node.id), node.path);
  assert.equal(h.view.treeProof.proof, null);
  assert.equal(history(h).length, 0);
});

test('exclusion: 全部研究 running refuses 全部校對, 全部校對 running refuses 全部研究 and a second press, each with a Notice', async () => {
  const h = await tree();
  const start = notices.length;
  const controller = h.view.researchAllRuns.begin(h.view.runAvailability.researchAllKey());
  await h.view.treeProofMenu.startTreeProof();
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), false);
  assert.deepEqual(noticesFrom(start), ['Research all is running on this map. Stop it or wait until it is done.']);
  h.view.researchAllRuns.end(h.view.runAvailability.researchAllKey(), controller);
  const releases = [];
  h.reply = () => new Promise(resolve => { releases.push(() => resolve({ edits: [], missing: [], lookup: [] })); });
  const run = h.view.treeProofMenu.startTreeProof();
  await poll(() => h.requests.length >= 1, 'asked');
  const mark = notices.length;
  await h.view.researchAll.startResearchAll();
  assert.equal(h.view.researchAllRuns.isRunning(h.view.runAvailability.researchAllKey()), false);
  await h.view.treeProofMenu.startTreeProof();
  h.view.researchBar.pressResearchAll(dom.element('button'), true);
  assert.deepEqual(noticesFrom(mark), ['Proofread all is running on this map. Stop it or wait until it is done.', 'Proofread all is already running on this map.', 'Proofread all is already running on this map.']);
  await poll(() => { releases.splice(0).forEach(release => release()); return h.view.treeProof.proof?.panel; }, 'panel');
  await run;
});

test('progress: the cards read show 校對中, the button counts, and the tags are Proofread after', async () => {
  const h = await tree();
  let release;
  h.reply = request => (titles(request).includes('Rent') ? { edits: [], missing: [], lookup: [] } : new Promise(resolve => { release = () => resolve({ edits: [], missing: [], lookup: [] }); }));
  const run = h.view.treeProofMenu.startTreeProof();
  await poll(() => h.view.treeProof.proof?.tags.get(h.root.id) === undefined && h.view.treeProof.proof?.done > 0 && release, 'one family done');
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), 'checked');
  const bar = dom.element('div');
  h.view.researchBar.renderResearchAllButton(bar);
  const label = dom.find(bar, item => item.cls?.includes('vam-research-all-label'));
  assert.match(label.text, /^Proofreading \d+\/\d+ {2}Stop$/);
  const card = dom.element('div');
  h.view.cardMarks.paintTreeTag(card, h.cost.id);
  assert.equal(dom.find(card, item => item.cls?.includes('vam-proof-tag')).text, 'Proofread');
  dom.find(bar, item => item.cls?.includes('vam-research-all')).click();
  release();
  await run;
  assert.ok(h.view.treeProof.proof.panel.el.attrs['aria-label'].startsWith('Stopped'));
});

test('locked and busy cards: a locked card is never written and shows 可能過時; a busy family is skipped, not waited for', async () => {
  const h = await tree();
  h.reply = fixes(h);
  await h.repo.writeAiLocked(h.cost.path, true);
  h.view.cardRuns.startingTasks.set(h.visits.path, new AbortController());
  await sync(h);
  const before = raw(h, h.cost);
  await finish(h);
  assert.equal(raw(h, h.cost), before);
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), 'outdated');
  assert.ok(!h.requests.some(request => titles(request).includes('Visits')), 'the busy family is not asked');
  assert.match(h.view.treeProof.proof.panel.el.attrs['aria-label'], /./);
  const texts = JSON.stringify(dom.texts(h.view.treeProof.proof.panel.el));
  assert.match(texts, /locked/);
  assert.match(texts, /being researched/);
});

test('a card queued for research counts as busy', async () => {
  const h = await tree();
  h.host.expansionCoordinator.isQueued = file => file === h.rent.path;
  await finish(h);
  assert.ok(!h.requests.some(request => titles(request).includes('Rent')));
});

test('全部研究 on trees that are all researched points to 全部校對', async () => {
  const h = await tree();
  for (const node of h.view.map.nodes) delete node.treeKind;
  const start = notices.length;
  await h.view.researchAll.startResearchAll();
  assert.deepEqual(noticesFrom(start), ['Every card of these trees is already researched. Use "Proofread all" to check them against each other.']);
});

/** The runner's result of a run, taken as the view hands it to the panel. */
const resultOf = h => {
  const shown = h.view.treeProofMenu.showTreeProofResult.bind(h.view.treeProofMenu);
  h.view.treeProofMenu.showTreeProofResult = (state, result, ...rest) => { h.result = result; return shown(state, result, ...rest); };
};

test('writeAligned skipped for a locked head: the family is not reported as a failure, the lock stays', async () => {
  const h = await tree();
  resultOf(h);
  await h.repo.writeAiLocked(h.cost.path, true);
  await sync(h);
  const before = raw(h, h.cost);
  await finish(h);
  assert.equal(raw(h, h.cost), before, 'the locked head is not written, aligned-to included');
  assert.equal(JSON.stringify(h.result.notProofread), '[]');
  assert.equal(JSON.stringify(h.result.notChanged), '[]');
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), undefined, 'a head that took no aligned-to is not 已校對');
  assert.equal(h.view.treeProof.proof.tags.get(h.rent.id), 'checked');
});

test('AI failure of one family: the others go on, it is listed', async () => {
  const h = await tree();
  resultOf(h);
  const fix = fixes(h);
  h.reply = request => {
    if (request.cards.some(card => card.id === h.visits.id)) throw new Error('model down');
    return fix(request);
  };
  await finish(h);
  assert.equal(h.requests.length, 3, 'every family was asked');
  assert.equal(JSON.stringify(h.result.notProofread.map(item => [item.card, item.reason])), JSON.stringify([[h.revenue.id, 'failed']]));
  assert.match(raw(h, h.cost), /Total cost is 48\./, 'the other families wrote');
  assert.match(raw(h, h.root), /The answer is no\./);
  assert.match(JSON.stringify(dom.texts(h.view.treeProof.proof.panel.el)), /Kid2/, 'the failed family is named in the panel');
  assert.equal(h.view.treeProof.proof.tags.get(h.revenue.id), undefined, 'a failed family is not 已校對');
  assert.equal(h.view.treeProof.proof.tags.get(h.visits.id), undefined);
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), 'checked');
});

test('the user declines the AI usage notice: no run state is left, the button is back, the next press works', async () => {
  const h = await tree();
  h.view.plugin.confirmAiUsage = async () => false;
  await h.view.treeProofMenu.startTreeProof();
  assert.equal(h.view.treeProof.proof, null);
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), false);
  assert.equal(h.requests.length, 0);
  const bar = dom.element('div');
  h.view.researchBar.renderResearchAllButton(bar);
  assert.doesNotMatch(dom.find(bar, item => item.cls?.includes('vam-research-all-label'))?.text ?? '', /Proofreading/);
  h.view.plugin.confirmAiUsage = async (_model, run) => { await run(); return true; };
  await finish(h);
  assert.equal(h.requests.length, 3);
  assert.ok(h.view.treeProof.proof.panel);
});

test('closing the view during a call: nothing more is written, no panel, no undo step', async () => {
  const h = await tree();
  const answers = [];
  h.reply = () => new Promise(resolve => { answers.push(() => resolve({ edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] })); });
  const before = new Map(h.all.map(node => [node.id, raw(h, node)]));
  const run = h.view.treeProofMenu.startTreeProof();
  await poll(() => answers.length >= 1, 'asked');
  h.view.closed = true;
  h.view.treeProof.leaveTreeProof();
  answers.forEach(answer => answer());
  await run;
  for (const node of h.all) assert.equal(raw(h, node), before.get(node.id), node.path);
  assert.equal(h.view.treeProof.proof, null);
  assert.equal(history(h).length, 0);
});

test('a card written by two families and one that had an aligned-to before: the whole-run undo gives every byte back', async () => {
  const h = await tree();
  await research(h, h.cost, 'A short summary.', 'Total cost is 40. Staff are paid monthly.');
  await h.view.treeAlignment.writeAlignedTo(h.root.id, [`${h.cost.id}:00000000000000`]);
  await sync(h);
  const snapshot = new Map(h.all.map(node => [node.id, stripped(h, node)]));
  h.reply = request => {
    const ids = request.cards.map(card => card.id);
    if (ids.includes(h.rent.id)) return { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] };
    if (ids.includes(h.staff.id)) return { edits: [edit(h, h.cost, 'Staff are paid monthly.', 'Staff are paid weekly.')], missing: [], lookup: [] };
    return { edits: [], missing: [], lookup: [] };
  };
  await finish(h);
  assert.match(raw(h, h.cost), /Total cost is 48\. Staff are paid weekly\./, 'the card was written twice');
  assert.doesNotMatch(raw(h, h.root), /:00000000000000/, 'the root family took a new aligned-to');
  assert.equal(history(h).length, 1);
  await history(h)[0].undo();
  for (const node of h.all) assert.equal(stripped(h, node), snapshot.get(node.id), `${node.path} is back byte for byte`);
  assert.match(raw(h, h.root), /:00000000000000/);
});

test('tags: 答案已改變 on the root and 已校對 on the others after the run, and every tag goes when the panel closes', async () => {
  const h = await tree();
  h.reply = fixes(h);
  await h.repo.writeAiLocked(h.wages.path, true);
  await sync(h);
  await finish(h);
  const tagOf = id => {
    const card = dom.element('div');
    h.view.cardMarks.paintTreeTag(card, id);
    return dom.find(card, item => item.cls?.includes('vam-proof-tag'))?.text;
  };
  assert.equal(tagOf(h.root.id), 'The answer changed');
  assert.equal(tagOf(h.staff.id), 'Proofread');
  dom.find(h.view.treeProof.proof.panel.el, item => item.cls?.includes('vam-tree-proof-close')).click();
  for (const node of h.all) assert.equal(tagOf(node.id), undefined, `${node.path} has no tag after the panel closed`);
});

test('the guard refused the only edit: the title says 0 cards changed and something needs a look, and the head is not 已校對', async () => {
  const h = await tree();
  resultOf(h);
  h.reply = request => request.cards.some(card => card.id === h.rent.id)
    ? { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['1+1=48'] })], missing: [], lookup: [] }
    : { edits: [], missing: [], lookup: [] };
  await finish(h);
  assert.equal(h.result.changed.length, 0);
  assert.equal(h.result.notChanged.length, 1);
  const title = h.view.treeProof.proof.panel.el.attrs['aria-label'];
  assert.match(title, /0 cards changed/);
  assert.doesNotMatch(title, /Nothing needs changing/);
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), undefined, 'the head stays affected');
  assert.equal(h.view.treeProof.proof.tags.get(h.rent.id), 'checked');
  assert.equal(history(h).length, 0);
});

test('focus: the result panel takes it when it opens, Esc closes it and gives it back, and a repaint keeps it in the panel', async () => {
  const h = await tree();
  const card = dom.element('div');
  const doc = { activeElement: card };
  h.view.contentEl.ownerDocument = doc;
  const overlay = h.view.contentEl.querySelector('.vam-canvas-overlay');
  overlay.ownerDocument = doc;
  card.focus();
  await finish(h);
  const panel = h.view.treeProof.proof.panel;
  assert.equal(dom.focusedNow(), panel.el, 'the panel holds the focus');
  // render() takes the panel out and puts it back: the focused control stays focused.
  const closeButton = dom.find(panel.el, item => item.cls?.includes('vam-tree-proof-close'));
  doc.activeElement = closeButton;
  const held = h.view.treeProofMenu.detachTreePicker();
  assert.equal(h.view.treeProof.proof.panel.el.parent.children.includes(panel.el), false, 'taken out of the page');
  card.focus();
  h.view.treeProofMenu.remountTreePicker(held);
  assert.equal(dom.focusedNow(), closeButton, 'the focus is back in the panel');
  panel.el.keydown({ key: 'Escape' });
  assert.equal(h.view.treeProof.proof, null, 'Esc closed the panel');
  assert.equal(dom.focusedNow(), card, 'the focus went back to the map card');
});

test('focus: when a repaint replaced the card that had it, closing the panel uses the map focus restore', async () => {
  const h = await tree();
  const card = dom.element('div');
  const doc = { activeElement: card };
  h.view.contentEl.ownerDocument = doc;
  h.view.contentEl.querySelector('.vam-canvas-overlay').ownerDocument = doc;
  await finish(h);
  card.isConnected = false;
  const restored = [];
  h.view.mapCanvas.restoreMapFocus = anchor => restored.push(anchor);
  h.view.treeProof.proof.panel.el.keydown({ key: 'Escape' });
  assert.equal(restored.length, 1);
});

// R2 B1: a card the user edited between two writes of the run keeps the user's text through undo.
for (const variant of ['text', 'aligned-to']) {
  for (const via of ['history', 'panel']) {
    test(`B1 (${variant} first, ${via} undo): the user's paragraph written between two writes of the run is never undone, the card is named, redo works`, async () => {
      const h = await tree();
      await research(h, h.cost, 'A short summary.', 'Total cost is 40. Staff are paid monthly.');
      await sync(h);
      const addParagraph = async () => {
        const note = await h.repo.readNote(h.cost.path, h.view.map);
        await h.repo.updateNote(h.cost.path, { detail: `${note.detail}\n\nUser paragraph.` });
      };
      let once = false;
      if (variant === 'text') {
        const original = h.view.plugin.topicRuns.proof.writeTreeCard.bind(h.view.plugin.topicRuns.proof);
        h.view.plugin.topicRuns.proof.writeTreeCard = async input => {
          const outcome = await original(input);
          if (!once && input.path === h.cost.path && outcome === 'written') { once = true; await addParagraph(); }
          return outcome;
        };
      } else {
        const original = h.view.treeAlignment.writeAlignedTo.bind(h.view.treeAlignment);
        h.view.treeAlignment.writeAlignedTo = async (id, value) => {
          const outcome = await original(id, value);
          if (!once && id === h.cost.id && outcome === 'written') { once = true; await addParagraph(); }
          return outcome;
        };
      }
      h.reply = request => {
        const ids = request.cards.map(card => card.id);
        if (ids.includes(h.rent.id) && variant === 'text')
          return { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] };
        if (ids.includes(h.staff.id)) return { edits: [edit(h, h.cost, 'Staff are paid monthly.', 'Staff are paid weekly.')], missing: [], lookup: [] };
        return { edits: [], missing: [], lookup: [] };
      };
      await finish(h);
      assert.equal(once, true, 'the user edit happened between the two writes');
      assert.match(raw(h, h.cost), /Staff are paid weekly\./);
      assert.match(raw(h, h.cost), /User paragraph\./);
      assert.equal(history(h).length, 1);
      const step = history(h)[0];
      if (via === 'history') await step.undo();
      else {
        const panel = h.view.treeProof.proof.panel;
        dom.find(panel.el, item => item.cls?.includes('vam-tree-proof-undo')).click();
        const status = dom.find(panel.el, item => item.cls?.includes('is-status'));
        await poll(() => status.text, 'status');
        assert.match(status.text, /Kid1/, 'the card that was kept is named');
      }
      assert.match(raw(h, h.cost), /User paragraph\./, 'the undo never takes the user paragraph away');
      assert.match(raw(h, h.cost), /Staff are paid monthly\./, 'the run\'s last sentence change went back');
      if (via === 'history') assert.equal(JSON.stringify(step.skipped), '["Kid1"]', 'the older item was refused and named');
      // After the panel's undo the history step is the one that undoes it: its undo is the run again.
      await (via === 'history' ? step.redo() : history(h)[0].undo());
      assert.match(raw(h, h.cost), /User paragraph\./, 'redo keeps the paragraph');
      assert.match(raw(h, h.cost), /Staff are paid weekly\./);
    });
  }
}

test('B1: a card the run read again after the user changed it gets a new backup', async () => {
  const h = await tree();
  await research(h, h.cost, 'A short summary.', 'Total cost is 40. Staff are paid monthly.');
  await sync(h);
  const original = h.view.plugin.topicRuns.proof.writeTreeCard.bind(h.view.plugin.topicRuns.proof);
  let once = false;
  h.view.plugin.topicRuns.proof.writeTreeCard = async input => {
    const outcome = await original(input);
    if (!once && input.path === h.cost.path && outcome === 'written') {
      once = true;
      const note = await h.repo.readNote(h.cost.path, h.view.map);
      await h.repo.updateNote(h.cost.path, { detail: `${note.detail}\n\nUser paragraph.` });
    }
    return outcome;
  };
  h.reply = request => {
    const ids = request.cards.map(card => card.id);
    if (ids.includes(h.rent.id)) return { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] };
    if (ids.includes(h.staff.id)) return { edits: [edit(h, h.cost, 'Staff are paid monthly.', 'Staff are paid weekly.')], missing: [], lookup: [] };
    return { edits: [], missing: [], lookup: [] };
  };
  await finish(h);
  assert.equal(h.backups.filter(file => file === h.cost.path).length, 2, 'one backup before each write of text the run had not written');
});

test('R3 N2: a write refused because the user had just changed the card: the next change of the run backs up the user\'s text first', async () => {
  const h = await tree();
  await research(h, h.cost, 'A short summary.', 'Total cost is 40. Staff are paid monthly.');
  await sync(h);
  const saved = [];
  h.view.noteRecord.bookBackupNote = async (path, raw) => {
    if (path === h.cost.path) {
      saved.push(raw);
      if (saved.length === 1) await h.repo.updateNote(path, { detail: 'Total cost is 40. Staff are paid monthly.\n\nUser paragraph.' });
    }
    return { ok: true, path: 'x' };
  };
  h.reply = request => {
    const ids = request.cards.map(card => card.id);
    if (ids.includes(h.rent.id)) return { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['12+36=48'] })], missing: [], lookup: [] };
    if (ids.includes(h.staff.id)) return { edits: [edit(h, h.cost, 'Staff are paid monthly.', 'Staff are paid weekly.')], missing: [], lookup: [] };
    return { edits: [], missing: [], lookup: [] };
  };
  await finish(h);
  assert.match(raw(h, h.cost), /weekly/, 'the second family changed the card');
  assert.ok(saved.some(text => text.includes('User paragraph.')), 'the text it changed was backed up');
});

test('R3 N3: a preview the user wrote while the write waited in the queue stays through undo', async () => {
  const h = await tree();
  h.reply = fixes(h);
  const mutate = h.view.plugin.mutate;
  let once = false;
  h.view.plugin.mutate = async (work, origin) => {
    if (!once) { once = true; await h.repo.updateNote(h.cost.path, { previewSection: 'USER preview', previewInitialized: true }); }
    return mutate(work, origin);
  };
  await finish(h);
  assert.match(raw(h, h.cost), /USER preview/);
  await history(h)[0].undo();
  assert.match(raw(h, h.cost), /USER preview/);
});

test('R2 L1: undo and redo of a run on a card that was locked after the run: text and aligned-to both come back, nothing is thrown', async () => {
  const h = await tree();
  h.reply = fixes(h);
  const snapshot = new Map(h.all.map(node => [node.id, stripped(h, node)]));
  await finish(h);
  await h.repo.writeAiLocked(h.cost.path, true);
  const step = history(h)[0];
  await step.undo();
  assert.equal(JSON.stringify(step.skipped), '[]', 'no card was left out');
  assert.equal(body(raw(h, h.cost)).replace(/ai-locked: true\n/, ''), snapshot.get(h.cost.id).replace(/ai-locked: true\n/, ''), 'text and aligned-to are the old ones');
  await step.redo();
  assert.match(raw(h, h.cost), /Total cost is 48\./);
  assert.match(raw(h, h.cost), /aligned-to/);
});

test('R2 L2: Ctrl+Z and redo of a run say which cards were left as they are (one Notice naming them)', async () => {
  const h = await tree();
  h.reply = fixes(h);
  await finish(h);
  h.view.mapWrite.resolveMapConflict = async () => false;
  h.view.mapWrite.persist = async () => {};
  await h.repo.updateNote(h.cost.path, { detail: 'Total cost is 48. Edited later.' });
  const start = notices.length;
  await h.view.historyTravel.travel(false);
  const told = noticesFrom(start).join('\n');
  assert.match(told, /Kid1/, 'undo names the card it left');
  assert.match(raw(h, h.cost), /Edited later/);
  const next = notices.length;
  await h.repo.updateNote(h.root.path, { detail: 'The answer is maybe.' });
  await h.view.historyTravel.travel(true);
  assert.match(noticesFrom(next).join('\n'), new RegExp(h.view.notes.get(h.root.id).title), 'redo names the card it left');
});

test('R2 L3: a paint that fails while the run reports its progress does not end the run: the rest is done, with one undo step', async () => {
  const h = await tree();
  h.reply = fixes(h);
  const render = h.view.render.bind(h.view);
  let broke = false;
  h.view.render = () => {
    if (!broke && h.view.treeProof.proof && [...h.view.treeProof.proof.tags.values()].includes('checked')) { broke = true; throw new Error('paint broke'); }
    return render();
  };
  await finish(h);
  assert.equal(broke, true, 'the failure happened');
  assert.match(raw(h, h.cost), /Total cost is 48\./, 'the card was written');
  assert.equal(history(h).length, 1, 'one undo step');
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), false, 'the run is released');
  await history(h)[0].undo();
  assert.match(raw(h, h.cost), /Total cost is 40\./);
});
