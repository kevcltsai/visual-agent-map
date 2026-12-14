// KF-T10 (rewritten 2026-12-01, analysis tree v2): a generated analysis map is a set of plain topic cards (no AI Card mark, no saved
// prompt), so the existing Run All finds nothing to run on it and does not touch it; a legacy AI-card map keeps running as before (KF24).
// The old contract (the generated map is an AI-card tree that Run All executes, KF11/KF14/KF21/KF22) ended by owner decision; Run All
// itself is still tested by its own suites. The map is made by the real commit path (core/analysis-commit.ts); only the provider transport is a fake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, until, load } = S;
const { element } = dom;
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

/** A vault with a source map, one committed generated map, and the real view over that map. Nothing has run yet. */
async function harness({ nodes = NODES, vault = fixture('en') } = {}) {
  const { repo, app, contents, files } = vault;
  const sourcePath = await repo.createMap('Source');
  const sourceDoc = await repo.readMap(sourcePath);
  const alpha = await repo.createNote('Alpha', 'm', sourceDoc, sourcePath, 'workspace');
  contents.set(sourcePath, core.serializeMap({ ...sourceDoc, nodes: [alpha] }));
  const sourceMap = await repo.readMap(sourcePath);
  const reader = { readNote: async p => repo.readNote(p) };
  const snapshot = await scope.buildScopeSnapshot(reader, sourceMap, alpha.id, { maxNodes: 50, maxChars: 10_000 });
  const raw = draftApi.createDraft({ proposedMapTitle: 'Analysis', analysisGoal: 'goal', nodes, readSet: snapshot.entries.map(entry => ({ nodeId: entry.nodeId, path: entry.path, revision: entry.revision })) });
  const approved = draftApi.approve(raw, raw.revision);
  assert.equal(approved.ok, true);
  const store = new KfOperationStore(memoryAdapter(), 'plugin/kf-operations.json');
  await store.load();
  const ports = { repo, store, recheck: () => scope.recheckReadSet(reader, sourceMap, snapshot), isCancelled: () => false };
  const result = await commit.commitAnalysisTree({ opId: 'op-1', draft: raw, approval: approved.approval, model: 'm', modelSource: 'workspace' }, ports);
  const MAP = result.mapPath;
  const mapDoc = await repo.readMap(MAP);
  const byKey = new Map(await Promise.all(mapDoc.nodes.map(async n => [(await repo.readNote(n.path, mapDoc)).title, n])));
  const view = await makeView({ repo, app, contents, mapDoc, MAP });
  return { sourceNotePath: alpha.path, repo, app, contents, files, MAP, mapDoc, byKey, sourcePath, sourceBefore: new Map([...contents].filter(([p]) => p.startsWith(sourcePath.replace('/Map.md', '/')))), store, ...view, node: key => byKey.get(key), raw: key => contents.get(byKey.get(key).path) };
}

/** The same real-view wiring the existing Run All tests use (steps-prompt-run.cjs), over any committed map. */
async function makeView({ repo, app, contents, mapDoc, MAP }) {
  const calls = [], usage = [];
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, livingEditorDrafts: {}, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low' }, saveSettings: async () => {}, running: new Set(), logs: { appendLog() {} },
    pendingSuggestions: new Map(), pendingResearchOptions: new Map(), rebuildDerivedData: async () => {}, expansionBatches: new Map(),
    recordFailure: (_l, e) => String(e?.message ?? e), views: () => [], mutate: async work => work(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    openDetails: async () => {}, invalidateLivingTrial() {}, restoreLivingOfficial: async () => {}, showLivingTrial: async () => {},
    confirmAiUsage: async (model, run) => { usage.push(model); await run(); return true; },
    askModel: async () => ({ summary: 's', detail: 'd', visualReferences: [], suggestions: [] })
  });
  repo.settings = host.settings;
  const notices = [];
  const { VisualAgentMapView } = S.load('tests/support-view-identity-entry.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice(notices), Modal: dom.makeModal() } }, { createFragment: dom.createFragment, CSS: { escape: v => v }, createSvg: dom.createSvg, createEl: (tag, value) => element(tag, value), createSpan: value => element('span', typeof value === 'string' ? { cls: value } : value), requestAnimationFrame: () => 1, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {} });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.chatHighlight.armHighlightFade = () => {};
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: element('div'), render() {}, ancestorContext: async () => '', focusNode() {}, openDetails() {} }); Object.assign(view.mapWrite ??= {}, { hydrate });
  Object.assign(view.mapCanvas ??= {}, { stageEl: element('div') });
  view.noteRecord.queueCharts = () => {};
  view.mapCanvas.viewportEl = element('div');
  view.mapCanvas.viewportEl.getBoundingClientRect = () => ({ left: 10, top: 5, right: 810, bottom: 605, width: 800, height: 600 });
  view.mapCanvas.viewportEl.clientWidth = 800; view.mapCanvas.viewportEl.clientHeight = 600;
  await hydrate();
  const plan = { fail: new Set(), reply: new Map() };
  view.cardContext.readMapSourceGroups = async () => [];
  host.aiCalls = { run: async (prepared, options, finish) => {
    const input = prepared.input;
    const key = JSON.parse(input.context).documents[0].title;
    calls.push({ key, input, options, context: JSON.parse(input.context) });
    if (options.signal.aborted) throw new Error('stopped');
    if (plan.fail.has(key)) throw new Error('provider failed: ' + key);
    if (plan.reply.has(key)) return finish(plan.reply.get(key)(input), { signal: options.signal, parsed() {} });
    const text = 'Result: ' + key;
    const operations = input.base.output.text === text ? [] : [{ kind: 'output', text, evidence: [] }];
    return finish(JSON.stringify({ baseRevision: input.base.revision, requiresWeb: false, operations }), { signal: options.signal, parsed() {} });
  } };
  const { inspectLivingValidity } = S.load('experiences/visual-map/living-node-runtime.ts', { obsidian });
  view.mapWrite.hydrate = async () => {
    await hydrate();
    view.livingRun.livingValidity = await inspectLivingValidity({ app, repo, calls: host.aiCalls, mapPath: MAP, viewSession: 'test-validity', signal: new AbortController().signal, current: () => true, language: () => 'English', mapSources: async () => [], onDependencies: graph => { view.livingRun.livingGraph = graph; } });
  };
  const done = () => until(() => view.livingRun.promptBatch?.outcome);
  const runAll = async () => { view.livingRun.promptBatch = undefined; view.livingRun.startPromptRun(); await done(); return view.livingRun.promptBatch.outcome; };
  return { view, host, calls, usage, plan, runAll, notices };
}

