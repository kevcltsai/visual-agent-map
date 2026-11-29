// MapTransaction 02, Packet 3: mapChangeSnapshots (every mapChange, addNode, batch children) runs as a transaction.
// Undo/redo of a created topic reuse one parking path; unrecorded structural writes make undo refuse (stale).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { documentsSnapshot } = load('ai/reference-materials.ts', { obsidian });
const { element } = dom;
const stable = text => text.split('\n').filter(line => !/^(updated|agent-map-id):/.test(line)).join('\n');
const MAP = 'Agent Workspace/Topics/map-u/Map.md';

async function harness() {
  const { repo, app, contents, trashed } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-u', title: 'Undo', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-u');
  const root = await repo.createNote('Root', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  mapDoc.nodes.push(root);
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const saves = [];
  const spy = Object.create(repo);
  spy.saveMap = async (...args) => { saves.push(args[0]); return repo.saveMap(...args); };
  class Modal extends dom.makeModal() { open() { super.open(); this.close(); } }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    repo: spy, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), pendingSuggestions: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.stageEl = element('div');
  view.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {};
  view.hydrate = async () => { view.notes = new Map((await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path).catch(() => null)]))).filter(e => e[1])); };
  await view.hydrate();
  const notesIn = folder => [...contents.keys()].filter(p => p.startsWith(`Agent Workspace/Topics/map-u/${folder}/`) && p.endsWith('.md'));
  const snapshot = () => new Map([...contents].map(([p, text]) => [p, p.endsWith('Map.md') ? text : stable(text)]));
  const rejected = async promise => { try { await promise; } catch (error) { return error; } return assert.fail('expected a rejection'); };
  return { repo, app, contents, trashed, view, saves, root: view.map.nodes[0], notesIn, snapshot, rejected };
}

test('C1: addNode undo, redo, undo parks in the same Unassigned path both times and redo returns to the original path', async () => {
  const h = await harness();
  await h.view.addNode(h.root, 'Child');
  const created = h.view.map.nodes.find(n => n.id !== h.root.id);
  const text = h.contents.get(created.path);
  await h.view.travel(false);
  const first = h.notesIn('Unassigned');
  assert.equal(first.length, 1);
  await h.view.travel(true);
  assert.equal(h.contents.has(created.path), true, 'back at the original path');
  assert.equal(stable(h.contents.get(created.path)), stable(text));
  assert.equal(h.notesIn('Unassigned').length, 0);
  await h.view.travel(false);
  assert.deepEqual(h.notesIn('Unassigned'), first, 'the second undo parks at the same path');
});

test('C2: undo of a collapse after an unrecorded structural write refuses and keeps that write', async () => {
  const h = await harness();
  await h.view.mapChange(map => { map.nodes[0].collapsed = true; });
  const outside = await h.repo.readMap(MAP);
  outside.title = 'Written by AIM';
  await h.repo.saveMap(MAP, outside);
  h.view.map = await h.repo.readMap(MAP);
  const before = h.snapshot();
  const error = await h.rejected(h.view.travel(false));
  assert.equal(error.kind, 'stale');
  assert.deepEqual(h.snapshot(), before);
  assert.equal((await h.repo.readMap(MAP)).title, 'Written by AIM');
  assert.equal(h.view.history.canUndo, true);
});

test('C3: a batch followed by a coordinates-only write still undoes and redoes as one step, parking at the same paths', async () => {
  const h = await harness();
  const items = [{ title: 'One', task: 'a' }, { title: 'Two', task: 'b' }, { title: 'Under one', task: 'c', parentTitle: 'One' }];
  await h.view.createChildBatch(h.root, items);
  assert.equal(h.view.map.nodes.length, 4);
  const respaced = await h.repo.readMap(MAP);
  for (const node of respaced.nodes) { node.x += 7; node.y += 11; }
  await h.repo.saveMap(MAP, respaced);
  h.view.map = await h.repo.readMap(MAP);
  await h.view.travel(false);
  assert.equal(h.view.map.nodes.length, 1, 'one undo removes the whole batch');
  const parked = h.notesIn('Unassigned').sort();
  assert.equal(parked.length, 3);
  assert.equal(h.view.history.canUndo, false);
  await h.view.travel(true);
  assert.equal(h.view.map.nodes.length, 4, 'one redo brings it all back');
  assert.equal(h.notesIn('Unassigned').length, 0);
  assert.equal(h.view.history.canRedo, false);
  await h.view.travel(false);
  assert.deepEqual(h.notesIn('Unassigned').sort(), parked, 'the same parking paths as the first undo');
});

