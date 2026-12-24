// Perf ticket 10: the rename events of one folder rename are handled as one batch. The first event queues the batch at
// once; events that arrive before it starts join it; the batch rewrites source paths in one pass, scans the maps once,
// rebuilds derived data at most once and leaves the read-back to the views' scoped synchronize.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');

const quiet = { ...obsidian, Notice: class { setMessage() {} hide() {} } };
const { default: Plugin, VisualAgentMapView } = load('main.ts', { obsidian: quiet });
const batch = load('core/rename-batch.ts');
const { rebaseMapNotePaths } = load('repository.ts', { obsidian: quiet });

function harness() {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  const handlers = {};
  app.vault.on = (name, handler) => { handlers[name] = handler; return {}; };
  const emit = (name, ...args) => handlers[name]?.(...args);
  const process = app.vault.process;
  // A hook may make a write throw before it reaches the disk.
  let failWrite = null;
  app.vault.process = async (file, change) => {
    if (failWrite?.(file)) throw new Error(`injected write failure ${file.path}`);
    await process(file, change);
    emit('modify', files.get(file.path));
  };
  // Obsidian reports each moved file of a renamed folder, one event per file, before the rename resolves.
  const reportingRename = rename => async (item, target) => {
    const from = item.path;
    const moved = [...files.entries()].filter(([path, file]) => file instanceof obsidian.TFile && (path === from || path.startsWith(`${from}/`)));
    await rename(item, target);
    for (const [old, file] of moved) emit('rename', file, old);
  };
  // Moves without reporting (the body of the fixture's rename runs synchronously), for tests that emit events themselves.
  const silentRename = app.vault.rename;
  app.vault.rename = reportingRename(app.vault.rename);
  app.fileManager.renameFile = reportingRename(app.fileManager.renameFile);
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const plugin = new Plugin();
  const logged = [];
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog: (level, text) => logged.push([level, text]) }, saveData: async () => {} });
  plugin.scheduleExternalReconciliation = () => {};
  const counts = { traversals: 0, scans: 0, syncs: 0, hydrates: 0, rebuilds: 0, batches: 0 };
  plugin.rebuildDerivedData = async () => { counts.rebuilds++; };
  const vamNotes = repo.linkIndex.vamNotes.bind(repo.linkIndex);
  repo.linkIndex.vamNotes = async failed => { counts.traversals++; return vamNotes(failed); };
  const readableMaps = repo.readableMaps.bind(repo);
  repo.readableMaps = async () => { counts.scans++; return readableMaps(); };
  const mutate = plugin.mutate.bind(plugin);
  plugin.mutate = (work, options) => { counts.batches++; return mutate(work, options); };
  const views = [];
  plugin.views = () => views.filter(view => !view.closed);
  repo.onUnreadableMaps = failures => plugin.reportUnreadableMaps(failures);
  plugin.registerVaultEvents();
  return {
    app, repo, files, contents, plugin, counts, logged, emit,
    failWrites: fn => { failWrite = fn; },
    moveSilently: (from, to) => { const file = files.get(from); void silentRename(file, to); return file; },
    reset() { for (const key of Object.keys(counts)) counts[key] = 0; },
    async map(name, cards = 1) {
      const mapPath = await repo.createMap(name);
      const doc = await repo.readMap(mapPath);
      for (let i = 0; i < cards; i++) doc.nodes.push(await repo.createNote(`Card ${i + 1}`, 'model-a', doc, mapPath, 'workspace'));
      await repo.saveMap(mapPath, doc);
      return mapPath;
    },
    async open(mapPath) {
      const view = new VisualAgentMapView({ app: {} }, plugin);
      view.edgeLayer.drawEdges = () => {}; Object.assign(view, { app, path: mapPath, map: await repo.readMap(mapPath), closed: false, dragging: false });
      Object.assign(view, { render() {}, refreshCard() {}, restoreCrossProxies() {}, hydrateFailedReportTargets: async () => {}, aimActiveForPath: () => false,  }); Object.assign(view.mapWrite ??= {}, { resolveMapConflict: async () => false }); view.historyTravel.updateHistoryButtons = () => {};
  Object.assign(view.mapCanvas ??= {}, { typingInField: () => false });
      await view.mapWrite.hydrate();
      const hydrate = view.mapWrite.hydrate.bind(view.mapWrite), synchronize = view.mapDiskSync.synchronize.bind(view.mapDiskSync);
      view.mapWrite.hydrate = (...args) => { counts.hydrates++; return hydrate(...args); };
      view.mapDiskSync.synchronize = (...args) => { counts.syncs++; return synchronize(...args); };
      views.push(view);
      return view;
    }
  };
}
const plain = value => JSON.parse(JSON.stringify(value));
const settle = async plugin => { for (let i = 0; i < 8; i++) await plugin.queue; };
const folderOf = mapPath => mapPath.replace(/\/Map\.md$/, '');
const allUnder = (map, folder) => map.nodes.every(node => node.path.startsWith(`${folder}/`));

