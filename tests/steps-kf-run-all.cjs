// KF-T10: a generated analysis map runs under the existing Run All unchanged (KF11, KF14, KF21, KF22, KF24).
// The map is made by the real commit path (core/analysis-commit.ts), then the real view runs it; only the provider transport is a fake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { assertNoWeb } = require('./support-ai-calls.cjs');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, until, load } = S;
const { element } = dom;
const commit = load('core/analysis-commit.ts', { obsidian });
const { KfOperationStore } = load('core/kf-operation-store.ts');
const draftApi = load('core/analysis-draft.ts');
const scope = load('core/analysis-scope.ts');
const { configureAnalysisCard } = load('experiences/visual-map/analysis-commit-port.ts', { obsidian });
const runtime = S.load('experiences/visual-map/living-node-runtime.ts', { obsidian });
const eq = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual === undefined ? null : actual)), expected, message);

function memoryAdapter() {
  const files = new Map();
  return { files, exists: async p => files.has(p), read: async p => files.get(p), write: async (p, d) => { files.set(p, d); }, rename: async (a, b) => { files.set(b, files.get(a)); files.delete(a); }, remove: async p => { files.delete(p); } };
}

// root -> parent -> (leaf one, leaf two) ; root -> side. Parent prompts say the default: synthesize the direct children, no new search.
const PARENT_PROMPT = 'Synthesize only the direct children. Criteria: cost then risk. Do not search the web.';
const NODES = [
  { draftId: 'r', parentDraftId: null, title: 'Root question', savedPrompt: 'Answer the root question from the branches. Do not search the web.' },
  { draftId: 'p', parentDraftId: 'r', title: 'Parent', savedPrompt: PARENT_PROMPT },
  { draftId: 'l1', parentDraftId: 'p', title: 'Leaf one', savedPrompt: 'Collect the evidence for leaf one.' },
  { draftId: 'l2', parentDraftId: 'p', title: 'Leaf two', savedPrompt: 'Collect the evidence for leaf two.' },
  { draftId: 's', parentDraftId: 'r', title: 'Side leaf', savedPrompt: 'Collect the evidence for the side leaf.' }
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
  const raw = draftApi.createDraft({ proposedMapTitle: 'Analysis', analysisGoal: 'goal', nodes });
  const approved = draftApi.approve(raw, raw.revision);
  assert.equal(approved.ok, true);
  const store = new KfOperationStore(memoryAdapter(), 'plugin/kf-operations.json');
  await store.load();
  const ports = { repo, store, recheck: () => scope.recheckReadSet(reader, sourceMap, snapshot), isCancelled: () => false, configureCard: configureAnalysisCard(app, repo) };
  const result = await commit.commitAnalysisTree({ opId: 'op-1', draft: raw, approval: approved.approval, model: 'm', modelSource: 'workspace' }, ports);
  const MAP = result.mapPath;
  const mapDoc = await repo.readMap(MAP);
  const byKey = new Map(await Promise.all(mapDoc.nodes.map(async n => [(await repo.readNote(n.path, mapDoc)).title, n])));
  const view = await makeView({ repo, app, contents, mapDoc, MAP });
  return { repo, app, contents, files, MAP, mapDoc, byKey, sourcePath, sourceBefore: new Map([...contents].filter(([p]) => p.startsWith(sourcePath.replace('/Map.md', '/')))), store, ...view, node: key => byKey.get(key), raw: key => contents.get(byKey.get(key).path), stamp: key => stampOf(contents.get(byKey.get(key).path)) };
}
const stampOf = text => ({ at: text.match(/^living-node-last-attempt: "(.*)"$/m)?.[1], result: text.match(/^living-node-outcome: "(.*)"$/m)?.[1], input: text.match(/^living-node-input-revision: "(.*)"$/m)?.[1] });
const outputOf = text => text.slice(text.indexOf('<!-- vam-living-node:begin'));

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
  view.armHighlightFade = () => {};
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: element('div'), stageEl: element('div'), render() {}, hydrate, ancestorContext: async () => '', queueCharts() {}, focusNode() {}, openDetails() {} });
  view.viewportEl = element('div');
  view.viewportEl.getBoundingClientRect = () => ({ left: 10, top: 5, right: 810, bottom: 605, width: 800, height: 600 });
  view.viewportEl.clientWidth = 800; view.viewportEl.clientHeight = 600;
  await hydrate();
  const plan = { fail: new Set(), reply: new Map() };
  view.readMapSourceGroups = async () => [];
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
  view.hydrate = async () => {
    await hydrate();
    view.livingValidity = await inspectLivingValidity({ app, repo, calls: host.aiCalls, mapPath: MAP, viewSession: 'test-validity', signal: new AbortController().signal, current: () => true, language: () => 'English', mapSources: async () => [], onDependencies: graph => { view.livingGraph = graph; } });
  };
  const done = () => until(() => view.promptBatch?.outcome);
  const runAll = async () => { view.promptBatch = undefined; view.startPromptRun(); await done(); return view.promptBatch.outcome; };
  return { view, host, calls, usage, plan, runAll, notices };
}

