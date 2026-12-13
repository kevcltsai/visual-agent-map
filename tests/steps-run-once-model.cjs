// MS-06: a model picked for one run (multi-topic research, the topic dialog) is used for that run only and is never
// written to a topic as an override; "pin" is the one explicit way to write it. P6a covers the pass-through of the
// run-once choice (research, expansion, synthesis, the progress model, the multi-research batch). The dialog menus
// (P6b) and the outline import window (P6c) are covered further down in this file.
const { test } = require('node:test');
const { attachTopicRuns, startResearch } = require('./support.cjs');
const assert = require('node:assert/strict');
const { load, core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const frontmatterOf = text => text.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1];
/** The three lines that decide which model a topic runs on; they must not move when a model is only used once. */
const modelLines = text => frontmatterOf(text).split('\n').filter(line => /^(model|model-source|reasoning-level):/.test(line)).join('\n');

/** A real view over a fake vault; askModel records the model and reasoning each call received. */
async function harness(topics, plugin = {}) {
  const { repo, app, contents } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const nodes = [];
  for (const [title, model, source, reasoning, researchMode] of topics) {
    const created = await repo.createNote(title, model, mapDoc, MAP, source, { ...(reasoning ? { reasoning } : {}), ...(researchMode ? { researchMode } : {}) });
    mapDoc.nodes.push(created);
    nodes.push(created);
  }
  await repo.saveMap(MAP, mapDoc);
  const calls = [], confirms = [], progress = [];
  const reply = { summary: 'S', detail: 'D', visualReferences: [], suggestions: [{ title: 'Child', task: 'Explore', contribution: '', parentTitle: '' }] };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low' }, running: new Set(),
    pendingSuggestions: new Map(), pendingResearchOptions: new Map(), rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [],
    mutate: async work => work(),
    confirmAiUsage: async (model, run) => { confirms.push(model); await run(); return true; },
    researchProgress: { get: () => undefined, begin: (_key, _id, _at, model) => progress.push(model), newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} },
    askModel: async (context, model, reasoning, _signal, _exchange, accepted) => { calls.push({ mode: context.mode, model, reasoning }); accepted?.(); return reply; },
    ...plugin
  });
  repo.settings = host.settings;
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Notice: class {} } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate: async () => {} });
  view.noteRecord.queueCharts = () => {};
  const raw = node => contents.get(node.path);
  return { repo, view, host, nodes, calls, confirms, progress, raw };
}
const research = { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: [] };

test('counterexample 1: multi-topic research with a picked model leaves every topic model-source untouched and asks that model', async () => {
  const h = await harness([['A', 'gpt-6-luna', 'workspace'], ['B', 'model-b', 'manual', 'high'], ['C', 'gpt-6-luna', 'inherited']]);
  const before = h.nodes.map(node => modelLines(h.raw(node)));
  const whole = h.nodes.map(node => h.raw(node).match(/^model-source:.*$/m)?.[0]);
  h.view.selection.replaceMulti(h.nodes.map(node => node.id));
  await h.view.multiResearch.startMultiResearch({ requirements: '', model: 'claude:sonnet', researchMode: 'local', researchDepth: 'normal', imageSearch: false });
  await until(() => h.calls.length === 3);
  assert.deepEqual(h.calls.map(call => call.model), ['claude:sonnet', 'claude:sonnet', 'claude:sonnet'], 'overridden topics use it too (D4)');
  assert.deepEqual(h.confirms, ['claude:sonnet'], 'the usage notice asks only about the picked model');
  await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
  assert.deepEqual(h.nodes.map(node => modelLines(h.raw(node))), before, 'model, model-source and reasoning-level are byte for byte what they were');
  assert.deepEqual(h.nodes.map(node => h.raw(node).match(/^model-source:.*$/m)?.[0]), whole);
});

test('multi-topic research without a picked model keeps each topic on its own model', async () => {
  const h = await harness([['A', 'gpt-6-luna', 'workspace'], ['B', 'model-b', 'manual', 'high']]);
  h.view.selection.replaceMulti(h.nodes.map(node => node.id));
  await h.view.multiResearch.startMultiResearch({ requirements: '', researchMode: 'local', researchDepth: 'normal', imageSearch: false });
  await until(() => h.calls.length === 2);
  assert.deepEqual(h.calls.map(call => [call.model, call.reasoning]).sort(), [['gpt-6-luna', 'low'], ['model-b', 'high']]);
});

