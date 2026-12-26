// Perf 04: the end of a write reads back only the open maps a changed file belongs to. The mock vault reports writes
// the way Obsidian does (before the vault promise resolves), so the plugin collects them while it writes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');

const { default: Plugin, VisualAgentMapView } = load('main.ts', { obsidian });
const scope = load('core/sync-scope.ts');

function harness() {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  const handlers = {};
  app.vault.on = (name, handler) => { handlers[name] = handler; return {}; };
  const emit = (name, ...args) => handlers[name]?.(...args);
  const process = app.vault.process, create = app.vault.create;
  app.vault.process = async (file, change) => { await process(file, change); emit('modify', files.get(file.path)); };
  app.vault.create = async (path, content) => { const file = await create(path, content); emit('create', file); return file; };
  const reads = new Map();
  const realRead = app.vault.read;
  // A hook may replace a read (return a promise) or act after it; `null` falls through to the disk.
  let hook = null;
  app.vault.read = async file => {
    reads.set(file.path, (reads.get(file.path) ?? 0) + 1);
    const hooked = hook?.(file);
    if (hooked) return hooked;
    return realRead(file);
  };
  const realCached = app.vault.cachedRead;
  // Hydrate reads go through cachedRead; count and hook them like disk reads.
  app.vault.cachedRead = async file => {
    reads.set(file.path, (reads.get(file.path) ?? 0) + 1);
    const hooked = hook?.(file);
    if (hooked) return hooked;
    return realCached.call(app.vault, file);
  };
  app.workspace = { getLeavesOfType: () => [] };
  const plugin = new Plugin();
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog() {} } });
  plugin.scheduleExternalReconciliation = () => {};
  const views = [];
  plugin.views = () => views.filter(view => !view.closed);
  plugin.registerVaultEvents();
  const h = {
    app, repo, contents, files, plugin, views, reads, emit,
    setHook: fn => { hook = fn; },
    readsUnder: folder => [...reads].filter(([path]) => path.startsWith(`${folder}/`)).reduce((sum, [, n]) => sum + n, 0),
    /** A change made outside VAM: the card's summary is rewritten and Obsidian reports it. */
    editOutside: (path, summary) => { contents.set(path, contents.get(path).replace(/(## Current Summary\n\n)[^\n]*/, `$1${summary}`)); emit('modify', files.get(path)); },
    /** A map whose first card is the root of the others. */
    async map(name, titles = ['One', 'Two'], source = 'workspace') {
      const mapPath = await repo.createMap(name);
      const doc = await repo.readMap(mapPath);
      const nodes = [];
      for (const title of titles) {
        const node = await repo.createNote(title, 'model-a', doc, mapPath, source);
        if (nodes.length) node.parentId = nodes[0].id;
        doc.nodes.push(node);
        nodes.push(node);
      }
      await repo.saveMap(mapPath, doc);
      return { mapPath, folder: mapPath.replace(/\/Map\.md$/, ''), nodes };
    },
    async open(mapPath) {
      const view = new VisualAgentMapView({ app: {} }, plugin);
      view.edgeLayer.drawEdges = () => {}; Object.assign(view, { app, path: mapPath, map: await repo.readMap(mapPath), closed: false, dragging: false });
      Object.assign(view, { render() {}, refreshCard() {}, restoreCrossProxies() {}, hydrateFailedReportTargets: async () => {} }); view.historyTravel.updateHistoryButtons = () => {};
  Object.assign(view.mapCanvas ??= {}, { typingInField: () => false });
      await view.mapWrite.hydrate();
      views.push(view);
      return view;
    }
  };
  return h;
}
const noteOf = (view, node) => view.notes.get(node.id);
/** A promise and the function that settles it, for pausing a write at a chosen point. */
const gate = () => { let open; const promise = new Promise(resolve => { open = resolve; }); return { promise, open }; };
const settleQueue = async plugin => { for (let i = 0; i < 5; i++) await plugin.queue; };

test('three open maps: a card change in A reads its map and that note, and nothing of B or C', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta'), c = await h.map('Gamma');
  const [va] = [await h.open(a.mapPath), await h.open(b.mapPath), await h.open(c.mapPath)];
  h.reads.clear();
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'changed in A' }));
  assert.equal(h.readsUnder(b.folder), 0, 'B is not read');
  assert.equal(h.readsUnder(c.folder), 0, 'C is not read');
  assert.equal(h.reads.get(a.mapPath), 1, "A's Map.md is read once");
  assert.equal(h.reads.get(a.nodes[0].path), 1, 'the changed note is read');
  assert.equal(h.reads.get(a.nodes[1].path), undefined, 'a note nobody changed is not');
  assert.equal(noteOf(va, a.nodes[0]).summary, 'changed in A');
  for (const view of h.views) assert.ok(view.mapDiskSync.unsynced.isEmpty());
});

