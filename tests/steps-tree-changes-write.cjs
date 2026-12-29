// Tree kinds P6: writing `aligned-to` (repository) and the changed / affected marks (view).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, core, load, obsidian } = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const HASH = (c) => `${c}`.repeat(14);

async function noteFixture() {
  const { repo, app, contents } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const node = await repo.createNote('Card', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  return { repo, contents, node, path: node.path };
}

test('repository writeAlignedTo: sets only the key; body and updated keep their bytes; same value writes nothing', async () => {
  const { repo, contents, path } = await noteFixture();
  const before = contents.get(path);
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`]), 'written');
  const after = contents.get(path);
  assert.ok(after.includes('aligned-to'));
  assert.equal(after.split('---').slice(2).join('---'), before.split('---').slice(2).join('---'));
  assert.ok(!/^updated:/m.test(after));
  assert.equal(JSON.stringify((await repo.readNote(path, undefined)).alignedTo), JSON.stringify([`a:${HASH('1')}`]));
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`]), 'same');
  assert.equal(contents.get(path), after);
  assert.equal(await repo.writeAlignedTo(path, []), 'written');
  assert.equal(contents.get(path), before);
  assert.equal(await repo.writeAlignedTo(path, []), 'same');
});

test('repository writeAlignedTo: an ai-locked card and a refused authorize are skipped', async () => {
  const { repo, contents, path } = await noteFixture();
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`], { authorize: () => false }), 'skipped');
  assert.ok(!contents.get(path).includes('aligned-to'));
  await repo.writeAiLocked(path, true);
  const locked = contents.get(path);
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`]), 'skipped');
  assert.equal(contents.get(path), locked);
});

test('repository writeAlignedTo: a bad stored shape reads as none', async () => {
  const { repo, contents, path } = await noteFixture();
  contents.set(path, contents.get(path).replace(/^---\n/, '---\naligned-to: nonsense\n'));
  assert.equal((await repo.readNote(path, undefined)).alignedTo, undefined);
});

test('R2 M3: a copy of a card (duplicate, branch, copy to another map) does not carry the old aligned-to, the original keeps it', async () => {
  const { repo, contents, path, node } = await noteFixture();
  const list = [`old-id:${HASH('1')}`];
  assert.equal(await repo.writeAlignedTo(path, list), 'written');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [node], viewport: { x: 0, y: 0, zoom: 1 } };
  const copy = await repo.duplicateNote(path, mapDoc, MAP);
  assert.ok(!contents.get(copy.path).includes('aligned-to'), 'the copy starts with none');
  assert.ok(contents.get(path).includes('aligned-to'), 'the original keeps it');
});

// ---- the view: marks, baseline, writing ------------------------------------------------------------------------------------
const fs = require('node:fs');
const path = require('node:path');
const { harness, goodPlan, startRaw } = require('./support-research-plan.cjs');
const { attachTopicRuns } = require('./support.cjs');

const sync = async h => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
const research = async (h, node, text) => { await h.repo.updateNote(node.path, { status: 'completed', summary: `S-${text}`, detail: `D-${text}` }); };
const sets = h => { const { changed, affected } = h.view.edgeLayer.shownChanges(); return { changed: [...changed].sort(), affected: [...affected].sort() }; };
const none = { changed: [], affected: [] };
async function researched() {
  const h = await harness({ children: 2, extraTree: true });
  for (const node of h.view.map.nodes) await research(h, node, node.path);
  await sync(h);
  return h;
}

