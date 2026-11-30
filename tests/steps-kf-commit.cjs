// KF-T8: the Knowledge Flow commit (KF03, KF04, KF17, KF18, KF19, KF20): receipt first, notes first, Map.md last, no loss on failure.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, core, obsidian } = require('./support.cjs');
const { failNth, pathMatches, faultingStoreAdapter } = require('./support-faults.cjs');
const commit = load('core/analysis-commit.ts', { obsidian });
const { KfOperationStore } = load('core/kf-operation-store.ts');
const draftApi = load('core/analysis-draft.ts');
const scope = load('core/analysis-scope.ts');
const { configureAnalysisCard } = load('experiences/visual-map/analysis-commit-port.ts', { obsidian });

const STORE = 'plugin/kf-operations.json';
function memoryAdapter() {
  const files = new Map();
  return { files, exists: async p => files.has(p), read: async p => files.get(p), write: async (p, d) => { files.set(p, d); }, rename: async (a, b) => { files.set(b, files.get(a)); files.delete(a); }, remove: async p => { files.delete(p); } };
}

async function harness({ adapter = memoryAdapter() } = {}) {
  const { repo, app, contents, files } = fixture('en');
  const sourcePath = await repo.createMap('Source');
  const source = { id: 'src-map', title: 'Source', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const sourceDoc = await repo.readMap(sourcePath);
  const srcNodes = [];
  for (const title of ['Alpha', 'Beta']) {
    const node = await repo.createNote(title, 'm', sourceDoc, sourcePath, 'workspace');
    srcNodes.push({ ...node, parentId: srcNodes.length ? srcNodes[0].id : null });
  }
  await app.vault.modify?.(files.get(sourcePath), '');
  contents.set(sourcePath, core.serializeMap({ ...sourceDoc, nodes: srcNodes }));
  const sourceMap = await repo.readMap(sourcePath);
  const reader = { readNote: async p => repo.readNote(p) };
  const snapshot = await scope.buildScopeSnapshot(reader, sourceMap, srcNodes[0].id, { maxNodes: 50, maxChars: 10_000 });
  const raw = draftApi.createDraft({
    proposedMapTitle: 'Analysis', analysisGoal: 'goal',
    nodes: [
      { draftId: 'r', parentDraftId: null, title: 'Root question', savedPrompt: 'Answer the root question.' },
      { draftId: 'a', parentDraftId: 'r', title: 'First branch', savedPrompt: 'Analyse the first branch.' },
      { draftId: 'b', parentDraftId: 'r', title: 'Second branch', savedPrompt: 'Analyse the second branch.' }
    ]
  });
  const approved = draftApi.approve(raw, raw.revision);
  assert.equal(approved.ok, true);
  const store = new KfOperationStore(adapter, STORE);
  await store.load();
  const state = { cancelled: false };
  const ports = {
    repo, store,
    recheck: () => scope.recheckReadSet(reader, sourceMap, snapshot),
    isCancelled: () => state.cancelled,
    configureCard: configureAnalysisCard(app, repo)
  };
  const request = (opId = 'op-1') => ({ opId, draft: raw, approval: approved.approval, model: 'm', modelSource: 'workspace' });
  const sourceFiles = () => new Map([...contents].filter(([p]) => p.startsWith(sourcePath.replace('/Map.md', '/'))));
  return { repo, app, contents, files, store, adapter, ports, request, state, sourcePath, sourceBefore: new Map(sourceFiles()), sourceFiles, sourceMap, srcNodes, raw, approved };
}
const mapsIn = h => [...h.contents.keys()].filter(p => p.endsWith('/Map.md') && p !== h.sourcePath);
const newFolder = h => mapsIn(h)[0]?.replace('/Map.md', '');
const allNotes = h => [...h.contents.keys()].filter(p => /\/Notes\/.*\.md$/.test(p) && !h.sourceBefore.has(p));

test('KF03/KF04: commit makes a new map with new ids, source byte-identical, no reference to the source', async () => {
  const h = await harness();
  const result = await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(result.replayed, false);
  const map = await h.repo.readMap(result.mapPath);
  assert.equal(map.nodes.length, 3);
  assert.equal(result.mapId, map.id);
  const root = map.nodes.find(n => !n.parentId);
  assert.equal(JSON.stringify(map.nodes.filter(n => n.parentId).map(n => n.parentId)), JSON.stringify([root.id, root.id]));
  const sourceIds = new Set(h.srcNodes.map(n => n.id).concat(h.sourceMap.id));
  for (const n of map.nodes) {
    assert.equal(sourceIds.has(n.id), false);
    const note = await h.repo.readNote(n.path, map);
    assert.equal(note.aiCard, true);
    assert.ok(note.prompt.startsWith('Answer') || note.prompt.startsWith('Analyse'));
  }
  assert.deepEqual([...h.sourceFiles()], [...h.sourceBefore]);
  const written = [...h.contents].filter(([p]) => !h.sourceBefore.has(p) && p.endsWith('.md')).map(([, text]) => text).join('\n');
  assert.ok(!written.includes('[['));
  for (const bad of [h.sourceMap.id, ...h.srcNodes.map(n => n.id), ...h.srcNodes.map(n => n.path)]) assert.ok(!written.includes(bad), bad);
  assert.equal(h.store.get('op-1').state, 'published');
  assert.equal(h.store.get('op-1').mapPath, result.mapPath);
});

test('KF17: a stale read set blocks the commit before any write (no receipt, no folder)', async () => {
  const h = await harness();
  const before = new Set(h.contents.keys()), folders = new Set(h.files.keys());
  const text = h.contents.get(h.srcNodes[1].path);
  const changed = text.replace('## Current Summary\n\nNo conclusion yet', '## Current Summary\n\nA changed conclusion');
  assert.notEqual(changed, text);
  h.contents.set(h.srcNodes[1].path, changed);
  const edited = new Map(h.contents);
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitStaleError && e.check.changed.length === 1);
  assert.deepEqual([...h.contents.keys()], [...before]);
  assert.deepEqual([...h.contents], [...edited]);
  assert.deepEqual([...h.files.keys()], [...folders]);
  assert.equal(h.store.get('op-1'), undefined);
  assert.equal(h.adapter.files.size, 0);
});