test('rename-batch: moves apply in event order; a chain follows and a rollback ends where it started', () => {
  assert.equal(batch.rebasePath([['A', 'B'], ['B', 'C']], 'A'), 'C');
  assert.equal(batch.rebasePath([['B', 'C'], ['A', 'B']], 'A'), 'B', 'pairs are not sorted');
  assert.equal(batch.rebasePath([['A', 'B'], ['B', 'A']], 'A'), 'A', 'a rolled-back move is not merged away');
  assert.equal(batch.rebasePath([], 'A'), 'A');
  const map = { nodes: [{ path: 'A.md' }, { path: 'X.md' }, { path: 'B.md' }] };
  assert.equal(rebaseMapNotePaths(map, batch.chainRebase([['A.md', 'B.md'], ['B.md', 'C.md']])), true);
  assert.deepEqual(map.nodes.map(node => node.path), ['C.md', 'X.md', 'C.md']);
  assert.equal(rebaseMapNotePaths(map, batch.chainRebase([['A.md', 'B.md']])), false, 'nothing named A any more');
  assert.equal(rebaseMapNotePaths(map, batch.chainRebase([])), false);
});

test('rename-batch: canvas pictures follow a moved file or folder, other canvas items are left alone', () => {
  const map = {
    nodes: [{ path: 'M/Map.md' }],
    canvasItems: [
      { id: 'i1', kind: 'image', path: 'M/Attachments/a.png', x: 0, y: 0, w: 1, h: 1 },
      { id: 'i2', kind: 'annotated-image', path: 'M/Attachments/b.png', x: 0, y: 0, w: 1, h: 1, anchors: [] },
      { id: 't1', kind: 'text', text: 'M/Attachments/a.png', x: 0, y: 0 },
      { id: 'u1', kind: 'future', path: 'M/Attachments/a.png' }
    ]
  };
  const folder = path => (path.startsWith('M/') ? `N/${path.slice(2)}` : path);
  assert.equal(rebaseMapNotePaths(map, folder), true);
  assert.deepEqual(map.canvasItems.map(item => item.path ?? item.text), ['N/Attachments/a.png', 'N/Attachments/b.png', 'M/Attachments/a.png', 'M/Attachments/a.png']);
  const onlyPicture = { nodes: [], canvasItems: [{ id: 'i1', kind: 'image', path: 'x.png', x: 0, y: 0, w: 1, h: 1 }] };
  assert.equal(rebaseMapNotePaths(onlyPicture, batch.chainRebase([['x.png', 'y.png']])), true, 'a renamed picture alone is a change');
  assert.equal(onlyPicture.canvasItems[0].path, 'y.png');
});

test('rename-batch: path lists change only where an old path is named', () => {
  assert.deepEqual(plain(batch.rebasePathList(['n/a.md', 'other.md'], [['n/a.md', 'm/a.md'], ['m/a.md', 'z/a.md']])), ['z/a.md', 'other.md']);
  assert.equal(batch.rebasePathList(['other.md'], [['n/a.md', 'm/a.md']]), null);
  assert.equal(batch.rebasePathList(['n/a.md'], [['n/a.md', 'm/a.md'], ['m/a.md', 'n/a.md']]), null, 'moved and moved back');
  assert.equal(batch.mentionsOldPath(undefined, [['a', 'b']]), false);
  assert.equal(batch.mentionsOldPath(['a'], [['a', 'a']]), false, 'a move to the same path names nothing');
  assert.deepEqual(plain(batch.touchedPaths([['a', 'b'], ['b', 'c']])), ['a', 'b', 'c']);
});

test('a folder rename of 50 files runs one batch: one traversal, one scan, one rebuild, one read-back per view', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 49);
  const view = await h.open(mapPath);
  view.history.push({ label: 'earlier', undo: async () => {}, redo: async () => {} });
  const folder = folderOf(mapPath), moved = `${folder} renamed`;
  const events = [...h.files.keys()].filter(path => path.startsWith(`${folder}/`) && path.endsWith('.md')).length;
  assert.equal(events, 50);
  h.reset();
  await h.app.fileManager.renameFile(h.files.get(folder), moved);
  await settle(h.plugin);
  console.log(`rename-batch counts for ${events} events: ${JSON.stringify(h.counts)}`);
  assert.deepEqual(h.counts, { traversals: 1, scans: 1, syncs: 1, hydrates: 1, rebuilds: 1, batches: 1 });
  assert.equal(view.path, `${moved}/Map.md`);
  assert.ok(allUnder(view.map, moved), 'the open map points at the moved cards');
  assert.equal(view.notes.size, 49, 'every card is read back from the new folder');
  assert.ok(allUnder(await h.repo.readMap(`${moved}/Map.md`), moved), 'Map.md on disk points at the moved cards');
  assert.equal(view.history.canUndo, false, 'an outside rename clears the steps, as before');
});

