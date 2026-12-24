// 「拆成另一張心智圖」: a branch becomes a map of its own. The notes move and are not rewritten, a reference stays in their place,
// and one undo puts everything back or, when the new map was edited since, refuses and says so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const nodePath = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('./build.cjs');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const TOPICS = 'Agent Workspace/Topics', MAP = `${TOPICS}/old/Map.md`;
const plain = value => JSON.parse(JSON.stringify(value));

const loaded = {};
function pluginBundle(notices) {
  const root = nodePath.resolve(__dirname, '..');
  loaded.code ??= buildSync({ stdin: { contents: "export * from './main'; export { planSplit, fillSplitMap, leaveSplitBranch } from './experiences/visual-map/branch-split/split-maps';", resolveDir: root, loader: 'ts', sourcefile: 'split-entry.ts' }, external: ['obsidian', 'node:*'] }).outputFiles[0].text;
  const module = { exports: {} };
  const ob = { Component: class {}, MarkdownRenderChild: class {}, ...obsidian, Notice: dom.makeNotice(notices), Modal: dom.makeModal(), setTooltip() {} };
  vm.runInNewContext(loaded.code, { module, exports: module.exports, require: name => (name === 'obsidian' ? ob : require(name)), console, TextDecoder, TextEncoder, Blob, crypto: require('node:crypto').webcrypto, process, AbortController, Option: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, window: { setTimeout, clearTimeout, createFragment: dom.createFragment } });
  return module.exports;
}