test('KF20: cancel before the commit starts writes nothing; a stale approval is refused', async () => {
  const h = await harness();
  const before = new Set(h.files.keys());
  h.state.cancelled = true;
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitCancelledError);
  assert.deepEqual([...h.files.keys()], [...before]);
  assert.equal(h.adapter.files.size, 0);
  h.state.cancelled = false;
  const edited = draftApi.editTitle(h.raw, 'a', 'Changed').draft;
  await assert.rejects(commit.commitAnalysisTree({ ...h.request(), draft: edited }, h.ports), e => e instanceof commit.CommitRejectedError && e.reason === 'stale_approval');
  assert.deepEqual([...h.files.keys()], [...before]);
});

test('KF18: double submit (concurrent) and replay (sequential) make one map', async () => {
  const h = await harness();
  const [a, b] = await Promise.all([commit.commitAnalysisTree(h.request(), h.ports), commit.commitAnalysisTree(h.request(), h.ports)]);
  assert.equal(a.mapPath, b.mapPath);
  assert.equal(mapsIn(h).length, 1);
  assert.equal(allNotes(h).length, 3);
  const again = await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(again.replayed, true);
  assert.equal(again.mapPath, a.mapPath);
  // A fresh process: the receipt is read back from the plugin folder.
  const store = new KfOperationStore(h.adapter, STORE);
  await store.load();
  const third = await commit.commitAnalysisTree(h.request(), { ...h.ports, store });
  assert.equal(third.mapPath, a.mapPath);
  assert.equal(mapsIn(h).length, 1);
  assert.equal(allNotes(h).length, 3);
  // Another draft under the same op id is refused.
  const other = draftApi.editTitle(h.raw, 'a', 'Changed').draft;
  const approval = draftApi.approve(other, other.revision).approval;
  await assert.rejects(commit.commitAnalysisTree({ ...h.request(), draft: other, approval }, h.ports), e => e.reason === 'op_mismatch');
});