test('view: researched cards are aligned by markAligned, then a leaf edit marks it changed and the cards above it affected', async () => {
  const h = await researched();
  assert.deepEqual(sets(h), none, 'no aligned-to yet (an old map): nothing judged');
  await h.view.treeAlignment.markAligned([h.root.id, h.other.id]);
  assert.equal((await h.repo.readNote(h.root.path, h.view.map)).alignedTo.length, 3, 'two lower cards and its own text');
  await sync(h);
  assert.deepEqual(sets(h), none);
  await h.repo.updateNote(h.kids[0].path, { detail: 'D-edited' });
  await sync(h);
  assert.deepEqual(sets(h), { changed: [h.kids[0].id], affected: [h.root.id] });
  // a fresh view over the same files gives the same sets, and a side branch is not marked
  const view2 = new h.view.constructor({ app: h.app }, h.view.plugin);
  Object.assign(view2, { path: h.view.path, map: h.view.map, contentEl: h.view.contentEl, render() {},  }); Object.assign(view2.mapWrite ??= {}, { hydrate: async () => {} });
  view2.notes = new Map(h.view.notes);
  assert.equal(JSON.stringify([...view2.edgeLayer.shownChanges().changed]), JSON.stringify([h.kids[0].id]));
  assert.equal(view2.edgeLayer.shownChanges().affected.has(h.other.id), false);
});

test('view: no mark shows while 全部研究 or a batch runs, though the true sets stay', async () => {
  const h = await researched();
  await h.view.treeAlignment.markAligned([h.root.id]);
  await h.repo.updateNote(h.kids[0].path, { detail: 'D-edited' });
  await sync(h);
  const controller = h.view.researchAllRuns.begin(h.view.runAvailability.researchAllKey());
  assert.deepEqual(sets(h), none);
  assert.equal(h.view.treeAlignment.treeChanges().changed.size, 1);
  h.view.researchAllRuns.end(h.view.runAvailability.researchAllKey(), controller);
  assert.equal(sets(h).changed.length, 1);
  h.host.expansionBatches.set(h.view.runAvailability.multiResearchKey(), { status: 'running' });
  assert.deepEqual(sets(h), none);
});

test('view: opening an old map writes no file and marks nothing; the baseline marks only edits of this session', async () => {
  const h = await researched();
  const before = new Map(h.contents);
  h.view.treeAlignment.takeAlignBaseline(h.view.map);
  assert.deepEqual(sets(h), none);
  await h.repo.updateNote(h.kids[1].path, { detail: 'D-edited' });
  const edited = new Map(h.contents);
  await sync(h);
  assert.deepEqual(sets(h), { changed: [h.kids[1].id], affected: [h.root.id] });
  assert.deepEqual([...h.contents].filter(([file, text]) => before.get(file) !== text && edited.get(file) !== text), []);
  for (const [file, text] of h.contents) assert.ok(!text.includes('aligned-to'), file);
});

test('view: an edit on a map that was never proofread is still known after closing and opening it, also on the root; proofreading clears it', async () => {
  const h = await researched();
  const device = new Map();
  h.app.loadLocalStorage = key => (device.has(key) ? JSON.parse(device.get(key)) : null);
  h.app.saveLocalStorage = (key, value) => { value === null ? device.delete(key) : device.set(key, JSON.stringify(value)); };
  const open = async () => { h.view.treeAlignment.alignBaseline = null; h.view.treeAlignment.treeChangeCache = null; await sync(h); h.view.treeAlignment.takeAlignBaseline(h.view.map); };
  const files = new Map(h.contents);
  await open();
  assert.deepEqual([...h.contents], [...files], 'opening writes no note');
  await h.repo.updateNote(h.kids[1].path, { detail: 'D-edited' });
  await open();
  assert.deepEqual(sets(h), { changed: [h.kids[1].id], affected: [h.root.id] });
  await h.repo.updateNote(h.root.path, { detail: 'D-mine' });
  await open(); await open();
  assert.deepEqual(sets(h), { changed: [h.root.id, h.kids[1].id].sort(), affected: [] }, 'the root has nobody above it');
  // A note that cannot be read on one open: what was saved stays.
  const kept = JSON.stringify([...device]);
  h.view.treeAlignment.alignBaseline = null; h.view.notes.delete(h.kids[1].id); h.view.treeAlignment.takeAlignBaseline(h.view.map);
  assert.equal(JSON.stringify([...device]), kept);
  await open();
  assert.deepEqual(sets(h).changed, [h.root.id, h.kids[1].id].sort());
  await h.view.treeAlignment.markAligned([h.root.id]);
  await open();
  assert.deepEqual(sets(h), none);
  // A list stored before the root kept its own text: the root is judged from the first open on.
  await h.repo.writeAlignedTo(h.root.path, (await h.repo.readNote(h.root.path, h.view.map)).alignedTo.filter(item => !item.startsWith(h.root.id)));
  await open();
  assert.deepEqual(sets(h), none);
  await h.repo.updateNote(h.root.path, { detail: 'D-again' });
  await open();
  assert.deepEqual(sets(h), { changed: [h.root.id], affected: [] });
  // Anything else in the slot counts as none, and a device that keeps nothing still marks the edits of this session.
  for (const key of device.keys()) device.set(key, '{"x":5,"y":["no"]}');
  await open();
  h.app.loadLocalStorage = () => { throw new Error('no storage'); };
  await open();
  assert.deepEqual(sets(h), none);
});

