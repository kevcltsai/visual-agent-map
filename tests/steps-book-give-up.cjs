// Giving up a book: its own tree leaves the map, the research stays, no note is lost, and one undo brings everything back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, plain, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { watchDone } = require('./support-just-done.cjs');
const { bookTreeRemoval } = load('experiences/visual-map/book-tree-removal.ts', { obsidian });
const { integrityFpRaw } = load('core/book-pipeline/body-integrity.ts');
const { BookWaitView, typingIn } = load('experiences/visual-map/book-wait-view.ts', { obsidian });
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-u/Map.md`;

const node = (id, parentId, extra = {}) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const link = (from, to) => ({ kind: 'derives_from', from, to });
const tree = extra => ({
  nodes: [node('r', null), node('a', 'r'), node('b', 'r'), node('B', null, { treeKind: 'book' }), node('B1', 'B'), node('B2', 'B'), ...(extra ?? [])],
  topicRelations: [link('B', 'r'), link('B1', 'a'), link('B2', 'b')]
});

test('the whole book tree leaves, cards the user added under it included, and no research card', () => {
  const removal = bookTreeRemoval(tree([node('mine', 'B1'), node('mine2', 'mine')]));
  assert.deepEqual(plain(removal.leave.map(n => n.id)), ['B', 'B1', 'B2', 'mine', 'mine2']);
  assert.equal(removal.stay.size, 0);
});

test('a research card moved under the book goes back beside the research, with what hangs below it', () => {
  const map = tree([node('a1', 'a'), node('a2', 'a1')]);
  map.nodes.find(n => n.id === 'a').parentId = 'B2';
  const removal = bookTreeRemoval(map);
  assert.deepEqual(plain(removal.leave.map(n => n.id)), ['B', 'B1', 'B2']);
  assert.deepEqual(plain([...removal.stay]), [['a', 'r']]);
});

test('a book that is the only tree of the map, or a map with two book trees, keeps its cards', () => {
  assert.equal(bookTreeRemoval({ nodes: [node('r', null), node('a', 'r')] }), null);
  assert.equal(bookTreeRemoval({ nodes: [node('B', null, { treeKind: 'book' }), node('B1', 'B')] }), null);
  assert.equal(bookTreeRemoval({ nodes: [...tree().nodes, node('C', null, { treeKind: 'book' })] }), null);
});

async function harness() {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const doc = { id: 'map-u', title: 'map-u', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-u`);
  await app.vault.create(MAP, core.serializeMap(doc));
  const ids = {};
  for (const [name, parent] of [['Topic', null], ['Heat', 'Topic'], ['Rain', 'Topic'], ['Book', null], ['Chapter heat', 'Book'], ['Chapter rain', 'Book'], ['My own page', 'Chapter heat']]) {
    const made = await repo.createNote(name, 'gpt-6-luna', doc, MAP, 'workspace');
    made.parentId = parent ? ids[parent] : null;
    if (name === 'Book') made.treeKind = 'book';
    ids[name] = made.id;
    doc.nodes.push(made);
  }
  doc.topicRelations = [link(ids.Book, ids.Topic), link(ids['Chapter heat'], ids.Heat), link(ids['Chapter rain'], ids.Rain)];
  const order = [ids.Book, ids['Chapter heat'], ids['Chapter rain']];
  doc.bookPipeline = {
    v: 1, runId: 'run-1', phase: 'writing', status: 'stopped', order, accepted: order, globalPlanned: true, attempts: { global: 1 },
    revisions: {}, budget: { used: 3, limit: 100 }, revision: 4, startedAt: '2026-12-23T00:00:00Z', phaseStartedAt: '2026-12-23T00:00:00Z'
  };
  await repo.saveMap(MAP, doc);
  // The user rewrote a chapter by hand and typed in the card they added.
  await repo.updateNote(doc.nodes[4].path, { detail: 'Words I typed in the chapter myself.' });
  await repo.updateNote(doc.nodes[6].path, { detail: 'My own page, not from the AI.' });
  await repo.rebuildDerivedData();
  const notices = [];
  class Modal extends dom.makeModal() { open() { super.open(); dom.dismiss(this); } }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, mutate: work => work(),
    rebuildDerivedData: async (scope, scoped = repo) => { await scoped.rebuildDerivedData(Array.isArray(scope) ? { roots: [], paths: scope } : scope); },
    expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map((await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path).catch(() => null)]))).filter(e => e[1])); };
  await view.mapWrite.hydrate();
  return { view, repo, contents, ids, notices };
}
// The order of the properties may differ after a note went away and came back; every line is there.
const lines = text => text.split('\n').filter(line => !line.startsWith('updated: ')).sort();
const bodies = contents => [...contents].filter(([path]) => !path.endsWith('Map.md')).map(([, text]) => text).join('\n====\n');