test('creating the map starts no run: no provider call, no result, every card is an AI card with its saved prompt', async () => {
  const h = await harness();
  assert.equal(h.calls.length, 0);
  assert.equal(h.usage.length, 0);
  for (const n of NODES) {
    const note = await h.repo.readNote(h.node(n.title).path, h.mapDoc);
    assert.equal(note.aiCard, true);
    assert.equal(note.prompt, n.savedPrompt);
    assert.equal(h.stamp(n.title).result, undefined, 'no run record yet: ' + n.title);
  }
});

test('KF21: Run All goes leaves first, parents after, and each card reads only its direct children (KF14)', async () => {
  const h = await harness();
  const outcome = await h.runAll();
  eq(outcome, { done: 5, failed: 0, blocked: 0, stopped: false, noChange: 0, cancelled: 0, skipped: 0, reused: 0 });
  const order = h.calls.map(c => c.key);
  for (const [early, late] of [['Leaf one', 'Parent'], ['Leaf two', 'Parent'], ['Parent', 'Root question'], ['Side leaf', 'Root question']]) assert.ok(order.indexOf(early) < order.indexOf(late), `${early} before ${late}: ${order}`);
  const documentsOf = key => h.calls.find(c => c.key === key).context.documents.map(d => d.title);
  const parentSees = documentsOf('Parent').filter(title => title !== 'Parent');
  assert.deepEqual(parentSees.sort(), ['Leaf one', 'Leaf two'], 'the parent reads its direct children only');
  assert.deepEqual(documentsOf('Root question').filter(title => title !== 'Root question').sort(), ['Parent', 'Side leaf'], 'the root reads Parent and Side leaf, not the grandchildren');
  assert.match(h.raw('Root question'), /Result: Root question/);
});

test('KF21: a required child failing blocks its parent and root, keeps their old success readable, and the independent branch commits', async () => {
  const h = await harness();
  await h.runAll();
  const keep = key => ({ output: outputOf(h.raw(key)), input: h.stamp(key).input });
  const parentBefore = keep('Parent'), rootBefore = keep('Root question');
  assert.match(rootBefore.output, /Result: Root question/);
  // Edit the independent leaf and break one child so that both branches have something to do.
  await h.repo.updateNote(h.node('Side leaf').path, { prompt: 'Collect the evidence for the side leaf, again.' });
  await h.repo.updateNote(h.node('Leaf one').path, { prompt: 'Collect new evidence for leaf one.' });
  await h.view.hydrate();
  h.plan.fail.add('Leaf one');
  h.calls.length = 0;
  const outcome = await h.runAll();
  assert.equal(h.stamp('Leaf one').result, 'failed');
  assert.equal(h.stamp('Parent').result, 'blocked');
  assert.equal(h.stamp('Root question').result, 'blocked');
  assert.equal(h.calls.some(c => c.key === 'Parent' || c.key === 'Root question'), false, 'a blocked card is never dispatched');
  assert.equal(h.stamp('Side leaf').result, 'ok', 'the independent branch committed');
  assert.equal(h.calls.some(c => c.key === 'Side leaf'), true);
  assert.deepEqual(keep('Parent'), parentBefore, 'the parent keeps its last success');
  assert.deepEqual(keep('Root question'), rootBefore, 'the root keeps its last success');
  assert.equal(outcome.failed, 1);
  assert.equal(outcome.blocked >= 2, true);
});

test('KF11: running again with nothing changed skips every card (reused, no provider call) and rewrites no output', async () => {
  const h = await harness();
  await h.runAll();
  const before = NODES.map(n => outputOf(h.raw(n.title)));
  h.calls.length = 0;
  const outcome = await h.runAll();
  assert.deepEqual(NODES.map(n => outputOf(h.raw(n.title))), before);
  eq(outcome, { done: 0, failed: 0, blocked: 0, stopped: false, noChange: 0, cancelled: 0, skipped: 0, reused: 5 });
  assert.equal(h.calls.length, 0, 'an unchanged card is skipped, not asked again');
});