const deviceOf = h => {
  const device = new Map();
  h.app.loadLocalStorage = key => (device.has(key) ? JSON.parse(device.get(key)) : null);
  h.app.saveLocalStorage = (key, value) => { value === null ? device.delete(key) : device.set(key, JSON.stringify(value)); };
  return async () => { h.view.closed = false; h.view.treeAlignment.alignBaseline = null; h.view.treeAlignment.treeChangeCache = null; await sync(h); h.view.treeAlignment.takeAlignBaseline(h.view.map); };
};

test('view: the map is closed, or another one opened, when the last card of a batch is saved: what the batch wrote is no change after opening it again', async () => {
  for (const leave of [h => { h.view.closed = true; }, h => { h.view.path = 'Other/Map.md'; h.view.map = { ...h.view.map, id: 'other', nodes: [] }; }]) {
    const h = await harness({ children: 2, plan: goodPlan, ask: entry => ({ summary: `N${entry.title}`, detail: `ND${entry.title}`, visualReferences: [], suggestions: [] }) });
    const open = deviceOf(h);
    for (const node of h.view.map.nodes) await research(h, node, node.path);
    await h.repo.saveMap(h.view.path, h.view.map);
    await open();
    h.select([h.root.id, ...h.kids.map(kid => kid.id)]);
    h.view.mapWrite.hydrate = async () => { if (h.view.map.id !== 'other') await sync(h); };
    const { path: at, map } = h.view, write = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
    h.view.noteRecord.recordNoteWrite = (...args) => { const out = write(...args); if (args[0] === h.root.path) setImmediate(() => leave(h)); return out; };
    const run = startRaw(h);
    const { poll } = require('./support-research-plan.cjs');
    await poll(() => h.view.closed || h.view.path !== at, 'the view was left');
    await run;
    await poll(() => h.contents.get(h.root.path).includes('aligned-to'), 'the marks are stored');
    Object.assign(h.view, { path: at, map });
    await open();
    assert.deepEqual(sets(h), none);
  }
});

test('view: what the user changes between the last save of a batch and its end still counts, with the map open, closed or renamed', async () => {
  for (const mode of ['open', 'closed', 'renamed']) for (const edited of [null, 'kid', 'root']) {
    const h = await harness({ children: 2, plan: goodPlan, ask: entry => ({ summary: `N${entry.title}`, detail: `ND${entry.title}`, visualReferences: [], suggestions: [] }) });
    const open = deviceOf(h), { allIds } = require('./support-research-plan.cjs');
    for (const node of h.view.map.nodes) await research(h, node, node.path);
    await h.repo.saveMap(h.view.path, h.view.map);
    await open();
    h.view.mapWrite.hydrate = () => sync(h);
    // The end of the batch (cross proofread, charts) is held.
    const batches = h.host.expansionCoordinator, start = batches.start.bind(batches);
    let reached, go;
    const at = new Promise(resolve => { reached = resolve; }), held = new Promise(resolve => { go = resolve; });
    batches.start = (key, nodes, card, changed, signal, extras) => start(key, nodes, card, changed, signal, { ...extras, finish: async () => { reached(); await held; } });
    h.select(allIds(h));
    const run = startRaw(h); await at;
    if (mode === 'closed') h.view.closed = true;
    if (mode === 'renamed') { const old = h.view.path; h.view.path = old.replace('Map.md', 'Renamed.md'); h.contents.set(h.view.path, h.contents.get(old)); h.contents.delete(old); }
    const node = edited === 'kid' ? h.kids[0] : edited === 'root' ? h.root : null;
    if (node) await h.repo.updateNote(node.path, { detail: 'MINE' });
    go(); await run; await new Promise(resolve => setTimeout(resolve, 60));
    await open();
    assert.deepEqual(sets(h), { changed: node ? [node.id] : [], affected: edited === 'kid' ? [h.root.id] : [] }, `${mode} ${edited}`);
  }
});

