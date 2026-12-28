// Ticket 19: "Duplicate current mind map" in the ⋯ menu copies a map with its notes; the copy is independent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, DEFAULT_SETTINGS, obsidian, withFigures } = require('./support.cjs');
const dom = require('./support-dom.cjs');

async function sourceMap(options) {
  const data = fixture('en', options), { repo, contents } = data;
  const mapPath = await repo.createMap('Trip');
  let map = await repo.readMap(mapPath);
  const root = await repo.createNote('Root', 'model-a', map, mapPath, 'workspace');
  const child = await repo.createNote('Child', 'model-a', map, mapPath, 'workspace');
  child.parentId = root.id; child.x = 400;
  map.nodes.push(root, child);
  map.topicRelations = [{ kind: 'supports', from: child.id, to: root.id }];
  map.canvasItems = [{ id: 'b1', kind: 'boundary', members: [root.id, child.id] }];
  await repo.saveMap(mapPath, map);
  await repo.updateNote(child.path, { detail: 'Original detail' });
  return { ...data, mapPath, map: await repo.readMap(mapPath), root, child };
}

test('19 duplicateMap: copies the map and every note under new ids; the source is untouched', async () => {
  const { repo, contents, mapPath, map } = await sourceMap();
  const before = new Map([...contents].filter(([p]) => p.startsWith('Mind Maps/Trip/') || p.includes('/Trip/')));
  const copyPath = await repo.duplicateMap(mapPath, 'Trip copy');
  assert.notEqual(copyPath, mapPath);
  const copy = await repo.readMap(copyPath);
  assert.equal(copy.title, 'Trip copy'); assert.notEqual(copy.id, map.id);
  assert.equal(copy.nodes.length, 2);
  const oldIds = new Set(map.nodes.map(n => n.id)), oldPaths = new Set(map.nodes.map(n => n.path));
  for (const node of copy.nodes) { assert.equal(oldIds.has(node.id), false); assert.equal(oldPaths.has(node.path), false); assert.ok(contents.has(node.path)); assert.ok(node.path.startsWith(copyPath.replace('/Map.md', '/Notes/'))); }
  const [root, child] = copy.nodes;
  assert.equal(root.parentId, null); assert.equal(child.parentId, root.id); assert.equal(child.x, 400);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.topicRelations)), [{ kind: 'supports', from: child.id, to: root.id }]);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.canvasItems[0].members)), [root.id, child.id]);
  assert.match(contents.get(child.path), /Original detail/);
  assert.match(contents.get(child.path), new RegExp(`topic-id: ${copy.id}`));
  for (const [path, text] of before) assert.equal(contents.get(path), text, `${path} unchanged`);
});

test('duplicateMap: the copy has the tabs of each tree, with their texts', async () => {
  const { repo, mapPath, root } = await sourceMap();
  const tabs = [{ id: 'pkid', name: 'Kid', instruction: 'for a kid' }];
  await repo.updateMap(mapPath, m => { m.plainTabs = { [root.id]: tabs }; });
  const copy = await repo.readMap(await repo.duplicateMap(mapPath, 'Trip copy'));
  assert.deepEqual(JSON.parse(JSON.stringify(copy.plainTabs)), { [copy.nodes[0].id]: tabs });
  assert.deepEqual(JSON.parse(JSON.stringify((await repo.readMap(mapPath)).plainTabs)), { [root.id]: tabs });
});

test('19 duplicateMap: editing the copy never changes the original', async () => {
  const { repo, mapPath, map, child } = await sourceMap();
  const copy = await repo.readMap(await repo.duplicateMap(mapPath, 'Trip copy'));
  await repo.updateNote(copy.nodes[1].path, { detail: 'Changed in copy' });
  await repo.updateMap(`${copy.nodes[1].path.split('/Notes/')[0]}/Map.md`, m => { m.nodes.pop(); });
  assert.match((await repo.readNote(child.path)).detail, /Original detail/);
  assert.equal((await repo.readMap(mapPath)).nodes.length, map.nodes.length);
});

