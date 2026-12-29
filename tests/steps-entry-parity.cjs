// Entry parity: the same research capability must send the same settings from every entry (owner goal 2026-12-06).
// Each entry builds its research settings through the real view code with fakes around it; the table below asserts that
// mode, reference sources, the note's own prompt and the output language agree. A difference needs a line in ALLOWED with the reason.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const replay = require('./support-replay.cjs');

const { aiModeOptions } = S.load('experiences/visual-map/ai-mode.ts');
const { TopicSelection } = S.load('experiences/visual-map/topic-selection.ts');
const { VisualAgentMapView } = replay.load(
  'experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } },
  { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } }
);

// Fields an entry may leave different on purpose. visualMode and videoMode are not among them: they follow the global find-images / find-videos settings.
const ALLOWED = {
  // The single-card runs carry their own control objects, not research settings.
  signal: 'abort wiring, not a research setting',
  runStyle: 'the style of the card, resolved per card',
  rules: 'empty on every entry',
  referenceDelivery: 'always "direct" on every entry',
  addCharts: 'the chat passes its own chart choice; the same depth rule ("fast" adds none) on every entry',
  mode: 'run-kind marker added by the agent, not by the entry'
};

const MAP_GROUPS = [{ id: 'map-source' }];
const NOTE = { title: 'Topic', prompt: 'MY PROMPT', detail: '## 概述\n內容', path: 'a.md', model: 'm' };
const NODE = { id: 'a', path: 'a.md', parentId: null, title: 'Topic' };
const MAP = { id: 'map1', title: 'Topic map', nodes: [NODE], aiMode: 'standard', outputLanguage: 'en' };

function fixture(findImages = true, findVideos = true, researchDepth = 'normal', webResearch = true) {
  const calls = [];
  const view = Object.assign(Object.create(VisualAgentMapView.prototype), {
    plugin: {
      currentModelChoice: () => ({ model: 'm', reasoning: 'low' }),
      settings: { ...S.DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'm', mapChatFindImages: findImages, findVideos, researchDepth, webResearch, addDiagramsAfterResearch: true },
      repo: { readNote: async () => NOTE, readPlanBlock: async () => ({ kind: 'none' }) },
      topicRuns: {
        noteRuns: { holds: () => false },
        start: async (_path, _kind, { request }) => { calls.push(request); return { kind: 'written', result: {} }; }
      },
      confirmAiUsage: async (_model, run) => { await run(); return true; }
    },
    map: MAP,
    path: 'Map.md',
    notes: new Map([['a', NOTE]]),
    selection: new TopicSelection(),
    closed: false,
    notesLoading: () => false,
    aiLockReason: () => null,
    readMapSourceGroups: async () => MAP_GROUPS,
    detailTemplateFor: async () => ({})
  });
  view.noteRecord.writebackHooks = () => ({});
  view.cardContext.readMapSourceGroups = view.readMapSourceGroups;
  view.cardContext.detailTemplateFor = view.detailTemplateFor;
  return { view, calls };
}

// Every entry resolves to the settings its single-card run is started with.
const ENTRIES = (findImages = true, findVideos = true, depth = 'normal', web = true) => ({
  'topic chat / AI 探索': async () => {
    const { view, calls } = fixture(findImages, findVideos, depth, web);
    await view.topicChatWork.runTopicChatResearch(NODE, 'en', '', new AbortController().signal);
    return calls[0];
  },
  'batch card (research all / multi-select / chat / retry)': async () => {
    const { view, calls } = fixture(findImages, findVideos, depth, web);
    await view.researchRun.researchCard(
      NODE,
      { choices: { referenceGroups: MAP_GROUPS, ...view.runAvailability.modeOptions() }, plan: 'none', signal: new AbortController().signal }
    );
    return calls[0];
  }
});

for (const depth of ['fast', 'normal', 'deep'])
test(`every research entry is standard whatever depth an old data.json saved (${depth}): charts follow the diagrams setting`, async () => {
  for (const [name, build] of Object.entries(ENTRIES(true, true, depth))) {
    const options = await build();
    assert.equal(options.researchDepth, 'normal', `${name}: the saved depth is ignored`);
    assert.equal(options.addCharts, true, `${name}: charts are left to the diagrams setting`);
    assert.equal(options.researchMode, 'research', `${name}: the web is always available`);
  }
  assert.equal(fixture(true, true, depth).view.runAvailability.modeOptions().researchDepth, 'normal', 'modeOptions');
});