test('view: a lower card researched after the first open and then changed by the user is still known after the next open', async () => {
  const h = await harness({ children: 2 });
  const open = deviceOf(h);
  await research(h, h.root, 'r');
  await open();
  await research(h, h.kids[0], '1');
  await h.repo.updateNote(h.kids[0].path, { detail: 'mine' });
  await open(); await open();
  assert.deepEqual(sets(h), { changed: [h.kids[0].id], affected: [h.root.id] });
});

test('view: writeAlignedTo skips locked, busy and AI cards and an unchanged value; markAligned never throws', async () => {
  const h = await researched();
  const list = [`${h.kids[0].id}:${'a'.repeat(14)}`];
  assert.equal(await h.view.treeAlignment.writeAlignedTo(h.root.id, list), 'written');
  assert.equal(await h.view.treeAlignment.writeAlignedTo(h.root.id, list), 'same');
  assert.equal(h.view.notes.get(h.root.id).alignedTo[0], list[0]);
  h.view.cardRuns.startingTasks.set(h.kids[0].path, new AbortController());
  assert.equal(await h.view.treeAlignment.writeAlignedTo(h.kids[0].id, list), 'skipped');
  h.view.cardRuns.startingTasks.delete(h.kids[0].path);
  await h.repo.writeAiLocked(h.kids[1].path, true);
  await sync(h);
  assert.equal(await h.view.treeAlignment.writeAlignedTo(h.kids[1].id, list), 'skipped');
  assert.ok(!h.contents.get(h.kids[1].path).includes('aligned-to'));
  h.repo.writeAlignedTo = async () => { throw new Error('disk'); };
  await h.view.treeAlignment.markAligned([h.root.id]);
});

test('view: writing aligned-to on a card does not make the result of a running AI task be refused', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const h = await harness({ children: 2, plan: goodPlan, ask: async () => { await gate; return { summary: 'S-new', detail: 'D-new', visualReferences: [], suggestions: [] }; } });
  h.select([h.kids[0].id]);
  const run = startRaw(h);
  for (let i = 0; i < 200 && !h.asks.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(h.asks.length, 1);
  assert.equal(await h.repo.writeAlignedTo(h.kids[0].path, [`x:${'b'.repeat(14)}`]), 'written');
  assert.equal(await h.repo.writeAlignedTo(h.kids[1].path, [`x:${'b'.repeat(14)}`]), 'written');
  release();
  await h.finished();
  await run;
  const note = await h.repo.readNote(h.kids[0].path, h.view.map);
  assert.equal(note.summary, 'S-new');
  assert.equal(note.alignedTo.length, 1);
});

test('aligned-to stays out of exports, sharing, prompts and the AI layer', () => {
  const root = path.resolve(__dirname, '..');
  const files = dir => fs.readdirSync(path.join(root, dir), { recursive: true }).filter(f => /\.(ts|md)$/.test(f)).map(f => path.join(dir, f));
  const list = [...files('experiences/sharing'), ...files('ai'), 'experiences/visual-map/map-export.ts', 'experiences/visual-map/map-export-run.ts', 'experiences/visual-map/topic-run.ts', ...['topic-run-ports', 'topic-synthesis', 'research-charts', 'research-guard', 'ai-note-write', 'research-proof', 'research-image', 'research-write', 'selection-synthesis-run', 'integrate-children'].map(name => `experiences/visual-map/${name}.ts`)];
  for (const file of list) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(!/aligned-to|alignedTo/.test(src), file);
  }
});

// ---- painting ----------------------------------------------------------------------------------------------------------------
const dom = require('./support-dom.cjs');

