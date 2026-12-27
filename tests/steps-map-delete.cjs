// Deleting a map asks whether its card notes go too. Only notes no other map needs go, all of it to the trash, and undo brings all
// of it back. A map the user deleted is not one that is missing. Without a map, the view opens the one looked at last.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, plain } = require('./support.cjs');

const modals = [];
class Modal { constructor(app) { this.app = app; } open() { modals.push(this); } close() {} }
const { default: Plugin, VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, FuzzySuggestModal: Modal } });
const { MapFiles } = load('experiences/visual-map/map-files.ts', { obsidian: { ...obsidian, Modal, FuzzySuggestModal: Modal } });

function harness() {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', deletedMaps: [] };
  const trash = [], h = { app, repo, contents, files, trash, failTrashAt: 0, modals };
  const drop = async (item, how) => {
    if (h.failTrashAt && trash.length + 1 === h.failTrashAt) throw new Error('disk says no');
    trash.push([item.path, how]);
    for (const path of [...files.keys()]) if (path === item.path || path.startsWith(`${item.path}/`)) { files.delete(path); contents.delete(path); }
    if (item.parent?.children) item.parent.children = item.parent.children.filter(child => child !== item);
  };
  app.fileManager.trashFile = item => drop(item, 'as set in Obsidian');
  app.vault.trash = (item, system) => drop(item, system ? 'system' : 'vault');
  app.vault.on = () => ({});
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const plugin = new Plugin();
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog() {} }, saveSettings: async () => {} });
  plugin.scheduleExternalReconciliation = () => {};
  const views = [];
  plugin.views = () => views;
  return Object.assign(h, {
    plugin,
    async map(name, titles, extra = []) {
      const mapPath = await repo.createMap(name), doc = await repo.readMap(mapPath);
      for (const title of titles) {
        const node = await repo.createNote(title, 'model-a', doc, mapPath, 'workspace');
        if (doc.nodes.length) node.parentId = doc.nodes[0].id;
        doc.nodes.push(node);
      }
      for (const node of extra) doc.nodes.push({ ...plain(node), id: `${node.id}-${name}`, parentId: doc.nodes[0]?.id });
      await repo.saveMap(mapPath, doc);
      return { mapPath, folder: mapPath.replace(/\/Map\.md$/, ''), nodes: doc.nodes, id: doc.id };
    },
    async open(mapPath) {
      const view = new VisualAgentMapView({ app: {} }, plugin);
      view.edgeLayer.drawEdges = () => {};
      Object.assign(view, { app, path: mapPath, map: await repo.readMap(mapPath), closed: false, dragging: false, render() {}, refreshCard() {}, restoreCrossProxies() {}, hydrateFailedReportTargets: async () => {} });
      view.historyTravel.updateHistoryButtons = () => {};
      Object.assign(view.mapCanvas ??= {}, { typingInField: () => false, restoreMapFocus() {} });
      await view.mapWrite.hydrate();
      views.push(view);
      return view;
    },
    /** Opens the delete dialog and answers it with choice `at`. */
    async answer(view, at) {
      await view.mapFile.confirmDelete();
      modals.at(-1).choices[at].action();
      await h.settle();
    },
    settle: async () => { for (let i = 0; i < 5; i++) await plugin.queue.catch(() => {}); }
  });
}

test('two choices, none chosen: only the map, or its notes too; the counts are of real notes', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two']);
  await h.map('Beta', ['Three'], [a.nodes[1]]);
  const view = await h.open(a.mapPath);
  await view.mapFile.confirmDelete();
  const { choices } = modals.at(-1);
  assert.equal(choices.length, 2);
  assert.ok(choices.every(choice => choice.warning && !choice.selected));
  assert.match(choices[0].description, /2/);
  assert.match(choices[1].label, /1/); assert.match(choices[1].description, /1/);
  assert.deepEqual(h.trash, [], 'asking moves nothing');
});

test('only the map: every note stays, and the folder is not offered as a missing map', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two']), view = await h.open(a.mapPath);
  await h.answer(view, 0);
  assert.deepEqual(h.trash.map(item => item[0]), [a.mapPath]);
  assert.ok(a.nodes.every(node => h.files.has(node.path)));
  assert.equal((await h.repo.brokenTopics()).length, 0);
  await view.historyTravel.travel(false);
  assert.equal(h.files.has(a.mapPath), true); assert.equal(view.map.nodes.length, 2);
  assert.deepEqual(plain(h.plugin.settings.deletedMaps), [], 'back on the map: were its file lost now, it is offered again');
});

test('with its notes: a note another map lists or cites stays; undo writes back the same bytes, redo trashes them again', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two', 'Three', 'Four']);
  const b = await h.map('Beta', ['Five'], [a.nodes[1]]);
  await h.repo.updateMap(b.mapPath, map => { map.knowledgeRefs = [{ id: 'ref-1', mapId: a.id, nodeId: a.nodes[2].id, parentId: b.nodes[0].id, x: 0, y: 0, pathHint: a.nodes[2].path }]; });
  const view = await h.open(a.mapPath);
  await h.plugin.rebuildDerivedData(); await h.settle();
  const before = new Map(h.contents);
  const present = () => a.nodes.map(node => h.files.has(node.path));
  await h.answer(view, 1);
  assert.equal(h.files.has(a.mapPath), false);
  assert.deepEqual(plain(present()), [false, true, true, false]);
  assert.ok(h.files.has(b.mapPath)); assert.equal(h.contents.get(b.nodes[0].path), before.get(b.nodes[0].path));
  await view.historyTravel.travel(false);
  assert.deepEqual(plain(present()), [true, true, true, true]);
  for (const path of [a.nodes[0].path, a.nodes[3].path, a.mapPath]) assert.equal(h.contents.get(path), before.get(path), path);
  await view.historyTravel.travel(true);
  assert.deepEqual(plain(present()), [false, true, true, false]);
});