test('a run-once choice reaches the research call, its reasoning and the progress model; the topic keeps its own override', async () => {
  const h = await harness([['A', 'model-b', 'manual', 'high']]);
  const before = modelLines(h.raw(h.nodes[0]));
  await startResearch(h.host, h.nodes[0], { map: h.view.map, done: undefined, failed: undefined, request: { task: 'go', ...research }, runOnce: { model: 'claude:sonnet', reasoning: 'medium' } });
  await until(() => h.calls.length === 1);
  assert.deepEqual(h.calls[0], { mode: 'task', model: 'claude:sonnet', reasoning: 'medium' });
  assert.equal(h.progress[0], 'claude:sonnet', 'the progress line names the model that really runs');
  await until(() => !h.host.running.has(h.nodes[0].path));
  assert.equal(modelLines(h.raw(h.nodes[0])), before);
});

test('a run-once model without reasoning uses the current model reasoning; no run-once uses the topic own model', async () => {
  const h = await harness([['A', 'model-b', 'manual', 'high']]);
  await startResearch(h.host, h.nodes[0], { map: h.view.map, done: undefined, failed: undefined, request: { task: 'go', ...research }, runOnce: { model: 'claude:sonnet' } });
  await until(() => !h.host.running.has(h.nodes[0].path));
  await startResearch(h.host, h.nodes[0], { map: h.view.map, request: { task: 'go', ...research } });
  await until(() => h.calls.length === 2 && !h.host.running.has(h.nodes[0].path));
  assert.deepEqual(h.calls.map(call => [call.model, call.reasoning]), [['claude:sonnet', 'low'], ['model-b', 'high']]);
});

test('expansion proposals ask the run-once model and write nothing to the topic', async () => {
  const h = await harness([['A', 'model-b', 'manual', 'high']]);
  const before = modelLines(h.raw(h.nodes[0]));
  await h.view.childSuggestions.proposeChildren(h.nodes[0], { ...research, runOnce: { model: 'claude:sonnet', reasoning: 'medium' } }, '', () => {}, message => assert.fail(message));
  assert.deepEqual(h.calls.map(call => [call.mode, call.model, call.reasoning]), [['decompose', 'claude:sonnet', 'medium']]);
  assert.equal(modelLines(h.raw(h.nodes[0])), before);
});

test('the synthesis directions step asks the run-once model', async () => {
  const h = await harness([['P', 'model-b', 'manual', 'high']]);
  const child = await h.repo.createNote('Kid', 'gpt-6-luna', h.view.map, MAP, 'workspace');
  child.parentId = h.nodes[0].id; h.view.map.nodes.push(child); await h.repo.saveMap(MAP, h.view.map);
  const failures = [];
  await h.view.synthesisDialog.startSynthesis(h.nodes[0], { ...research, runOnce: { model: 'claude:sonnet', reasoning: 'medium' } }, null, message => failures.push(message), () => {});
  assert.deepEqual(failures, []);
  assert.deepEqual(h.calls.map(call => [call.mode, call.model, call.reasoning]), [['synthesize', 'claude:sonnet', 'medium']]);
});

test('the stale check still compares the note itself: a run-once model does not make the result stale', async () => {
  const done = [];
  const h = await harness([['A', 'model-b', 'manual', 'high']]);
  await startResearch(h.host, h.nodes[0], { map: h.view.map, done: result => done.push(result), failed: message => assert.fail(message), request: { task: 'go', ...research }, runOnce: { model: 'claude:sonnet', reasoning: 'medium' } });
  await until(() => done.length === 1);
  assert.equal(done.length, 1);
});