test('KF11: a re-run card whose answer did not change reports no-change and does not rewrite its output', async () => {
  const h = await harness();
  await h.runAll();
  const before = outputOf(h.raw('Side leaf'));
  h.view.startPromptRun([h.node('Side leaf').id]);
  await until(() => h.calls.length > 0);
  await done(h);
  assert.equal(outputOf(h.raw('Side leaf')), before);
  assert.equal(h.view.promptBatch.outcome.noChange, 1);
});
const done = h => until(() => h.view.promptBatch?.outcome);

test('KF22: parents dispatch with no web (textOnly, no budget); leaves keep the existing optional web', async () => {
  const h = await harness();
  await h.runAll();
  const forKey = key => h.calls.filter(c => c.key === key).map(c => c.options.task);
  assertNoWeb([...forKey('Parent'), ...forKey('Root question')]);
  for (const key of ['Leaf one', 'Leaf two', 'Side leaf']) {
    for (const task of forKey(key)) { assert.equal(task.webSearch, true); assert.equal(task.optionalWebSearch, true); }
  }
});

test('KF22: a required current source that cannot be reached fails that leaf and blocks its parents; nothing is refreshed', async () => {
  const h = await harness();
  await h.runAll();
  assert.equal(h.stamp('Leaf one').result, 'ok');
  await h.repo.updateNote(h.node('Leaf one').path, { prompt: 'Collect the latest news headlines about the supplier.' });
  await h.view.hydrate();
  // The provider claims it needs the web but opened nothing: that is not a refresh.
  const rootBefore = outputOf(h.raw('Root question')), parentBefore = outputOf(h.raw('Parent')), leafBefore = outputOf(h.raw('Leaf one'));
  h.plan.reply.set('Leaf one', input => JSON.stringify({ baseRevision: input.base.revision, requiresWeb: true, checkedWeb: [], operations: [{ kind: 'output', text: 'Fresh looking headline', evidence: [] }] }));
  h.view.startPromptRun([h.node('Leaf one').id, h.node('Parent').id]);
  await until(() => h.calls.some(c => c.key === 'Leaf one'));
  await done(h);
  assert.equal(h.stamp('Leaf one').result, 'failed');
  assert.equal(h.stamp('Parent').result, 'blocked');
  assert.equal(outputOf(h.raw('Leaf one')), leafBefore, 'no fake refresh of the leaf');
  assert.equal(outputOf(h.raw('Parent')), parentBefore);
  assert.equal(outputOf(h.raw('Root question')), rootBefore);
  assert.doesNotMatch(h.raw('Leaf one'), /Fresh looking headline/);
});

test('KF24: a generated map leaves a legacy mixed map untouched, and the legacy map still runs as before', async () => {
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
  await h.runAll();
  assert.equal(h.calls.length, 5);
  assert.deepEqual([...legacyBytes()], [...before], 'creating and running a generated map changed nothing of the legacy map');
  assert.equal(view.calls.length, 0);
  const outcome = await view.runAll();
  const keys = view.calls.map(c => c.key);
  assert.equal(keys.includes('L-plain'), false, 'an ordinary Prompt card is still a read-only boundary');
  assert.equal(contents.get(byKey.get('L-plain').path), before.get(byKey.get('L-plain').path), 'the ordinary card is byte-identical');
  assert.ok(keys.includes('L-side') && keys.includes('L-leaf') && keys.indexOf('L-side') < keys.indexOf('L-root'));
  assert.equal(outcome.stopped, false);
});

test('KF11 live defect triage: after a Run All with a failed leaf, a second Run All (promptBatch kept, as a real click) reruns the failed leaf and ends with a visible outcome', async () => {
  const h = await harness();
  h.plan.fail.add('Leaf one');
  h.view.startPromptRun();
  await until(() => h.view.promptBatch?.outcome);
  const first = h.view.promptBatch.outcome;
  assert.equal(first.failed, 1);
  assert.equal(first.blocked >= 2, true, 'the parent and root are blocked by the failed leaf');
  h.plan.fail.clear();
  h.calls.length = 0;
  h.notices.length = 0;
  // A real second click: the finished batch is still on the view, nothing resets it.
  h.view.startPromptRun();
  await until(() => h.view.promptBatch?.outcome && h.view.promptBatch.outcome !== first);
  const second = h.view.promptBatch.outcome;
  assert.equal(second.failed, 0);
  assert.equal(second.blocked, 0);
  assert.equal(h.calls.some(c => c.key === 'Leaf one'), true, 'the failed leaf runs again');
  assert.equal(h.stamp('Root question').result, 'ok');
  assert.equal(h.notices.some(n => /already running/i.test(String(n.message ?? n))), false);
});

