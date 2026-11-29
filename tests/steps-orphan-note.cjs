// A note with agent-map-id / agent-map-references that is on no map (an orphan) and lies outside Unassigned/ and Archive/
// is never rewritten by a derived rebuild: ownership is not guessed. Only an explicit move to Unassigned/Archive may.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');

const quiet = { ...obsidian, Notice: class { setMessage() {} hide() {} } };
const { default: Plugin } = load('main.ts', { obsidian: quiet });

const ORPHAN_REFS = (id, name) => `---
agent-map-node: true
agent-map-id: ${id}
topic-id: ${id}
topic-state: active
agent-map-references:
  - "所屬地圖：[[x/Map|${name}]]"
node-id: orphan-1
---
# Old comparison card
所屬地圖：[[x/Map|${name}]]

body`;

async function setup(extra = '') {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const mapPath = await repo.createMap('M');
  const doc = await repo.readMap(mapPath);
  const root = repo.topicRoot(mapPath);
  const orphanPath = `${root}/Notes/old-comparison.md`;
  await app.vault.createFolder(`${root}/Notes`).catch(() => {});
  await app.vault.create(orphanPath, ORPHAN_REFS(doc.id, 'M') + extra);
  return { app, repo, contents, files, mapPath, doc, root, orphanPath };
}

test('O1: undo parking a created card in Unassigned (VAM move, rename handler) leaves the orphan bytes alone', async () => {
  const h = await setup();
  const { app, repo, contents } = h;
  const note = await repo.createNote('Card', 'model-a', h.doc, h.mapPath, 'workspace');
  h.doc.nodes.push(note);
  await repo.saveMap(h.mapPath, h.doc);
  const before = contents.get(h.orphanPath);
  const plugin = new Plugin();
  const scopes = [];
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog() {} }, saveData: async () => {} });
  plugin.scheduleExternalReconciliation = () => {};
  plugin.views = () => [];
  const rebuild = repo.rebuildDerivedData.bind(repo);
  repo.rebuildDerivedData = (scope, ...rest) => (scopes.push(scope), rebuild(scope, ...rest));
  const parked = `${h.root}/Unassigned/Card.md`;
  await app.vault.createFolder(`${h.root}/Unassigned`).catch(() => {});
  const file = h.files.get(note.path);
  await app.vault.rename(file, parked);
  await plugin.applyRenames([{ pair: [note.path, parked], file, external: false }]);
  console.log('O1 rebuild scope:', JSON.stringify(scopes));
  assert.ok(scopes.some(s => s && s.roots && [...s.roots].includes(h.root)), 'the topic folder was in the rebuild scope');
  assert.equal(contents.get(h.orphanPath), before, 'orphan unchanged');
});

test('O2: scoped, full and normalize rebuilds leave the orphan unchanged', async () => {
  const h = await setup();
  const before = h.contents.get(h.orphanPath);
  await h.repo.rebuildDerivedData({ roots: [h.root] });
  assert.equal(h.contents.get(h.orphanPath), before, 'scoped');
  await h.repo.rebuildDerivedData();
  assert.equal(h.contents.get(h.orphanPath), before, 'full');
  await h.repo.rebuildDerivedData(undefined, { normalize: true });
  assert.equal(h.contents.get(h.orphanPath), before, 'normalize');
});

test('O3: notes explicitly in Unassigned/ and Archive/ still get their references and state', async () => {
  const h = await setup();
  for (const [dir, label] of [['Unassigned', 'unassigned'], ['Archive', 'archived']]) {
    const p = `${h.root}/${dir}/n-${dir}.md`;
    await h.app.vault.createFolder(`${h.root}/${dir}`).catch(() => {});
    await h.app.vault.create(p, ORPHAN_REFS(h.doc.id, 'M').replace('node-id: orphan-1', `node-id: n-${dir}`));
    await h.repo.rebuildDerivedData({ roots: [h.root] });
    const out = h.contents.get(p);
    assert.ok(!/agent-map-id:/.test(out), `${dir}: owner id removed`);
    assert.ok(out.includes(`topic-state: ${label}`), `${dir}: state ${label}\n${out}`);
    assert.ok(out.includes('agent-map-references'), `${dir}: references rewritten to the unassigned/archived form`);
  }
});

test('O4: a stale node path after an external rename keeps its references until the rebase', async () => {
  const h = await setup();
  const note = await h.repo.createNote('Card', 'model-a', h.doc, h.mapPath, 'workspace');
  h.doc.nodes.push(note);
  await h.repo.saveMap(h.mapPath, h.doc);
  const file = h.files.get(note.path);
  const moved = `${h.root}/Notes/Card moved.md`;
  const before = h.contents.get(note.path);
  await h.app.vault.rename(file, moved); // Map.md still names the old path
  await h.repo.rebuildDerivedData({ roots: [h.root] });
  assert.equal(h.contents.get(moved), before, 'the moved note keeps id and references while the map is stale');
});