for (const [findImages, findVideos] of [[true, true], [false, false], [true, false], [false, true]])
test(`every research entry sends the card note prompt, the map sources, the same research settings and the same output language (find images ${findImages ? 'on' : 'off'}, find videos ${findVideos ? 'on' : 'off'})`, async () => {
  const results = {};
  for (const [name, build] of Object.entries(ENTRIES(findImages, findVideos))) results[name] = await build();
  const names = Object.keys(results);
  const keys = ['researchMode', 'researchDepth', 'mapAiMode', 'outputLanguage'];
  for (const name of names) {
    const options = results[name];
    assert.ok(options, `${name}: no research started`);
    assert.ok(String(options.task).startsWith('MY PROMPT'), `${name}: the note's own prompt is used (task: ${options.task})`);
    assert.deepEqual(JSON.parse(JSON.stringify(options.referenceGroups)), MAP_GROUPS, `${name}: map reference sources`);
    assert.equal(options.visualMode, findImages ? 'on' : 'off', `${name}: visualMode follows the find-images setting`);
    assert.equal(options.videoMode, findVideos ? 'on' : 'off', `${name}: videoMode follows the find-videos setting`);
    for (const key of keys) assert.deepEqual(options[key], results[names[0]][key], `${name}: ${key} differs from ${names[0]}`);
  }
  // No other research field may differ unless it is listed with its reason.
  const all = new Set(names.flatMap(name => Object.keys(results[name])));
  for (const key of all) {
    if (key in ALLOWED || keys.includes(key) || ['task', 'referenceGroups'].includes(key)) continue;
    for (const name of names)
      assert.deepEqual(results[name][key], results[names[0]][key], `${name}: unlisted difference in ${key}`);
  }
});

test('every research entry goes offline when the web switch is off, whatever images and videos say', async () => {
  for (const [name, build] of Object.entries(ENTRIES(true, true, 'normal', false))) {
    const options = await build();
    assert.equal(options.researchMode, 'local', `${name}: researchMode`);
    assert.equal(options.mapAiMode, 'quick', `${name}: mapAiMode`);
    assert.equal(options.visualMode, 'off', `${name}: visualMode`);
    assert.equal(options.videoMode, 'off', `${name}: videoMode`);
    assert.equal(options.switches.web, false, `${name}: the run keeps the switch it started with`);
  }
});

test('web switch off: a one-time 「要找圖／要找影片」 does not look for anything', async () => {
  const { view, calls } = fixture(true, true, 'normal', false);
  await view.researchRun.researchCard(
    NODE, { choices: { referenceGroups: MAP_GROUPS, ...view.runAvailability.modeOptions(), visualMode: 'on', videoMode: 'on' }, plan: 'none', signal: new AbortController().signal }
  );
  assert.equal(calls[0].visualMode, 'off');
  assert.equal(calls[0].videoMode, 'off');
});

test('request level: the multi-select dialog and "retry with another provider" carry the map sources and the batch they came from', async () => {
  const sent = [];
  const { view } = fixture();
  Object.assign(view, {
    multiResearchKey: () => 'multi',
    modelChoices: () => []
  });
  Object.assign(view.uiParts, { fieldLinks: () => ({}), openMapModal: dialog => { view.dialog = dialog; } });
  view.multiResearch.startMultiResearch = async ({ request }) => { sent.push(request); };
  view.selection.replaceMulti(['a']);
  view.researchStatus.openMultiResearch();
  view.dialog.submit({ requirements: 'x' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].referenceGroups)), MAP_GROUPS, 'dialog: map sources');
  // The batch the dialog started is what "retry with another provider" repeats: sources and requirements stay, the model changes.
  view.multiResearch.batchRequests.set('multi', sent[0]);
  await view.researchStatus.retryWithOtherProvider([NODE], 'claude:sonnet', 'multi');
  assert.deepEqual(JSON.parse(JSON.stringify(sent[1].referenceGroups)), MAP_GROUPS, 'retry: map sources');
  assert.equal(sent[1].requirements, 'x');
  assert.equal(sent[1].model, 'claude:sonnet');
});