test('C4: batch undo after one new note was moved away outside is refused as a whole and the pointer is restored', async () => {
  const h = await harness();
  await h.view.createChildBatch(h.root, [{ title: 'One', task: '' }, { title: 'Two', task: '' }, { title: 'Three', task: '' }]); // empty tasks: no note-patch entries, so every step is a transaction
  const victim = h.view.map.nodes[2];
  await h.app.vault.rename(h.app.vault.getAbstractFileByPath(victim.path), 'Agent Workspace/Topics/map-u/Moved by hand.md');
  // The stray note is outside the map: a derived-data rebuild may rewrite its Reference Links, so it is left out of the comparison.
  const MOVED = 'Agent Workspace/Topics/map-u/Moved by hand.md';
  const comparable = () => { const all = h.snapshot(); all.delete(MOVED); return all; };
  const before = comparable(), map = JSON.stringify(h.view.map);
  const error = await h.rejected(h.view.travel(false));
  assert.equal(error.kind, 'stale');
  assert.deepEqual(comparable(), before, 'Map.md and the other notes are as before the undo');
  assert.equal(h.contents.has(MOVED), true);
  assert.equal(h.view.map.nodes.length, 4);
  assert.equal(JSON.stringify(h.view.map), map);
  assert.equal(h.view.history.canUndo, true, 'pointer restored');
  assert.equal(h.notesIn('Unassigned').length, 0);
});

test('C6: one conflict-free mapChange makes this many saveMap calls (recorded, no threshold)', async () => {
  const h = await harness();
  h.saves.length = 0;
  await h.view.mapChange(map => { map.nodes[0].collapsed = true; });
  console.log(`C6 saveMap calls for one mapChange: ${h.saves.length}`);
  assert.ok(h.saves.length >= 1);
  assert.equal(h.view.map.nodes[0].collapsed, true);
});

test('R1-F4: a viewport panned while the commit is running is kept', async () => {
  const h = await harness();
  const pan = { x: 77, y: 88, zoom: 1.5 };
  const save = h.view.plugin.repo.saveMap;
  h.view.plugin.repo.saveMap = async (...args) => { h.view.map.viewport = pan; return save(...args); };
  await h.view.mapChange(map => { map.nodes[0].collapsed = true; });
  assert.equal(JSON.stringify(h.view.map.viewport), JSON.stringify(pan));
});

test('R2-N3: after the conflict window keeps the file version, the viewport on screen is applied, not the older one from disk', async () => {
  const h = await harness();
  const screen = { x: 50, y: 60, zoom: 2 };
  const outside = await h.repo.readMap(MAP);
  outside.title = 'Written by AIM';
  outside.viewport = { x: 1, y: 2, zoom: 1 };
  await h.repo.saveMap(MAP, outside);
  h.view.map.viewport = screen;
  // The same outcome as choosing "use file contents": this.map becomes a clone of the map on disk.
  h.view.resolveMapConflict = async function () {
    this.map = await h.repo.readMap(MAP);
    this.history.clear();
    return true;
  };
  await h.view.mapChange(map => { map.nodes[0].collapsed = true; });
  assert.equal(h.view.map.title, 'Written by AIM', 'the file version was kept');
  assert.equal(JSON.stringify(h.view.map.viewport), JSON.stringify(screen), 'the viewport on screen survives');
});

test('R2-N4: a synthesis topic whose rebuild fails keeps the synthesis label on its history entry', async () => {
  const h = await harness();
  const view = h.view;
  // Only the full rebuild fails; the per-note refresh of a relation's ends (the new topic derives from its source) still works.
  view.plugin.rebuildDerivedData = async paths => { if (!paths) throw new Error('injected rebuild'); };
  const sources = [h.root];
  const task = {
    state: 'applying', controller: new AbortController(), mapPath: MAP, mapId: view.map.id,
    options: { synthesisContent: 'strong' }, directions: [], sourceContent: ''
  };
  view.plugin.topicRuns.syntheses(view).selection = task;
  task.sourceContent = documentsSnapshot((await view.recombinationGroup(sources, [], 'strong')).documents);
  const result = { summary: 's', detail: 'd', visualReferences: [], formatIssues: [] };
  // The note is saved and on disk, so a failing rebuild is reported but does not fail the save.
  await view.saveIntegratedNode('Synth', sources, 'goal', '', 'gpt-6-luna', result, 'en', task, {});
  assert.equal(view.map.nodes.length, 2, 'the synthesis topic is saved');
  const entry = view.history.undoEntry;
  assert.ok(entry, 'the entry is in history');
  assert.equal(entry.label, 'Create synthesis topic');
});

