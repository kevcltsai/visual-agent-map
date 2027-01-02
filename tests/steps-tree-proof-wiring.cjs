// Tree kinds P7c: 全部校對 in the map view: the entry, the run over the real runner and the real repository (the AI reply is faked), the
// tags, the one undo step, and the exclusion with 全部研究 (no result window opens after a run).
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
  assert.equal(items.findIndex(item => item.icon === 'check-check'), items.findLastIndex(item => item.icon === 'flask-conical') + 1, 'after 完整研究, as in the arrow menu');
  // The arrow is on every map (it holds 研究設定…); its menu offers 全部校對 only where the trees get areas.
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
  // No switch in either menu: they end with 研究設定… (the settings page).
  const rows = ['check-check', 'settings'];
  assert.deepEqual(menuIcons().filter(icon => [...rows, 'globe', 'image', 'video', 'chart-column', 'list'].includes(icon)), rows);
  const narrow = h.view.headerLayout.narrowHeaderItems(header, undefined).map(item => item.icon);
  assert.ok(narrow.includes('settings'));
  for (const icon of ['globe', 'image', 'video', 'chart-column', 'list']) assert.ok(!narrow.includes(icon), `narrow ⋯: no ${icon}`);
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

test('a full seven card question tree: the faked reply is applied by the real runner, the other cards stay byte for byte, the tags show and no result window opens', async () => {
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
  assert.equal(h.view.map.nodes.length, 7, 'no card is added or deleted');
  assert.equal(history(h).length, 1, 'one undo step');
  assert.equal(history(h)[0].label, 'Proofread all');
});

test('答案已改變 and 可能過時 are still there after the map is closed and opened again; opening the card or a changed text takes them away', async () => {
  const h = await tree();
  const device = new Map();
  h.view.treeAlignment.loadDeviceValue = slot => JSON.parse(device.get(slot) ?? 'null');
  h.view.treeAlignment.saveDeviceValue = (slot, value) => { value === null ? device.delete(slot) : device.set(slot, JSON.stringify(value)); };
  h.reply = fixes(h);
  await h.repo.writeAiLocked(h.visits.path, true);
  await sync(h);
  await finish(h);
  const proof = h.view.treeProof;
  // The faked run marks the root; the locked card's mark is added the way a run adds it.
  proof.keptMarks.save(h.view.map, [], { answer: [], outdated: [h.visits.id] });
  const reopen = async () => { proof.leaveTreeProof(); proof.keptMarks.cache = null; proof.keysCache = null; await sync(h); };
  await reopen();
  assert.equal(proof.proof, null);
  assert.equal(proof.tagOf(h.root.id), 'answer'); assert.equal(proof.tagOf(h.visits.id), 'outdated');
  assert.equal(proof.tagOf(h.cost.id), undefined, '已校對 asks nothing of the user: not kept');
  const card = dom.element('div');
  h.view.cardMarks.paintTreeTag(card, h.root.id);
  assert.equal(dom.find(card, item => item.cls?.includes('vam-proof-tag')).text, 'The answer changed');

  proof.openedCard(h.root.id); proof.openedCard(h.visits.id);
  assert.equal(proof.tagOf(h.root.id), undefined, 'looked at');
  assert.equal(proof.tagOf(h.visits.id), 'outdated', 'looking at an outdated card does not make it right');
  await reopen();
  assert.equal(proof.tagOf(h.root.id), undefined, 'and it stays away');
  await h.repo.updateNote(h.visits.path, { detail: 'Corrected by hand.' });
  await sync(h);
  assert.equal(proof.tagOf(h.visits.id), undefined, 'the text is not the one that was judged');
});

test('0 changes: no undo step is made', async () => {
  const h = await tree();
  const before = new Map(h.all.map(node => [node.id, raw(h, node)]));
  await finish(h);
  assert.equal(h.requests.length, 3);
  assert.equal(history(h).length, 0);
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

test('stop after the first family: it stays, nothing more is written, its step and tags stay', async () => {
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
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), false);
  assert.equal(notices.at(-1), 'Proofread all stopped. Cards changed before that: 1 (Kid1).');
  assert.equal(typeof release, 'function');
  assert.ok(![...h.view.treeProof.proof.tags.values()].includes('checking'), 'no card is shown as being proofread any more');
});

test('a map switch during a call writes nothing afterwards', async () => {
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
  await poll(() => { releases.splice(0).forEach(release => release()); return !h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()); }, 'run ended');
  await run;
});