test('output language: an existing note language wins the same way on every entry (L1, D-84)', () => {
  const { cardOutputLanguage, defaultOutputLanguage } = S.load('core/content-language.ts');
  // A Japanese card title in a Traditional Chinese note on a map with no remembered language: falls back to the interface language.
  const map = { title: 'Map', outputLanguage: undefined };
  const noted = cardOutputLanguage(map, 'zh-TW', 'ありがとう', 'zh-TW');
  assert.equal(noted, defaultOutputLanguage('zh-TW', 'ありがとう', 'zh-TW', undefined, 'Map'));
  assert.equal(noted, 'zh-TW');
  // No note language yet: the title decides, as before.
  assert.equal(cardOutputLanguage(map, 'zh-TW', 'ありがとう'), defaultOutputLanguage('zh-TW', 'ありがとう', undefined, undefined, 'Map'));
  // A remembered choice always wins.
  assert.equal(cardOutputLanguage({ title: 'Map', outputLanguage: 'en' }, 'zh-TW', 'ありがとう', 'zh-TW'), 'en');
});

test('merge retry keeps the chat merge reply step and failure line', () => {
  const { view } = fixture();
  const task = {
    mapPath: 'Map.md', mapId: 'map1', parentId: null, targetId: null, title: 'T', keepTitle: true,
    sources: [{ id: 'a', path: 'a.md' }], replyStep: { step: 1 }, failedLine: () => {}
  };
  const seen = [];
  Object.assign(view.mergeFlow, {
    mergeDrafts: { failedDraft: task, has: () => false },
    mergeOpen: false,
    startMergeDraft: (_title, _snapshot, _started, _signal, options) => { seen.push(options); return Promise.resolve(true); }
  });
  view.mergeFlow.retryFailedMerge(task, null);
  assert.equal(seen[0].keepTitle, true);
  assert.equal(seen[0].replyStep, task.replyStep);
  assert.equal(seen[0].failedLine, task.failedLine);
});

test('chat edit_topic_note write-back runs the research canonical Detail step before the image dedupe', async () => {
  const { intakeAiMarkdownChecked } = S.load('ai/markdown-intake.ts');
  const out = await intakeAiMarkdownChecked('body', { kind: 'chat-topic-detail', compose: text => `COMPOSED:${text}` }, undefined);
  assert.match(out, /^COMPOSED:body/);
  assert.equal(await intakeAiMarkdownChecked('body', { kind: 'chat-topic-detail' }, undefined), 'body');
});

test('chat research_standard builds the same research settings as the dialog, whatever mode the reply names', () => {
  const { chatResearchRequest } = S.load('core/map-chat-plan.ts');
  const action = { kind: 'run_map_action', action: 'research_standard', nodeIds: [], title: '', goal: '', direction: 'extra' };
  const dialog = aiModeOptions();
  for (const mode of ['', 'quick', 'standard']) {
    const chat = chatResearchRequest({ ...action, mode, needsWeb: mode === 'quick' }, () => aiModeOptions());
    for (const key of ['researchMode', 'researchDepth', 'mapAiMode']) assert.equal(chat[key], dialog[key], `${mode}: ${key}`);
  }
  assert.equal(chatResearchRequest(action, () => aiModeOptions(true, true, 'deep')).researchDepth, 'deep', 'the chat follows the depth setting');
});

test('research all sends no mode of its own: every leaf takes the quality settings, and carries the map sources', async () => {
  const { view } = fixture(true, true, 'deep');
  const sent = [];
  Object.assign(view, {
    researchAllRuns: { begin: () => new AbortController(), end: () => {}, isRunning: () => false },
    researchAllKey: () => 'all',
    cardRuns: { holds: () => false, treeProofRunning: () => false },
    researchAllLeafKey: () => 'all-leaf',
    render: () => {},
    
    currentModelId: () => 'm',
  }); Object.assign(view.mapWrite ??= {}, { hydrate: async () => {} });
  view.multiResearch.startMultiResearch = async ({ request }) => { sent.push(request); return { kind: 'not_started' }; };
  view.cardContext.subtreePlanNodes = () => [
    { id: 'r', parentId: null, title: 'Root', summary: '', researched: true },
    { id: 'a', parentId: 'r', title: 'Topic', summary: '', researched: false }
  ];
  await view.researchAll.startResearchAll();
  const request = sent.at(-1);
  for (const key of ['researchMode', 'researchDepth', 'imageSearch']) assert.equal(key in request, false, `no ${key}: the batch reads the settings`);
  assert.deepEqual(JSON.parse(JSON.stringify(request.referenceGroups)), MAP_GROUPS, 'map sources');
  assert.equal(view.runAvailability.modeOptions().researchDepth, 'normal', 'the saved depth is ignored');
});