test('rename events that arrive before the batch starts join it; a later one opens a new batch', async () => {
  const h = harness();
  const a = await h.map('Alpha', 2);
  const view = await h.open(a);
  const cards = view.map.nodes.map(node => node.path);
  const moved = cards.map(path => path.replace(/\.md$/, ' 1.md'));
  const move = (from, to) => h.emit('rename', h.moveSilently(from, to), from);
  h.reset();
  // Two outside renames in one turn: the second arrives while the first batch is only queued.
  move(cards[0], moved[0]);
  move(cards[1], moved[1]);
  await settle(h.plugin);
  assert.equal(h.counts.batches, 1, 'one batch for both');
  assert.equal(h.counts.scans, 1);
  assert.equal(h.counts.traversals, 1);
  assert.deepEqual(view.map.nodes.map(node => node.path), moved);
  // A rename while the batch already runs starts the next batch, and a chain A→B→A within it ends where it started.
  h.reset();
  let during = false;
  const save = h.repo.updateMap.bind(h.repo);
  h.repo.updateMap = async (...args) => {
    await save(...args);
    if (!during) { during = true; move(moved[0], cards[0]); }
  };
  move(moved[1], cards[1]);
  await settle(h.plugin);
  assert.equal(during, true);
  assert.equal(h.counts.batches, 2, 'the event during the batch opens a new one');
  assert.deepEqual(view.map.nodes.map(node => node.path), cards);
  assert.deepEqual((await h.repo.readMap(a)).nodes.map(node => node.path), cards);
  // Moved there and back before the batch starts: the batch applies both, in order.
  h.reset();
  move(cards[0], moved[0]);
  move(moved[0], cards[0]);
  await settle(h.plugin);
  assert.equal(h.counts.batches, 1);
  assert.deepEqual((await h.repo.readMap(a)).nodes.map(node => node.path), cards, 'a rolled-back move leaves the map as it was');
  assert.deepEqual(view.map.nodes.map(node => node.path), cards);
});

test('a map operation queued after the rename callback, before the batch runs, sees the moved paths', async () => {
  const h = harness();
  const a = await h.map('Alpha', 2);
  const view = await h.open(a);
  const cards = view.map.nodes.map(node => node.path);
  const moved = cards.map(path => path.replace(/\.md$/, ' moved.md'));
  // Obsidian has moved both files. The first event queues the batch, another operation is queued behind it, and the
  // second event arrives before either has started: all in one turn of the event loop.
  const fileA = h.moveSilently(cards[0], moved[0]), fileB = h.moveSilently(cards[1], moved[1]);
  h.emit('rename', fileA, cards[0]);
  let seen = null;
  const op = h.plugin.mutate(async () => { seen = (await h.repo.readMap(a)).nodes.map(node => node.path); });
  h.emit('rename', fileB, cards[1]);
  await op;
  await settle(h.plugin);
  assert.deepEqual(seen, moved, 'the queued operation reads the map with both moves applied');
  assert.deepEqual(view.map.nodes.map(node => node.path), moved);
});

test('a rename whose first map save fails still leaves Map.md and the view at the moved paths', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 3);
  const view = await h.open(mapPath);
  const folder = folderOf(mapPath), moved = `${folder} renamed`;
  let failures = 0;
  h.failWrites(file => file.path.endsWith('/Map.md') && failures++ === 0);
  await h.app.fileManager.renameFile(h.files.get(folder), moved);
  await settle(h.plugin);
  assert.equal(failures > 1, true, 'the first save failed and another was tried');
  assert.ok(allUnder(await h.repo.readMap(`${moved}/Map.md`), moved), 'Map.md on disk follows the move');
  assert.equal(view.path, `${moved}/Map.md`);
  assert.ok(allUnder(view.map, moved));
  assert.equal(view.notes.size, 3);
});

test('a card whose source-path write fails during a folder rename: Map.md and the view still follow every move, and the error is surfaced', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 3);
  const view = await h.open(mapPath);
  const [first, second] = view.map.nodes.map(node => node.path);
  await h.repo.updateNote(first, { sourcePaths: [second] });
  const folder = folderOf(mapPath), moved = `${folder} renamed`;
  h.failWrites(file => file.path.endsWith('/Card 1.md'));
  const errors = [];
  const mutate = h.plugin.mutate.bind(h.plugin);
  h.plugin.mutate = (work, options) => mutate(work, options).catch(error => { errors.push(error); });
  await h.app.fileManager.renameFile(h.files.get(folder), moved);
  await settle(h.plugin);
  assert.ok(allUnder(await h.repo.readMap(`${moved}/Map.md`), moved), 'Map.md on disk follows every move');
  assert.equal(view.path, `${moved}/Map.md`);
  assert.ok(allUnder(view.map, moved), 'the open view follows every move');
  assert.equal(h.counts.rebuilds, 1, 'derived data is still rebuilt');
  assert.ok(h.counts.syncs >= 1, 'a failed batch still ends with a read-back of the views');
  assert.equal(view.notes.size, 3, 'and every card is read from the new folder');
  assert.ok(errors.some(error => /injected write failure/.test(String(error && error.message))), 'the write error is still surfaced');
});