test('a save of only the book\'s bookkeeping reads no note; one that also changed a note reads that note', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two', 'Three']);
  await h.repo.updateMap(a.mapPath, map => { map.bookPipeline = { runId: 'r', status: 'running', attempts: 1, budget: { spent: 1 } }; });
  const view = await h.open(a.mapPath);
  let paints = 0; view.render = () => { paints++; };
  const book = spent => h.repo.updateMap(a.mapPath, map => { map.bookPipeline = { ...map.bookPipeline, attempts: spent, budget: { spent } }; });
  h.reads.clear();
  await h.plugin.mutate(() => book(2));
  assert.equal(view.map.bookPipeline.attempts, 2);
  assert.deepEqual(a.nodes.map(node => h.reads.get(node.path) ?? 0), [0, 0, 0]);
  assert.equal(paints, 0);
  h.reads.clear();
  await h.plugin.mutate(async () => { await book(3); await h.repo.updateNote(a.nodes[1].path, { summary: 'new' }); });
  assert.deepEqual(a.nodes.map(node => h.reads.get(node.path) ?? 0), [0, 1, 0]);
  assert.equal(noteOf(view, a.nodes[1]).summary, 'new');
  assert.equal(paints, 1);
  // a card moved to another parent in the same save: the whole map is read again
  h.reads.clear();
  await h.plugin.mutate(() => h.repo.updateMap(a.mapPath, map => { map.nodes[2].parentId = map.nodes[1].id; }));
  assert.deepEqual(a.nodes.map(node => h.reads.get(node.path) ?? 0), [1, 1, 1]);
});

test('a book saving its progress leaves the user\'s undo steps, and undo does not rewind the book', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two', 'Three']);
  const book = (spent, phase = 'writing') => h.plugin.mutate(() => h.repo.updateMap(a.mapPath, map => { map.bookPipeline = { runId: 'r', status: 'running', phase, attempts: spent, budget: { spent } }; }));
  await book(1);
  const view = await h.open(a.mapPath);
  const move = async () => h.plugin.mutate(() => view.mapWrite.mapChange(map => { map.nodes[2].parentId = map.nodes[1].id; }));
  await move();
  await h.plugin.mutate(() => view.mapWrite.noteChange(view.map.nodes[0], { summary: 'mine' }).then(() => {}));
  assert.equal(view.history.past.length, 2);
  await book(2); await book(3, 'proofing');
  assert.equal(view.history.past.length, 2, 'both the count and the phase moved on');
  await h.plugin.mutate(() => view.historyTravel.travel(false));
  await h.plugin.mutate(() => view.historyTravel.travel(false));
  let disk = await h.repo.readMap(a.mapPath);
  assert.equal(disk.nodes[2].parentId, a.nodes[0].id, 'the move is taken back');
  assert.deepEqual([disk.bookPipeline.attempts, disk.bookPipeline.phase], [3, 'proofing'], 'the book stands where it was');
  await book(4);
  await h.plugin.mutate(() => view.historyTravel.travel(true));
  disk = await h.repo.readMap(a.mapPath);
  assert.equal(disk.nodes[2].parentId, a.nodes[1].id); assert.equal(disk.bookPipeline.attempts, 4);
  assert.equal(view.map.bookPipeline.attempts, 4);
});
test('a rename undone after the book went on keeps the book\'s progress', async () => {
  const h = harness(), a = await h.map('Alpha');
  const view = await h.open(a.mapPath);
  h.app.workspace.requestSaveLayout = () => {};
  await h.plugin.mutate(() => view.mapFile.rename('Omega'));
  await h.plugin.mutate(() => h.repo.updateMap(view.path, map => { map.bookPipeline = { runId: 'r', status: 'running', attempts: 5 }; }));
  await h.plugin.mutate(() => view.historyTravel.travel(false));
  const disk = await h.repo.readMap(view.path);
  assert.equal(disk.title, 'Alpha'); assert.equal(disk.bookPipeline.attempts, 5);
});
test('steps of several notes, of a file the chat wrote and of another map stay when a book goes on; one with the book\'s own writing goes alone', () => {
  const { History, joinCardUndo } = load('map-history.ts');
  const { CrossMapLedger } = load('experiences/visual-map/cross-map-history.ts');
  const item = (name, onBookSave) => ({ name, onBookSave, undo: async () => {}, redo: async () => {} });
  const history = new History(), items = [item('one')];
  history.push(joinCardUndo(items, 'joined')); history.push(joinCardUndo([item('two'), item('chapter', 'drop')], 'mixed'));
  history.bookSaved();
  assert.deepEqual(Array.from(history.past, step => step.label), ['joined']);
  items.push(item('late chapter', 'drop')); history.bookSaved();
  assert.equal(history.past.length, 0, 'asked at the save, not when the step was made');
  const ledger = new CrossMapLedger();
  ledger.push({ id: 'x', paths: ['A'], entry: { undo() {}, redo() {}, onBookSave: 'keep' } });
  assert.equal(ledger.onBookSave('x'), 'keep'); assert.equal(ledger.onBookSave('y'), undefined);
});
test('a step that changed the book itself, and those before it, end when the book goes on; what the book wrote goes alone', () => {
  const { History } = load('map-history.ts');
  const step = (label, onBookSave) => ({ label, onBookSave, undo: async () => {}, redo: async () => {} });
  const history = new History();
  for (const item of [step('a', 'keep'), step('gave up the book'), step('b', 'keep'), step('chapter', 'drop'), step('c', 'keep')]) history.push(item);
  history.bookSaved();
  assert.deepEqual(Array.from(history.past, item => item.label), ['b', 'c']);
  const mark = history.mark(); history.push(step('d', 'keep')); history.push(step('e', 'keep')); history.collapseSince(mark, 'd+e');
  history.bookSaved();
  assert.deepEqual(Array.from(history.past, item => item.label), ['b', 'c', 'd+e']);
});