test('O5: an old orphan survives rebuild and a restart adoption: not on the map, bytes unchanged (no pending record)', async () => {
  const h = await setup();
  const mapBefore = h.contents.get(h.mapPath), before = h.contents.get(h.orphanPath);
  await h.repo.rebuildDerivedData({ roots: [h.root] });
  assert.equal(await h.repo.adoptOrphanNodeNotes(), 0, 'nothing adopted');
  assert.equal(h.contents.get(h.mapPath), mapBefore, 'Map.md unchanged');
  assert.equal(h.contents.get(h.orphanPath), before, 'orphan bytes unchanged');
});

test('O5b: file times are no crash signal: a copied/synced old orphan with ctime and mtime newer than Map.md is not adopted', async () => {
  const h = await setup();
  const mapFile = h.files.get(h.mapPath), orphan = h.files.get(h.orphanPath);
  orphan.stat.ctime = mapFile.stat.mtime + 100000; // sync, Finder copy, restore or git checkout: all times are now
  orphan.stat.mtime = mapFile.stat.mtime + 100000;
  const mapBefore = h.contents.get(h.mapPath), before = h.contents.get(h.orphanPath);
  assert.equal(await h.repo.adoptOrphanNodeNotes(), 0);
  assert.equal(h.contents.get(h.mapPath), mapBefore, 'Map.md unchanged');
  assert.equal(h.contents.get(h.orphanPath), before, 'orphan bytes unchanged');
});

test('O6: a path in a surviving pending record, naming the map, is adopted and the record is cleared', async () => {
  const h = await setup();
  await h.repo.pendingWrites.add(h.mapPath, h.orphanPath); // the crashed batch wrote this record before the note
  assert.equal(await h.repo.adoptOrphanNodeNotes(), 1);
  assert.ok((await h.repo.readMap(h.mapPath)).nodes.some(n => n.path === h.orphanPath));
  assert.equal(JSON.stringify(h.repo.pendingWrites.mapPaths()), JSON.stringify([]), 'the record is cleared');
  assert.equal(await h.repo.adoptOrphanNodeNotes(), 0, 'a second start adopts nothing more');
});

test('O7: a batch crash through the real write path: record survives on disk, a restart adopts the card and clears it; an unrecorded old orphan stays', async () => {
  const { PendingNoteWrites } = load('pending-note-writes.ts');
  const h = await setup();
  const saved = new Map();
  const adapter = { exists: async p => saved.has(p), read: async p => saved.get(p), write: async (p, v) => { saved.set(p, v); }, rename: async (a, b) => { saved.set(b, saved.get(a)); saved.delete(a); }, remove: async p => { saved.delete(p); } };
  h.repo.pendingWrites = new PendingNoteWrites(adapter, 'plugin/pending-note-writes.json');
  const note = await h.repo.createNote('Crash card', 'm', h.doc, h.mapPath, 'workspace'); // Map.md write never happens
  const before = h.contents.get(h.orphanPath);
  const restarted = new PendingNoteWrites(adapter, 'plugin/pending-note-writes.json');
  await restarted.load();
  h.repo.pendingWrites = restarted;
  assert.equal(JSON.stringify(restarted.paths(h.mapPath)), JSON.stringify([note.path]));
  assert.equal(await h.repo.adoptOrphanNodeNotes(), 1);
  const nodes = (await h.repo.readMap(h.mapPath)).nodes;
  assert.equal(JSON.stringify(nodes.map(n => n.path)), JSON.stringify([note.path]), 'only the recorded card is adopted');
  assert.equal(h.contents.get(h.orphanPath), before, 'the unrecorded old orphan is untouched');
  assert.equal(saved.get('plugin/pending-note-writes.json'), '[]', 'the record is cleared on disk');
});

test('O8: the record is cleared after a successful Map.md write that lists the card, and keeps an unlisted one', async () => {
  const h = await setup();
  const a = await h.repo.createNote('A', 'm', h.doc, h.mapPath, 'workspace');
  const b = await h.repo.createNote('B', 'm', h.doc, h.mapPath, 'workspace');
  assert.deepEqual([...h.repo.pendingWrites.paths(h.mapPath)].sort(), [a.path, b.path].sort());
  await h.repo.updateMap(h.mapPath, map => { map.nodes.push(a); });
  assert.equal(JSON.stringify(h.repo.pendingWrites.paths(h.mapPath)), JSON.stringify([b.path]));
  await h.repo.saveMap(h.mapPath, { ...(await h.repo.readMap(h.mapPath)), nodes: [a, b] });
  assert.equal(JSON.stringify(h.repo.pendingWrites.mapPaths()), JSON.stringify([]));
});