test('an open Map.md renamed outside while the batch runs stays open at its new path', async () => {
  const h = harness();
  const a = await h.map('Alpha', 2), b = await h.map('Beta', 2);
  const va = await h.open(a), vb = await h.open(b);
  const folderA = folderOf(a), movedA = `${folderA} renamed`;
  const folderB = folderOf(b), movedB = `${folderB} renamed`;
  let during = false;
  const save = h.repo.updateMap.bind(h.repo);
  h.repo.updateMap = async (...args) => {
    await save(...args);
    if (!during) { during = true; await h.app.fileManager.renameFile(h.files.get(folderB), movedB); }
  };
  await h.app.fileManager.renameFile(h.files.get(folderA), movedA);
  await settle(h.plugin);
  assert.equal(during, true);
  assert.equal(va.path, `${movedA}/Map.md`);
  assert.equal(vb.path, `${movedB}/Map.md`, 'the other view follows its Map.md');
  assert.ok(vb.map, 'and keeps it open');
  assert.ok(allUnder(vb.map, movedB));
  assert.equal(vb.notes.size, 2);
  assert.ok(allUnder(await h.repo.readMap(`${movedB}/Map.md`), movedB));
});

test('a folder rename while a chat batch holds the views is read back correctly on release', async () => {
  const h = harness();
  const a = await h.map('Alpha', 3);
  const view = await h.open(a);
  const folder = folderOf(a), moved = `${folder} renamed`;
  view.chatTurns.batch.hold();
  h.reset();
  await h.app.fileManager.renameFile(h.files.get(folder), moved);
  await settle(h.plugin);
  assert.equal(h.counts.hydrates, 0, 'nothing is read back while the views are held');
  assert.equal(view.path, `${moved}/Map.md`);
  assert.ok(allUnder(view.map, moved), 'the held map already points at the moved cards');
  // A card changed outside meanwhile: the read-back on release must see it.
  const card = view.map.nodes[0];
  await h.repo.updateNote(card.path, { summary: 'changed during the hold' });
  await view.chatTurns.batch.release();
  await settle(h.plugin);
  assert.ok(h.counts.hydrates >= 1, 'released: the map is read back');
  assert.equal(view.notes.size, 3);
  for (const node of view.map.nodes) assert.ok(view.notes.get(node.id), node.path);
  assert.equal(view.notes.get(card.id).summary, 'changed during the hold');
  assert.ok(allUnder(await h.repo.readMap(`${moved}/Map.md`), moved));
});

test('a damaged Map.md is still skipped and reported during a batch; the other maps follow', async () => {
  const h = harness();
  const a = await h.map('Alpha', 2), broken = await h.map('Broken', 1);
  const view = await h.open(a);
  h.contents.set(broken, h.contents.get(broken).replace(/```agent-map\s*\n[\s\S]*?\n```/, '```agent-map\n{ not json\n```'));
  const brokenBefore = h.contents.get(broken);
  const folder = folderOf(a), moved = `${folder} renamed`;
  await h.app.fileManager.renameFile(h.files.get(folder), moved);
  await settle(h.plugin);
  assert.equal(h.contents.get(broken), brokenBefore, 'the damaged map is never written');
  assert.ok(h.logged.some(([level, text]) => level === 'warn' && text.includes(broken)), 'and it is reported');
  assert.ok(allUnder(await h.repo.readMap(`${moved}/Map.md`), moved));
  assert.ok(allUnder(view.map, moved));
});

test('a folder rename where both the card source-path write and the map retry fail throws one error and logs the other', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 2);
  const view = await h.open(mapPath);
  const [first, second] = view.map.nodes.map(node => node.path);
  await h.repo.updateNote(first, { sourcePaths: [second] });
  const folder = folderOf(mapPath), moved = `${folder} renamed`;
  h.failWrites(file => file.path.endsWith('/Card 1.md') || file.path.endsWith('/Map.md'));
  const errors = [];
  const mutate = h.plugin.mutate.bind(h.plugin);
  h.plugin.mutate = (work, options) => mutate(work, options).catch(error => { errors.push(error); });
  await h.app.fileManager.renameFile(h.files.get(folder), moved);
  await settle(h.plugin);
  assert.equal(errors.length > 0, true, 'the first error is thrown');
  const errorLines = h.logged.filter(([level, line]) => level === 'error' && /injected write failure .*\/Map\.md/.test(line));
  assert.equal(errorLines.length > 0, true, 'the second error is in the log, not dropped');
});

test('rename-batch index agrees with the ordered scan for repeated paths and rollbacks', () => {
  const names = ['A', 'B', 'C', ''];
  const events = names.flatMap(from => names.map(to => [from, to]));
  for (const x of events) for (const y of events) for (const z of events) {
    const pairs = [x, y, z];
    const rebase = batch.chainRebase(pairs);
    for (const name of [...names, 'missing']) assert.equal(rebase(name), batch.rebasePath(pairs, name));
  }
  const pairs = Array.from({ length: 5000 }, (_, i) => ['old/' + i, 'new/' + i]);
  const rebase = batch.chainRebase(pairs);
  for (const [from, to] of pairs) assert.equal(rebase(from), to);
});