test('images and videos follow the find-images / find-videos settings on every research (no Quick exception); both default to on', () => {
  for (const on of [true, false]) {
    const options = aiModeOptions(on, on);
    assert.equal(options.visualMode, on ? 'on' : 'off'); assert.equal(options.videoMode, on ? 'on' : 'off');
    assert.equal(options.researchMode, 'research'); assert.equal(options.searchOptional, true);
  }
  assert.equal(aiModeOptions().videoMode, 'on', 'findVideos defaults to on'); assert.equal(aiModeOptions().visualMode, 'on');
});

test('research depth fast looks for no images or videos and adds no charts', () => {
  const fast = aiModeOptions(true, true, 'fast');
  assert.equal(fast.researchDepth, 'fast'); assert.equal(fast.visualMode, 'off'); assert.equal(fast.videoMode, 'off');
  assert.equal(aiModeOptions(true, true, 'normal').visualMode, 'on');

});

test('every research entry in the view builds its mode settings through modeOptions; aiModeOptions is called only inside it', () => {
  const src = ['view.ts', 'research-run.ts', 'run-availability.ts', 'topic-chat-work.ts', 'outline-import-run.ts', 'outline-import-control.ts'].map(file => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map', file), 'utf8')).join('\n');
  const calls = [...src.matchAll(/aiModeOptions\(/g)].map(m => m.index);
  const inside = calls.filter(at => / modeOptions\(\): AiModeOptions/.test(src.slice(Math.max(0, at - 260), at)));
  assert.equal(calls.length, inside.length, 'aiModeOptions is only called inside modeOptions');
  assert.equal(inside.length, 1);
  // topic chat, outline import (into a map), batch choices, chat builder, research all.
  // The topic chat and the batch take theirs through the research module (switchesFor), which starts from modeOptions.
  for (const file of ['topic-chat-work.ts', 'multi-research.ts'])
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map', file), 'utf8'), /researchRun\.switchesFor\(/, `${file} takes its switches from the research module`);
  assert.match(src, /base: TaskOptions = this\.runAvailability\.modeOptions\(\)/);
  for (const file of ['outline-import-run.ts', 'chat-research-run.ts', 'research-all-control.ts'])
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map', file), 'utf8'), /runAvailability\.modeOptions\(/, `${file} takes its switches from modeOptions`);
  // The setting is read in one place only.
  assert.equal([...src.matchAll(/settings\.researchDepth|researchDepth \} = this\.plugin\.settings/g)].length, 0, 'no research depth setting is read');
  const tab = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ui/settings-tab.ts'), 'utf8');
  assert.equal(/researchDepth|settings_research_depth/.test(tab), false, 'the settings page has no research depth row');
  assert.match(tab, /settings_auto_short_research_name/, 'the automatic brief research of new subtopics stays');
  // Every card research builds its request through researchContext (in researchCard), which holds the depth rule.
  assert.equal([...src.matchAll(/\.\.\.researchContext\(/g)].length, 1, 'researchCard');
  const { researchContext } = S.load('experiences/visual-map/ai-mode.ts');
  for (const [depth, charts] of [['fast', false], ['normal', true]])
    assert.equal(researchContext(aiModeOptions(true, true, depth), true).addCharts, charts, depth);
});

test('brief research of new subtopics leaves charts to the depth rule, like every research entry', async () => {
  const { view } = fixture();
  const sent = [];
  view.researchRun.researchCard = async (_child, research) => { sent.push(research); return { kind: 'written', result: {} }; };
  view.runAvailability.runChoice = () => ({ model: 'm' });
  view.plugin.quickExpandPending = new Set();
  view.plugin.expansionCoordinator = { start: async (_key, children, run) => run(children[0], new AbortController().signal, () => {}, () => {}) };
  view.cardContext.batchLanguageSource = () => undefined;
  view.researchRun.batchSources = async groups => ({ groups, sharedCondense: undefined });
  await view.researchRun.startShallowResearch(NODE, [NODE], { ...view.runAvailability.modeOptions(), referenceGroups: MAP_GROUPS });
  assert.equal(sent.length, 1);
  // Not passed: researchCard asks for charts unless the depth turns them off ("fast").
  assert.notEqual(sent[0].charts, false);
  assert.equal(sent[0].choices.researchDepth, 'fast');
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].choices.referenceGroups)), MAP_GROUPS);
});

