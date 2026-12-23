// Giving up a book: its own tree leaves the map, the research stays, no note is lost, and one undo brings everything back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, plain, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { bookTreeRemoval } = load('experiences/visual-map/book-tree-removal.ts', { obsidian });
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
  class Modal extends dom.makeModal() { open() { super.open(); this.close(); } }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment });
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
  return { view, repo, contents, ids };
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