test('notes changed outside VAM: those notes are read, and the map is painted only when one shows something else', async () => {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two', 'Three']), view = await h.open(a.mapPath);
  let paints = 0; view.render = () => { paints++; };
  const settle = async () => { await new Promise(done => setTimeout(done, 450)); await view.mapQueue.queue; await settleQueue(h.plugin); };
  h.reads.clear();
  h.editOutside(a.nodes[0].path, 'outside one');
  h.editOutside(a.nodes[2].path, 'outside three');
  await settle();
  assert.deepEqual(a.nodes.map(node => h.reads.get(node.path) ?? 0), [1, 0, 1]);
  assert.deepEqual([0, 2].map(i => noteOf(view, a.nodes[i]).summary), ['outside one', 'outside three']);
  assert.equal(paints, 1);
  h.emit('modify', h.files.get(a.nodes[1].path));
  await settle();
  assert.equal(paints, 1, 'the same text: nothing to paint');
  // a note that is gone shows as missing
  h.files.delete(a.nodes[1].path); h.contents.delete(a.nodes[1].path);
  view.mapSync.deleted({ path: a.nodes[1].path });
  await settle();
  assert.equal(noteOf(view, a.nodes[1]), undefined);
  assert.equal(paints, 2);
});

test('an outside change to B while a write of A is paused is read back when the write ends', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta');
  const va = await h.open(a.mapPath), vb = await h.open(b.mapPath);
  const paused = gate(), reached = gate();
  const write = h.plugin.mutate(async () => {
    await h.repo.updateNote(a.nodes[0].path, { summary: 'A write' });
    reached.open();
    await paused.promise;
  });
  await reached.promise;
  h.editOutside(b.nodes[1].path, 'outside B');
  paused.open();
  await write;
  assert.equal(noteOf(va, a.nodes[0]).summary, 'A write');
  assert.equal(noteOf(vb, b.nodes[1]).summary, 'outside B');
});

test('chat batch: writes while held are read back once at release, other maps not at all', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta'), c = await h.map('Gamma');
  const va = await h.open(a.mapPath);
  await h.open(b.mapPath);
  await h.open(c.mapPath);
  va.chatTurns.batch.hold();
  h.reads.clear();
  for (const [i, node] of a.nodes.entries()) await h.plugin.mutate(() => h.repo.updateNote(node.path, { summary: `batch ${i}` }));
  assert.equal([...h.reads.values()].reduce((x, y) => x + y, 0), 0, 'nothing is read while held');
  await va.chatTurns.batch.release();
  assert.deepEqual(a.nodes.map(node => noteOf(va, node).summary), ['batch 0', 'batch 1']);
  assert.equal(h.reads.get(a.mapPath), 1);
  assert.equal(h.readsUnder(b.folder) + h.readsUnder(c.folder), 0);
});