test('chat one-time words: imagesOff, videos and videosOff become imagesOff, videosRequired and videosOff on every request; nothing is saved', () => {
  const { chatResearchRequest } = S.load('core/map-chat-plan.ts');
  const action = { kind: 'run_map_action', action: 'research_standard', nodeIds: [], title: '', goal: '', direction: 'x', images: false };
  const build = fields => chatResearchRequest({ ...action, ...fields }, () => aiModeOptions());
  const off = build({ imagesOff: true, videosOff: true });
  assert.equal(off.imagesOff, true); assert.equal(off.videosOff, true); assert.equal('videosRequired' in off, false);
  const on = build({ videos: true });
  assert.equal(on.videosRequired, true); assert.equal('imagesOff' in on, false); assert.equal('videosOff' in on, false);
  // Whatever mode the reply names, the words count (the mode is ignored).
  const quick = build({ mode: 'quick', imagesOff: true, videos: true });
  assert.equal(quick.imagesOff, true); assert.equal(quick.videosRequired, true);
  // Nothing said: the request is exactly as before.
  const none = build({});
  for (const key of ['imagesOff', 'videosRequired', 'videosOff']) assert.equal(key in none, false, key);
});

test('settings: findVideos and mapChatFindImages are always on (they follow the research depth), whatever an old saved file says', () => {
  const { settingsFromSaved } = S.load('settings-from-saved.ts');
  const { DEFAULT_SETTINGS } = S.load('core/repository-settings.ts');
  assert.equal(DEFAULT_SETTINGS.findVideos, true);
  assert.equal(settingsFromSaved(null).findVideos, true);
  assert.equal(settingsFromSaved({ mapChatFindImages: true }).findVideos, true, 'an old file has no findVideos');
  assert.equal(settingsFromSaved({ findVideos: false }).findVideos, true);
  assert.equal(settingsFromSaved({ mapChatFindImages: false }).mapChatFindImages, true);
  assert.equal(settingsFromSaved(null).mapChatFindImages, true);
});

test('settings: autoShortResearch and maxAutoCalls default to off / 300, no researchDepth setting, an old file loads the defaults, bad values fall back', () => {
  const { settingsFromSaved } = S.load('settings-from-saved.ts');
  const { DEFAULT_SETTINGS } = S.load('core/repository-settings.ts');
  assert.equal('researchDepth' in DEFAULT_SETTINGS, false); assert.equal(DEFAULT_SETTINGS.autoShortResearch, false); assert.equal(DEFAULT_SETTINGS.maxAutoCalls, 300);
  for (const old of [null, {}, { findVideos: false }]) {
    const loaded = settingsFromSaved(old);
    assert.deepEqual([loaded.researchDepth, loaded.autoShortResearch, loaded.maxAutoCalls], [undefined, false, 300]);
  }
  for (const depth of ['fast', 'normal', 'deep']) assert.equal('researchDepth' in settingsFromSaved({ researchDepth: depth }), false, `a saved ${depth} is ignored`);
  for (const calls of [100, 300, 600, 1000]) assert.equal(settingsFromSaved({ maxAutoCalls: calls }).maxAutoCalls, calls);
  assert.equal(settingsFromSaved({ maxAutoCalls: '600' }).maxAutoCalls, 600, 'a number saved as text');
  assert.equal(settingsFromSaved({ autoShortResearch: true }).autoShortResearch, true);
  for (const bad of [0, -1, 250, 1e9, NaN, 'many', null, {}]) assert.equal(settingsFromSaved({ maxAutoCalls: bad }).maxAutoCalls, 300, String(bad));
  for (const bad of ['true', 1, null, 'yes']) assert.equal(settingsFromSaved({ autoShortResearch: bad }).autoShortResearch, false, String(bad));
});