test('duplicateMap: the pictures of the map are copied with it, and the copy points at its own', async () => {
  const { repo, app, mapPath } = await sourceMap();
  const dir = `${mapPath.replace(/\/Map\.md$/, '')}/Attachments`, picture = `${dir}/plan.png`;
  await app.vault.createFolder(dir);
  await app.vault.createBinary(picture, 'PNGDATA');
  await repo.updateMap(mapPath, m => { m.canvasItems.push({ id: 'p1', kind: 'image', path: picture, x: 0, y: 0, w: 10, h: 10 }); });
  const copyPath = await repo.duplicateMap(mapPath, 'Trip copy');
  const own = (await repo.readMap(copyPath)).canvasItems.find(item => item.id === 'p1').path;
  assert.notEqual(own, picture);
  assert.ok(own.startsWith(`${copyPath.replace(/\/Map\.md$/, '')}/Attachments/`), own);
  assert.equal(await app.vault.readBinary(app.vault.getAbstractFileByPath(own)), 'PNGDATA');
  assert.ok(app.vault.getAbstractFileByPath(picture), 'the original picture stays');
  assert.equal((await repo.readMap(mapPath)).canvasItems.find(item => item.id === 'p1').path, picture);
});

test('duplicateMap: a figure on the map is copied as its three files, under one name that is free for all of them', async () => {
  const { Repository } = await withFigures(() => load('repository.ts', { obsidian }));
  const { repo, app, mapPath, child } = await sourceMap({ Repository });
  const dir = `${mapPath.replace(/\/Map\.md$/, '')}/Attachments`;
  await app.vault.createFolder(dir); await app.vault.createFolder(`${dir}/b`);
  for (const at of [dir, `${dir}/b`]) for (const name of ['x.png', 'x.dark.png', 'x.figure.js']) await app.vault.createBinary(`${at}/${name}`, `${at}/${name}`);
  await repo.updateNote(child.path, { detail: `![[${dir}/b/x.png]]` });
  await repo.updateMap(mapPath, m => { for (const [id, at] of [['p1', dir], ['p2', `${dir}/b`]]) m.canvasItems.push({ id, kind: 'image', path: `${at}/x.png`, x: 0, y: 0, w: 10, h: 10 }); });
  const copyPath = await repo.duplicateMap(mapPath, 'Trip copy'), copy = await repo.readMap(copyPath);
  for (const [id, at] of [['p1', dir], ['p2', `${dir}/b`]]) {
    const own = copy.canvasItems.find(item => item.id === id).path, stem = own.slice(0, -'png'.length);
    assert.ok(own.startsWith(copyPath.replace(/Map\.md$/, 'Attachments/')), own);
    for (const [name, end] of [['x.png', 'png'], ['x.dark.png', 'dark.png'], ['x.figure.js', 'figure.js']]) assert.equal(await app.vault.readBinary(app.vault.getAbstractFileByPath(stem + end)), `${at}/${name}`);
  }
  const own = copy.canvasItems.find(item => item.id === 'p2').path;
  assert.ok((await repo.readNote(copy.nodes[1].path)).detail.includes(own), 'the figure in the copied note is the one that was copied');
});

test('duplicateMap: while figures are off only the picture is copied, not the files of the same name beside it', async () => {
  const { repo, app, mapPath } = await sourceMap();
  const dir = `${mapPath.replace(/\/Map\.md$/, '')}/Attachments`;
  await app.vault.createFolder(dir);
  for (const name of ['x.png', 'x.dark.png', 'x.figure.js']) await app.vault.createBinary(`${dir}/${name}`, name);
  await repo.updateMap(mapPath, m => { m.canvasItems.push({ id: 'p1', kind: 'image', path: `${dir}/x.png`, x: 0, y: 0, w: 10, h: 10 }); });
  const copyPath = await repo.duplicateMap(mapPath, 'Trip copy'), to = copyPath.replace(/Map\.md$/, 'Attachments/');
  assert.deepEqual(['x.png', 'x.dark.png', 'x.figure.js'].map(name => !!app.vault.getAbstractFileByPath(to + name)), [true, false, false]);
});