test('persona-03: a synthesis topic is a conclusion and derives from every source', async () => {
  const h = await harness();
  const view = h.view;
  await view.addNode(h.root, 'Second');
  await view.hydrate();
  const sources = view.map.nodes.slice();
  assert.equal(sources.length, 2);
  const task = {
    state: 'applying', controller: new AbortController(), mapPath: MAP, mapId: view.map.id,
    options: { synthesisContent: 'strong' }, directions: [], sourceContent: ''
  };
  view.plugin.topicRuns.syntheses(view).selection = task;
  task.sourceContent = documentsSnapshot((await view.recombinationGroup(sources, [], 'strong')).documents);
  const result = { summary: 's', detail: 'd', visualReferences: [], formatIssues: [] };
  await view.saveIntegratedNode('Synth', sources, 'goal', '', 'gpt-6-luna', result, 'en', task, {});
  const made = view.map.nodes.find(n => !sources.some(s => s.id === n.id));
  assert.ok(made, 'the synthesis topic is saved');
  assert.equal((await h.repo.readNote(made.path)).topicKind, 'conclusion');
  const links = (await h.repo.readMap(MAP)).topicRelations ?? [];
  for (const source of sources)
    assert.ok(links.some(r => r.kind === 'derives_from' && r.from === made.id && r.to === source.id), `links back to ${source.id}`);
});

test('Living Node creation: configured note is published in one undo step and redo retains the saved prompt', async () => {
  const h = await harness();
  let saved;
  const node = await h.view.createNode(h.root, 'Research', true, false, 'topic', false, {}, undefined, {
    prompt: 'Research this topic',
    current: () => true,
    onSaved: result => { saved = result; }
  });
  assert.ok(saved);
  assert.equal((await h.repo.readNote(node.path)).aiCard, true);
  assert.match((await h.repo.readNote(node.path)).prompt, /Research this topic/);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 2);
  await h.view.travel(false);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 1);
  assert.equal(h.view.history.canUndo, false);
  await h.view.travel(true);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 2);
  assert.equal((await h.repo.readNote(node.path)).aiCard, true);
  assert.match((await h.repo.readNote(node.path)).prompt, /Research this topic/);
});

test('Living Node creation: invalidated session before map publication rolls back the provisional note', async () => {
  const h = await harness();
  let current = true, saved = false;
  const save = h.view.plugin.repo.saveMap;
  h.view.plugin.repo.saveMap = async (...args) => {
    current = false;
    return save(...args);
  };
  await assert.rejects(h.view.createNode(h.root, 'Cancelled research', true, false, 'topic', false, {}, undefined, {
    prompt: 'Research this topic',
    current: () => current,
    onSaved: () => { saved = true; }
  }));
  assert.equal(saved, false);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 1);
  assert.equal(h.view.history.canUndo, false);
  assert.equal(h.trashed.length, 1);
  assert.match(h.trashed[0], /Cancelled research/);
});

test('Living Node creation: failed map publication must not trash a provisionally configured note edited by the user', async () => {
  const h = await harness();
  const save = h.view.plugin.repo.saveMap;
  h.view.plugin.repo.saveMap = async (...args) => {
    const path = h.notesIn('Notes').find(p => /Edited research/.test(p));
    h.contents.set(path, h.contents.get(path) + '\nUser edit\n');
    throw new Error('injected publication failure');
  };
  try {
    await assert.rejects(h.view.createNode(h.root, 'Edited research', true, false, 'topic', false, {}, undefined, {
      prompt: 'Research this topic',
      current: () => true,
      onSaved: () => assert.fail('failed creation is not published')
    }), /injected publication failure/);
  } finally {
    h.view.plugin.repo.saveMap = save;
  }
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 1);
  assert.equal(h.trashed.length, 0);
  assert.match(h.contents.get(h.notesIn('Notes').find(p => /Edited research/.test(p))), /User edit/);
});

