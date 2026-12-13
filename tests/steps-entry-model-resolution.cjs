// MS-05 P5b: manual add-topic, AI outline generation and structure review take their model from the one
// resolution (plugin.currentModelChoice() for the content entries, plugin.treeModelChoice() for the tree entries, or repo.resolveTopicModel
// for a topic with a parent), never from settings directly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator } = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
// The settings model and the resolved model differ on purpose: only the resolved one may reach a task.
const CURRENT = { model: 'claude-sonnet-5-5', reasoning: 'high' };
// The tree entries (drawing the tree, structure review) read the tree resolution: a third model, so a content-setting read is seen.
const TREE = { model: 'tree-model-resolved', reasoning: 'medium' };

async function harness() {
  const { repo, app } = fixture('en');
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'settings-model-not-used', cliReasoning: 'low' };
  const doc = { id: 'map-a', title: 'A', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  const calls = { confirm: [], outline: [] };
  const plugin = withExpansionCoordinator({
    repo, settings: repo.settings, running: new Set(), mutate: async work => work(), releaseOutline() {},
    currentModelChoice: () => ({ ...CURRENT }),
    treeModelChoice: () => ({ ...TREE }),
    confirmAiUsage: async (model, run) => { calls.confirm.push(model); await run(); return true; },
    outlineGeneration: { generate: async request => { calls.outline.push(request); return { markdown: '# T\n', nodes: [] }; } }
  });
  const { VisualAgentMapView } = load('main.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = doc; view.render = () => {};
  return { repo, view, doc, plugin, calls };
}

async function addAndCaptureModel(h, parent) {
  let seen;
  // A titled card is only previewed (its note is made by the map transaction), so the model is seen at previewNote.
  h.repo.previewNote = (_title, model) => { seen = model; throw new Error('stop'); };
  await h.view.topicCreate.addNode(parent, 'Child', true, false).catch(error => assert.equal(error.message, 'stop'));
  return seen;
}

test('addNode with no parent uses the resolved current model, not settings.cliModel', async () => {
  const h = await harness();
  assert.equal(await addAndCaptureModel(h, null), CURRENT.model);
});

test('addNode under a manual parent inherits that parent model; under a non-manual parent it takes the current model', async () => {
  const h = await harness();
  const manual = await h.repo.createNote('Manual', 'gpt-x', h.doc, MAP, 'manual');
  h.doc.nodes.push(manual);
  const plain = await h.repo.createNote('Plain', 'settings-model-not-used', h.doc, MAP, 'workspace');
  h.doc.nodes.push(plain);
  assert.equal(await addAndCaptureModel(h, manual), 'gpt-x');
  const resolved = [];
  const resolve = h.repo.resolveTopicModel.bind(h.repo);
  h.repo.resolveTopicModel = async (...args) => { resolved.push(args[0]); return resolve(...args); };
  await addAndCaptureModel(h, plain);
  assert.deepEqual(resolved, [plain.path], 'a parented add goes through resolveTopicModel');
});

test('the AI outline generator sends the tree model and reasoning, not the content ones', async () => {
  const h = await harness();
  await h.view.outlineAi.outlineGenerator('T').generate({ topic: 'T', presetText: 'p' }, new AbortController().signal, () => ({ topic: 'T', presetId: 'knowledge-tree', presetText: 'p', placement: 'tree', target: { map: 'editable' }, shallow: false, mode: 'quick' }));
  assert.equal(h.calls.outline[0].model, TREE.model);
  assert.equal(h.calls.outline[0].reasoning, TREE.reasoning);
  assert.deepEqual(h.calls.confirm, [TREE.model], 'the usage notice is asked for the same model');
});

test('structure review reads the tree resolution (no content resolution, no direct settings model in those functions)', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const body = (start, end, text = source) => { const from = text.indexOf(start); assert.ok(from >= 0, start); const to = text.indexOf(end, from); assert.ok(to > from, end); return text.slice(from, to); };
  const structure = body('  openStructureReview(scopeId', '  reopenStructureReview(', fs.readFileSync(path.resolve(__dirname, '..', 'experiences/visual-map/structure-review-control.ts'), 'utf8'));
  assert.match(structure, /const \{ model, reasoning \} = this\.plugin\.treeModelChoice\(\)/);
  assert.doesNotMatch(structure, /currentModelChoice|settings\.cliModel|settings\.cliReasoning|settings\.treeModel|settings\.treeReasoning/);
});

test('share translation defaults to the one resolution (#27)', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'main.ts'), 'utf8');
  const from = source.indexOf('translation: {'); assert.ok(from >= 0);
  const block = source.slice(from, source.indexOf('}', from));
  assert.match(block, /defaultModel: \(\) => this\.currentModelChoice\(\)\.model/);
  assert.match(block, /reasoning: \(\) => this\.currentModelChoice\(\)\.reasoning/);
  assert.doesNotMatch(block, /settings\.cliModel|settings\.cliReasoning/);
});

test('selection AI and image translation take their reasoning from the one resolution (#22, #23)', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'experiences', 'markdown-context', 'markdown-context-ai.ts'), 'utf8');
  assert.match(fs.readFileSync(path.resolve(__dirname, '..', 'main.ts'), 'utf8'), /currentModelChoice: \(\) => this\.currentModelChoice\(\)/);
  const from = source.indexOf('task: prepared.prompt'); assert.ok(from >= 0);
  const call = source.slice(from, source.indexOf(');', from));
  assert.match(call, /this\.host\.currentModelChoice\(\)\.reasoning/);
  assert.doesNotMatch(call, /settings\.cliReasoning/);
});