test('creating the map starts no run and makes plain topics: no AI Card mark, no saved prompt, the scope notes as map sources', async () => {
  const h = await harness();
  assert.equal(h.calls.length, 0);
  assert.equal(h.usage.length, 0);
  for (const n of NODES) {
    const note = await h.repo.readNote(h.node(n.title).path, h.mapDoc);
    assert.ok(!note.aiCard, n.title);
    assert.equal(note.prompt, '', n.title);
    assert.doesNotMatch(h.raw(n.title), /ai-card|living-node/, n.title);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(await h.repo.readMapSources(h.MAP))), [{ kind: 'file', path: h.sourceNotePath }]);
});

test('Run All on a generated map has no AI card to run: no provider call, no note written, and the notes stay byte-identical', async () => {
  const h = await harness();
  const before = new Map(NODES.map(n => [n.title, h.raw(n.title)]));
  h.view.livingRun.startPromptRun();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.calls.length, 0);
  assert.equal(h.usage.length, 0);
  for (const n of NODES) assert.equal(h.raw(n.title), before.get(n.title), n.title);
});

test('KF24: a generated plain-topic map leaves a legacy mixed map untouched, and the legacy map still runs as before', async () => {
  const { repo, app, contents } = fixture('en');
  const LEGACY = 'Agent Workspace/Topics/legacy/Map.md';
  const mapDoc = { id: 'legacy', title: 'legacy', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/legacy');
  await app.vault.create(LEGACY, core.serializeMap(mapDoc));
  const byKey = new Map();
  for (const [key, parent, ai] of [['L-root', null, true], ['L-plain', 'L-root', false], ['L-leaf', 'L-plain', true], ['L-side', 'L-root', true]]) {
    const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, LEGACY, 'workspace');
    if (parent) created.parentId = byKey.get(parent).id;
    Object.assign(created, { x: byKey.size * 400, y: 0 });
    mapDoc.nodes.push(created); byKey.set(key, created);
    await repo.updateNote(created.path, { prompt: `Prompt ${key}` });
    if (ai) await repo.writeAiCard(created.path, true);
  }
  await repo.saveMap(LEGACY, mapDoc);
  const legacyBytes = () => new Map([...contents].filter(([p]) => p.startsWith('Agent Workspace/Topics/legacy/')));
  const before = legacyBytes();
  const view = await makeView({ repo, app, contents, mapDoc, MAP: LEGACY });
  // A generated map made and run in the same vault does not touch the legacy files.
  const h = await harness({ vault: { repo, app, contents } });
  h.view.livingRun.startPromptRun();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.calls.length, 0, 'a generated map has no AI card, so nothing runs');
  assert.deepEqual([...legacyBytes()], [...before], 'creating and running a generated map changed nothing of the legacy map');
  assert.equal(view.calls.length, 0);
  const outcome = await view.runAll();
  const keys = view.calls.map(c => c.key);
  assert.equal(keys.includes('L-plain'), false, 'an ordinary Prompt card is still a read-only boundary');
  assert.equal(contents.get(byKey.get('L-plain').path), before.get(byKey.get('L-plain').path), 'the ordinary card is byte-identical');
  assert.ok(keys.includes('L-side') && keys.includes('L-leaf') && keys.indexOf('L-side') < keys.indexOf('L-root'));
  assert.equal(outcome.stopped, false);
});