test('giving up on the real map: the book leaves, every note is still a file with its words, and undo and redo go all the way', async () => {
  const h = await harness();
  const before = new Map(h.contents);
  const files = before.size;
  assert.equal(await h.view.topicRemoval.removeBookTree(MAP, 'run-1'), true);
  const after = await h.repo.readMap(MAP);
  assert.deepEqual(plain(after.nodes.map(n => n.id)), plain([h.ids.Topic, h.ids.Heat, h.ids.Rain]));
  assert.equal(after.bookPipeline, undefined);
  assert.equal(after.topicRelations, undefined);
  assert.equal(h.contents.size, files, 'no file was deleted');
  const parked = [...h.contents.keys()].filter(path => path.startsWith(`${TOPICS}/map-u/Unassigned/`));
  assert.equal(parked.length, 4, 'the book, two chapters and the card the user added');
  assert.match(bodies(h.contents), /Words I typed in the chapter myself\./);
  assert.match(bodies(h.contents), /My own page, not from the AI\./);
  assert.equal(h.view.history.canUndo, true);

  await h.view.historyTravel.travel(false);
  const back = await h.repo.readMap(MAP);
  assert.deepEqual(plain(back.nodes.map(n => [n.id, n.parentId, n.path])), plain(core.parseMap(before.get(MAP)).nodes.map(n => [n.id, n.parentId, n.path])));
  assert.equal(back.bookPipeline.runId, 'run-1', 'the stopped run is back, so the book can go on');
  assert.equal(back.topicRelations.length, 3);
  for (const [path, text] of before) if (path !== MAP) assert.deepEqual(lines(h.contents.get(path)), lines(text), path);

  await h.view.historyTravel.travel(true);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 3);
  assert.equal(h.contents.size, files);
});

test('what the user wrote over the chapters stays on the map: a bracket, and a text block that hung on a chapter', async () => {
  const h = await harness();
  const over = [h.ids['Chapter heat'], h.ids['Chapter rain']];
  const items = [
    { id: 'sum-1', kind: 'summary', parentId: h.ids.Book, members: over, text: 'Words over two chapters' },
    { id: 'txt-1', kind: 'text', text: 'Words beside a chapter', x: 900, y: 40, parentId: over[0] }
  ];
  await h.repo.updateMap(MAP, map => { map.canvasItems = structuredClone(items); });
  h.view.map = await h.repo.readMap(MAP);
  assert.equal(h.view.map.canvasItems.length, 2);
  await h.view.topicRemoval.removeBookTree(MAP, 'run-1');
  const after = await h.repo.readMap(MAP);
  assert.deepEqual(plain((after.canvasItems ?? []).map(i => [i.kind, i.text])).sort(), [['text', 'Words beside a chapter'], ['text', 'Words over two chapters']]);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain((await h.repo.readMap(MAP)).canvasItems.map(i => i.id)).sort(), ['sum-1', 'txt-1']);
});

test('giving up a book keeps the words the user wrote over its chapters', async () => {
  const h = await harness();
  await h.repo.updateMap(MAP, map => { map.canvasItems = [
    { id: 's', kind: 'summary', parentId: h.ids.Book, members: [h.ids['Chapter heat'], h.ids['Chapter rain']], text: 'Read these first' },
    { id: 't', kind: 'text', text: 'Ask Ann', x: 0, y: 0, parentId: h.ids['Chapter rain'] }
  ]; });
  h.view.map = await h.repo.readMap(MAP);
  assert.equal(await h.view.topicRemoval.removeBookTree(MAP, 'run-1'), true);
  assert.deepEqual(plain((await h.repo.readMap(MAP)).canvasItems.map(item => item.text)).sort(), ['Ask Ann', 'Read these first']);
});