test('painting: a changed card has no tag, only its words on hover and in its name; an affected card also the yellow look and its tag; a redraw never doubles them', async () => {
  const h = await harness({ children: 1, plan: goodPlan });
  const card = dom.element('div');
  card.querySelector = () => null;
  const make = card.createSpan.bind(card);
  card.createSpan = value => { const span = make(value); Object.defineProperty(span, 'textContent', { get: () => span.text, set: v => { span.text = v; }, configurable: true }); return span; };
  h.view.cardMarks.labelCard(card, 'Kid1');
  let shown = { changed: new Set([h.kids[0].id]), affected: new Set() };
  h.view.edgeLayer.shownChanges = () => shown;
  h.view.cardMarks.paintTreeTag(card, h.kids[0].id);
  assert.equal(card.dataset.treeChange, 'changed');
  assert.equal(card.children.some(c => /vam-change-tag/.test(c.cls)), false, 'nothing is added to the card itself');
  const name = () => card.children.find(c => /vam-card-label/.test(c.cls)).text;
  assert.ok(name().startsWith('Kid1') && name().includes('Changed'));
  h.view.cardMarks.paintTreeTag(card, h.kids[0].id);
  assert.equal(name().split('Changed').length, 2, 'not doubled');
  shown = { changed: new Set([h.kids[0].id]), affected: new Set(), why: new Map([[h.kids[0].id, { kind: 'changed', own: false, unseenBy: [h.root.id], below: [], viaChanged: false }]]) };
  h.view.cardMarks.paintTreeTag(card, h.kids[0].id);
  const why = card.dataset.changeWhy;
  const title = h.view.session.notes.get(h.root.id).title;
  assert.ok(why?.includes(title) && /Synthesize/.test(why) && /Proofread all/.test(why), 'the mark says why and what to do next');
  assert.ok(name().includes(title) && name().split('Changed').length === 2, 'the same words are in the accessible name, once');
  shown = { changed: new Set(), affected: new Set([h.kids[0].id]) };
  h.view.cardMarks.paintTreeTag(card, h.kids[0].id);
  assert.equal(card.dataset.treeChange, 'affected');
  assert.ok(card.children.some(c => /vam-change-tag/.test(c.cls) && c.text === 'Affected'));
  assert.ok(name().includes('Affected') && !name().includes('Changed'));
  shown = { changed: new Set(), affected: new Set() };
  h.view.cardMarks.paintTreeTag(card, h.kids[0].id);
  assert.equal(card.dataset.treeChange, undefined);
  assert.equal(card.dataset.changeWhy, undefined, 'the preview has nothing left to say');
  assert.equal(name(), 'Kid1');
});

