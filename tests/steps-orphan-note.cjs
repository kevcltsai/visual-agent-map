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

// Documents CURRENT behaviour for the consultant to rule on (storage-data.md:61 says old orphans stay in place):
// an orphan that keeps its agent-map-id under a topic root, outside Unassigned/ and Archive/, is adopted back onto the
// map by the startup adoption pass. Adoption is out of scope for this change; this test pins what happens today.
test('O5 (documents current behaviour): startup adoption puts a kept-id orphan back on its map', async () => {
  const h = await setup();
  const before = h.contents.get(h.orphanPath);
  const adopted = await h.repo.adoptOrphanNodeNotes();
  const listed = (await h.repo.readMap(h.mapPath)).nodes.some(n => n.path === h.orphanPath);
  console.log('O5 adopted:', adopted, 'listed:', listed, 'note bytes unchanged:', h.contents.get(h.orphanPath) === before);
  assert.equal(adopted, 1, 'current behaviour: the orphan is adopted (contrary to storage-data.md:61)');
  assert.ok(listed, 'current behaviour: Map.md lists the orphan again');
});

test('O6: an orphan note\'s legacy Visual References section stays byte-identical through a rebuild', async () => {
  const h = await setup('\n\n## Visual References\n\n**Pic**\n\n![Pic](https://x/y.png)\n\nSource: https://x\n');
  const before = h.contents.get(h.orphanPath);
  await h.repo.rebuildDerivedData();
  assert.equal(h.contents.get(h.orphanPath), before, 'full');
  await h.repo.rebuildDerivedData(undefined, { normalize: true });
  assert.equal(h.contents.get(h.orphanPath), before, 'normalize');
});

test('O7: a card deleted through the UI, then archived, is not adopted back onto the map by a restart', async () => {
  const h = await setup();
  const { app, repo, contents } = h;
  const card = await repo.createNote('Deleted card', 'model-a', h.doc, h.mapPath, 'workspace');
  h.doc.nodes.push(card);
  await repo.saveMap(h.mapPath, h.doc);
  let pending = Promise.resolve();
  const plugin = { abortChartJobs: () => {}, addChartsAfterWrite: () => {}, repo, settings: repo.settings, rebuildDerivedData: (_scope, scoped) => (scoped ?? repo).rebuildDerivedData(), mutate(work) { pending = pending.then(work); return pending; } };
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian: quiet }, { requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {} });
  const view = new VisualAgentMapView({ app }, plugin);
  view.edgeLayer.drawEdges = () => {}; Object.assign(view, { path: h.mapPath, map: await repo.readMap(h.mapPath), render() {}, focusNode() {} }); view.historyTravel.updateHistoryButtons = () => {};
  await view.topicRemoval.removeToUnassigned(card, false); await pending;
  const [parked] = await repo.collectionFiles(h.mapPath, 'Unassigned');
  assert.ok(parked, 'the note was parked in Unassigned/');
  assert.match(contents.get(parked.path), /topic-state: unassigned/);
  const onMap = async () => (await repo.readMap(h.mapPath)).nodes.some(n => n.id === card.id || n.path === parked.path);
  await repo.adoptOrphanNodeNotes(); await repo.rebuildDerivedData();
  assert.equal(await onMap(), false, 'an unassigned card stays off the map after a restart');
  await view.topicRemoval.parkFile(parked, 'Archive', 'archived'); await pending;
  const [archived] = await repo.collectionFiles(h.mapPath, 'Archive');
  assert.ok(archived, 'the note was archived');
  assert.match(contents.get(archived.path), /topic-state: archived/);
  await repo.adoptOrphanNodeNotes(); await repo.rebuildDerivedData();
  assert.equal((await repo.readMap(h.mapPath)).nodes.some(n => n.id === card.id || n.path === archived.path), false, 'an archived card stays off the map after a restart');
});