test('deleting the book tree like any other branch does not leave its record on the finished book beside it; undo gives both back', async () => {
  const h = await harness();
  const other = await h.repo.createNote('Finished', 'gpt-6-luna', h.view.map, MAP, 'workspace');
  const chapter = await h.repo.createNote('Finished chapter', 'gpt-6-luna', h.view.map, MAP, 'workspace');
  Object.assign(other, { parentId: null, treeKind: 'book' }); chapter.parentId = other.id;
  await h.repo.updateMap(MAP, map => {
    map.nodes.push(other, chapter);
    map.bookPipelines = { 'book-1': { ...map.bookPipeline, runId: 'finished', phase: 'done', status: 'idle', order: [other.id, chapter.id], accepted: [other.id, chapter.id] } };
    map.activeBookId = h.ids.Book;
  });
  h.view.map = await h.repo.readMap(MAP);
  await h.view.mapWrite.hydrate();
  await h.view.topicRemoval.removeToUnassigned(h.view.map.nodes.find(n => n.id === h.ids.Book), true);
  const after = await h.repo.readMap(MAP);
  assert.ok(!after.nodes.some(n => n.id === h.ids.Book));
  assert.equal(after.bookPipeline.runId, 'finished', 'the bar is about the book that is there');
  assert.equal(await h.view.topicRemoval.removeBookTree(MAP, 'run-1'), false, 'giving up the deleted one takes nothing away');
  assert.ok((await h.repo.readMap(MAP)).nodes.some(n => n.id === other.id), 'the finished book stays');
  await h.view.historyTravel.travel(false);
  const back = await h.repo.readMap(MAP);
  assert.equal(back.bookPipeline.runId, 'run-1');
  assert.ok(back.nodes.some(n => n.id === h.ids.Book));
});

test('deleting the book tree while it is written can be undone after the run saved, and the book is open again', async () => {
  const h = await harness();
  const run = extra => map => { map.bookPipeline = { ...map.bookPipeline, status: 'running', ...extra }; };
  await h.repo.updateMap(MAP, run({}));
  h.view.map = await h.repo.readMap(MAP);
  await h.view.mapWrite.hydrate();
  await h.view.topicRemoval.removeToUnassigned(h.view.map.nodes.find(n => n.id === h.ids.Book), true);
  assert.equal((await h.repo.readMap(MAP)).bookPipeline.runId, 'run-1', 'the run at work keeps its record');
  await h.repo.updateMap(MAP, run({ status: 'stopped', pauseReason: 'map', revision: 9 }));
  h.view.map = await h.repo.readMap(MAP);
  h.view.session.history.bookSaved();
  await h.view.historyTravel.travel(false);
  const back = await h.repo.readMap(MAP);
  assert.ok(back.nodes.some(n => n.id === h.ids.Book), 'undo still works');
  assert.deepEqual([back.bookPipeline.runId, back.bookPipeline.revision], ['run-1', 9], 'with the progress the run saved');
});

test('words typed in a parked chapter after giving up survive the undo', async () => {
  const h = await harness();
  await h.view.topicRemoval.removeBookTree(MAP, 'run-1');
  const parked = [...h.contents.keys()].find(path => path.includes('/Unassigned/') && path.includes('Chapter rain'));
  await h.repo.updateNote(parked, { detail: 'Typed after giving up.' });
  await h.view.historyTravel.travel(false);
  assert.match(bodies(h.contents), /Typed after giving up\./);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 7);
});

test('another run, or a card the AI is writing: nothing is written', async () => {
  const h = await harness();
  const before = new Map(h.contents);
  assert.equal(await h.view.topicRemoval.removeBookTree(MAP, 'run-other'), false);
  h.view.cardRuns.holds = card => card.id === h.ids['Chapter heat'];
  await assert.rejects(h.view.topicRemoval.removeBookTree(MAP, 'run-1'), e => e.code === 'blocked');
  assert.deepEqual(new Map(h.contents), before);
});

const waiting = (over = {}) => {
  const shown = [], state = { holding: false, active: null };
  const root = { ownerDocument: { get activeElement() { return state.active; } }, contains: () => true };
  const view = new BookWaitView({ contentEl: () => root, showCards: ids => shown.push([...ids]), holding: () => state.holding, ...over });
  return { view, shown, state, tick: () => new Promise(done => setTimeout(done, 5)) };
};
const bookMap = { id: 'm', ...tree() };

test('the book stops for the user: the canvas goes to the book once, not to the research, and not again for the same stop', async () => {
  const w = waiting();
  w.view.note(bookMap, 'r1', 'planning');
  w.view.note(bookMap, 'r1', 'gate1');
  w.view.note(bookMap, 'r1', 'gate1');
  await w.tick();
  assert.deepEqual(plain(w.shown), [['B', 'B1', 'B2']]);
  w.view.note(bookMap, 'r1', 'planning');
  w.view.note(bookMap, 'r1', 'gate1');
  await w.tick();
  assert.equal(w.shown.length, 1);
  w.view.note(bookMap, 'r1', 'writing');
  w.view.note(bookMap, 'r1', 'done');
  await w.tick();
  assert.equal(w.shown.length, 2);
});