async function partialThenRetry(h, fault, check) {
  const before = new Set(h.contents.keys());
  const error = await commit.commitAnalysisTree(h.request(), h.ports).then(() => assert.fail('expected failure'), e => e);
  assert.ok(error instanceof commit.CommitPartialError, String(error));
  assert.equal(fault.fired, true);
  assert.equal(mapsIn(h).length, 0, 'no published map');
  const record = h.store.get('op-1');
  assert.equal(record.state, 'partial');
  assert.ok(error.folder === record.folder && error.opId === 'op-1');
  assert.ok(h.files.has(error.folder), 'folder stays');
  for (const p of before) assert.ok(h.contents.has(p) || h.files.has(p), `kept ${p}`);
  check?.(error);
  const kept = new Map([...h.contents].filter(([p]) => /\/Notes\//.test(p)));
  fault.restore();
  const result = await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(result.mapPath, `${record.folder}/Map.md`);
  assert.equal(mapsIn(h).length, 1);
  assert.equal(allNotes(h).length, 3, 'resume does not duplicate notes');
  for (const [p] of kept) assert.ok(h.contents.has(p), `kept ${p}`);
  assert.equal((await h.repo.readMap(result.mapPath)).nodes.length, 3);
  assert.equal(h.store.get('op-1').state, 'published');
}

test('KF19: fault while creating note 2 -> partial, folder reported, retry resumes without duplicates', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'create', { at: 2, when: pathMatches('/Notes/') });
  await partialThenRetry(h, fault, error => assert.equal(error.notePaths.length, 1));
});

test('KF19: fault while saving a card configuration -> partial, retry configures the rest', async () => {
  const h = await harness();
  const fault = failNth(h.ports, 'configureCard', { at: 2 });
  await partialThenRetry(h, fault);
});

test('KF19: fault at Map.md -> notes stay, no map, retry publishes', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'create', { at: 1, when: pathMatches('/Map.md') && (p => String(p).endsWith('/Map.md') && p !== h.sourcePath) });
  await partialThenRetry(h, fault, error => assert.equal(error.notePaths.length, 3));
});

test('KF19: fault at the started receipt -> nothing written at all; retry works', async () => {
  const adapter = memoryAdapter();
  const f = faultingStoreAdapter(adapter, { at: 1, pathPart: 'kf-operations.json', error: new Error('EIO') });
  const h = await harness({ adapter: f.adapter });
  const before = new Set(h.files.keys());
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitRejectedError && e.reason === 'receipt_unavailable');
  assert.deepEqual([...h.files.keys()], [...before]);
  const result = await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(mapsIn(h).length, 1);
  assert.ok(result.mapPath);
});

test('KF19: fault at the published receipt -> the map is published; a replay finds it by id, no second map', async () => {
  const adapter = memoryAdapter();
  const f = faultingStoreAdapter(adapter, { at: 2, pathPart: 'kf-operations.json', error: new Error('EIO') });
  const h = await harness({ adapter: f.adapter });
  const result = await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(f.fired, true);
  assert.equal(h.store.get('op-1').state, 'started');
  const again = await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(again.mapPath, result.mapPath);
  assert.equal(again.replayed, true);
  assert.equal(mapsIn(h).length, 1);
  assert.equal(allNotes(h).length, 3);
});

