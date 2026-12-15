// KF-T10 (analysis tree v2): a generated analysis map is a set of plain topic cards (no AI card mark, no saved prompt).
// The map is made by the real commit path (core/analysis-commit.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { core, fixture, obsidian, load } = S;
const commit = load('core/analysis-commit.ts', { obsidian });
const { KfOperationStore } = load('core/kf-operation-store.ts');
const draftApi = load('core/analysis-draft.ts');
const scope = load('core/analysis-scope.ts');

function memoryAdapter() {
  const files = new Map();
  return { files, exists: async p => files.has(p), read: async p => files.get(p), write: async (p, d) => { files.set(p, d); }, rename: async (a, b) => { files.set(b, files.get(a)); files.delete(a); }, remove: async p => { files.delete(p); } };
}

// root -> parent -> (leaf one, leaf two) ; root -> side. Titles only.
const NODES = [
  { draftId: 'r', parentDraftId: null, title: 'Root question' },
  { draftId: 'p', parentDraftId: 'r', title: 'Parent' },
  { draftId: 'l1', parentDraftId: 'p', title: 'Leaf one' },
  { draftId: 'l2', parentDraftId: 'p', title: 'Leaf two' },
  { draftId: 's', parentDraftId: 'r', title: 'Side leaf' }
];

/** A vault with a source map and one committed generated map. */
async function harness() {
  const { repo, contents } = fixture('en');
  const sourcePath = await repo.createMap('Source');
  const sourceDoc = await repo.readMap(sourcePath);
  const alpha = await repo.createNote('Alpha', 'm', sourceDoc, sourcePath, 'workspace');
  contents.set(sourcePath, core.serializeMap({ ...sourceDoc, nodes: [alpha] }));
  const sourceMap = await repo.readMap(sourcePath);
  const reader = { readNote: async p => repo.readNote(p) };
  const snapshot = await scope.buildScopeSnapshot(reader, sourceMap, alpha.id, { maxNodes: 50, maxChars: 10_000 });
  const raw = draftApi.createDraft({ proposedMapTitle: 'Analysis', analysisGoal: 'goal', nodes: NODES, readSet: snapshot.entries.map(entry => ({ nodeId: entry.nodeId, path: entry.path, revision: entry.revision })) });
  const approved = draftApi.approve(raw, raw.revision);
  assert.equal(approved.ok, true);
  const store = new KfOperationStore(memoryAdapter(), 'plugin/kf-operations.json');
  await store.load();
  const ports = { repo, store, recheck: () => scope.recheckReadSet(reader, sourceMap, snapshot), isCancelled: () => false };
  const result = await commit.commitAnalysisTree({ opId: 'op-1', draft: raw, approval: approved.approval, model: 'm', modelSource: 'workspace' }, ports);
  const MAP = result.mapPath;
  const mapDoc = await repo.readMap(MAP);
  const byKey = new Map(await Promise.all(mapDoc.nodes.map(async n => [(await repo.readNote(n.path, mapDoc)).title, n])));
  return { sourceNotePath: alpha.path, repo, MAP, mapDoc, node: key => byKey.get(key), raw: key => contents.get(byKey.get(key).path) };
}

test('creating the map makes plain topics: no AI Card mark, no saved prompt, the scope notes as map sources', async () => {
  const h = await harness();
  for (const n of NODES) {
    const note = await h.repo.readNote(h.node(n.title).path, h.mapDoc);
    assert.ok(!note.aiCard, n.title);
    assert.equal(note.prompt, '', n.title);
    assert.doesNotMatch(h.raw(n.title), /ai-card|living-node/, n.title);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(await h.repo.readMapSources(h.MAP))), [{ kind: 'file', path: h.sourceNotePath }]);
});