test('nothing moves on opening a map that waits, on a stop the user pressed, while dragging or while typing', async () => {
  const opened = waiting();
  opened.view.note(bookMap, 'r1', 'gate1');
  const stopped = waiting();
  stopped.view.note(bookMap, 'r1', 'writing');
  stopped.view.note(bookMap, 'r1', 'stopped');
  const dragging = waiting();
  dragging.state.holding = true;
  dragging.view.note(bookMap, 'r1', 'writing');
  dragging.view.note(bookMap, 'r1', 'gate1');
  const typing = waiting();
  typing.state.active = { closest: selector => (selector.includes('textarea') ? {} : null) };
  typing.view.note(bookMap, 'r1', 'writing');
  typing.view.note(bookMap, 'r1', 'gate1');
  await opened.tick();
  for (const w of [opened, stopped, dragging, typing]) assert.equal(w.shown.length, 0);
  assert.equal(typingIn(undefined), false);
});

/* ---- A chapter's rewrite can be taken back ---- */

const words = text => text.replace(/^updated: .*\n/m, '');
async function rewriting(write) {
  const h = await harness();
  const node = h.view.map.nodes.find(n => n.id === h.ids['Chapter heat']);
  await h.repo.updateMap(MAP, map => {
    map.bookPipeline.status = 'running'; map.bookPipeline.phase = 'done';
    map.bookPipeline.revisions = { [node.id]: 2 };
    map.bookPipeline.aiProof = { [node.id]: { key: '2:old', attempts: 0, round: 0, step: 'proof', checked: 1, fixed: 0, open: [], done: true } };
  });
  h.view.map = await h.repo.readMap(MAP);
  const plugin = h.view.plugin;
  plugin.getBookPipelineProgress = () => (h.active ? { active: true } : undefined);
  plugin.bookCallouts = { idle: async () => undefined, reconcile: async () => undefined };
  plugin.rerunBookCard = async (path, id) => {
    await (write ?? (async () => {
      await h.repo.updateNote(node.path, { detail: 'The rewritten chapter.' });
      await h.repo.updateMap(path, map => { map.bookPipeline.revisions[id] = 5; delete map.bookPipeline.aiProof; });
    }))();
    return { unchanged: false };
  };
  const before = h.contents.get(node.path);
  return { ...h, node, before, set active(value) { h.active = value; }, rewrite: () => h.view.chapterReview.rerun(MAP, node.id) };
}

test('a rewritten chapter goes back to the words it had with the map\'s undo, and forward again', async () => {
  const h = await rewriting();
  await h.rewrite();
  assert.match(h.contents.get(h.node.path), /The rewritten chapter\./);
  assert.equal(h.view.history.canUndo, true);
  await h.view.historyTravel.travel(false);
  assert.equal(words(h.contents.get(h.node.path)), words(h.before), 'byte for byte, but for the time stamp');
  const back = (await h.repo.readMap(MAP)).bookPipeline;
  assert.equal(back.revisions[h.node.id], 2);
  assert.equal(back.aiProof[h.node.id].key, '2:old', 'the run knows the text that is there');
  await h.view.historyTravel.travel(true);
  assert.match(h.contents.get(h.node.path), /The rewritten chapter\./);
  const again = (await h.repo.readMap(MAP)).bookPipeline;
  assert.equal(again.revisions[h.node.id], 5);
  assert.equal(again.aiProof, undefined);
});

test('a rewritten chapter is marked until its rewrite is taken back; one that failed or changed nothing is not', async () => {
  const h = await rewriting();
  const marked = watchDone(h.view);
  await h.rewrite();
  assert.deepEqual(marked().done, ['Chapter heat']);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(marked().done, []);
  const same = await rewriting(async () => undefined);
  const sameMarked = watchDone(same.view);
  await same.rewrite();
  assert.deepEqual(sameMarked().done, []);
  const planned = await rewriting(async () => planned.repo.updateNote(planned.node.path, { summary: 'A new plan, the text left alone.' }));
  const plannedMarked = watchDone(planned.view);
  await planned.rewrite();
  assert.equal(planned.view.history.canUndo, true);
  assert.deepEqual(plannedMarked().done, [], 'the reader\'s own chapter was not rewritten');
  const failed = await rewriting();
  const failedMarked = watchDone(failed.view);
  const write = failed.view.plugin.rerunBookCard;
  failed.view.plugin.rerunBookCard = async (...args) => { await write(...args); throw new Error('cut short'); };
  await assert.rejects(failed.rewrite(), /cut short/);
  assert.deepEqual(failedMarked().done, []);
});