test('rename rebase preserves a concurrent Map.md title and coordinate edit inside the write boundary', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 2);
  const before = await h.repo.readMap(mapPath);
  const old = before.nodes[0].path, next = old.replace(/\.md$/, ' moved.md');
  h.moveSilently(old, next);
  const process = h.app.vault.process;
  let injected = false;
  h.app.vault.process = async (file, change) => {
    if (file.path === mapPath && !injected) {
      injected = true;
      await h.repo.updateMap(mapPath, map => { map.title = 'Owner edit'; map.nodes[1].x = 987; });
    }
    return process(file, change);
  };
  const result = await h.plugin.rebaseMaps([[old, next]]);
  const after = await h.repo.readMap(mapPath);
  assert.equal(injected, true);
  assert.equal(result.changed, true);
  assert.equal(after.nodes[0].path, next);
  assert.equal(after.title, 'Owner edit');
  assert.equal(after.nodes[1].x, 987);
});

test('P31: renaming an unrelated picture keeps the undo steps; a picture the map places clears them', async () => {
  const h = harness();
  const mapPath = await h.map('Pictures', 1);
  const folder = folderOf(mapPath);
  await h.app.vault.createBinary('Elsewhere/free.png', 'PNG');
  await h.app.vault.createBinary(`${folder}/placed.png`, 'PNG');
  const doc = await h.repo.readMap(mapPath);
  doc.canvasItems = [{ id: 'i1', kind: 'image', path: `${folder}/placed.png`, x: 0, y: 0, w: 1, h: 1 }];
  await h.repo.saveMap(mapPath, doc);
  const view = await h.open(mapPath);
  view.history.push({ label: 'earlier', undo: async () => {}, redo: async () => {} });
  await h.app.fileManager.renameFile(h.files.get('Elsewhere/free.png'), 'Elsewhere/free2.png');
  await settle(h.plugin);
  assert.equal(view.history.canUndo, true, 'an attachment no map uses leaves the steps alone');
  await h.app.fileManager.renameFile(h.files.get(`${folder}/placed.png`), `${folder}/placed2.png`);
  await settle(h.plugin);
  assert.equal(view.history.canUndo, false, 'a picture on this map moved outside VAM clears the steps, as a note does');
  assert.equal(view.map.canvasItems[0].path, `${folder}/placed2.png`);
});

test('a merge that keeps a source card\'s name: the merged card stays on its own note, and undo and redo work', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 2);
  const view = await h.open(mapPath);
  Object.assign(view, { ancestorContext: async () => '', focusNode() {} }); view.plugin.topicRuns.charts.ask = () => {};
  const sources = view.map.nodes.map(node => ({ id: node.id, path: node.path }));
  const idle = () => h.plugin.mutate(async () => {}, { synchronize: false }).then(() => new Promise(resolve => setTimeout(resolve, 5))).then(() => h.plugin.mutate(async () => {}, { synchronize: false }));
  await h.plugin.mutate(() => view.mergeFlow.mergeSelected('Card 1', { path: mapPath, mapId: view.map.id, parentId: null, targetId: null, sources }));
  await idle();
  const name = sources[0].path;
  const only = async () => Array.from((await h.repo.readMap(mapPath)).nodes, node => node.path);
  assert.deepEqual(await only(), [name], 'the map names the merged note');
  assert.equal(view.map.nodes[0].path, name, 'and so does the open map');
  const step = view.history.undoEntry;
  await h.plugin.mutate(() => step.undo()); await idle();
  assert.deepEqual((await only()).sort(), Array.from(sources, source => source.path).sort(), 'undo brings both cards back on their own notes');
  assert.deepEqual(Array.from(view.map.nodes, node => node.path).sort(), Array.from(sources, source => source.path).sort());
  for (const node of (await h.repo.readMap(mapPath)).nodes) assert.match(h.contents.get(node.path), new RegExp(`node-id: "?${node.id}`));
  await h.plugin.mutate(() => step.redo()); await idle();
  assert.deepEqual(await only(), [name], 'redo puts the merged card back on the merged note');
  assert.match(h.contents.get(name), new RegExp(`node-id: "?${view.map.nodes[0].id}`));
});

test('a new card that takes the name of a card removed in the same busy moment keeps its own note', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 2);
  const view = await h.open(mapPath);
  const [old] = view.map.nodes, parked = old.path.replace('/Notes/', '/Unassigned/');
  let added;
  await h.plugin.mutate(async () => {
    await h.app.fileManager.renameFile(h.files.get(old.path), parked);
    const map = await h.repo.readMap(mapPath);
    added = await h.repo.createNote('Card 1', 'model-a', map, mapPath, 'workspace');
    await h.repo.updateMap(mapPath, doc => { doc.nodes = [...doc.nodes.filter(node => node.id !== old.id), added]; });
  });
  await h.plugin.mutate(async () => {});
  assert.equal(added.path, old.path, 'the free name was taken again');
  assert.equal((await h.repo.readMap(mapPath)).nodes.find(node => node.id === added.id).path, added.path);
});