test('the map chat call limit is set and read through the module; a bad value falls back to 300; bookCallCap takes the setting as its minimum', () => {
  const chain = S.load('core/map-chat-chain.ts');
  const { bookCallCap } = S.load('core/book-pipeline/estimate.ts');
  try {
    assert.equal(chain.mapChatAutoMaxCalls(), 300);
    for (const calls of [100, 600, 1000]) { chain.setMapChatAutoMaxCalls(calls); assert.equal(chain.mapChatAutoMaxCalls(), calls); }
    for (const bad of [0, -5, 1.5, NaN]) { chain.setMapChatAutoMaxCalls(bad); assert.equal(chain.mapChatAutoMaxCalls(), 300, String(bad)); }
  } finally {
    chain.setMapChatAutoMaxCalls(300);
  }
  assert.equal(bookCallCap(2, 1000), 1000, 'a small book never goes under the setting');
  assert.ok(bookCallCap(2, 100) >= 100);
  assert.equal(bookCallCap(2), 300, 'no setting: the default limit');
  assert.ok(bookCallCap(20, 100) > 100, 'a large book still gets its estimate-based cap');
});

test('topic chat one-time words behave like the map chat: images/imagesOff/videos/videosOff of the reply win for that run only', () => {
  const src = ['view.ts', 'multi-research.ts', 'topic-chat-work.ts'].map(f => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map', f), 'utf8')).join('\n');
  // The topic chat reply goes through the same action schema and planFor.
  const run = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/topic-chat-run.ts'), 'utf8');
  assert.match(run, /planFor\(/);
  const topicChat = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/topic-chat-request.ts'), 'utf8');
  const at = topicChat.indexOf('async runTopicChatAction');
  const body = topicChat.slice(at, at + 4000);
  assert.match(body, /action\.images \? \{ visualMode: "on" as const \} : action\.imagesOff \? \{ visualMode: "off" as const \}/);
  assert.match(body, /action\.videos \? \{ videoMode: "on" as const \} : action\.videosOff \? \{ videoMode: "off" as const \}/);
  // The words of this run win over the settings (switchesFor spreads them last) and are never written to settings.
  const { view } = fixture(true, false);
  const once = view.researchRun.switchesFor({ visualMode: 'off', videoMode: 'on' });
  assert.deepEqual([once.visualMode, once.videoMode], ['off', 'on']);
  assert.deepEqual([view.plugin.settings.mapChatFindImages, view.plugin.settings.findVideos], [true, false]);
  assert.doesNotMatch(body, /settings\.(mapChatFindImages|findVideos)\s*=/);
  // The map chat batch applies the same words with the same precedence (required wins over off).
  assert.match(src, /request\.imagesOff && !request\.imagesRequired \? \{ visualMode: "off" as const \}/);
});

// ---- One model and one reasoning level -----------------------------------------------------------------------------
// Every AI entry uses the one shared pair, read through currentModelChoice() (or a choice fixed from it for a run).
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const productFiles = () => {
  const walk = dir => fs.readdirSync(path.resolve(__dirname, '..', dir), { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(`${dir}/${entry.name}`) : entry.name.endsWith('.ts') ? [`${dir}/${entry.name}`] : []);
  return ['ai', 'core', 'experiences', 'ui'].flatMap(walk).concat(fs.readdirSync(path.resolve(__dirname, '..')).filter(name => name.endsWith('.ts')));
};

test('parity: only the settings and their resolver read the stored model and level; everything else asks for the current choice', () => {
  const owners = ['experiences/visual-map/model-choices.ts', 'core/repository-settings.ts', 'core/model-settings-migration.ts', 'settings-from-saved.ts',
    // New notes are stamped with the model they are made under.
    'repository.ts', 'experiences/visual-map/book-structure-port.ts'];
  const readers = productFiles().filter(file => /\bcliModel\b|\bcliReasoning\b/.test(read(file)));
  assert.deepEqual(readers.filter(file => !owners.includes(file)), []);
  assert.deepEqual(owners.filter(file => !readers.includes(file)), [], 'an owner that no longer reads them leaves this list');
});

test('parity: the separate tree, web and picture settings live on only in the migration', () => {
  const left = productFiles().filter(file => /\btreeModel\b|\btreeReasoning\b|\bresearchModel\b|\bimageSearchModel\b|treeModelChoice/.test(read(file)));
  assert.deepEqual(left, ['core/model-settings-migration.ts']);
});

test('parity: the chat picture search chooses its model itself (none with web research off); a found picture is looked at on the chat\'s model', () => {
  const { ChatImageWrites } = S.load('experiences/visual-map/chat-image-writes.ts', { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } });
  const models = (model, settings = {}) => ({ ...ChatImageWrites.prototype.models.call({ host: { plugin: { settings }, modelChoice: () => ({ model, reasoning: 'low' }) } }) });
  assert.deepEqual(models('claude:opus'), { search: 'claude:sonnet', look: 'claude:opus', lookReasoning: 'low' });
  assert.deepEqual(models('claude:opus', { webResearch: false }), { search: null, look: 'claude:opus', lookReasoning: 'low' });
});

// ---- the proofread of card research has one place (packet 4a) ----
const sourceFiles = dir => require('node:fs').readdirSync(require('node:path').join(__dirname, '..', dir), { withFileTypes: true }).flatMap(entry => entry.isDirectory() && !['node_modules', 'tests', '.git'].includes(entry.name) ? sourceFiles(require('node:path').join(dir, entry.name)) : entry.name.endsWith('.ts') ? [require('node:path').join(dir, entry.name)] : []);
const readSource = file => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');

test('the proofread and fix are started only by the shared research run (research-proof.ts) and by 核對 (note-check-run.ts), which share one front part', () => {
  const owners = ['experiences/visual-map/research-proof.ts'], CHECK = 'experiences/visual-map/note-check-run.ts';
  // 核對 finds the pages and the sentences with the same code as the proofread, and has nothing of the part that puts things right by itself.
  for (const file of [...owners, CHECK]) assert.equal([...readSource(file).matchAll(/\bpagesAndSentences\(/g)].length > 0, true, file);
  assert.doesNotMatch(readSource(CHECK), /\b(runNoteProof|applyNoteProof)\b/);
  for (const file of sourceFiles('.')) {
    if (file.startsWith('core/steps/research-proof/') || owners.includes(file) || file === CHECK) continue;
    assert.doesNotMatch(readSource(file), /\b(runNoteProof|runNoteFix|fetchProofSources|applyNoteProof)\b/, `${file} must not start a proofread`);
  }
  const run = readSource('experiences/visual-map/card-research.ts');
  const proof = readSource('experiences/visual-map/research-proof.ts');
  const start = run.indexOf('async run(');
  const proofread = proof.indexOf('async proofread(');
  assert.ok(start > 0 && proofread > 0);
  for (const name of ['runNoteProof', 'runNoteFix']) assert.equal([...proof.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].length, 1, `${name} is called once, in the proofread`);
  // The run of a card is the only caller of the proofread, after the write, and never for the book, or for any but Quick with 「寫完自動核對」 (`checksAfterWriting`).
  assert.equal([...`${run}\n${proof}`.matchAll(/\.proofread\(/g)].length, 1);
  const call = run.slice(start);
  assert.match(call, /!options\.pipeline && proofPorts && context\.mode === "task" && checksAfterWriting\(context\)/);
  assert.ok(call.indexOf('step: "written"') < call.indexOf('proof().proofread('), 'written before the proofread');
  assert.ok(call.indexOf('proof().proofread(') < call.indexOf('charts().queue('), 'charts after the proofread');
});

test('the plugin gives the run its proof port, and every card-research entry in the view goes through topicRuns.start(..., "research")', () => {
  assert.match(readSource('main.ts'), /proof: \(\) => \(\{[\s\S]*?aiCalls: \(\) => this\.aiCalls[\s\S]*?timeoutMs: \(\) => this\.settings\.aiTaskTimeoutMinutes \* 60_000/);
  const view = readSource('experiences/visual-map/view.ts') + readSource('experiences/visual-map/research-run.ts');
  assert.equal([...view.matchAll(/topicRuns\.start\([^,]+, "research"/g)].length, 1, 'one research start in the view');
  // Nothing else asks the AI for card research in task mode outside the shared run.
  for (const file of sourceFiles('.')) {
    if (file === 'experiences/visual-map/card-research.ts') continue;
    assert.doesNotMatch(readSource(file), /onProofWritten\?\./, `${file}`);
  }
});

// ---- the picture search of a researched card has one place (packet 9) ----
test('the picture search of a researched card is started only by the shared research run, writes after the proofread and before the charts, never for the book', () => {
  const run = readSource('experiences/visual-map/card-research.ts');
  const image = readSource('experiences/visual-map/research-image.ts');
  const all = `${run}\n${image}`;
  assert.equal([...all.matchAll(/\.findImage\(/g)].length, 1, 'one start, in the run of a card');
  assert.equal([...all.matchAll(/\.ports\.image\?\.\(\)/g)].length, 3, 'the port is read in three places');
  assert.match(run, /placeCitedPictures\([^;]*pictures: this\.ports\.image\?\.\(\)/, 'the third is the same check for a 淺研究 of one call');
  assert.match(run, /return placeChosenPictures\([^;]*this\.ports\.image\?\.\(\), signal\);/, 'the second only checks that the pictures of the source pages load: it searches nothing');
  assert.doesNotMatch(readSource('experiences/visual-map/page-picture-run.ts'), /\.search\(/);
  assert.equal([...all.matchAll(/\bports\.search\(/g)].length, 1, 'one search call, in findImage');
  assert.equal([...all.matchAll(/researchImageQuery\(/g)].length, 1, 'the one query builder');
  const start = run.indexOf('async run(');
  const call = run.slice(start);
  assert.match(call, /!options\.pipeline &&\s+imagePorts &&\s+context\.visualMode === "on" &&[\s\S]{0,80}\(context\.switches\?\.web \?\? this\.ports\.settings\(\)\.webResearch\) !== false &&\s+\(result\.pictureSlots\?\.length \|\| !this\.host\.image\(\)\.picturesIn\(written\.detail, path\)\.local\)/);
  assert.match(call, /if \(!controller\.signal\.aborted && options\.charts\)\s+this\.host\.charts\(\)\.queue\(/, 'Stop starts no chart call');
  assert.match(call, /beforeWrite: signal => textOver\.then\(/, 'the search may run during the proofread, its write may not');
  assert.ok(call.indexOf('proof().proofread(') < call.indexOf('textDone();'), 'the picture is written after the proofread');
  assert.ok(call.indexOf('image().findImage(') < call.indexOf('charts().queue('), 'charts come after the picture search');
  assert.ok(call.indexOf('step: "written"') < call.indexOf('image().findImage('), 'written before the picture search');
  // The words of the search: only what researchImageQuery returns, and it takes the two titles.
  assert.match(image, /const query = researchImageQuery\(parentTitle, saved\.title\);/);
  assert.match(image, /ports\.search\(query, input\.model, own\.signal, \{/);
  // No other file starts it or reads its port; the plugin gives the port.
  for (const file of sourceFiles('.')) {
    if (file === 'experiences/visual-map/card-research.ts') continue;
    assert.doesNotMatch(readSource(file), /\.findImage\(|ports\.image\b|onImageWritten\?\./, `${file}`);
  }
  assert.match(readSource('main.ts'), /image: \(\) => \(\{[\s\S]*?search: \(query, model, signal, run\) => this\.searchImages\(query, model, signal, run\)[\s\S]*?timeoutMs: \(\) => this\.settings\.aiTaskTimeoutMinutes \* 60_000/);
  // The image search step has three callers: the map chat's two finders, for pictures in the note and for covers (chat-turns.ts and view.ts only hand it on) and this port.
  const callers = sourceFiles('.').filter(file => /\bsearchImages\(/.test(readSource(file)) && !file.startsWith('core/steps/book-pipeline/')).sort();
  assert.deepEqual(callers, ['experiences/visual-map/chat-cover-finder.ts', 'experiences/visual-map/chat-image-finder.ts', 'experiences/visual-map/chat-turns.ts', 'experiences/visual-map/view.ts', 'main.ts']);
});