// ---- P6c: the outline import window --------------------------------------------------------------------------------
const modalFor = (over = {}) => {
  const Modal = dom.makeModal();
  const mod = load('experiences/visual-map/outline-import-modal.ts', { obsidian: { ...obsidian, Modal, Notice: class {} } });
  const requests = [], created = [], labels = [];
  const generator = { presets: { settings: { language: 'en', promptPresets: [] }, async saveSettings() {} }, initialTopic: 'Sleep', generate: async (request, _signal, started) => { requests.push(request); started(); return '# Sleep\n## A\n'; } };
  const modal = new mod.OutlineImportModal({}, async request => { created.push(request); },
    { list: () => [{ id: 'm1', label: 'Model One' }], watch: () => () => {} }, { map: 'editable', selected: { id: 'n1', title: 'Sleep' } }, 'tree', generator, {},
    over.defaultModelLabel ?? (async parentId => { labels.push(parentId); return parentId ? 'Follow upper topic (gpt-x)' : 'Follow current model (cur)'; }));
  modal.open();
  const model = () => dom.find(modal.contentEl, i => i.tag === 'select' && i['aria-label'] === 'Model');
  const radio = value => dom.find(modal.contentEl, i => i.tag === 'input' && i.type === 'radio' && i.value === value);
  const choose = value => { radio(value).checked = true; radio(value).fire('change'); };
  return { modal, model, choose, labels, requests, created };
};
test('counterexample 6: the default model label follows the import position and target, live', async () => {
  const m = modalFor();
  await dom.tick();
  assert.equal(m.model().children[0].text, 'Follow current model (cur)');
  m.choose('under'); await dom.tick();
  assert.equal(m.model().children[0].text, 'Follow upper topic (gpt-x)', 'a topic with a manual upper topic shows its model');
  m.choose('tree'); await dom.tick();
  assert.equal(m.model().children[0].text, 'Follow current model (cur)');
  assert.deepEqual(m.labels, [null, 'n1', null], 'the host is asked with the parent topic, or null for a new tree');
  assert.equal(m.model().children[0].value, '', 'the default entry still means "no pick"');
});
test('a slow label answer for an earlier position never overwrites the latest one', async () => {
  const waits = new Map();
  const m = modalFor({ defaultModelLabel: parentId => new Promise(resolve => waits.set(parentId, () => resolve(parentId ? 'under' : 'tree'))) });
  m.choose('under'); await dom.tick();
  waits.get('n1')(); waits.get(null)(); await dom.tick();
  assert.equal(m.model().children[0].text, 'under', 'the answer for the last position wins, whatever order they arrive in');
});
test('AI outline generation gets the picked model only when the research option shows it; no pick leaves the request model-free', async () => {
  const m = modalFor();
  const generate = () => dom.button(dom.find(m.modal.contentEl, i => i.tag === 'details' && dom.hasCls(i, 'vam-outline-ai')), 'Generate outline');
  generate().click(); await dom.tick();
  assert.equal('model' in m.requests[0], false);
  const picked = modalFor();
  picked.model().value = 'm1'; picked.model().fire('change');
  const gen = () => dom.button(dom.find(picked.modal.contentEl, i => i.tag === 'details' && dom.hasCls(i, 'vam-outline-ai')), 'Generate outline');
  gen().click(); await dom.tick();
  assert.equal('model' in picked.requests[0], false, 'research option unchecked: the hidden menu is not used');
  const shown = modalFor();
  dom.find(shown.modal.contentEl, i => i.type === 'checkbox' && dom.hasCls(i.parent ?? {}, 'vam-outline-check')).checked = true;
  shown.model().value = 'm1'; shown.model().fire('change');
  dom.button(dom.find(shown.modal.contentEl, i => i.tag === 'details' && dom.hasCls(i, 'vam-outline-ai')), 'Generate outline').click(); await dom.tick();
  assert.equal(shown.requests[0].model, 'm1');
});
test('the view generator runs the picked model once with the tree reasoning and asks usage for it; without a pick the tree model (never the content model)', async () => {
  const h = await harness([['Old root', 'parent-model', 'manual', 'high']]);
  const calls = [];
  h.host.outlineGeneration = { generate: async request => { calls.push(request); return { markdown: '# T\n', nodes: [] }; } };
  h.host.currentModelChoice = () => ({ model: 'content-y', reasoning: 'high' });
  h.host.treeModelChoice = () => ({ model: 'cur-x', reasoning: 'medium' });
  const inputs = () => ({ topic: 'T', presetId: 'p', presetText: 'p', placement: 'tree', target: { map: 'editable' }, shallow: false, mode: 'quick' });
  const generator = h.view.outlineAi.outlineGenerator('T');
  await generator.generate({ topic: 'T', presetText: 'p', model: 'm1' }, new AbortController().signal, inputs);
  await generator.generate({ topic: 'T', presetText: 'p' }, new AbortController().signal, inputs);
  assert.deepEqual(calls.map(c => [c.model, c.reasoning]), [['m1', 'medium'], ['cur-x', 'medium']]);
  assert.deepEqual(h.confirms, ['m1', 'cur-x']);
  assert.equal(h.repo.settings.cliModel, 'gpt-6-luna', 'nothing is saved');
});
test('the host default label: the tree model unless the target topic resolves to an override', async () => {
  const h = await harness([['Manual root', 'gpt-x', 'manual', 'high'], ['Plain root', 'gpt-6-luna', 'workspace']]);
  h.host.modelLabel = id => `L:${id}`;
  h.host.settings.cliModel = 'cur-x';
  h.host.currentModelChoice = () => ({ model: 'content-y', reasoning: 'low' });
  h.host.treeModelChoice = () => ({ model: 'cur-x', reasoning: 'low' });
  assert.equal(await h.view.outlineImportRun.outlineModelLabel(null), 'Follow current model (L:cur-x)');
  assert.equal(await h.view.outlineImportRun.outlineModelLabel(h.nodes[0].id), 'Follow upper topic (L:gpt-x)');
  assert.equal(await h.view.outlineImportRun.outlineModelLabel(h.nodes[1].id), 'Follow current model (L:cur-x)');
});
test('merging with no upper topic uses the current model choice, not a direct read of the settings', async () => {
  const h = await harness([['Root', 'gpt-6-luna', 'workspace']]);
  h.host.currentModelChoice = () => ({ model: 'cur-x', reasoning: 'high' });
  assert.deepEqual({ ...await h.view.mergeFlow.mergeModel(null) }, { model: 'cur-x', reasoning: 'high' });
});