// A merge of two cards that keeps the first one's name, on a map whose notes the caller may change first.
async function mergedPair(prepare) {
  const h = harness();
  const mapPath = await h.map('Alpha', 3);
  await prepare?.(h, mapPath);
  const view = await h.open(mapPath);
  Object.assign(view, { ancestorContext: async () => '', focusNode() {} }); view.plugin.topicRuns.charts.ask = () => {};
  const idle = () => h.plugin.mutate(async () => {}, { synchronize: false }).then(() => new Promise(resolve => setTimeout(resolve, 5))).then(() => settle(h.plugin));
  const sources = view.map.nodes.slice(0, 2).map(node => ({ id: node.id, path: node.path }));
  const cards = async () => Object.fromEntries(Array.from((await h.repo.readMap(mapPath)).nodes, node => [node.id, node.path]));
  const merge = () => h.plugin.mutate(() => view.mergeFlow.mergeSelected('Card 1', { path: mapPath, mapId: view.map.id, parentId: null, targetId: null, sources }));
  return { h, mapPath, view, sources, idle, cards, merge };
}

test('undo of a merge puts back a card whose note keeps another node-id (added from Unassigned, relinked, or with none)', async () => {
  for (const id of ['node-id: old-one', '']) {
    const { h, view, sources, idle, cards, merge } = await mergedPair(async (h, mapPath) => {
      const { path } = (await h.repo.readMap(mapPath)).nodes[0];
      h.contents.set(path, h.contents.get(path).replace(/^node-id: .*$/m, id));
    });
    await merge(); await idle();
    const step = view.history.undoEntry;
    await h.plugin.mutate(() => step.undo()); await idle();
    for (const { id, path } of sources) {
      assert.equal((await cards())[id], path, 'on disk');
      assert.equal(view.map.nodes.find(node => node.id === id).path, path, 'in the open map');
    }
    await h.plugin.mutate(() => step.redo()); await idle();
    assert.equal(Object.values(await cards()).filter(path => path === sources[0].path).length, 1, 'and redo still works');
    await h.plugin.mutate(() => step.undo()); await idle();
    assert.equal((await cards())[sources[0].id], sources[0].path);
  }
});

test('a merged note renamed outside VAM before the merge\'s own events are handled keeps its card', async () => {
  const { h, sources, idle, cards, merge } = await mergedPair();
  const old = (await cards())[sources[0].id], renamed = old.replace('Card 1', 'Budget');
  h.plugin.mutate = (original => async (work, options) => original(async () => { await work(); await h.app.fileManager.renameFile(h.files.get(old), renamed); }, options))(h.plugin.mutate);
  await merge(); delete h.plugin.mutate; await idle();
  assert.ok(Object.values(await cards()).includes(renamed), JSON.stringify(await cards()));
});

test('another card\'s source list still names the source card after the merge was undone', async () => {
  let citing;
  const { h, view, sources, idle, merge } = await mergedPair(async (h, mapPath) => {
    const [first, , third] = (await h.repo.readMap(mapPath)).nodes;
    citing = third.path;
    await h.repo.updateNote(citing, { sourcePaths: [first.path] });
  });
  await merge(); await idle();
  assert.deepEqual(plain((await h.repo.readNote(citing)).sourcePaths), [sources[0].path.replace('/Notes/', '/Unassigned/')]);
  await h.plugin.mutate(() => view.history.undoEntry.undo()); await idle();
  assert.deepEqual(plain((await h.repo.readNote(citing)).sourcePaths), [sources[0].path]);
});

test('a copy put back at the old name does not hold the card, and one note that cannot be read does not stop the others', async () => {
  const h = harness();
  const mapPath = await h.map('Alpha', 2);
  const [one, two] = (await h.repo.readMap(mapPath)).nodes;
  const copy = h.contents.get(one.path);
  // Obsidian caches a note with a broken front matter without one; it does not throw.
  const cached = h.app.metadataCache.getFileCache; h.app.metadataCache.getFileCache = file => { try { return cached(file); } catch { return {}; } };
  await h.plugin.mutate(async () => {
    await h.app.fileManager.renameFile(h.files.get(one.path), one.path.replace('Card 1', 'Renamed'));
    await h.app.vault.create(one.path, copy);
    await h.app.fileManager.renameFile(h.files.get(two.path), two.path.replace('Card 2', 'Other'));
    await h.app.vault.create(two.path, '---\nnode-id: "{{x\n  : [\n---\n');
  });
  await settle(h.plugin);
  const map = await h.repo.readMap(mapPath);
  assert.deepEqual(Array.from(map.nodes, node => node.path), [one.path.replace('Card 1', 'Renamed'), two.path.replace('Card 2', 'Other')]);
});