test('chat batch: with two overlapping holds the map is read back when the last one ends', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta');
  const va = await h.open(a.mapPath), vb = await h.open(b.mapPath);
  va.chatTurns.batch.hold();
  vb.chatTurns.batch.hold();
  h.reads.clear();
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'overlap' }));
  await va.chatTurns.batch.release();
  assert.notEqual(noteOf(va, a.nodes[0]).summary, 'overlap', 'still held by the second batch');
  assert.equal(h.reads.get(a.nodes[0].path) ?? 0, 0);
  await vb.chatTurns.batch.release();
  assert.equal(noteOf(va, a.nodes[0]).summary, 'overlap');
  assert.equal(h.readsUnder(b.folder), 0);
});

test('chat batch: a write already queued before the release reads back what the batch collected', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta');
  const va = await h.open(a.mapPath);
  await h.open(b.mapPath);
  va.chatTurns.batch.hold();
  h.reads.clear();
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'held write' }));
  const paused = gate();
  const other = h.plugin.mutate(async () => {
    await paused.promise;
    await h.repo.updateNote(a.nodes[1].path, { summary: 'queued write' });
  });
  const release = va.chatTurns.batch.release();
  paused.open();
  await Promise.all([other, release]);
  assert.equal(noteOf(va, a.nodes[0]).summary, 'held write');
  assert.equal(noteOf(va, a.nodes[1]).summary, 'queued write');
  assert.equal(h.readsUnder(b.folder), 0);
  assert.ok(va.mapDiskSync.unsynced.isEmpty());
});

test('chat batch: a file changed while the release reads back is read by one more write', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta');
  const va = await h.open(a.mapPath), vb = await h.open(b.mapPath);
  va.chatTurns.batch.hold();
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'held write' }));
  let fired = false;
  h.setHook(file => {
    if (fired || file.path !== a.nodes[0].path) return null;
    fired = true;
    h.editOutside(b.nodes[0].path, 'during release');
    return null;
  });
  h.reads.clear();
  await va.chatTurns.batch.release();
  await settleQueue(h.plugin);
  assert.ok(fired);
  assert.equal(noteOf(va, a.nodes[0]).summary, 'held write');
  assert.equal(noteOf(vb, b.nodes[0]).summary, 'during release');
  assert.equal(h.reads.get(b.mapPath), 1, 'B is read once, by the follow-up');
});

test('a read that fails stays collected and the next write reads it again', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const va = await h.open(a.mapPath);
  let fail = true;
  h.setHook(file => (fail && file.path === a.nodes[0].path ? Promise.reject(new Error('busy')) : null));
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'retry me' }));
  assert.ok(va.mapDiskSync.unsynced.snapshot().paths.has(a.nodes[0].path));
  fail = false;
  await h.plugin.mutate(async () => {});
  assert.equal(noteOf(va, a.nodes[0]).summary, 'retry me');
  assert.ok(va.mapDiskSync.unsynced.isEmpty());
});

test('a note changed v1 → v2 while it is read back stays collected and v2 is read after', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const va = await h.open(a.mapPath);
  const path = a.nodes[0].path;
  let fired = false;
  h.setHook(file => {
    if (fired || file.path !== path) return null;
    fired = true;
    const v1 = h.contents.get(path);
    h.editOutside(path, 'v2');
    return Promise.resolve(v1);
  });
  await h.plugin.mutate(() => h.repo.updateNote(path, { summary: 'v1' }));
  assert.equal(noteOf(va, a.nodes[0]).summary, 'v1');
  assert.ok(va.mapDiskSync.unsynced.snapshot().paths.has(path), 'v2 arrived after the snapshot');
  await settleQueue(h.plugin);
  assert.equal(noteOf(va, a.nodes[0]).summary, 'v2');
  assert.ok(va.mapDiskSync.unsynced.isEmpty());
});