test('progress: the cards read show 校對中, the button counts, and a proofread card has no tag', async () => {
  const h = await tree();
  let release;
  h.reply = request => (titles(request).includes('Rent') ? { edits: [], missing: [], lookup: [] } : new Promise(resolve => { release = () => resolve({ edits: [], missing: [], lookup: [] }); }));
  const run = h.view.treeProofMenu.startTreeProof();
  await poll(() => h.view.treeProof.proof?.tags.get(h.root.id) === undefined && h.view.treeProof.proof?.done > 0 && release, 'one family done');
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), 'checked');
  const bar = dom.element('div');
  h.view.researchBar.renderResearchAllButton(bar);
  const label = dom.find(bar, item => item.cls?.includes('vam-research-all-label'));
  assert.match(label.text, /^Proofreading \d+\/\d+$/);
  assert.equal(dom.texts(bar).filter(text => /Proofreading|^Stop$/.test(text)).at(-1), 'Stop', 'what the press does stands last');
  const card = dom.element('div');
  h.view.cardMarks.paintTreeTag(card, h.cost.id);
  assert.equal(dom.find(card, item => item.cls?.includes('vam-proof-tag')), undefined, 'nothing to do about it: no tag');
  // How long it goes on stands beside the count; after two quiet minutes the button says that it may be stuck, its tooltip for how long.
  const clock = root => dom.find(root, item => item.cls?.includes('vam-run-clock'))?.text;
  assert.match(clock(bar) ?? '', /^ · 0:0\d$/);
  h.view.treeProof.proof.clock.movedAt -= 125_000;
  const later = dom.element('div');
  h.view.researchBar.renderResearchAllButton(later);
  assert.equal(clock(later), ' · May be stuck');
  const stuck = dom.find(later, item => item.cls?.includes('vam-research-all'));
  // Obsidian's tooltip reads the aria-label.
  for (const name of ['title', 'aria-label']) assert.match(stuck.getAttribute(name), /· Nothing for 2 min\. It may be stuck\.\s+Stop$/);
  dom.find(bar, item => item.cls?.includes('vam-research-all')).click();
  release();
  await run;
  assert.equal(h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey()), false);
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
});

test('B4: on trees with nothing researched the run asks nothing and says, in plain words, to research a few cards first', async () => {
  const h = await tree();
  for (const node of h.all) await h.repo.updateNote(node.path, { status: 'idea' });
  await sync(h);
  const start = notices.length;
  await finish(h);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(noticesFrom(start), ['There is no researched content to proofread yet. Proofreading compares a card with the cards right below it, and both need to be researched. Research a few cards first, then try again.']);
});

test('B4: families left out are counted with their reason; a run where every family ran says it is done and what it changed', async () => {
  const h = await tree();
  await h.repo.updateNote(h.visits.path, { status: 'idea' });
  h.view.cardRuns.startingTasks.set(h.rent.path, new AbortController());
  await sync(h);
  const start = notices.length;
  await finish(h);
  assert.equal(h.requests.length, 1, 'only the top family was asked');
  assert.deepEqual(noticesFrom(start), ['Proofread all is done. Skipped: 1 group(s) not researched yet (a card and at least one card below it must be researched first), 1 group(s) in use by another AI run; try again later.']);
  const all = await tree();
  const mark = notices.length;
  await finish(all);
  assert.deepEqual(noticesFrom(mark), ['Proofread all is done. Nothing needed changing.']);
  const changed = await tree();
  changed.reply = fixes(changed);
  const from = notices.length;
  await finish(changed);
  const [said, ...more] = noticesFrom(from);
  assert.match(said, /^Proofread all is done\. Cards changed: 2 \(Kid1, Root\)\.$/);
  assert.deepEqual(more, []);
  // A card it could not change is told, never "nothing needed changing".
  const locked = await tree();
  for (const node of locked.all) await locked.repo.writeAiLocked(node.path, true);
  await sync(locked);
  locked.reply = fixes(locked);
  const at = notices.length;
  await finish(locked);
  assert.match(noticesFrom(at)[0], /^Proofread all is done\. Not fully fixed: [1-9]\d* \(.+\)\. Check these cards, or proofread again\.$/);
});

test('a card queued for research counts as busy', async () => {
  const h = await tree();
  h.host.expansionBatches.set('batch', { status: 'running', queuedPaths: [h.rent.path] });
  await finish(h);
  assert.ok(!h.requests.some(request => titles(request).includes('Rent')));
});

test('全部研究 on trees that are all researched says that nothing was left and what to choose', async () => {
  const h = await tree();
  for (const node of h.view.map.nodes) delete node.treeKind;
  const start = notices.length;
  assert.equal(await h.view.researchAll.startResearchAll(), true);
  assert.equal(noticesFrom(start).length, 1);
  assert.match(noticesFrom(start)[0], /7 cards already have content.*press “Research all” and choose “All”/);
});