test('rename-batch: a move already written is not applied twice, but still carries a path an earlier move brought there', () => {
  const pairs = [['X', 'P'], ['P', 'U'], ['M', 'P'], ['P', 'Q']], own = index => index === 1 || index === 2;
  const rebase = batch.chainRebase(pairs, own);
  assert.equal(rebase('P'), 'Q', 'only the move not written yet');
  assert.equal(rebase('X'), 'U', 'it was at P when P was moved');
  assert.equal(rebase('U'), 'U');
  assert.equal(batch.chainRebase(pairs)('P'), 'U');
});

// What 0.39.0 left behind: the merged card names the first source's parked note, and the merged note is on no map.
async function wrongMerge() {
  const made = await mergedPair();
  await made.merge(); await made.idle();
  const { h, mapPath, sources } = made;
  const map = await h.repo.readMap(mapPath);
  const card = map.nodes.find(node => node.path === sources[0].path), parked = sources[0].path.replace('/Notes/', '/Unassigned/');
  card.path = parked;
  await h.repo.saveMap(mapPath, map);
  return { ...made, card, parked };
}
const relink = load('experiences/visual-map/merged-card-relink.ts', { obsidian: quiet });
const saved = new Map(), keep = async (path, text) => { saved.set(path, text); return { ok: true }; };
const relinkMergedCards = async (repo, failed, backup = keep) => { const names = []; await relink.relinkMergedCards(repo, backup, name => names.push(name), failed); return names; };

test('a card an earlier version left on a parked note after a merge goes back to the merged note, once, and no note loses text', async () => {
  const { h, mapPath, sources, cards, card, parked } = await wrongMerge();
  const before = new Map(h.contents);
  const errors = [];
  assert.deepEqual(plain(await relinkMergedCards(h.repo, error => errors.push(error), async () => ({ ok: false }))), [], 'no copy of the map, no change');
  assert.deepEqual([...h.contents], [...before]); assert.equal(errors.length, 1);
  assert.deepEqual(plain(await relinkMergedCards(h.repo)), ['Card 1']);
  assert.equal(saved.get(mapPath), before.get(mapPath), 'the map as it was is kept');
  assert.equal((await cards())[card.id], sources[0].path);
  const body = text => text.replace(/^---[\s\S]*?\n---\n/, '').split('<!-- visual-agent-map:references:start -->')[0].trim();
  for (const [path, text] of before) if (!path.endsWith('Map.md')) assert.equal(body(h.contents.get(path)), body(text), path);
  assert.ok(h.contents.has(parked), 'the source stays in Unassigned');
  assert.deepEqual(plain(await relinkMergedCards(h.repo)), [], 'nothing left to do');
});

test('a parked note that was written after the merge stays on its card; so does one whose card has no single own note', async () => {
  const late = await wrongMerge();
  late.h.files.get(late.parked).stat.mtime = Date.now() + 60_000;
  assert.deepEqual(plain(await relinkMergedCards(late.h.repo)), []);
  assert.equal((await late.cards())[late.card.id], late.parked);
  const edited = await wrongMerge();
  edited.h.contents.set(edited.parked, edited.h.contents.get(edited.parked).replace(/^updated: .*$/m, `updated: ${new Date(Date.now() + 60_000).toISOString()}`));
  assert.deepEqual(plain(await relinkMergedCards(edited.h.repo)), []);
  const twice = await wrongMerge();
  await twice.h.app.vault.create(twice.sources[0].path.replace('Card 1', 'Card 1 copy'), twice.h.contents.get(twice.sources[0].path));
  assert.deepEqual(plain(await relinkMergedCards(twice.h.repo)), []);
});

test('the startup repair leaves a card whose other source was moved since, and a map that cannot be written does not hide the others', async () => {
  const back = await wrongMerge();
  const other = back.sources[1].path.replace('/Notes/', '/Unassigned/');
  await back.h.app.fileManager.renameFile(back.h.files.get(other), back.sources[1].path); await settle(back.h.plugin);
  assert.deepEqual(plain(await relinkMergedCards(back.h.repo)), []);
  const { h, mapPath, sources, cards, card } = await wrongMerge();
  await h.map('Beta', 1);
  const broken = await h.repo.readMap('Agent Workspace/Mind Maps/Beta/Map.md').catch(() => null);
  assert.ok(broken, 'the second map is there');
  h.failWrites(file => file.path === mapPath);
  const errors = [];
  assert.deepEqual(plain(await relinkMergedCards(h.repo, error => errors.push(error))), []);
  assert.equal(errors.length, 1);
  h.failWrites(null);
  assert.deepEqual(plain(await relinkMergedCards(h.repo)), ['Card 1']);
  assert.equal((await cards())[card.id], sources[0].path);
});