test('a note that is a data source of another map stays: by itself, by its folder, or as part of the whole map', async () => {
  for (const kind of ['file', 'folder', 'map']) {
    const h = harness(), a = await h.map('Alpha', ['One', 'Two']), b = await h.map('Beta', ['Three']), view = await h.open(a.mapPath);
    const path = kind === 'file' ? a.nodes[0].path : kind === 'folder' ? `${a.folder}/Notes` : a.mapPath;
    h.contents.set(b.mapPath, h.contents.get(b.mapPath).replace(/^---\n/, `---\nmap-sources:\n  - "${kind}:${path}"\n`));
    await view.mapFile.confirmDelete();
    const { choices } = modals.at(-1);
    if (kind === 'file') {
      assert.match(choices[1].description, /another map uses stay too: 1/);
      choices[1].action(); await h.settle();
      assert.deepEqual(plain(a.nodes.map(node => h.files.has(node.path))), [true, false]);
    } else {
      assert.equal(choices.length, 1); assert.match(choices[0].description, /Another map uses them/);
    }
  }
});

test('a map left empty takes its folder along; one with a file of the user keeps it', async () => {
  for (const extra of [false, true]) {
    const h = harness(), a = await h.map('Alpha', ['One']), view = await h.open(a.mapPath);
    if (extra) await h.app.vault.create(`${a.folder}/mine.txt`, 'mine');
    await h.answer(view, 1);
    assert.equal(h.files.has(a.folder), extra);
    if (extra) assert.equal(h.contents.get(`${a.folder}/mine.txt`), 'mine');
    assert.equal((await h.repo.brokenTopics()).length, 0);
    await view.historyTravel.travel(false);
    assert.ok(h.files.has(a.mapPath) && h.files.has(a.nodes[0].path));
  }
});

test('a note that cannot be trashed: the map and the notes gone before it are all put back', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two', 'Three']), view = await h.open(a.mapPath);
  await h.plugin.rebuildDerivedData(); await h.settle();
  const before = new Map(h.contents);
  h.failTrashAt = 3;
  await h.answer(view, 1);
  for (const path of [a.mapPath, ...a.nodes.map(node => node.path)]) assert.equal(h.contents.get(path), before.get(path), path);
  assert.equal(view.map?.id, a.id, 'the map is open again');
});

test('another map that cannot be read: only the map can go', async () => {
  const h = harness(), a = await h.map('Alpha', ['One']), b = await h.map('Beta', ['Two']), view = await h.open(a.mapPath);
  h.contents.set(b.mapPath, 'broken');
  await view.mapFile.confirmDelete();
  assert.equal(modals.at(-1).choices.length, 1);
});

test('a note another map took while the question was open stays', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two']), view = await h.open(a.mapPath);
  await view.mapFile.confirmDelete();
  await h.map('Beta', ['Three'], [a.nodes[0]]);
  modals.at(-1).choices[1].action(); await h.settle();
  assert.deepEqual(plain(a.nodes.map(node => h.files.has(node.path))), [true, false]);
});

test('Obsidian set to delete for good: here the files go to the trash of the vault', async () => {
  const h = harness(), a = await h.map('Alpha', ['One']), view = await h.open(a.mapPath);
  h.app.vault.getConfig = key => (key === 'trashOption' ? 'none' : undefined);
  await h.answer(view, 1);
  assert.ok(h.trash.length >= 2 && h.trash.every(item => item[1] === 'vault'), JSON.stringify(h.trash));
});

test('the map opened by itself is the one looked at last, also when it moved; without one it is the first that is not AIM', async () => {
  const maps = { 'A/Map.md': { id: 'a', aim: {} }, 'B/Map.md': { id: 'b' }, 'C/Map.md': { id: 'c' } };
  const files = () => Object.keys(maps).map(path => ({ path }));
  let slot = null;
  const app = { loadLocalStorage: () => slot, saveLocalStorage: (_key, value) => { slot = plain(value); } };
  const session = { map: null, path: '' };
  const of = new MapFiles({ app: () => app, session: () => session, plugin: () => ({ repo: { readMap: async path => maps[path] ?? Promise.reject(new Error('unreadable')) } }) });
  const pick = () => of.defaultMap(files(), () => false);
  assert.equal(await pick(), 'B/Map.md');
  of.rememberLast(); assert.equal(slot, null, 'no map open: nothing to keep');
  Object.assign(session, { map: { id: 'c' }, path: 'C/Map.md' }); of.rememberLast();
  assert.equal(await pick(), 'C/Map.md');
  maps['0/Map.md'] = maps['C/Map.md']; delete maps['C/Map.md'];
  assert.equal(await pick(), '0/Map.md');
  delete maps['0/Map.md'];
  assert.equal(await pick(), 'B/Map.md', 'the last one is gone');
  assert.equal(await of.defaultMap(files(), () => true), null);
});