test('past 500 collected files the view reads its whole map; a change during that read gets one follow-up', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const va = await h.open(a.mapPath);
  await h.plugin.mutate(async () => {
    for (let i = 0; i <= scope.UNSYNCED_LIMIT; i++) h.emit('modify', new obsidian.TFile(`Elsewhere/n${i}.md`));
  }, { sync: false });
  assert.notEqual(va.mapDiskSync.unsynced.snapshot().full, null, 'folded into a full mark');
  let fired = false;
  h.setHook(file => {
    if (fired || file.path !== a.nodes[1].path) return null;
    fired = true;
    h.editOutside(a.nodes[1].path, 'newer');
    return null;
  });
  h.reads.clear();
  await h.plugin.mutate(async () => {});
  assert.notEqual(va.mapDiskSync.unsynced.snapshot().full, null, 'the change during the read keeps a newer full mark');
  await settleQueue(h.plugin);
  assert.equal(noteOf(va, a.nodes[1]).summary, 'newer');
  assert.ok(va.mapDiskSync.unsynced.isEmpty());
  assert.equal(h.reads.get(a.mapPath), 2, 'one read-back and one follow-up');
});

test('a note deleted during a write still shows as missing on the map', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const va = await h.open(a.mapPath);
  const gone = a.nodes[1];
  await h.plugin.mutate(async () => {
    const file = h.files.get(gone.path);
    h.files.delete(gone.path);
    h.contents.delete(gone.path);
    h.emit('delete', file);
  });
  assert.ok(va.map.nodes.some(node => node.id === gone.id), 'the card stays on the map');
  assert.equal(va.notes.has(gone.id), false, 'its note is missing');
  assert.ok(va.mapDiskSync.unsynced.isEmpty(), 'a missing file is not a failed read');
});

test('changing the current model makes the next write read every open map back', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta');
  const va = await h.open(a.mapPath), vb = await h.open(b.mapPath);
  h.plugin.saveData = async () => {};
  await h.plugin.setCurrentModel('next-model');
  await h.plugin.mutate(async () => {});
  assert.equal(noteOf(va, a.nodes[0]).model, 'next-model');
  assert.equal(noteOf(vb, b.nodes[0]).model, 'next-model');
});

test('changing the current reasoning level makes the next write read every open map back', async () => {
  const h = harness();
  const a = await h.map('Alpha'), b = await h.map('Beta');
  const va = await h.open(a.mapPath), vb = await h.open(b.mapPath);
  h.plugin.saveData = async () => {};
  assert.notEqual(noteOf(va, a.nodes[0]).reasoning, 'high');
  await h.plugin.setCurrentReasoning('high');
  await h.plugin.mutate(async () => {});
  assert.equal(noteOf(va, a.nodes[0]).reasoning, 'high');
  assert.equal(noteOf(vb, b.nodes[0]).reasoning, 'high');
});

test('a model change while a read-back runs is not consumed by it: one follow-up reads the new model', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const va = await h.open(a.mapPath);
  h.plugin.saveData = async () => {};
  await h.plugin.setCurrentModel('first-model');
  let changed = false;
  h.setHook(file => {
    if (changed || file.path !== a.nodes[1].path) return null;
    changed = true;
    const text = h.contents.get(file.path);
    // The model changes once the first note of this read-back is already parsed with the old one.
    return new Promise(resolve => setTimeout(() => { void h.plugin.setCurrentModel('second-model'); resolve(text); }, 0));
  });
  await h.plugin.mutate(async () => {});
  await settleQueue(h.plugin);
  assert.ok(changed);
  assert.equal(noteOf(va, a.nodes[0]).model, 'second-model');
  assert.ok(va.mapDiskSync.unsynced.isEmpty());
});

test('a closed view drops what it collected', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const va = await h.open(a.mapPath);
  va.chatTurns.batch.hold();
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'x' }));
  assert.equal(va.mapDiskSync.unsynced.isEmpty(), false);
  await va.onClose();
  assert.ok(va.mapDiskSync.unsynced.isEmpty());
});

// The pure bookkeeping.
test('sync scope: settle forgets only what the snapshot covered, keeps newer numbers and failed reads', () => {
  const u = new scope.UnsyncedPaths();
  u.add('a', 1); u.add('b', 2);
  const snap = u.snapshot();
  u.add('a', 3);
  u.settle(snap, ['c'], 2);
  assert.equal(JSON.stringify([...u.snapshot().paths]), JSON.stringify([['a', 3], ['c', 2]]));
  // a failed path that already has a newer number keeps it
  const s2 = u.snapshot();
  u.add('c', 4);
  u.settle(s2, ['c'], 4);
  assert.equal(JSON.stringify([...u.snapshot().paths]), JSON.stringify([['c', 4]]));
});

