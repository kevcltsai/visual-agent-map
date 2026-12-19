// Undo and redo of a map step rebuild only the notes that step can change, never the whole vault (2 s frozen per undo on 9,000
// notes). Each step is checked against the whole-vault rebuild: run right after it, that must find nothing left to write.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { element } = dom;
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-u/Map.md`, OTHER = `${TOPICS}/map-v/Map.md`;

async function harness() {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  app.workspace = { ...app.workspace, requestSaveLayout() {} };
  const docs = {};
  for (const [id, path] of [['map-u', MAP], ['map-v', OTHER]]) {
    const doc = (docs[id] = { id, title: id, version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } });
    await repo.ensureTopicFolders(`${TOPICS}/${id}`);
    await app.vault.create(path, core.serializeMap(doc));
    for (const name of ['Root', 'A', 'B', 'C']) {
      const node = await repo.createNote(`${id} ${name}`, 'gpt-6-luna', doc, path, 'workspace');
      // Root > A > C, Root > B
      node.parentId = name === 'Root' ? null : doc.nodes[name === 'C' ? 1 : 0].id;
      doc.nodes.push(node);
    }
    await repo.saveMap(path, doc);
  }
  await repo.rebuildDerivedData();
  const scopes = [];
  class Modal extends dom.makeModal() { open() { super.open(); this.close(); } }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, mutate: work => work(),
    rebuildDerivedData: async (scope, scoped = repo) => { scopes.push(scope); await scoped.rebuildDerivedData(Array.isArray(scope) ? { roots: [], paths: scope } : scope); },
    expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.mapCanvas.stageEl = element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map((await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path).catch(() => null)]))).filter(e => e[1])); };
  await view.mapWrite.hydrate();
  const settled = async label => {
    for (const scope of scopes.splice(0)) {
      assert.ok(scope, `${label}: no whole-vault rebuild`);
      const reached = Array.isArray(scope) ? scope : [...scope.roots, ...(scope.paths ?? [])];
      assert.ok(!reached.some(path => path.startsWith(`${TOPICS}/map-v`)), `${label}: the other map is left out`);
    }
    const before = new Map(contents);
    await repo.rebuildDerivedData();
    assert.deepEqual(new Map(contents), before, `${label}: a whole-vault rebuild has nothing left to write`);
  };
  const card = name => view.map.nodes.find(node => node.path.endsWith(`/map-u ${name}.md`));
  return { view, card, settled, repo, app, contents };
}

const steps = {
  'adding a card': h => h.view.topicCreate.addNode(h.card('A'), 'Child'),
  'removing a card': h => h.view.topicRemoval.removeInQueue(h.card('C'), false),
  'removing a branch': h => h.view.topicRemoval.removeInQueue(h.card('A'), true),
  'changing the parent': h => {
    const [c, b] = [h.card('C').id, h.card('B').id];
    return h.view.mapWrite.mapChange(map => { map.nodes.find(node => node.id === c).parentId = b; });
  },
  'renaming the map': h => h.view.mapFile.rename('Renamed')
};
for (const [label, step] of Object.entries(steps))
  test(`undo and redo of ${label} rebuild only this map's notes, and leave none stale`, async () => {
    const h = await harness();
    await step(h);
    await h.settled('the step');
    assert.equal(h.view.history.canUndo, true);
    for (const [again, name] of [[false, 'undo'], [true, 'redo'], [false, 'second undo']]) {
      await h.view.historyTravel.travel(again);
      await h.settled(name);
    }
  });

test('a map step that fails puts back only this map\'s notes, and leaves none stale', async () => {
  const h = await harness();
  let failed = false;
  h.view.mapWrite.adoptSavedMap = () => { if (!failed) { failed = true; throw new Error('injected'); } };
  await assert.rejects(h.view.topicRemoval.removeInQueue(h.card('C'), false), /injected/);
  assert.equal(failed, true);
  await h.settled('the rollback');
});

test('restoring a deleted map, and deleting it again, rebuild only its notes', async () => {
  const h = await harness();
  const map = await h.repo.readMap(MAP);
  h.app.fileManager.trashFile = file => h.app.fileManager.renameFile(file, 'trashed-map.txt');
  h.view.mapFile.deleted = { path: MAP, content: h.contents.get(MAP), map, deleted: false };
  await h.view.mapFile.deleteRestored();
  await h.settled('the delete');
  await h.view.mapFile.restore();
  await h.settled('the restore');
  assert.equal(h.view.map.nodes.length, 4);
});