/** Old map: Root over Stay and Trip; Trip over Food (over Soup) and Bed. */
async function harness({ change = () => {} } = {}) {
  const { repo, app, contents, files } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  app.scope = { appScope: true };
  app.workspace = { ...app.workspace, requestSaveLayout() {} };
  app.vault.adapter.remove = async path => { files.delete(path); contents.delete(path); };
  app.fileManager.trashFile = async item => { for (const path of [...files.keys()]) if (path === item.path || path.startsWith(`${item.path}/`)) { files.get(path).parent?.children?.splice(files.get(path).parent.children.indexOf(files.get(path)), 1); files.delete(path); contents.delete(path); } };
  const map = { id: 'old', title: 'old', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/old`);
  await app.vault.create(MAP, core.serializeMap(map));
  const ids = {};
  for (const [title, parent, x, y] of [['Root', null, 0, 0], ['Stay', 'Root', 300, 0], ['Trip', 'Root', 300, 200], ['Food', 'Trip', 600, 200], ['Soup', 'Food', 900, 200], ['Bed', 'Trip', 600, 400]]) {
    const node = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace', { detail: `${title} text`, summary: `${title} in one line` });
    Object.assign(node, { parentId: ids[parent] ?? null, x, y });
    map.nodes.push(node);
    ids[title] = node.id;
  }
  await change(map, ids, contents);
  await repo.saveMap(MAP, map);
  await repo.rebuildDerivedData();
  const notices = [], bundle = pluginBundle(notices), errors = [], views = [], busy = new Set();
  let queue = Promise.resolve();
  const plugin = withExpansionCoordinator({
    repo, app, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false, closeStaleDetails() {}, syncOutline() {}, views: () => views,
    mutate(work) { const result = queue.then(async () => { await work(); for (const view of views) await view.mapDiskSync.synchronize(); }); queue = result.catch(error => { errors.push(error); }); return result; }
  });
  const isBusy = plugin.topicRuns.isBusy.bind(plugin.topicRuns);
  plugin.topicRuns.isBusy = path => busy.has(path) || isBusy(path);
  const open = async path => {
    const view = new bundle.VisualAgentMapView({ app }, plugin);
    view.path = path; view.map = await repo.readMap(path); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
    view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {};
    view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async node => [node.id, await repo.readNote(node.path)]))); };
    await view.mapWrite.hydrate();
    views.push(view);
    return view;
  };
  const view = await open(MAP);
  const h = { repo, app, contents, files, notices, errors, ids, view, open, busy, bundle };
  h.idle = async () => { for (let i = 0; i < 4; i++) { await queue; await dom.tick(); } };
  h.split = async title => { h.view.knowledgeRefLayer.split.start(h.view.map.nodes.find(node => node.id === ids[title])); await h.idle(); };
  h.undo = async () => { const done = h.view.historyTravel.travel(false); void done?.catch(() => {}); await done; await h.idle(); };
  h.redo = async () => { await h.view.historyTravel.travel(true); await h.idle(); };
  h.titles = async path => (await Promise.all((await repo.readMap(path)).nodes.map(node => repo.readNote(node.path)))).map(note => note.title).sort().join();
  h.newMap = () => [...contents.keys()].find(path => path.endsWith('/Map.md') && path !== MAP);
  /** Every file but the map: name and text, wherever it stands. The time of the last write is not the user's. */
  h.notesText = () => [...contents].filter(([path]) => !path.endsWith('/Map.md')).map(([path, text]) => `${path.split('/').at(-1)}\n${text.replace(/^updated: .*\n/m, '')}`).sort();
  return h;
}

test('the branch moves to a map of its own with its notes unchanged, a reference stays, and undo and redo do all of it', async () => {
  const h = await harness();
  const before = new Map(h.contents), texts = h.notesText();
  await h.split('Trip');
  assert.deepEqual(h.errors, []);
  const into = h.newMap();
  assert.equal(await h.titles(MAP), 'Root,Stay');
  assert.equal(await h.titles(into), 'Bed,Food,Soup,Trip');
  const old = await h.repo.readMap(MAP), next = await h.repo.readMap(into);
  assert.equal(next.title, 'Trip');
  assert.deepEqual(plain(next.nodes.map(node => [node.id, node.parentId])), [[h.ids.Trip, null], [h.ids.Food, h.ids.Trip], [h.ids.Soup, h.ids.Food], [h.ids.Bed, h.ids.Trip]], 'same cards, same order, same parents');
  assert.ok(next.nodes.every(node => node.path.startsWith(into.replace(/Map\.md$/, ''))), 'the notes stand in the new folder');
  const at = Object.fromEntries(next.nodes.map(node => [node.id, node]));
  assert.deepEqual([at[h.ids.Soup].x - at[h.ids.Trip].x, at[h.ids.Bed].y - at[h.ids.Trip].y], [600, 200], 'their places beside each other stay');
  assert.equal(h.notesText().length, texts.length, 'nothing was copied');
  for (const title of ['Trip', 'Food', 'Soup', 'Bed']) assert.ok(h.notesText().some(text => text.includes(`${title} text`)), title);
  const [there] = plain(old.knowledgeRefs), [home] = plain(next.knowledgeRefs);
  assert.deepEqual([there.nodeId, there.parentId, there.mapId, there.x, there.y], [h.ids.Trip, h.ids.Root, next.id, 300, 200]);
  assert.deepEqual([home.nodeId, home.parentId, home.mapId], [h.ids.Root, h.ids.Trip, 'old']);
  assert.match(h.notices.map(notice => String(notice.message ?? notice.text ?? notice)).join(), /4/, 'it says how many cards moved');
  await h.undo();
  assert.deepEqual(h.errors, []);
  assert.equal(h.newMap(), undefined, 'the new map is gone');
  assert.equal(await h.titles(MAP), 'Bed,Food,Root,Soup,Stay,Trip');
  assert.deepEqual(h.notesText(), texts, 'every note is back as it was');
  assert.deepEqual([...h.contents.keys()].sort(), [...before.keys()].sort());
  await h.redo();
  assert.deepEqual(h.errors, []);
  assert.equal(await h.titles(h.newMap()), 'Bed,Food,Soup,Trip');
  assert.equal(await h.titles(MAP), 'Root,Stay');
});

test('cards built on the branch are not marked as affected: it still says the same, elsewhere', async () => {
  const { hashOf } = load('experiences/visual-map/tree-changes.ts', { obsidian });
  const h = await harness({ change: (map, ids) => { map.topicRelations = [{ from: ids.Soup, to: ids.Stay, kind: 'supports' }]; } });
  const card = title => h.view.map.nodes.find(node => node.id === h.ids[title]);
  const says = title => `${h.ids[title]}:${hashOf(h.view.notes.get(h.ids[title]))}`;
  for (const node of h.view.map.nodes) await h.repo.updateNote(node.path, { status: 'completed' });
  await h.view.mapWrite.hydrate();
  for (const [title, on] of [['Root', ['Stay', 'Trip']], ['Stay', ['Soup']], ['Trip', ['Food', 'Bed']], ['Food', ['Soup']]]) await h.repo.writeAlignedTo(card(title).path, on.map(says));
  await h.view.mapWrite.hydrate();
  const marked = () => { const { changed, affected } = h.view.treeAlignment.treeChanges(); return changed.size + affected.size; };
  assert.equal(marked(), 0);
  await h.split('Trip');
  await h.view.mapWrite.hydrate();
  assert.equal(marked(), 0);
  h.view.map.knowledgeRefs = [];
  assert.ok(marked() > 0, 'a branch that is gone for good still marks them');
});

test('a card added in the new map is not lost: undo refuses, says so and touches nothing', async () => {
  const h = await harness();
  await h.split('Trip');
  const into = h.newMap(), map = await h.repo.readMap(into);
  const extra = await h.repo.createNote('Later', 'gpt-6-luna', map, into, 'workspace', {});
  extra.parentId = h.ids.Trip;
  map.nodes.push(extra);
  await h.repo.saveMap(into, map);
  const before = new Map(h.contents);
  await assert.rejects(h.undo(), /changed elsewhere since/);
  assert.deepEqual([...h.contents].sort(), [...before].sort());
  assert.equal(await h.titles(into), 'Bed,Food,Later,Soup,Trip');
});

test('while the AI writes one of its cards the branch stays, and no empty map is left behind', async () => {
  const h = await harness();
  h.busy.add(h.view.map.nodes.find(node => node.id === h.ids.Soup).path);
  const before = new Map(h.contents);
  await h.split('Trip');
  assert.deepEqual([...h.contents].sort(), [...before].sort());
  assert.equal(h.notices.length, 1);
});

test('undo waits for the AI too: it refuses while a card in the new map is being written', async () => {
  const h = await harness();
  await h.split('Trip');
  const into = h.newMap(), soup = (await h.repo.readMap(into)).nodes.find(node => node.id === h.ids.Soup);
  h.busy.add(soup.path);
  await assert.rejects(h.undo(), /AI is working/);
  assert.equal(await h.titles(into), 'Bed,Food,Soup,Trip');
  h.busy.clear();
  await h.undo();
  assert.equal(h.newMap(), undefined);
});

test('when the move fails halfway nothing has moved and no empty map is left behind', async () => {
  const h = await harness();
  const before = new Map(h.contents);
  const fail = h.app.vault.adapter.rename;
  let moved = 0;
  const rename = async (...args) => { if (++moved === 3) throw new Error('disk full'); return fail(...args); };
  h.app.vault.adapter.rename = rename;
  const vaultRename = h.app.vault.rename, managed = h.app.fileManager.renameFile;
  h.app.vault.rename = async (...args) => { if (++moved === 3) throw new Error('disk full'); return vaultRename(...args); };
  h.app.fileManager.renameFile = async (...args) => { if (++moved === 3) throw new Error('disk full'); return managed(...args); };
  await h.split('Trip');
  assert.equal(h.errors.length, 1);
  assert.equal(h.newMap(), undefined);
  assert.equal(await h.titles(MAP), 'Bed,Food,Root,Soup,Stay,Trip');
  assert.deepEqual([...h.contents.keys()].sort(), [...before.keys()].sort());
});

test('a second branch with the same name gets a map name of its own; a card with nothing below it, or nothing above it, is not offered', async () => {
  const h = await harness({ change: (map, ids) => { map.nodes.find(node => node.id === ids.Bed).parentId = ids.Stay; } });
  const { split } = h.view.knowledgeRefLayer, card = title => h.view.map.nodes.find(node => node.id === h.ids[title]);
  assert.deepEqual(['Root', 'Stay', 'Trip', 'Soup'].map(title => split.offered(card(title))), [false, true, true, false]);
  await h.split('Trip');
  await h.split('Stay');
  assert.deepEqual(h.errors, []);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, 1);
  assert.equal((await h.repo.readMap(MAP)).knowledgeRefs.length, 2);
});

test('lines, frames and brackets: inside the branch they go along; to a card that stays they end at the reference; what cannot stay is counted', () => {
  const { planSplit, fillSplitMap, leaveSplitBranch } = pluginBundle([]);
  const node = (id, parentId, x = 0, y = 0) => ({ id, parentId, path: `${id}.md`, x, y, collapsed: false });
  const map = {
    id: 'old', version: 1, viewport: {}, layout: 'tree', nodes: [node('r', null), node('s', 'r'), node('t', 'r', 300, 100), node('f', 't', 600, 100), node('b', 't', 600, 300)],
    topicRelations: [{ from: 'f', to: 'b', kind: 'supports' }, { from: 's', to: 'f', kind: 'supports' }, { from: 's', to: 'b', kind: 'supports' }],
    canvasItems: [{ id: 'sum', kind: 'summary', parentId: 't', members: ['f', 'b'], text: 'both' }, { id: 'frame', kind: 'boundary', members: ['s', 'f'], text: 'mixed' }, { id: 'frame2', kind: 'boundary', members: ['f', 'b'], text: 'own' }],
    knowledgeRefs: [{ id: 'k', mapId: 'm', nodeId: 'n', parentId: 'f', x: 1, y: 1 }]
  };
  const was = plain(map);
  const plan = planSplit(map, 't', { mapPath: 'old/Map.md' }, { mapId: 'new', mapPath: 'new/Map.md' });
  const next = { id: 'new', version: 1, nodes: [], viewport: {} };
  fillSplitMap(next, map, plan, path => `new/${path}`);
  assert.deepEqual(plain(map), was, 'reading the old map does not change it');
  assert.deepEqual(plain(next.topicRelations.map(link => [link.from, link.to])), [['f', 'b']]);
  assert.deepEqual(plain(next.canvasItems.map(item => item.id)), ['sum', 'frame2']);
  assert.deepEqual(plain(next.knowledgeRefs.map(ref => ref.id)), ['k', plan.home.id]);
  assert.equal(next.layout, 'tree');
  assert.deepEqual([next.nodes[0].parentId, next.nodes[1].path], [null, 'new/f.md']);
  assert.equal(leaveSplitBranch(map, plan), 1, 'two lines from one card to the branch become one');
  assert.deepEqual(plain(map.nodes.map(item => item.id)), ['r', 's']);
  assert.deepEqual(plain(map.topicRelations.map(link => [link.from, link.to])), [['s', plan.there.id]]);
  assert.deepEqual(plain(map.canvasItems.map(item => [item.id, item.members])), [['frame', ['s']]]);
  assert.deepEqual(plain(map.knowledgeRefs.map(ref => ref.id)), [plan.there.id]);
  assert.equal(planSplit(map, 's', { mapPath: '' }, { mapId: '', mapPath: '' }), null, 'nothing below it');
});