test('sync scope: the full mark is consumed only for the generation it was taken at', () => {
  const u = new scope.UnsyncedPaths();
  for (let i = 0; i <= scope.UNSYNCED_LIMIT; i++) u.add(`p${i}`, i + 1);
  const snap = u.snapshot();
  assert.equal(snap.full, scope.UNSYNCED_LIMIT + 1);
  assert.equal(snap.paths.size, 0);
  u.add('later', 900);
  u.settle(snap, [], 901);
  assert.equal(u.snapshot().full, 900);
  u.settle(u.snapshot(), ['broken'], 902);
  assert.equal(u.snapshot().full, null);
  assert.equal(JSON.stringify([...u.snapshot().paths]), JSON.stringify([['broken', 902]]));
});

test('sync scope: a read-back is needed only for the map file, its notes or a full mark', () => {
  const snap = paths => ({ paths: new Map(paths.map((p, i) => [p, i])), full: null });
  assert.equal(scope.needsReadBack(snap([]), 'M/Map.md', ['M/a.md']), false);
  assert.equal(scope.needsReadBack(snap(['N/x.md']), 'M/Map.md', ['M/a.md']), false);
  assert.equal(scope.needsReadBack(snap(['M/Map.md']), 'M/Map.md', []), true);
  assert.equal(scope.needsReadBack(snap(['M/a.md']), 'M/Map.md', ['M/a.md']), true);
  assert.equal(scope.needsReadBack({ paths: new Map(), full: 3 }, 'M/Map.md', []), true);
});


test('hydrate discards metadata from a superseded map session', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const b = await h.map('Beta');
  const va = await h.open(a.mapPath);
  const vb = await h.open(b.mapPath);
  const repo = va.plugin.repo;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const paths = [];
  // P1.10a: the goal read that used to block here is gone; the sources read of the old session is the await that is overtaken.
  repo.readMapSources = async path => { paths.push(path); return pending; };
  const loaded = [];
  va.mapSourcesControl.loadForMap = sources => loaded.push(sources);
  const readNote = repo.readNote.bind(repo), notesRead = [];
  repo.readNote = async (...args) => { notesRead.push(args[0]); return readNote(...args); };
  const loading = va.mapWrite.hydrate();
  va.path = b.mapPath;
  va.map = vb.map;
  va.mapQueue.mapOpenEpoch++;
  va.notes = vb.notes;
  release([{ kind: 'note', path: 'Old/source.md' }]);
  await loading;
  assert.deepEqual(paths, [a.mapPath], 'the old session started its sources read');
  assert.deepEqual(loaded, [], 'the stale sources are not loaded into the new session');
  assert.deepEqual(notesRead, [], 'no note of the old map is read after the session moved on');
  assert.equal(va.notes, vb.notes);
});

test('synchronize cannot install disk metadata into a superseding map session', async () => {
  const h = harness();
  const a = await h.map('Alpha');
  const b = await h.map('Beta');
  const va = await h.open(a.mapPath);
  const vb = await h.open(b.mapPath);
  const repo = va.plugin.repo;
  const oldMeta = await repo.readMapMeta(a.mapPath);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  repo.readMapMeta = () => pending;
  const loading = va.mapDiskSync.synchronize();
  va.path = b.mapPath;
  va.map = vb.map;
  va.notes = vb.notes;
  va.mapQueue.mapOpenEpoch++;
  release(oldMeta);
  await loading;
  assert.equal(va.map, vb.map);
  assert.equal(va.notes, vb.notes);
});

test('unload refuses work still queued behind an in-flight mutation and skips its read-back', async () => {
  const h = harness();
  const paused = gate(), reached = gate();
  const first = h.plugin.mutate(async () => { reached.open(); await paused.promise; });
  await reached.promise;
  let ran = false, readBack = 0;
  h.plugin.readBackViews = async () => { readBack++; };
  const queued = h.plugin.mutate(async () => { ran = true; });
  const rejected = assert.rejects(queued, /reloaded|unloaded/i);
  h.plugin.unloaded = true;
  paused.open();
  await first;
  await rejected;
  await h.plugin.queue;
  assert.equal(ran, false);
  assert.equal(readBack, 0);
  assert.equal(h.plugin.writing, 0);
});