test('duplicateMap: a copy that fails leaves nothing behind: its folder goes to the trash, the original is untouched', async () => {
  const { repo, app, mapPath, trashed } = await sourceMap();
  const real = app.vault.create.bind(app.vault);
  let calls = 0;
  app.vault.create = async (path, text) => { if (path.includes('/Notes/') && ++calls === 2) throw new Error('disk full'); return real(path, text); };
  const before = JSON.stringify(await repo.readMap(mapPath));
  await assert.rejects(repo.duplicateMap(mapPath, 'Trip copy'), /disk full/);
  assert.equal(trashed.length, 1, 'one folder is trashed');
  assert.ok(!(trashed[0] + '/').startsWith(mapPath.replace(/Map\.md$/, '')), "it is the copy's folder, not the original's");
  assert.equal(JSON.stringify(await repo.readMap(mapPath)), before);
  assert.equal(repo.pendingNotes.has(`${trashed[0]}/Notes/Child.md`), false, 'nothing of it is held any more');
});

test("duplicateMap: a folder of that name that came while the notes were read is another's, and stays", async () => {
  const { repo, app, mapPath, trashed } = await sourceMap();
  const real = app.vault.createFolder.bind(app.vault);
  app.vault.createFolder = async path => {
    if (!path.endsWith('Trip copy')) return real(path);
    await real(path); await app.vault.create(`${path}/Map.md`, 'theirs');
    throw new Error('Folder already exists.');
  };
  await assert.rejects(repo.duplicateMap(mapPath, 'Trip copy'), /already exists/);
  assert.deepEqual(trashed, []);
});

test('19 duplicateMap: an AIM map is refused', async () => {
  const { repo, mapPath } = await sourceMap();
  await repo.updateMap(mapPath, m => { m.aim = { runs: [], branches: [] }; });
  await assert.rejects(() => repo.duplicateMap(mapPath, 'x'));
});

function makeView(existing, mapOverrides = {}) {
  const calls = [], opened = [], items = [];
  class Menu { addItem(fn) { const item = { title: '', setTitle(t) { this.title = t; return this; }, setIcon() { return this; }, onClick(f) { this.fn = f; return this; }, setWarning() { return this; } }; fn(item); items.push(item); } addSeparator() {} showAtPosition() {} showAtMouseEvent() {} }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Menu } }, { createFragment: dom.createFragment });
  const plugin = { settings: { ...DEFAULT_SETTINGS, language: 'en' }, repo: { topics: async () => existing.map(t => ({ title: t })), duplicateMap: async (p, t, options) => { calls.push([p, t, !!options.withoutNotes]); return `${t}/Map.md`; } }, mutate: async w => w(), openMapInNewTab: async p => { opened.push(p); } };
  plugin.mapCopies = new (load('experiences/visual-map/map-copy/map-copies.ts', { obsidian }).MapCopies)(plugin);
  const view = new VisualAgentMapView({ app: {} }, plugin);
  view.openMapInMutation = async p => { opened.push(p); };
  view.map = { id: 'm', title: 'Trip', nodes: [], ...mapOverrides }; view.path = 'Agent Workspace/Mind Maps/Trip/Map.md';
  return { view, calls, opened, items };
}