test('painting: a locked card, or one the proofread left as it is (a formula, a refused fix, own text), says it needs you instead of changed, with the reason on hover', async () => {
  const h = await harness({ children: 1, plan: goodPlan });
  const card = dom.element('div');
  card.querySelector = () => null;
  const make = card.createSpan.bind(card);
  card.createSpan = value => { const span = make(value); Object.defineProperty(span, 'textContent', { get: () => span.text, set: v => { span.text = v; }, configurable: true }); return span; };
  const kid = h.kids[0].id;
  h.view.cardMarks.labelCard(card, 'Kid1');
  const shown = { changed: new Set([kid]), affected: new Set() };
  h.view.edgeLayer.shownChanges = () => shown;
  const name = () => card.children.find(c => /vam-card-label/.test(c.cls)).text;
  // The fake card keeps every span it was given: the newest one is the current mark.
  const tag = () => card.children.filter(c => /vam-change-tag/.test(c.cls)).pop();
  const hover = () => card.dataset.changeWhy;

  h.view.session.notes.get(kid).aiLocked = true;
  h.view.cardMarks.paintTreeTag(card, kid);
  assert.equal(card.dataset.treeChange, 'changed', 'the card keeps its change mark (the yellow look)');
  assert.equal(tag().text, 'Locked');
  assert.equal(hover(), 'Locked for AI: the proofread does not change this card\nNext: to let AI change it, click "Locked" on the card');
  assert.ok(name().includes('Locked') && !name().includes('Changed'));

  h.view.session.notes.get(kid).aiLocked = false;
  h.view.treeProof.saveManual(h.view.map, new Set(), [{ card: kid, reason: 'refused' }]);
  h.view.cardMarks.paintTreeTag(card, kid);
  assert.equal(tag().text, 'Needs you');
  assert.equal(hover(), 'The proposed fix did not pass the checks, so the text stays as it is\nNext: open the card and edit the text yourself');
  assert.ok(name().includes('Needs you') && !name().includes('Changed'), 'the same words are in the accessible name, once');

  h.view.treeProof.saveManual(h.view.map, new Set([kid]), []);
  const tags = card.children.filter(c => /vam-change-tag/.test(c.cls)).length;
  h.view.cardMarks.paintTreeTag(card, kid);
  assert.equal(card.children.filter(c => /vam-change-tag/.test(c.cls)).length, tags, 'with no proofread on record the card is only changed: no new tag');
  assert.ok(name().includes('Changed'));

  // The tags a proofread leaves say what to do about them too, with or without a change mark.
  shown.changed.clear();
  for (const [mark, words, next] of [['answer', 'Answer changed', /^Next: open this card and check/], ['outdated', 'May be outdated', /^Next: the card is locked/]]) {
    h.view.treeProof.proof = { path: h.view.path, done: 1, total: 1, tags: new Map([[kid, mark]]) };
    h.view.cardMarks.paintTreeTag(card, kid);
    assert.match(hover(), next, words);
    assert.ok(name().includes('Next: '), 'the accessible name says it too');
  }
  h.view.treeProof.proof = null;
});

test('proofread: a "needs you" card keeps its reason across a reopen; an edit of its text or of a card it is built on, or its removal, drops it', async () => {
  const h = await researched();
  const device = new Map();
  h.app.loadLocalStorage = key => (device.has(key) ? JSON.parse(device.get(key)) : null);
  h.app.saveLocalStorage = (key, value) => { value === null ? device.delete(key) : device.set(key, JSON.stringify(value)); };
  const reopen = async () => {
    h.view.treeProof.manualCache = null; h.view.treeProof.keysCache = null;
    h.view.treeAlignment.alignBaseline = null; h.view.treeAlignment.treeChangeCache = null;
    await sync(h); h.view.treeAlignment.takeAlignBaseline(h.view.map);
  };
  const slot = `vam-proof-manual:${h.view.map.id}`;
  const stored = () => JSON.parse(device.get(slot) ?? 'null');
  const [kid, root] = [h.kids[0].id, h.root.id];
  await reopen();
  h.view.treeProof.saveManual(h.view.map, new Set(), [{ card: kid, reason: 'calc' }, { card: root, reason: 'own' }, { card: h.kids[1].id, reason: 'locked' }]);
  assert.deepEqual(Object.keys(stored()).sort(), [kid, root].sort(), 'only the manual reasons are kept');
  await reopen();
  assert.equal(h.view.treeProof.manualReasonOf(kid), 'calc', 'kept across a reopen');
  assert.equal(h.view.treeProof.manualReasonOf(root), 'own');
  assert.equal(h.view.treeProof.manualReasonOf(h.kids[1].id), null);

  // An edit of the card's own text: the record no longer holds, and the next proofread removes it from the store.
  await h.repo.updateNote(h.kids[0].path, { detail: 'D-edited' });
  await sync(h);
  assert.equal(h.view.treeProof.manualReasonOf(kid), null, 'a changed card counts again');
  // An edit of a card the root is built on: the root's record no longer holds.
  await h.repo.updateNote(h.kids[1].path, { detail: 'D-edited-too' });
  await sync(h);
  assert.equal(h.view.treeProof.manualReasonOf(root), null, 'a changed basis drops the record');
  h.view.treeProof.saveManual(h.view.map, new Set(), []);
  assert.deepEqual(stored(), null, 'a proofread prunes the stale records');

  // A removed card: its record is not shown, and the next proofread drops it from the store.
  await reopen();
  h.view.treeProof.saveManual(h.view.map, new Set(), [{ card: kid, reason: 'source' }]);
  assert.equal(h.view.treeProof.manualReasonOf(kid), 'source');
  h.view.map = { ...h.view.map, nodes: h.view.map.nodes.filter(node => node.id !== kid) };
  h.view.treeProof.manualCache = null;
  assert.equal(h.view.treeProof.manualReasonOf(kid), null, 'a card no longer on the map is not marked');
  h.view.treeProof.saveManual(h.view.map, new Set(), []);
  assert.equal(stored(), null);

  // Anything else in the slot counts as none.
  device.set(slot, JSON.stringify({ [kid]: { reason: 'nonsense', key: 'k' }, [root]: 5 }));
  await reopen();
  assert.equal(h.view.treeProof.manualReasonOf(kid), null);
  assert.equal(h.view.treeProof.manualReasonOf(root), null);
});

