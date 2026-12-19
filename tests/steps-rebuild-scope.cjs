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
  // As after a start of Obsidian: every note was indexed and none was touched since.
  for (const file of files.values()) if (file.path.endsWith('.md')) file.stat = { ...file.stat, mtime: 1 };
  repo.linkIndex.indexed();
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

/** The half second a deletion outside VAM waits (the file may come back), and the write after it. */
const waited = async instance => { await new Promise(done => setTimeout(done, 550)); await instance.queue; };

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

test('Map.md files deleted outside VAM: one rebuild for the burst, of the notes that link to it', async () => {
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
  await waited(instance);
  assert.equal(scopes.length, 1);
  assert.notEqual(scopes[0], 'all');
  assert.ok(!h.contents.get(h.parked).includes('Alpha'), 'the parked note drops its link to the deleted map');
  for (const [path, content] of cards) assert.equal(h.contents.get(path), content, 'a card of the deleted map stays as written');
  h.repo.rebuildDerivedData = rebuild;
  await h.settled('outside delete');
  instance.onunload();
});

test('each deletion waits its own half second: a map file that comes back late in a burst keeps its links', async () => {
  const h = await setup(), instance = plugin(h);
  let onDelete;
  h.app.vault.on = (name, run) => { if (name === 'delete') onDelete = run; };
  h.app.metadataCache.on ??= () => {};
  instance.registerVaultEvents();
  const { path } = h.maps.Alpha, file = h.files.get(path), text = h.contents.get(path), parked = h.contents.get(h.parked);
  onDelete(Object.assign(Object.create(Object.getPrototypeOf(file)), file, { path: path.replace('Alpha', 'Other') }));
  await new Promise(done => setTimeout(done, 400));
  h.files.delete(path);
  h.contents.delete(path);
  onDelete(file);
  await new Promise(done => setTimeout(done, 200));
  h.files.set(path, file);
  h.contents.set(path, text);
  await waited(instance);
  assert.equal(h.contents.get(h.parked), parked);
  instance.onunload();
});

/** Deletes a Map.md outside VAM and runs the plugin's own handler for it. */
async function deleteMapOutside(h, path) {
  const instance = plugin(h), file = h.files.get(path);
  let onDelete;
  h.app.vault.on = (name, run) => { if (name === 'delete') onDelete = run; };
  h.app.metadataCache.on ??= () => {};
  instance.registerVaultEvents();
  h.files.delete(path);
  h.contents.delete(path);
  onDelete(file);
  await waited(instance);
  instance.onunload();
}

test('a copy of a map with the same id is deleted outside VAM: the notes that linked to the copy link to the map again', async () => {
  const h = await setup();
  const { path, root } = h.maps.Alpha, copy = `${root}Old/Map.md`;
  await h.app.vault.createFolder(`${root}Old`);
  await h.app.vault.create(copy, h.contents.get(path));
  for (const note of [...h.notesOf('Alpha'), h.parked]) h.contents.set(note, h.contents.get(note).replaceAll(`[[${root}/Map`, `[[${root}Old/Map`));
  await deleteMapOutside(h, copy);
  for (const note of [...h.notesOf('Alpha'), h.parked]) assert.ok(!h.contents.get(note).includes(`${root}Old/Map`), note);
  await h.settled('copy deleted');
});

test('a map deleted outside VAM while another map cannot be read: its parked note still drops the link', async () => {
  const h = await setup();
  const broken = await h.repo.createMap('Gamma');
  h.contents.set(broken, h.contents.get(broken).replace(/```[\s\S]*$/, '```\n{ not json\n```\n'));
  await deleteMapOutside(h, h.maps.Alpha.path);
  assert.ok(!h.contents.get(h.parked).includes('Alpha/Map'));
});

test('a parked note the metadata cache does not know yet is found too', async () => {
  const h = await setup();
  const cached = h.app.metadataCache.getFileCache.bind(h.app.metadataCache);
  h.app.metadataCache.getFileCache = file => file.path === h.parked ? null : cached(file);
  await deleteMapOutside(h, h.maps.Alpha.path);
  assert.ok(!h.contents.get(h.parked).includes('Alpha/Map'));
});

test('a card renamed outside VAM whose map save lands but reports an error: the map\'s other cards follow', async () => {
  const h = await setup();
  const from = h.maps.Alpha.map.nodes[0].path, to = from.replace('One', 'Uno'), file = h.files.get(from);
  await h.app.vault.rename(file, to);
  const updateMap = h.repo.updateMap.bind(h.repo);
  h.repo.updateMap = async (...args) => { await updateMap(...args); h.repo.updateMap = updateMap; throw new Error('EBUSY'); };
  await plugin(h).applyRenames([{ pair: [from, to], file, external: true }]);
  await h.settled('landed save');
});

test('a missing map made again: a card keeps the id its note carries, two notes with one id get their own', async () => {
  const h = await setup();
  const { path, root, map } = h.maps.Alpha, [one, two, three] = map.nodes;
  h.files.delete(path);
  h.contents.delete(path);
  h.contents.set(three.path, h.contents.get(three.path).replace(three.id, two.id));
  const made = await h.repo.readMap(await h.repo.rebuildMissingMap(root));
  const idOf = note => made.nodes.find(node => node.path === note.path).id;
  assert.equal(idOf(one), one.id);
  assert.notEqual(idOf(two), two.id);
  assert.equal(new Set(made.nodes.map(node => node.id)).size, 3);
});