test('KF11 live defect triage: a batch whose outcome was cleared by hand counts as running, so a click says "already running" and starts nothing (the live script artifact)', async () => {
  const h = await harness();
  await h.runAll();
  h.view.promptBatch.outcome = null; // what scenario kf11 step 31 did
  h.calls.length = 0;
  h.notices.length = 0;
  h.view.startPromptRun();
  assert.equal(h.calls.length, 0);
  assert.equal(h.notices.length, 1, 'a visible notice, not silence');
  assert.match(String(h.notices[0].message ?? h.notices[0]), /already running/i);
});

test('spec 6 one-node analysis map: the only card is a valid leaf, Run All runs it once with no synthesis, and a repeat is no-change', async () => {
  const h = await harness({ nodes: [{ draftId: 'r', parentDraftId: null, title: 'Single evidence', savedPrompt: 'Collect the 2024 revenue of Acme. Do not search the web.' }] });
  const outcome = await h.runAll();
  eq(outcome, { done: 1, failed: 0, blocked: 0, stopped: false, noChange: 0, cancelled: 0, skipped: 0, reused: 0 });
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].context.documents.map(d => d.title), ['Single evidence'], 'no child is read: it is a leaf');
  assert.match(h.raw('Single evidence'), /Result: Single evidence/);
  h.calls.length = 0;
  const again = await h.runAll();
  assert.equal(again.reused, 1);
  assert.equal(h.calls.length, 0);
});

const wordedAnew = (h, counter = { n: 0 }) => { for (const node of NODES) h.plan.reply.set(node.title, input => JSON.stringify({ baseRevision: input.base.revision, requiresWeb: false, operations: [{ kind: 'output', text: 'Result ' + node.title + ' #' + (++counter.n), evidence: [] }] })); };

test('KF11: a provider that words its answer differently on every call: the second and third Run All skip every card and call no provider', async () => {
  const h = await harness();
  wordedAnew(h);
  const first = await h.runAll();
  assert.equal(first.done, 5);
  const before = NODES.map(x => outputOf(h.raw(x.title)));
  h.calls.length = 0;
  const second = await h.runAll();
  assert.deepEqual(h.calls.map(c => c.key), [], 'nothing changed: no card calls the provider');
  eq(second, { done: 0, failed: 0, blocked: 0, stopped: false, noChange: 0, cancelled: 0, skipped: 0, reused: 5 });
  // A real third click: the finished batch is still on the view.
  const batch = h.view.promptBatch;
  h.view.startPromptRun();
  await until(() => h.view.promptBatch !== batch && h.view.promptBatch?.outcome);
  assert.deepEqual(h.calls.map(c => c.key), [], 'third click calls no provider');
  eq(h.view.promptBatch.outcome, { done: 0, failed: 0, blocked: 0, stopped: false, noChange: 0, cancelled: 0, skipped: 0, reused: 5 });
  assert.deepEqual(NODES.map(x => outputOf(h.raw(x.title))), before);
});

test('KF11 negative: an edited leaf prompt reruns that leaf and the cards above it, not the other branch', async () => {
  const h = await harness();
  wordedAnew(h);
  await h.runAll();
  await h.repo.updateNote(h.node('Leaf one').path, { prompt: 'Collect new evidence for leaf one.' });
  await h.view.hydrate();
  h.calls.length = 0;
  const outcome = await h.runAll();
  assert.deepEqual(h.calls.map(c => c.key).sort(), ['Leaf one', 'Parent', 'Root question']);
  assert.equal(outcome.done, 3);
  assert.equal(outcome.reused, 2);
});

test('KF11 negative: a leaf whose last attempt failed (with an earlier success and unchanged input) is retried by Run All', async () => {
  const h = await harness();
  wordedAnew(h);
  await h.runAll();
  h.plan.fail.add('Side leaf');
  await h.view.startPromptRun([h.node('Side leaf').id]);
  await until(() => h.view.promptBatch?.outcome?.failed === 1);
  assert.equal(h.stamp('Side leaf').result, 'failed');
  h.plan.fail.clear();
  h.calls.length = 0;
  const outcome = await h.runAll();
  assert.equal(h.calls.some(c => c.key === 'Side leaf'), true, 'the failed leaf runs again');
  assert.equal(outcome.failed, 0);
  assert.equal(h.stamp('Side leaf').result, 'ok');
});

test('KF11 negative: an explicit Run Card still reruns an unchanged card', async () => {
  const h = await harness();
  wordedAnew(h);
  await h.runAll();
  h.calls.length = 0;
  h.view.promptBatch = undefined;
  h.view.startPromptRun([h.node('Side leaf').id]);
  await until(() => h.view.promptBatch?.outcome);
  assert.deepEqual(h.calls.map(c => c.key), ['Side leaf']);
});