// ---- tx.createNote (E2-tx): the transaction makes the note of a new card itself, once, with its final content ----
const newCard = h => ({
  title: 'Made', model: 'gpt-6-luna', map: h.view.map, mapPath: MAP, modelSource: 'workspace',
  initial: { nodeId: 'made-1', researchMode: 'local', complete: { patch: { summary: 'S made' } } },
  parkFolder: h.repo.topicFolder(MAP, 'Unassigned')
});
const listMade = h => (map, _resolve, _attachment, made) => { map.nodes.push({ ...made('k'), parentId: h.root.id }); };

test('tx.createNote: one commit makes the note with its summary, lists it, and keeps the id given; Undo parks it in Unassigned, Redo puts it back', async () => {
  const h = await harness();
  const tx = h.view.beginMapTransaction().createNote('k', newCard(h)).editMap(MAP, listMade(h));
  const entry = await tx.commit();
  const listed = (await h.repo.readMap(MAP)).nodes.find(n => n.id === 'made-1');
  assert.ok(listed, 'Map.md lists the card under the id it was given');
  assert.match(h.contents.get(listed.path), /S made/, 'the note was written with its summary');
  assert.equal(h.notesIn('Notes').filter(p => /Made/.test(p)).length, 1);
  h.view.history.push(entry);
  await h.view.travel(false);
  assert.equal(h.contents.has(listed.path), false, 'undo moves the note away');
  assert.equal(h.notesIn('Unassigned').length, 1, 'to Unassigned');
  await h.view.travel(true);
  assert.equal(h.contents.has(listed.path), true, 'redo puts it back');
});

test('tx.createNote: a failed step takes back the note it made', async () => {
  const h = await harness();
  const before = h.notesIn('Notes');
  const error = await h.rejected(h.view.beginMapTransaction().createNote('k', newCard(h)).editMap(MAP, (map, _r, _a, made) => { made('k'); throw new Error('refused'); }).commit());
  assert.match(error.message, /refused/);
  assert.equal(h.trashed.filter(p => /Made/.test(p)).length, 1, 'the note was trashed');
  assert.deepEqual(before, h.notesIn('Notes').filter(p => !h.trashed.includes(p)));
  assert.equal((await h.repo.readMap(MAP)).nodes.some(n => n.id === 'made-1'), false);
});

test('tx.createNote: a rollback that fails to rebuild the derived data throws rollback-failed and keeps every created note', async () => {
  const h = await harness();
  const plugin = h.view.plugin;
  const rebuild = plugin.rebuildDerivedData;
  const spy = plugin.repo;
  const save = spy.saveMap;
  let calls = 0;
  spy.saveMap = async (...args) => { calls += 1; const out = await save.apply(spy, args); if (calls === 1) throw new Error('injected saveMap 1'); return out; };
  plugin.rebuildDerivedData = async () => { throw new Error('injected rebuild'); };
  const error = await h.rejected(h.view.beginMapTransaction().createNote('k', newCard(h)).editMap(MAP, listMade(h)).commit());
  plugin.rebuildDerivedData = rebuild;
  spy.saveMap = save;
  assert.equal(error.kind, 'rollback-failed');
  assert.equal(h.notesIn('Notes').filter(p => /Made/.test(p)).length, 1, 'the created note file stays for the retry');
  assert.equal(h.trashed.length, 0, 'nothing was trashed');
});

test('tx.createNote: a batch rolled back half way leaves its kept note unadopted: the pending record is emptied and a restart adopts nothing', async () => {
  const h = await harness();
  // The owner edits the made note while the batch runs, so the rollback keeps it (a changed card is never trashed).
  const edit = (map, _r, _a, made) => { made('k'); const path = h.notesIn('Notes').find(p => /Made/.test(p)); h.contents.set(path, `${h.contents.get(path)}\nOwner words\n`); throw new Error('refused'); };
  await h.rejected(h.view.beginMapTransaction().createNote('k', newCard(h)).editMap(MAP, edit).commit());
  const spy = h.view.plugin.repo, kept = h.notesIn('Notes').filter(p => /Made/.test(p) && !h.trashed.includes(p));
  assert.equal(kept.length, 1, 'the rollback left the edited note in place');
  assert.equal(spy.pendingWrites.paths(MAP).includes(kept[0]), false, 'the rolled-back batch is no longer pending');
  const mapBefore = h.contents.get(MAP), noteBefore = h.contents.get(kept[0]);
  assert.equal(await spy.adoptOrphanNodeNotes(), 0, 'a restart adopts nothing');
  assert.equal(h.contents.get(MAP), mapBefore);
  assert.equal(h.contents.get(kept[0]), noteBefore);
});