test('taking a rewrite back also takes back "not checked since the rewrite", and only that', async () => {
  const proof = { key: 'k1', attempts: 0, round: 0, step: 'proof', checked: 3, fixed: 0, done: true, open: [{ id: 'P1', quote: 'q', problem: 'p', reason: 'not_fixed' }] };
  const start = async () => {
    const h = await rewriting();
    const heat = h.node.id;
    const rain = h.ids['Chapter rain'];
    await h.repo.updateMap(MAP, map => { map.bookPipeline.bookProof = structuredClone(proof); map.bookPipeline.revisions[rain] = 1; });
    h.view.map = await h.repo.readMap(MAP);
    const write = h.view.plugin.rerunBookCard;
    h.view.plugin.rerunBookCard = async (...args) => {
      const done = await write(...args);
      await h.repo.updateMap(MAP, map => { map.bookPipeline.bookProof.stale = true; });
      return done;
    };
    await h.rewrite();
    return { h, heat, rain, saved: async () => (await h.repo.readMap(MAP)).bookPipeline.bookProof };
  };
  const { h, saved } = await start();
  assert.equal((await saved()).stale, true);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await saved()), proof, 'the check fits the text again; what it left open stays');
  await h.view.historyTravel.travel(true);
  assert.equal((await saved()).stale, true);

  const other = await start();
  await other.h.repo.updateMap(MAP, map => { map.bookPipeline.revisions[other.rain] = 2; });
  other.h.view.map = await other.h.repo.readMap(MAP);
  await other.h.view.historyTravel.travel(false);
  assert.equal((await other.saved()).stale, true, 'another chapter was written since: the book is still unchecked');
});

test('a chapter the user changed after the rewrite is not taken back, and nothing while the book is being written', async () => {
  const h = await rewriting();
  await h.rewrite();
  h.active = true;
  await assert.rejects(h.view.historyTravel.travel(false));
  h.active = false;
  await h.repo.updateNote(h.node.path, { detail: 'My own words after the rewrite.' });
  await assert.rejects(h.view.historyTravel.travel(false));
  assert.match(h.contents.get(h.node.path), /My own words after the rewrite\./);
  assert.equal(h.view.history.canUndo, true, 'the step stays');
});

test('a rewrite that changed no word leaves no step; one that failed half-way leaves one', async () => {
  const same = await rewriting(async () => undefined);
  await same.rewrite();
  assert.equal(same.view.history.canUndo, false);
  const failed = await rewriting();
  const write = failed.view.plugin.rerunBookCard;
  failed.view.plugin.rerunBookCard = async (...args) => { await write(...args); throw new Error('cut short'); };
  await assert.rejects(failed.rewrite(), /cut short/);
  await failed.view.historyTravel.travel(false);
  assert.equal(words(failed.contents.get(failed.node.path)), words(failed.before));
});

test('chapter pages rewritten in one go go back in one undo step, or none of them when the user changed one since', async () => {
  const h = await rewriting();
  const heat = h.node, rain = h.view.map.nodes.find(n => n.id === h.ids['Chapter rain']);
  const files = [heat, rain];
  const was = files.map(n => words(h.contents.get(n.path)));
  h.view.plugin.rewriteBookChapterPages = async (path, ids, at) => {
    for (const [i, id] of ids.entries()) {
      at(i + 1);
      const page = files.find(n => n.id === id);
      await h.repo.updateNote(page.path, { detail: `New page ${id}.` });
      await h.repo.updateMap(path, map => { map.bookPipeline.revisions[id] = 7; });
    }
    return { stopped: false };
  };
  const rewrite = h.view.chapterRewrite;
  const pages = files.map((n, i) => ({ id: n.id, fp: integrityFpRaw(h.contents.get(n.path)), number: i + 1 }));
  let ran;
  rewrite.host.entry = work => (ran = work());
  rewrite.runPages(MAP, pages, []);
  await ran;
  assert.ok(h.notices.at(-1).includes('Undo puts the old pages back.'), h.notices.at(-1));
  for (const n of files) assert.match(h.contents.get(n.path), /New page/);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(files.map(n => words(h.contents.get(n.path))), was, 'one step for both');
  await h.view.historyTravel.travel(true);
  for (const n of files) assert.match(h.contents.get(n.path), /New page/);

  await h.repo.updateNote(rain.path, { detail: 'My own words since.' });
  await assert.rejects(h.view.historyTravel.travel(false));
  assert.match(h.contents.get(heat.path), /New page/, 'no page went back alone');
  assert.match(h.contents.get(rain.path), /My own words since\./);
});