test('KF19: a failed folder reservation is recorded as failed and writes no note; the retry plans again', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'createFolder', { at: 1, when: p => /\/Analysis/.test(p) });
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitRejectedError && e.reason === 'reserve_failed');
  assert.equal(h.store.get('op-1').state, 'failed');
  assert.equal(allNotes(h).length, 0);
  fault.restore();
  await commit.commitAnalysisTree(h.request(), h.ports);
  assert.equal(mapsIn(h).length, 1);
  assert.equal(h.store.get('op-1').state, 'published');
});

test('a user-modified note of the earlier attempt stops the resume as partial and is never overwritten', async () => {
  const h = await harness();
  const fault = failNth(h.ports, 'configureCard', { at: 3 });
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError);
  fault.restore();
  const [path] = allNotes(h).filter(p => h.contents.get(p).includes('Answer the root question.'));
  const edited = h.contents.get(path).replace('Answer the root question.', 'My own prompt.');
  assert.notEqual(edited, h.contents.get(path));
  h.contents.set(path, edited);
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError && /changed after/.test(e.reason));
  assert.equal(h.contents.get(path), edited);
  assert.equal(mapsIn(h).length, 0);
});

test('adoptOrphanNodeNotes does not adopt the notes of an unpublished (partial) commit', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'create', { at: 3, when: pathMatches('/Notes/') });
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError);
  assert.ok(allNotes(h).length >= 2);
  const sourceMap = h.contents.get(h.sourcePath);
  assert.equal(await h.repo.adoptOrphanNodeNotes(), 0);
  assert.equal(h.contents.get(h.sourcePath), sourceMap);
  assert.equal(mapsIn(h).length, 0);
  fault.restore();
});

test('existing createMap is unchanged: a folder, Map.md with a new id, topic folders', async () => {
  const { repo, contents, files } = fixture('en');
  const path = await repo.createMap('Plain');
  const map = await repo.readMap(path);
  assert.ok(map.id && map.title === 'Plain' && map.nodes.length === 0);
  const root = path.replace('/Map.md', '');
  for (const name of ['Notes', 'Unassigned', 'Archive']) assert.ok(files.get(`${root}/${name}`));
  assert.ok(contents.has(path));
});

test('review fix (Medium): a leftover empty-looking note with added text is the user\'s: the resume stops as partial and leaves it', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'create', { at: 3, when: pathMatches('/Notes/') });
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError);
  fault.restore();
  const [path] = allNotes(h);
  const edited = `${h.contents.get(path)}\nMy own paragraph.\n`;
  h.contents.set(path, edited);
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError && /changed after/.test(e.reason));
  assert.equal(h.contents.get(path), edited);
  assert.equal(mapsIn(h).length, 0);
});

test('review fix (Medium): untouched leftover notes are still reused on resume even if the current model differs', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'create', { at: 3, when: pathMatches('/Notes/') });
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError);
  fault.restore();
  await commit.commitAnalysisTree({ ...h.request(), model: 'other-model' }, h.ports);
  assert.equal(mapsIn(h).length, 1);
  assert.equal(allNotes(h).length, 3);
});

test('review fix (Low): a resume does not write into a folder that now holds a foreign Map.md', async () => {
  const h = await harness();
  const fault = failNth(h.app.vault, 'create', { at: 3, when: pathMatches('/Notes/') });
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitPartialError);
  fault.restore();
  const folder = h.store.get('op-1').folder;
  const foreign = core.serializeMap({ version: 1, id: 'someone-else', title: 'Foreign', nodes: [], viewport: { x: 0, y: 0, zoom: 1 } });
  await h.app.vault.create(`${folder}/Map.md`, foreign);
  const notesBefore = allNotes(h).length;
  await assert.rejects(commit.commitAnalysisTree(h.request(), h.ports), e => e instanceof commit.CommitRejectedError && e.reason === 'reserve_failed');
  assert.equal(h.contents.get(`${folder}/Map.md`), foreign);
  assert.equal(allNotes(h).length, notesBefore);
});