test('writeAligned skipped for a locked head: the family is not reported as a failure, the lock stays', async () => {
  const h = await tree();
  await h.repo.writeAiLocked(h.cost.path, true);
  await sync(h);
  const before = raw(h, h.cost);
  await finish(h);
  assert.equal(raw(h, h.cost), before, 'the locked head is not written, aligned-to included');
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), undefined, 'a head that took no aligned-to is not 已校對');
  assert.equal(h.view.treeProof.proof.tags.get(h.rent.id), 'checked');
});

test('AI failure of one family: the others go on', async () => {
  const h = await tree();
  const fix = fixes(h);
  h.reply = request => {
    if (request.cards.some(card => card.id === h.visits.id)) throw new Error('model down');
    return fix(request);
  };
  await finish(h);
  assert.equal(h.requests.length, 3, 'every family was asked');
  assert.match(raw(h, h.cost), /Total cost is 48\./, 'the other families wrote');
  assert.match(raw(h, h.root), /The answer is no\./);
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
  assert.ok(h.view.treeProof, 'the run left its tags');
  assert.ok(h.view.treeProof.proof);
});

test('closing the view during a call: nothing more is written, no undo step', async () => {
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

test('tags: 答案已改變 on the root and nothing on the proofread cards after the run; it stays after leaving the map', async () => {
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
  assert.equal(tagOf(h.staff.id), undefined);
  h.view.treeProof.leaveTreeProof();
  assert.equal(tagOf(h.root.id), 'The answer changed', 'the user has not looked at it yet');
  for (const node of h.all) if (node !== h.root) assert.equal(tagOf(node.id), undefined, `${node.path} has no tag after leaving`);
});

test('a card that holds only a deep summary (research-outline) shows no tag', async () => {
  const h = await tree();
  await h.repo.updateNote(h.cost.path, { researchOutline: true });
  await sync(h);
  assert.equal((await h.repo.readNote(h.cost.path, h.view.map)).researchOutline, true, 'the field is kept as internal state');
  const card = dom.element('div');
  h.view.cardMarks.paintTreeTag(card, h.cost.id);
  assert.equal(dom.find(card, item => item.cls?.includes('vam-proof-tag')), undefined);
});

test('the guard refused the only edit: nothing is written and the head is not 已校對', async () => {
  const h = await tree();
  h.reply = request => request.cards.some(card => card.id === h.rent.id)
    ? { edits: [edit(h, h.cost, 'Total cost is 40.', 'Total cost is 48.', { calc: ['1+1=48'] })], missing: [], lookup: [] }
    : { edits: [], missing: [], lookup: [] };
  await finish(h);
  assert.match(raw(h, h.cost), /Total cost is 40\./, 'the refused edit is not written');
  assert.equal(h.view.treeProof.proof.tags.get(h.cost.id), undefined, 'the head stays affected');
  assert.equal(h.view.treeProof.proof.tags.get(h.rent.id), 'checked');
  assert.equal(history(h).length, 0);
});

// R2 B1: a card the user edited between two writes of the run keeps the user's text through undo.
for (const variant of ['text', 'aligned-to']) {
  for (const via of ['history']) {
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
      await step.undo();
      assert.match(raw(h, h.cost), /User paragraph\./, 'the undo never takes the user paragraph away');
      assert.match(raw(h, h.cost), /Staff are paid monthly\./, 'the run\'s last sentence change went back');
      assert.equal(JSON.stringify(step.skipped), '["Kid1"]', 'the older item was refused and named');
      await step.redo();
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

test('a number in a summary the user typed on the card is not corrected; in one the AI wrote it is', async () => {
  for (const [mark, expected] of [[{ summaryTextHash: 'manual' }, 'I counted 41.'], [{ aiDetail: 'result' }, 'I counted 36.']]) {
    const h = await tree();
    await h.repo.updateNote(h.cost.path, { summary: 'I counted 41.', ...mark });
    await sync(h);
    h.reply = request => ({ edits: request.cards.some(card => card.id === h.rent.id) ? [edit(h, h.cost, 'I counted 41.', 'I counted 36.')] : [], missing: [], lookup: [] });
    await finish(h);
    assert.equal((await h.repo.readNote(h.cost.path)).summary, expected, JSON.stringify(mark));
  }
});

test('a changed card that goes back to its old numbers was last seen while its research was on: it is not left "running"', async () => {
  const h = await tree();
  await h.repo.updateNote(h.rent.path, { status: 'running' }, { keepUpdated: true });
  const before = await h.repo.readNote(h.rent.path, h.view.map);
  await research(h, h.rent, 'A short summary.', 'Rent is 20.');
  await sync(h);
  let ended;
  await h.view.treeProof.startTreeProof(undefined, { sources: new Map(), restore: new Map([[h.rent.id, before]]), ended: end => { ended = end; } });
  assert.equal(ended.notRestored.length, 0);
  const after = await h.repo.readNote(h.rent.path, h.view.map);
  assert.equal(after.detail.trim(), 'Rent is 12.');
  assert.equal(after.status, 'completed');
});
