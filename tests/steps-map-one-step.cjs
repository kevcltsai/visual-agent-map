// One action that changes the map is one undo step (MapWrite.oneStep): write, undo step, selection and messages, reload, in this
// order, and a reload that fails does not look like the change failed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { readRemovedBranches } = load('experiences/visual-map/removed-branches.ts', { obsidian });
const { element } = dom;
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-u/Map.md`, MAP_V = `${TOPICS}/map-v/Map.md`;
const TOPIC_V = { id: 'map-v', title: 'V', mapPath: MAP_V, root: `${TOPICS}/map-v` };
const REFRESH_NOTICE = 'The change was saved, but the view could not refresh. Reopen the map to see it.';
const plain = value => JSON.parse(JSON.stringify(value));
// setLifecycle rewrites `updated:` and moves the `agent-map-id:` line, and the list of links is made again; everything else must match.
const stable = text => text.replace(/agent-map-references:\n( {2}- .*\n)*/, '').replace(/\n*<!-- visual-agent-map:references:start[\s\S]*references:end -->/, '').trimEnd()
  .split('\n').filter(line => !/^(updated|agent-map-id):/.test(line)).join('\n');

/** Two maps; map-u holds Root > Child > Grand and Sibling, Loose is a note on no map. */
async function vault() {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const docs = {};
  for (const [id, path] of [['map-u', MAP], ['map-v', MAP_V]]) {
    docs[id] = { id, title: id, version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
    await repo.ensureTopicFolders(`${TOPICS}/${id}`);
    await app.vault.create(path, core.serializeMap(docs[id]));
  }
  const ids = {};
  for (const [title, parent, x, y] of [['Root', null, 0, 0], ['Child', 'Root', 300, 0], ['Grand', 'Child', 600, 0], ['Sibling', null, 80, 400]]) {
    const card = await repo.createNote(title, 'gpt-6-luna', docs['map-u'], MAP, 'workspace');
    docs['map-u'].nodes.push({ ...card, x, y, parentId: parent && ids[parent], collapsed: false });
    ids[title] = card.id;
  }
  await repo.saveMap(MAP, docs['map-u']);
  const loose = (await repo.createNote('Loose', 'gpt-6-luna', docs['map-v'], MAP_V, 'workspace')).path;
  await repo.rebuildDerivedData();
  const snapshot = () => new Map([...contents].map(([p, text]) => [p, p.endsWith('Map.md') ? text : stable(text)]));
  return { repo, app, contents, settings, ids, loose, snapshot, file: path => app.vault.getAbstractFileByPath(path) };
}

/** The real view on that vault. `log` holds the writes and the reload; at the reload also what stood already. */
async function opened() {
  const h = await vault();
  const { repo, app } = h, log = [], notices = [], fail = { write: false, reload: false };
  const spy = Object.create(repo);
  // The first write of the step fails; what puts things back must be able to write.
  for (const name of ['saveMap', 'setLifecycle']) spy[name] = async (...args) => {
    if (fail.write) { fail.write = false; throw new Error('injected write'); }
    if (log.at(-1) !== 'write') log.push('write');
    return repo[name](...args);
  };
  class Modal extends dom.makeModal() { open() { super.open(); dom.dismiss(this); } }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    app, repo: spy, settings: h.settings, running: new Set(), logs: { appendLog() {} }, mutate: work => work(), rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.mapCanvas.stageEl = element('div');
  view.openDetails = () => {}; view.render = () => {};
  view.mapCamera.focusNode = node => log.push(`focus ${node.id === h.ids.Child ? 'Child' : 'new'}`);
  view.mapCamera.showCard = id => log.push(`show ${id === h.ids.Child ? 'Child' : 'new'}`);
  const titleOf = id => id === null ? null : Object.keys(h.ids).find(title => h.ids[title] === id) ?? 'new';
  const read = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await read();
  view.mapWrite.hydrate = async () => {
    log.push(`reload: ${view.history.past.length} steps, selected ${titleOf(view.selection.state.selected)}`);
    if (fail.reload) throw new Error('reload failed');
    await read();
  };
  return { ...h, view, log, notices, fail };
}

const node = (h, title) => h.view.map.nodes.find(item => item.id === h.ids[title]);
/** Every action that goes through the one entrance (giving up a book: steps-book-give-up.cjs). `after`: what the log holds after the write. */
const ACTIONS = {
  'take a card off': { run: h => h.view.topicRemoval.removeToUnassigned(node(h, 'Sibling'), false), selected: null },
  'take a branch off': { run: h => h.view.topicRemoval.removeToUnassigned(node(h, 'Child'), true), selected: null },
  'hand the cards below to another': { run: h => h.view.topicRemoval.removeToUnassigned(node(h, 'Root'), false, h.ids.Sibling), selected: null },
  'take the selected off': { before: h => h.view.selection.replaceMulti([h.ids.Child, h.ids.Sibling]), run: h => h.view.topicRemoval.removeSelected(), selected: null },
  'link a missing note again': { run: h => h.view.topicRemoval.relinkMissingNode(node(h, 'Sibling'), h.file(h.loose)), selected: 'Root' },
  'archive a note': { run: h => h.view.topicRemoval.parkFile(h.file(h.loose), 'Archive', 'archived'), selected: 'Root' },
  'take a loose note in': { run: h => h.view.topicMove.claimToCurrent(h.file(h.loose)), selected: 'new', then: 'focus new' },
  'hand a note to another topic': { run: h => h.view.crossMapPaste.transferToTopic(h.file(h.loose), { ...TOPIC_V, id: 'map-w', root: `${TOPICS}/map-w` }), selected: 'Root' },
  'put a note on another map': { run: h => h.view.crossMapPaste.transferAndAdd(h.file(h.loose), TOPIC_V), selected: 'Root' },
  'put a removed branch back': {
    before: async h => { await h.view.topicRemoval.removeToUnassigned(node(h, 'Child'), true); h.record = readRemovedBranches(h.view.map)[0].id; },
    run: h => h.view.topicMove.recentlyRemoved.putBack(h.record), selected: 'Child', then: 'show Child'
  }
};
async function ready(action) {
  const h = await opened();
  await action.before?.(h);
  h.view.selection.setSelected(h.ids.Root);
  h.view.map.viewport = { x: 123, y: -45, zoom: 1.5 };
  h.log.length = 0; h.notices.length = 0;
  return { ...h, steps: h.view.history.past.length, start: h.snapshot() };
}

for (const [name, action] of Object.entries(ACTIONS)) {
  test(`${name}: written, one undo step and the selection set, then read again; undo and redo go all the way`, async () => {
    const h = await ready(action);
    await action.run(h);
    assert.deepEqual(h.log, ['write', `reload: ${h.steps + 1} steps, selected ${action.selected}`, ...(action.then ? [action.then] : [])]);
    assert.deepEqual(plain(h.view.map.viewport), { x: 123, y: -45, zoom: 1.5 }, 'the view stays where the user looks');
    assert.deepEqual(h.notices, []);
    const after = h.snapshot();
    await h.view.historyTravel.travel(false);
    assert.deepEqual(h.snapshot(), h.start);
    await h.view.historyTravel.travel(true);
    assert.deepEqual(h.snapshot(), after);
    assert.deepEqual(plain(h.view.map.viewport), { x: 123, y: -45, zoom: 1.5 });
  });
  test(`${name}: a write that fails leaves no undo step, no message of its own and the selection alone`, async () => {
    const h = await ready(action);
    h.fail.write = true;
    await assert.rejects(action.run(h), /injected write/);
    assert.deepEqual(h.log.filter(line => line !== 'write'), []);
    assert.equal(h.view.history.past.length, h.steps);
    assert.equal(h.view.selection.state.selected, h.ids.Root);
    assert.deepEqual(h.snapshot(), h.start);
    assert.deepEqual(h.notices, []);
  });
  test(`${name}: a reload that fails keeps the change and its undo step, and says so`, async () => {
    const h = await ready(action);
    h.fail.reload = true;
    await action.run(h);
    assert.deepEqual(h.notices, [REFRESH_NOTICE]);
    assert.equal(h.view.history.past.length, h.steps + 1);
    assert.notDeepEqual(h.snapshot(), h.start);
  });
}

// ---- MapWrite.oneStep by itself: no view, the notes and maps of a real vault ----
async function alone() {
  const h = await vault();
  const notices = [], log = [], fail = {};
  const { MapWrite } = load('experiences/visual-map/map-write.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice(notices) } });
  const { MapSession } = load('experiences/visual-map/session/map-session.ts', { obsidian });
  const repo = Object.create(h.repo);
  repo.saveMap = async (...args) => {
    if (fail.write) { fail.write = false; throw new Error('injected write'); }
    log.push('write');
    return h.repo.saveMap(...args);
  };
  repo.readMapSources = async () => [];
  const session = new MapSession();
  session.open(MAP, await h.repo.readMap(MAP));
  const none = () => null;
  const write = new MapWrite({
    session: () => session, plugin: () => ({ repo, rebuildDerivedData: async () => { log.push('links'); await h.repo.rebuildDerivedData(); } }), app: () => h.app,
    treeAlignment: () => ({ takeAlignBaseline() { if (fail.reload) throw new Error('reload failed'); } }), mapSourcesControl: none, cardContext: none, crossMapPaste: none,
    closed: () => false, keptViewport: none, syncHold: () => 0, syncPending: () => false,
    render: whole => log.push(whole ? 'draw all' : `draw ${session.notes.size}`), updateHistoryButtons() {}, captureViewSession: () => () => true
  });
  const takeOff = more => ({
    label: 'Off', notes: step => step.park(session.map.nodes[3].path, `${TOPICS}/map-u/Unassigned`, 'map-u', 'unassigned'),
    map: map => { map.nodes.pop(); }, saved: () => log.push(`saved ${session.history.past.length}`), ...more
  });
  return { ...h, session, write, log, notices, fail, takeOff, stored: async () => (await h.repo.readMap(MAP)).nodes.length };
}

test('one step without a view: write, links, undo step, what the caller adds, notes read and drawn; undo brings all back', async () => {
  const h = await alone();
  const start = h.snapshot();
  h.session.map.viewport = { x: 7, y: 8, zoom: 1.5 };
  let seen;
  const entry = await h.write.oneStep(h.takeOff({ map: map => { seen = plain(map.viewport); map.nodes.pop(); } }));
  assert.deepEqual(h.log, ['write', 'links', 'saved 1', 'draw 3']);
  assert.deepEqual(seen, { x: 7, y: 8, zoom: 1.5 }, 'the change starts from the view on the screen');
  assert.equal(entry.label, 'Off');
  assert.equal(h.session.history.undoEntry, entry);
  assert.equal(await h.stored(), 3);
  await entry.undo();
  assert.deepEqual(h.snapshot(), start);
  assert.equal(h.session.map.nodes.length, 4);
  assert.deepEqual(plain(h.session.map.viewport), { x: 7, y: 8, zoom: 1.5 });
});

test('one step without a view: a write that fails throws, puts the files back and does nothing after it', async () => {
  const h = await alone();
  const start = h.snapshot();
  h.fail.write = true;
  await assert.rejects(h.write.oneStep(h.takeOff()), /injected write/);
  assert.deepEqual(h.log.filter(line => /saved|draw/.test(line)), []);
  assert.equal(h.session.history.canUndo, false);
  assert.deepEqual(h.snapshot(), start);
  assert.equal(h.session.map.nodes.length, 4);
});

test('one step without a view: a reload that fails is only said; the change and its undo stay', async () => {
  const h = await alone();
  const start = h.snapshot();
  h.fail.reload = true;
  await h.write.oneStep(h.takeOff());
  assert.deepEqual(h.notices, [REFRESH_NOTICE]);
  assert.equal(h.log.at(-1), 'draw all');
  assert.equal(await h.stored(), 3);
  await h.session.history.undoEntry.undo();
  assert.deepEqual(h.snapshot(), start);
});

test('one step without a view: a change that turned out to be none is no undo step; a step on notes alone leaves Map.md unwritten', async () => {
  const h = await alone();
  await h.write.oneStep(h.takeOff({ undoable: () => false }));
  assert.equal(h.session.history.canUndo, false);
  h.log.length = 0;
  await h.write.oneStep({ notes: step => step.park(h.loose, `${TOPICS}/map-u/Archive`, 'map-u', 'archived') });
  assert.ok(!h.log.includes('write'));
  assert.equal(h.session.history.canUndo, true);
});

// The order (write, undo step, reload) is written once. Who still begins a transaction or reloads by hand, and why oneStep does not fit:
const BY_HAND = {
  // [transactions, reloads]
  'map-write.ts': [3, 1], // oneStep itself, and two that do not reload: a move that goes with another step, and mapChangeSnapshots (staged replies, new cards)
  'cross-map-paste.ts': [1, 1], // new copies: a failure parks them, and a cut is a step over two maps with its own undo
  'branch-split/branch-split.ts': [0, 1], // two maps too
  'merge-flow.ts': [2, 0], // its undo and its reload each have their own words for a failure
  'outline-import-run.ts': [1, 0], // draws only, and hands the undo step to whoever asked
  'image-drop.ts': [1, 1], // several pictures: one step each, one reload for all
  'chat-image-writes.ts': [1, 1], // the reload waits until the step stands outside the reply's group
  'chat-action-writer.ts': [2, 0], // part of a reply, which reloads at its end
  'chat-reply-batch.ts': [1, 0], // the reply itself, put at its place in the history
  'chat-turns.ts': [3, 1], 'view.ts': [1, 0] // only hand them on to the chat
};
test('no new place writes the order of one step by hand', () => {
  const fs = require('node:fs'), path = require('node:path');
  const dir = path.join(__dirname, '../experiences/visual-map'), found = {};
  for (const file of fs.readdirSync(dir, { recursive: true }).filter(name => name.endsWith('.ts'))) {
    const code = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\s*(\*|\/\/|\/\*).*$/gm, '');
    const count = ['beginMapTransaction', 'refreshAfterSavedChange'].map(name => code.split(`.${name}(`).length - 1);
    if (count.some(Boolean)) found[file.split(path.sep).join('/')] = count;
  }
  assert.deepEqual(found, BY_HAND, 'use MapWrite.oneStep; fewer is good: lower the number here');
});