// Find images is one setting (mapChatFindImages): every research entry's Standard research runs with visualMode on when it is on and off when
// it is off; Quick never searches images. Only a chat reply where the user asked for pictures (imagesRequired) may force Standard on.
async function visualModesOf(findImages, request, topics = [['A', 'gpt-6-luna', 'workspace'], ['B', 'gpt-6-luna', 'workspace']]) {
  const seen = [];
  const reply = { summary: 'S', detail: 'D', visualReferences: [], suggestions: [] };
  const h = await harness(topics, {
    askModel: async (context, _model, _reasoning, _signal, _exchange, accepted) => { seen.push(context.visualMode); accepted?.(); return reply; }
  });
  h.view.plugin.settings.mapChatFindImages = findImages;
  h.view.selection.replaceMulti(h.nodes.map(node => node.id));
  await h.view.multiResearch.startMultiResearch({ requirements: '', ...request });
  await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
  return seen;
}
test('find images setting: the multi-select dialog, research-all, the provider retry and the chat (no images asked) follow the setting, whatever the request says about mode or imageSearch', async () => {
  for (const [findImages, expected] of [[true, 'on'], [false, 'off']]) {
    assert.deepEqual(await visualModesOf(findImages, {}), [expected, expected], `no mode in the request, setting ${findImages}`);
    assert.deepEqual(await visualModesOf(findImages, { researchMode: 'research', researchDepth: 'normal', imageSearch: true }), [expected, expected], `dialog-like, setting ${findImages}`);
    assert.deepEqual(await visualModesOf(findImages, { researchMode: 'research', researchDepth: 'normal', imageSearch: false }), [expected, expected], `chat without images, setting ${findImages}`);
  }
});
test('find images setting: a chat reply that asked for images forces them on even with the setting off', async () => {
  assert.deepEqual(await visualModesOf(false, { researchMode: 'research', imageSearch: true, imagesRequired: true }), ['on', 'on']);
});
test('find images setting: a provider retry follows the setting for every note, whatever mode the note stored', async () => {
  const topics = [['A', 'gpt-6-luna', 'workspace', undefined, 'research'], ['B', 'gpt-6-luna', 'workspace']];
  assert.deepEqual(await visualModesOf(true, {}, topics), ['on', 'on']);
  assert.deepEqual(await visualModesOf(false, {}, topics), ['off', 'off']);
});
// Find videos is one setting (findVideos) the same way, and the map chat's one-time words ("this time") win for one batch and are never saved.
async function modesOf(settings, request, topics = [['A', 'gpt-6-luna', 'workspace'], ['B', 'gpt-6-luna', 'workspace']]) {
  const seen = [];
  const reply = { summary: 'S', detail: 'D', visualReferences: [], suggestions: [] };
  const h = await harness(topics, {
    askModel: async (context, _model, _reasoning, _signal, _exchange, accepted) => { seen.push([context.visualMode, context.videoMode]); accepted?.(); return reply; }
  });
  Object.assign(h.view.plugin.settings, settings);
  const before = JSON.stringify(h.view.plugin.settings);
  h.view.selection.replaceMulti(h.nodes.map(node => node.id));
  await h.view.multiResearch.startMultiResearch({ requirements: '', ...request });
  await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
  assert.equal(JSON.stringify(h.view.plugin.settings), before, 'a one-time word never changes a setting');
  return seen;
}
test('find videos setting: every batch entry follows it, whatever mode the note stored or the request names', async () => {
  for (const [findVideos, expected] of [[true, 'on'], [false, 'off']]) {
    assert.deepEqual((await modesOf({ findVideos }, {})).map(m => m[1]), [expected, expected], `no mode in the request, setting ${findVideos}`);
    assert.deepEqual((await modesOf({ findVideos }, { researchMode: 'research', researchDepth: 'normal' })).map(m => m[1]), [expected, expected], `dialog-like, setting ${findVideos}`);
  }
  const topics = [['A', 'gpt-6-luna', 'workspace', undefined, 'research'], ['B', 'gpt-6-luna', 'workspace']];
  assert.deepEqual((await modesOf({ findVideos: true }, {}, topics)).map(m => m[1]), ['on', 'on'], 'provider retry: every note follows the setting');
  assert.deepEqual((await modesOf({ findVideos: false }, {}, topics)).map(m => m[1]), ['off', 'off']);
});
test('chat one-time words: imagesOff, videosRequired and videosOff win over the settings for one batch and are never saved', async () => {
  assert.deepEqual(await modesOf({ mapChatFindImages: true, findVideos: true }, { imagesOff: true, videosOff: true }), [['off', 'off'], ['off', 'off']]);
  assert.deepEqual(await modesOf({ mapChatFindImages: false, findVideos: false }, { imageSearch: true, imagesRequired: true, videosRequired: true }), [['on', 'on'], ['on', 'on']]);
  assert.deepEqual(await modesOf({ mapChatFindImages: true, findVideos: true }, { imagesOff: true }), [['off', 'on'], ['off', 'on']], 'videos stay on the setting');
  assert.deepEqual(await modesOf({ mapChatFindImages: true, findVideos: false }, { videosRequired: true }), [['on', 'on'], ['on', 'on']], 'images stay on the setting');
});
test('map chat research completion line: default settings say (settings); the user\'s own flags say (this chat request)', async () => {
  const { t } = load('i18n.ts');
  const { chatResearchRequest } = load('core/map-chat-plan.ts');
  const action = { kind: 'run_map_action', action: 'research_standard', nodeIds: [], title: '', goal: '', direction: '', images: false };
  const line = async (settings, fields) => {
    const h = await harness([['A', 'gpt-6-luna', 'workspace']]);
    Object.assign(h.view.plugin.settings, settings);
    h.view.selection.replaceMulti(h.nodes.map(node => node.id));
    let media;
    const request = chatResearchRequest({ ...action, ...fields }, () => ({ researchMode: 'research', researchDepth: 'normal' }));
    await h.view.multiResearch.startMultiResearch({ ...request, imagesRequired: request.imageSearch, requirements: '' }, undefined, settled => { media = settled.media; });
    await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
    return media;
  };
  const text = (images, imagesBy, videos, videosBy) => t('ui.research_media_line_0_1_2_3', t(`ui.research_media_${images}`), t(`ui.research_media_${imagesBy}`), t(`ui.research_media_${videos}`), t(`ui.research_media_${videosBy}`));
  assert.equal(await line({ mapChatFindImages: true, findVideos: true }, {}), text('on', 'settings', 'on', 'settings'), 'default: settings, not this chat request');
  assert.equal(await line({ mapChatFindImages: false, findVideos: true }, { images: true }), text('on', 'chat', 'on', 'settings'), 'the reply asked for images with the setting off');
  assert.equal(await line({ mapChatFindImages: true, findVideos: true }, { imagesOff: true }), text('off', 'chat', 'on', 'settings'));
  assert.doesNotMatch(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/map-chat-conversation.ts'), 'utf8'), /withChatImages/, 'the chat no longer marks every research as asking for images');
});
test('research depth: the setting is gone (an old saved value is ignored, every batch entry is normal); a chat request depth wins for that batch: fast adds no charts, normal and deep follow the diagrams setting', async () => {
  const seen = [];
  const reply = { summary: 'S', detail: 'D', visualReferences: [], suggestions: [] };
  const run = async (settings, request) => {
    seen.length = 0;
    const h = await harness([['A', 'gpt-6-luna', 'workspace']], { askModel: async (context, _m, _r, _s, _e, accepted) => { seen.push([context.researchDepth, context.addCharts === true]); accepted?.(); return reply; } });
    Object.assign(h.view.plugin.settings, settings);
    h.view.selection.replaceMulti(h.nodes.map(node => node.id));
    await h.view.multiResearch.startMultiResearch({ requirements: '', ...request });
    await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
    return seen.slice();
  };
  assert.equal('researchDepth' in DEFAULT_SETTINGS, false, 'no depth setting');
  assert.deepEqual(await run({ researchDepth: 'fast' }, {}), [['normal', true]], 'an old saved fast is ignored');
  assert.deepEqual(await run({ researchDepth: 'deep' }, {}), [['normal', true]], 'an old saved deep is ignored');
  assert.deepEqual(await run({}, { researchDepth: 'fast' }), [['fast', false]]);
  assert.deepEqual(await run({}, { researchDepth: 'normal' }), [['normal', true]]);
  assert.deepEqual(await run({}, { researchDepth: 'deep' }), [['deep', true]]);
  assert.deepEqual(await run({ researchDepth: 'fast' }, { researchDepth: 'deep' }), [['deep', true]]);
});
test('find images setting: aiModeOptions (topic chat, subtopic follow-up) gives on/off from the setting, never auto, for every research', () => {
  const { aiModeOptions } = load('experiences/visual-map/ai-mode.ts');
  assert.equal(aiModeOptions(true).visualMode, 'on');
  assert.equal(aiModeOptions(false).visualMode, 'off');
  assert.equal(aiModeOptions().visualMode, 'on', 'the setting defaults to on');
});
test('quality group: All on / All off set find images, find videos, diagrams, reasoning and short research together (no research depth); model, time limit, call limit and the book models stay', async () => {
  const { VisualAgentMapSettingTab } = load('main.ts', { obsidian });
  const kept = { cliModel: 'claude:sonnet', aiTaskTimeoutMinutes: 45, maxAutoCalls: 600, bookPlanModel: 'claude:p', bookWriteModel: 'claude:w', bookImageModel: 'claude:i', bookProofModel: 'claude:r' };
  const plugin = { settings: { ...DEFAULT_SETTINGS, ...kept }, saveSettings: async () => {}, rereadAllViews() {} };
  const tab = { plugin, updateKeepingFocus() {} };
  const group = () => [plugin.settings.mapChatFindImages, plugin.settings.findVideos, plugin.settings.addDiagramsAfterResearch, plugin.settings.cliReasoning, plugin.settings.autoShortResearch];
  await VisualAgentMapSettingTab.prototype.setQualityPreset.call(tab, false);
  assert.deepEqual(group(), [false, false, false, 'low', false]);
  for (const key of Object.keys(kept)) assert.equal(plugin.settings[key], kept[key], `${key} unchanged by All off`);
  await VisualAgentMapSettingTab.prototype.setQualityPreset.call(tab, true);
  assert.deepEqual(group(), [true, true, true, 'high', true]);
  for (const key of Object.keys(kept)) assert.equal(plugin.settings[key], kept[key], `${key} unchanged by All on`);
});

// map-chat-hard-rules 03: the model of a batch is taken once when it starts; a switch while it runs changes the next batch only.
test('a batch keeps the model it started with when the current model changes while it runs; a topic own model still wins', async () => {
  const used = [];
  const reply = { summary: 'S', detail: 'D', visualReferences: [], suggestions: [] };
  let host;
  const h = await harness([['A', 'gpt-6-luna', 'workspace'], ['B', 'gpt-6-luna', 'inherited'], ['C', 'model-b', 'manual', 'high'], ['D', 'gpt-6-luna', 'workspace']], {
    askModel: async (_context, model, reasoning, _signal, _exchange, accepted) => {
      used.push([model, reasoning]);
      // The user switches the model (and its reasoning) as soon as the first card runs.
      host.settings.cliModel = 'claude:opus';
      host.settings.cliReasoning = 'high';
      accepted?.();
      return reply;
    }
  });
  host = h.host;
  h.view.selection.replaceMulti(h.nodes.map(node => node.id));
  await h.view.multiResearch.startMultiResearch({ requirements: '', researchMode: 'local', researchDepth: 'normal', imageSearch: false });
  await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
  assert.deepEqual(used.map(([model]) => model).sort(), ['gpt-6-luna', 'gpt-6-luna', 'gpt-6-luna', 'model-b']);
  assert.deepEqual(used.find(([model]) => model === 'model-b'), ['model-b', 'high'], 'a topic own model keeps its own reasoning');
});