test('only the cards a step placed skip its moves: a copy of the map with the same id, and a second card on the note, still follow', async () => {
  const { h, mapPath, sources, idle, cards, merge } = await mergedPair(async (h, mapPath) => {
    const map = await h.repo.readMap(mapPath);
    map.nodes.push({ ...map.nodes[0], id: 'twin' });
    await h.repo.saveMap(mapPath, map);
  });
  const copyPath = mapPath.replace('/Alpha/', '/Alpha copy/');
  await h.app.vault.createFolder(folderOf(copyPath));
  await h.app.vault.create(copyPath, h.contents.get(mapPath));
  await merge(); await idle();
  const parked = sources[0].path.replace('/Notes/', '/Unassigned/');
  assert.equal((await cards()).twin, parked, 'the second card stays with its note');
  const copy = Object.fromEntries(Array.from((await h.repo.readMap(copyPath)).nodes, node => [node.id, node.path]));
  assert.equal(copy[sources[0].id], parked);
  assert.equal(copy[sources[1].id], sources[1].path.replace('/Notes/', '/Unassigned/'));
});

test('a card added at a name freed earlier in the same batch keeps its note, whatever freed the name', async () => {
  const { h, mapPath, view, sources, idle, cards } = await mergedPair();
  const freed = sources[0].path, waiting = freed.replace('/Notes/', '/Unassigned/');
  await h.app.vault.createFolder(folderOf(mapPath) + '/Unassigned').catch(() => {});
  await h.app.vault.create(waiting, h.contents.get(freed).replace(/^node-id: .*$/m, 'node-id: old-one'));
  await h.plugin.mutate(async () => {
    await h.app.fileManager.renameFile(h.files.get(freed), freed.replace('Card 1', 'Renamed'));
    await view.topicMove.claimToCurrent(h.files.get(waiting));
  });
  await idle();
  const now = await cards();
  assert.equal(now[sources[0].id], freed.replace('Card 1', 'Renamed'));
  assert.equal(Object.entries(now).find(([, path]) => path === freed)?.[0] !== undefined, true, JSON.stringify(now));
});

test('a note the user renames while an undo is still moving others keeps its card', async () => {
  const { h, view, sources, idle, cards, merge } = await mergedPair();
  await merge(); await idle();
  const step = view.history.undoEntry, rename = h.app.vault.rename;
  let chosen, back;
  // The user renames the first note that is back just before VAM moves the next one.
  h.app.vault.rename = async (file, to) => {
    if (back && !chosen) {
      chosen = { card: back.id, path: back.path.replace(/Card \d/, 'User name') };
      await rename(h.files.get(back.path), chosen.path);
    }
    await rename(file, to);
    back ??= sources.find(({ path }) => path === to);
  };
  await h.plugin.mutate(() => step.undo());
  h.app.vault.rename = rename; await idle();
  assert.equal((await cards())[chosen.card], chosen.path, 'on disk');
  assert.equal(view.map.nodes.find(node => node.id === chosen.card).path, chosen.path, 'in the open map');
});

test('rename-batch: a step marks each card it placed on its own last move at that path, not on its last move of all', () => {
  const queue = [['U2', 'C2'], ['C2', 'Mine'], ['P', 'M'], ['U', 'P']].map(pair => ({ pair }));
  const nodes = (...paths) => ({ id: 'map', nodes: paths.map(([id, path]) => ({ id, path })) });
  batch.cardsPlaced(queue, nodes(['m', 'P']), nodes(['one', 'P'], ['two', 'C2'], ['new', 'Elsewhere']), [['U2', 'C2'], ['P', 'M'], ['U', 'P']]);
  const at = (id, path) => batch.lastPlaced(queue, batch.placedKey('map', id, path));
  assert.deepEqual([at('two', 'C2'), at('one', 'P'), at('new', 'Elsewhere')], [0, 3, 0], 'a path no move touches: the note was there before the step moved any');
});

test('merging two pairs of cards with the same titles on two maps repairs each card with its own merged note only', async () => {
  const { h, mapPath, sources, cards, card } = await wrongMerge();
  const other = await h.map('Beta', 3), healthy = h.contents.get(other);
  assert.deepEqual(plain(await relinkMergedCards(h.repo)), ['Card 1']);
  assert.equal((await cards())[card.id], sources[0].path);
  assert.equal(h.contents.get(other), healthy, 'a healthy map is not written');
  assert.ok((await h.repo.readMap(mapPath)).nodes.every(node => h.contents.has(node.path)));
});

test('a merged card that takes the name of a card removed in the same busy moment follows its own rename, not the removal', async () => {
  const { h, view, mapPath, sources, idle, cards } = await mergedPair();
  const third = view.map.nodes[2], renamed = third.path.replace('Card 3', 'Budget');
  await h.plugin.mutate(async () => {
    await h.app.fileManager.renameFile(h.files.get(third.path), third.path.replace('/Notes/', '/Unassigned/'));
    await h.repo.updateMap(mapPath, map => { map.nodes = map.nodes.filter(node => node.id !== third.id); });
    view.map = await h.repo.readMap(mapPath);
    await view.mergeFlow.mergeSelected('Card 3', { path: mapPath, mapId: view.map.id, parentId: null, targetId: null, sources });
    await h.app.fileManager.renameFile(h.files.get(third.path), renamed);
  });
  await idle();
  assert.deepEqual(Object.values(await cards()), [renamed]);
});