test('painting: only affected cards turn yellow; both renders paint the tag; the lines are marked; the words exist in every language', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.ok(css.includes('.vam-node[data-tree-change="affected"]:not([data-aim-kind])'));
  assert.ok(!/data-tree-change\]/.test(css) && !/data-tree-change="changed"/.test(css), 'a changed card keeps its own background');
  const src = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  assert.equal(src.split('this.cardMarks.paintTreeTag(card,').length - 1, 2);
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/edge-layer.ts'), 'utf8').includes('"vam-edge-hot"'));
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/relation-lines.ts'), 'utf8').includes('"vam-relation-hot"'));
  for (const lang of ['en', 'zh-TW', 'zh-CN']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'i18n', `${lang}.ts`), 'utf8');
    assert.ok(text.includes('"ui.tree_change_changed"') && text.includes('"ui.tree_change_affected"'), lang);
  }
});

test('R2 M4: a paint pass reads the basis once, not once per painted card, and every paint loop runs inside a pass', async () => {
  const h = await researched();
  const dom = require('./support-dom.cjs');
  const ids = h.view.map.nodes.map(node => node.id);
  let reads = 0;
  const basis = h.view.cardContext.basisRelations.bind(h.view.cardContext);
  h.view.cardContext.basisRelations = () => { reads++; return basis(); };
  const paint = () => { for (const id of ids) h.view.cardMarks.paintTreeTag(dom.element('div'), id); };
  paint();
  const alone = reads;
  assert.ok(alone >= ids.length, `without a pass every card reads it (${alone} for ${ids.length})`);
  reads = 0;
  if (typeof h.view.cardMarks.withPaintMarks === 'function') h.view.cardMarks.withPaintMarks(paint); else paint();
  assert.ok(reads <= 1, `one pass read the basis ${reads} times for ${ids.length} cards`);
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/card-paint-pass.ts'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/map-disk-sync.ts'), 'utf8');
  assert.match(source, /this\.cardMarks\.withPaintMarks\(\(\) => draw\(cut\)\)/, 'the shared card paint runs inside a pass');
  assert.match(source, /this\.cardPaintPass\s*\.drawCards\(cut => \{\s*for \(const node of shown\) this\.stepPaint\.drawCard\(\(\) => this\.renderNode/);
  assert.match(source, /this\.drawCards\(cut => \{\s*for \(const id of ids\) \{/);
  assert.match(source, /this\.cardMarks\.withPaintMarks\(\(\) => this\.host\.refreshEach\(nodes\)\)/);
  assert.match(source, /refreshEach: nodes =>\s*this\.cardPaintPass\.fitTogether\(\(\) => nodes\.forEach\(node => this\.refreshCard/);
});

test('a mark that asks something opens a menu: why, the actions the map already has, and a way to put it away until something changes again', async () => {
  const obsidian = require('./support.cjs').obsidian, Before = obsidian.Menu, menus = [];
  class Menu {
    constructor() { this.rows = []; menus.push(this); }
    addItem(fill) { const row = { setTitle(text) { this.title = text; return this; }, setIcon() { return this; }, setIsLabel() { return this; }, setDisabled() { return this; }, onClick(run) { this.run = run; return this; } }; fill(row); this.rows.push(row); return this; }
    showAtPosition() {}
  }
  obsidian.Menu = Menu;
  try {
    const h = await researched(), marks = h.view.cardMarks, opened = [], locks = [];
    h.view.plugin.saveSettings = async () => {};
    h.view.plugin.settings.closedHints = [];
    h.view.render = () => {};
    h.view.openDetails = node => opened.push(node.id);
    h.view.aiLockControl.setAiLock = async (nodes, locked) => { locks.push([nodes[0].id, locked]); };
    await h.view.treeAlignment.markAligned([h.root.id]);
    await h.repo.updateNote(h.kids[0].path, { detail: 'D-edited' });
    await sync(h);
    const paint = id => { const card = dom.element('div'); card.querySelector = () => null; marks.paintTreeTag(card, id); return card.children.find(c => c.tag === 'button' && /vam-(change|proof)-tag/.test(c.cls)); };
    const press = id => { const tag = paint(id); tag.getBoundingClientRect = () => ({ left: 0, bottom: 0 }); tag.click(); return menus.at(-1).rows; };
    const row = (rows, title) => { const found = rows.find(item => item.title.includes(title)); assert.ok(found, `${title} in ${rows.map(item => item.title)}`); return found; };

    let rows = press(h.root.id);
    assert.ok(rows[0].title.includes(h.view.notes.get(h.kids[0].id).title) && !rows[0].run, 'first why, by the name of the card that changed');
    row(rows, 'Synthesize');
    row(rows, 'Open note').run();
    assert.deepEqual(opened, [h.root.id]);
    rows.at(-1).run();
    assert.equal(paint(h.root.id), undefined, 'put away');
    assert.deepEqual(sets(h).affected, [], 'its yellow look goes too');
    const back = new Menu();
    marks.addPutAwayTag(back, h.root.id);
    row(back.rows, 'Affected').run();
    assert.ok(paint(h.root.id), 'the card menu shows it again');
    press(h.root.id).at(-1).run();
    await h.repo.updateNote(h.kids[0].path, { detail: 'D-edited twice' });
    await sync(h);
    assert.ok(paint(h.root.id), 'a new change below marks the card again');

    h.view.notes.get(h.kids[0].id).aiLocked = true;
    row(press(h.kids[0].id), 'Unlock').run();
    assert.deepEqual(locks, [[h.kids[0].id, false]]);

    h.view.treeProof.proof = { path: h.view.path, done: 1, total: 1, tags: new Map([[h.kids[1].id, 'answer']]) };
    rows = press(h.kids[1].id);
    assert.match(rows[0].title, /check/);
    rows.at(-1).run();
    assert.equal(paint(h.kids[1].id), undefined, 'the answer mark is put away');
    h.view.treeProof.proof = null;
  } finally {
    obsidian.Menu = Before;
  }
});

test('the marks go back and forth with the undo step of new summaries, after its cards; a step that refuses leaves them', async () => {
  const { TreeAlignment } = load('experiences/visual-map/tree-alignment.ts', { obsidian });
  const log = [], map = { id: 'm', nodes: [] }, scope = {}, before = { summary: 'old' }, after = { summary: 'new' };
  const alignment = new TreeAlignment({});
  alignment.followSummaries = async (of, changes, repo) => { log.push(['marks', of === map, repo === scope, ...changes.map(c => `${c.id}: ${c.before.summary} > ${c.after.summary}`)].join(' ')); };
  let refuses = false;
  const go = name => async given => { log.push(`${name} ${given === scope}`); if (refuses) throw new Error('changed since'); };
  const step = { label: 'run', skipped: [], undo: go('undo'), redo: go('redo') };
  assert.equal(alignment.followInUndo(step, map, [{ id: 'a', before, after }], redo => log.push(`then ${redo}`)), step, 'the same step: what it skipped is still read from it');
  await step.undo(scope); await step.redo(scope);
  assert.deepEqual(log, ['undo true', 'marks true true a: new > old', 'then false', 'redo true', 'marks true true a: old > new', 'then true']);
  log.length = 0; refuses = true;
  await assert.rejects(step.undo(scope), /changed since/); await assert.rejects(step.redo(scope), /changed since/);
  assert.deepEqual(log, ['undo true', 'redo true']);
});