test('19 title ▾ menu: "Duplicate" copies as "<title> copy", then " 1" when taken, and opens the copy; so does the one without notes', async () => {
  for (const [entry, bare] of [['ui.duplicate_current_mind_map', false], ['ui.duplicate_map_bare', true]]) for (const [existing, expected] of [[['Trip'], 'Trip copy'], [['Trip', 'Trip copy'], 'Trip copy 1']]) {
    const { view, calls, opened, items } = makeView(existing);
    view.mapFiles.openMapTitleMenu();
    const item = items.find(i => i.title === load('i18n/en.ts').en[entry]);
    assert.ok(item, 'menu entry exists');
    item.fn(); await dom.tick(); await dom.tick();
    assert.deepEqual(calls, [['Agent Workspace/Mind Maps/Trip/Map.md', expected, bare]]);
    assert.deepEqual(opened, [`${expected}/Map.md`]);
  }
});

test('19 title ▾ menu: no duplicate entry for an AIM map', () => {
  const { view, items } = makeView([], { aim: { runs: [], branches: [] } });
  view.mapFiles.openMapTitleMenu();
  assert.equal(items.some(i => /Duplicate/.test(i.title)), false);
});

test('19 i18n: the new text exists in en, zh-TW and zh-CN', () => {
  for (const file of ['en', 'zh-TW', 'zh-CN']) {
    const table = Object.values(load(`i18n/${file}.ts`)).find(v => v && typeof v === 'object' && 'ui.rename_current_mind_map' in v);
    for (const key of ['ui.duplicate_current_mind_map', 'ui.duplicate_map_title', 'error.duplicate_map_unsupported']) assert.ok(table[key], `${file} ${key}`);
  }
});

test('P6 A15 duplicateMap: the ring flag and the top-level topics of an annotated image survive, anchor relations follow the new topic ids', async () => {
  const { repo, mapPath, map, root, child } = await sourceMap();
  map.canvasItems = [{
    id: 'img1', kind: 'annotated-image', path: 'Pics/a.png', x: 0, y: 0, w: 200, h: 100, note: '',
    anchors: [{ id: 'a1', at: { kind: 'image-2d', x: 0.2, y: 0.2 } }, { id: 'a2', at: { kind: 'image-2d', x: 0.8, y: 0.2 } }],
    relations: [{ kind: 'related', from: 'a1', to: root.id, ring: true }, { kind: 'related', from: 'a2', to: child.id }]
  }];
  for (const n of map.nodes) n.parentId = null;
  await repo.saveMap(mapPath, map);
  const copy = await repo.readMap(await repo.duplicateMap(mapPath, 'Trip copy'));
  const [r1, r2] = copy.nodes;
  assert.equal(r1.parentId, null); assert.equal(r2.parentId, null);
  const rels = JSON.parse(JSON.stringify(copy.canvasItems.find(i => i.kind === 'annotated-image').relations));
  assert.deepEqual(rels, [{ kind: 'related', from: 'a1', to: r1.id, ring: true }, { kind: 'related', from: 'a2', to: r2.id }]);
});

test('analysis tree: duplicateMap keeps the root marker on the copy', async () => {
  const { repo, mapPath } = await sourceMap();
  await repo.updateMap(mapPath, m => { m.nodes[0].treeKind = 'analysis'; });
  const copy = await repo.readMap(await repo.duplicateMap(mapPath, 'Trip analysis copy'));
  assert.equal(copy.nodes[0].treeKind, 'analysis');
  assert.equal('treeKind' in copy.nodes[1], false);
});

test('a map with a card whose note is gone is refused before anything is made', async () => {
  const { fixture: make } = require('./support.cjs');
  const { repo, contents, files } = make('en');
  const path = await repo.createMap('M'), map = await repo.readMap(path);
  for (const title of ['One', 'Two']) map.nodes.push(await repo.createNote(title, 'model-a', map, path, 'workspace'));
  await repo.saveMap(path, map);
  files.delete(map.nodes[1].path);
  contents.delete(map.nodes[1].path);
  const before = [...contents.keys()].sort().join('\n');
  await assert.rejects(repo.duplicateMap(path, 'M copy'));
  assert.equal([...contents.keys()].sort().join('\n'), before, 'no half a copy is left');
});