test('a write that fails half way: what it did write is shown without waiting for the next write', async () => {
  const h = harness();
  const a = await h.map('Alpha'), view = await h.open(a.mapPath);
  let runs = 0;
  const mutate = h.plugin.mutate.bind(h.plugin);
  h.plugin.mutate = (...args) => { runs++; return mutate(...args); };
  await assert.rejects(h.plugin.mutate(async () => {
    await h.repo.updateNote(a.nodes[0].path, { summary: 'written before the failure' });
    throw new Error('second step failed');
  }), /second step failed/);
  await settleQueue(h.plugin);
  assert.equal(noteOf(view, a.nodes[0]).summary, 'written before the failure');
  assert.equal(runs, 2, 'one read-back, no loop');
});

const restoreFile = (h, path, file, text) => { h.files.set(path, file); h.contents.set(path, text); };
test('a missing note that comes back outside VAM is painted by the next write of another card', async () => {
  const h = harness(); const a = await h.map('Alpha', ['One','Two','Three']);
  const p = a.nodes[1].path, f = h.files.get(p), txt = h.contents.get(p);
  h.files.delete(p); h.contents.delete(p);
  const v = await h.open(a.mapPath);
  assert.equal(noteOf(v, a.nodes[1]), undefined);
  restoreFile(h, p, f, txt); h.emit('create', f);           // not writing: nothing collected
  let renders = 0; v.render = () => { renders++; };
  await h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, {}));
  assert.ok(renders > 0);
});
test('a note whose read failed is painted by the next write of another card', async () => {
  const h = harness(); const a = await h.map('Alpha', ['One','Two','Three']);
  const v = await h.open(a.mapPath);
  h.setHook(file => file.path === a.nodes[1].path ? Promise.reject(new Error('EBUSY')) : null);
  await v.mapWrite.hydrate(); h.setHook(null);
  assert.equal(noteOf(v, a.nodes[1]), undefined);
  const shown = []; v.render = () => { shown.push(v.notes.size); };
  await h.plugin.mutate(async () => { h.emit('modify', h.files.get(a.nodes[0].path)); });
  assert.deepEqual(shown, [3]);
});
test('a map that cannot be read back after a good write is reported once', async () => {
  const h = harness(); const a = await h.map('Alpha'); const v = await h.open(a.mapPath);
  let errs = 0; h.plugin.logs = { appendLog: (l) => { if (l === 'error') errs++; } };
  const ce = console.error; console.error = () => {};
  h.repo.readMapMeta = async () => { throw new Error('broken map'); };
  await assert.rejects(h.plugin.mutate(() => h.repo.updateNote(a.nodes[0].path, { summary: 'x' })));
  await settleQueue(h.plugin); await settleQueue(h.plugin); console.error = ce;
  assert.equal(errs, 1);
});
test('Map.md replaced outside VAM by deleting and creating it: a parked note keeps its references', async () => {
  const h = harness(); const a = await h.map('Alpha');
  const doc = await h.repo.readMap(a.mapPath);
  const parkedFrom = await h.repo.createNote('Parked', 'm', doc, a.mapPath, 'workspace');
  const parked = await h.repo.moveUnique(parkedFrom.path, `${a.folder}/Unassigned`);
  await h.repo.setLifecycle(parked, doc.id, '', 'unassigned');
  await h.repo.rebuildDerivedData('all');
  const before = h.contents.get(parked); assert.match(before, /Alpha\/Map/);
  delete h.plugin.scheduleExternalReconciliation;
  const f = h.files.get(a.mapPath), txt = h.contents.get(a.mapPath);
  h.files.delete(a.mapPath); h.contents.delete(a.mapPath); h.emit('delete', f);
  await new Promise(r => setTimeout(r, 30));
  restoreFile(h, a.mapPath, f, txt); h.emit('create', f);
  await new Promise(r => setTimeout(r, 700)); await settleQueue(h.plugin);
  assert.equal(h.contents.get(parked), before);
});
function lagging(h) { // the cache answers with the text as it was when frozen, per file object
  const real = h.app.metadataCache.getFileCache.bind(h.app.metadataCache), kept = new Map();
  for (const f of h.files.values()) if (f.path.endsWith('.md')) kept.set(f, real(f));
  h.app.metadataCache.getFileCache = f => kept.get(f) ?? null;
}
