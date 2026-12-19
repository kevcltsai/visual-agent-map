// Derived data is rebuilt only for the map a change belongs to. The proof each time: a full rebuild afterwards finds nothing to write.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');

const { default: Plugin } = load('main.ts', { obsidian: { ...obsidian, Notice: class { setMessage() {} hide() {} } } });

/** Two maps of three cards. Map A also has a parked card in map B's Unassigned folder: only its topic-id ties it to A. */
async function setup() {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const maps = {};
  for (const title of ['Alpha', 'Beta']) {
    const path = await repo.createMap(title), map = await repo.readMap(path);
    for (const name of ['One', 'Two', 'Three']) {
      const node = await repo.createNote(`${title} ${name}`, 'model-a', map, path, 'workspace');
      node.parentId = map.nodes[0]?.id ?? null;
      map.nodes.push(node);
    }
    await repo.saveMap(path, map);
    maps[title] = { path, map, root: repo.topicRoot(path) };
  }
  const { path, map } = maps.Alpha;
  const parkedFrom = await repo.createNote('Parked', 'model-a', map, path, 'workspace');
  const parked = await repo.moveUnique(parkedFrom.path, `${maps.Beta.root}/Unassigned`);
  await repo.setLifecycle(parked, map.id, '', 'unassigned');
  await repo.rebuildDerivedData('all');
  const writes = [];
  const process = app.vault.process.bind(app.vault);
  app.vault.process = (file, change) => process(file, content => {
    const next = change(content);
    if (next !== content) writes.push(file.path);
    return next;
  });
  const reads = [];
  const cachedRead = app.vault.cachedRead.bind(app.vault);
  app.vault.cachedRead = file => { reads.push(file.path); return cachedRead(file); };
  const settled = async why => {
    writes.length = 0;
    await repo.rebuildDerivedData('all');
    assert.deepEqual(writes, [], `${why}: a full rebuild finds nothing left to write`);
  };
  const notesOf = title => maps[title].map.nodes.map(node => node.path);
  return { app, repo, contents, files, maps, parked, writes, reads, settled, notesOf };
}

const plugin = h => {
  const instance = new Plugin();
  Object.assign(instance, { app: h.app, repo: h.repo, settings: h.repo.settings, registerEvent: () => {}, logs: { appendLog() {} }, saveData: async () => {} });
  instance.views = () => [];
  return instance;
};

test('a map\'s folder as scope covers its cards and its parked note elsewhere, and reads no other map\'s notes', async () => {
  const h = await setup();
  const { path, root, map } = h.maps.Alpha;
  await h.repo.updateMap(path, current => { current.title = 'Alpha renamed'; current.nodes[2].parentId = current.nodes[1].id; });
  h.writes.length = h.reads.length = 0;
  await h.repo.rebuildDerivedData({ roots: [root] });
  assert.deepEqual([...h.writes].sort(), [...map.nodes.map(node => node.path), h.parked].sort());
  assert.deepEqual(h.reads.filter(read => h.notesOf('Beta').includes(read)), [], 'map B\'s cards are not read');
  await h.settled('folder scope');
  h.writes.length = 0;
  await h.repo.rebuildDerivedData({ roots: [root] });
  assert.deepEqual(h.writes, [], 'a second run writes nothing');
});

test('a map\'s id as scope does the same without its folder', async () => {
  const h = await setup();
  const { path, map } = h.maps.Alpha;
  await h.repo.updateMap(path, current => { current.title = 'Alpha renamed'; });
  await h.repo.rebuildDerivedData({ roots: [], mapIds: [map.id] });
  await h.settled('id scope');
});

test('renaming a topic brings its parked note in another topic\'s folder along', async () => {
  const h = await setup();
  const renamed = await h.repo.renameTopic(h.maps.Alpha.path, 'Gamma');
  assert.match(h.contents.get(h.parked), new RegExp(renamed.replace(/\.md$/, '')), 'the parked note links to the new place');
  await h.settled('renameTopic');
});

test('a card renamed outside VAM: its own map is rebuilt, the other map\'s cards are not read', async () => {
  const h = await setup();
  const from = h.maps.Alpha.map.nodes[0].path, to = from.replace('One', 'Uno'), file = h.files.get(from);
  await h.app.vault.rename(file, to);
  h.reads.length = 0;
  await plugin(h).applyRenames([{ pair: [from, to], file, external: true }]);
  assert.ok(h.contents.get(h.maps.Alpha.map.nodes[1].path).includes('Uno'), 'the child names its parent\'s new file');
  assert.deepEqual(h.reads.filter(read => h.notesOf('Beta').includes(read)), []);
  await h.settled('outside rename');
});

test('Map.md files deleted outside VAM: one rebuild for the burst, of the notes that name a map nobody has', async () => {
  const h = await setup(), instance = plugin(h), scopes = [];
  const rebuild = h.repo.rebuildDerivedData.bind(h.repo);
  h.repo.rebuildDerivedData = scope => { scopes.push(scope); return rebuild(scope); };
  let onDelete;
  h.app.vault.on = (name, run) => { if (name === 'delete') onDelete = run; };
  h.app.metadataCache.on ??= () => {};
  instance.registerVaultEvents();
  const cards = h.notesOf('Alpha').map(path => [path, h.contents.get(path)]);
  const { path: gone } = h.maps.Alpha, file = h.files.get(gone);
  h.files.delete(gone);
  h.contents.delete(gone);
  onDelete(file);
  onDelete(file);
  await new Promise(resolve => setTimeout(resolve, 650));
  await instance.queue;
  assert.equal(scopes.length, 1);
  assert.notEqual(scopes[0], 'all');
  assert.ok(!h.contents.get(h.parked).includes('Alpha'), 'the parked note drops its link to the deleted map');
  for (const [path, content] of cards) assert.equal(h.contents.get(path), content, 'a card of the deleted map stays as written');
  h.repo.rebuildDerivedData = rebuild;
  await h.settled('outside delete');
  instance.onunload();
});

test('while a map cannot be read, no note is taken for one of a missing map', async () => {
  const h = await setup();
  h.contents.set(h.maps.Alpha.path, h.contents.get(h.maps.Alpha.path).replace(/```[\s\S]*$/, '```\n{ not json\n```\n'));
  assert.equal((await h.repo.notesOfMissingMaps()).length, 0);
});
