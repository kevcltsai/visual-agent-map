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

function fixture(findImages = true, findVideos = true, researchDepth = 'normal') {
  const calls = [];
  const view = Object.assign(Object.create(VisualAgentMapView.prototype), {
    plugin: {
      settings: { language: 'zh-TW', cliModel: 'm', mapChatFindImages: findImages, findVideos, researchDepth },
      repo: { readNote: async () => NOTE },
      topicRuns: { isBusy: () => false },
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
    detailTemplateFor: async () => ({}),
    runAgent: async (_node, _done, _fail, options, accepted) => {
      calls.push(options);
      accepted?.();
      return { finished: Promise.resolve() };
    }
  });
  return { view, calls };
}

// Every entry resolves to the settings its single-card run is started with.
const ENTRIES = (findImages = true, findVideos = true, depth = 'normal') => ({
  'topic chat / AI 探索': async () => {
    const { view, calls } = fixture(findImages, findVideos, depth);
    await view.runTopicChatResearch(NODE, NOTE, 'en', '', new AbortController().signal);
    return calls[0];
  },
  'batch card (research all / multi-select / chat / retry)': async () => {
    const { view, calls } = fixture(findImages, findVideos, depth);
    await view.researchChild(
      NODE,
      new AbortController().signal,
      () => {},
      { referenceGroups: MAP_GROUPS, ...view.modeOptions() },
      true
    );
    return calls[0];
  }
});

for (const depth of ['fast', 'normal', 'deep'])
test(`every research entry follows the research-depth setting (${depth}) for depth and charts: fast adds no charts, normal and deep leave them to the diagrams setting`, async () => {
  for (const [name, build] of Object.entries(ENTRIES(true, true, depth))) {
    const options = await build();
    assert.equal(options.researchDepth, depth, `${name}: researchDepth follows the setting`);
    assert.equal(options.addCharts, depth !== 'fast', `${name}: charts follow the depth`);
    assert.equal(options.researchMode, 'research', `${name}: the web is always available`);
  }
  assert.equal(fixture(true, true, depth).view.modeOptions().researchDepth, depth, 'modeOptions');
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

test('request level: the multi-select dialog and "retry with another provider" carry the map sources and the batch they came from', async () => {
  const sent = [];
  const { view } = fixture();
  Object.assign(view, {
    batchRequests: new Map(),
    multiResearchKey: () => 'multi',
    startMultiResearch: async request => { sent.push(request); },
    modelChoices: () => [],
    fieldLinks: () => ({}),
    openMapModal: dialog => { view.dialog = dialog; }
  });
  view.selection.replaceMulti(['a']);
  view.openMultiResearch();
  view.dialog.submit({ requirements: 'x' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].referenceGroups)), MAP_GROUPS, 'dialog: map sources');
  // The batch the dialog started is what "retry with another provider" repeats: sources and requirements stay, the model changes.
  view.batchRequests.set('multi', sent[0]);
  await view.retryWithOtherProvider([NODE], 'claude:sonnet', 'multi');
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

test('merge retry keeps the chat merge reply step, turn sources and failure line', () => {
  const { view } = fixture();
  const task = {
    mapPath: 'Map.md', mapId: 'map1', parentId: null, targetId: null, title: 'T', keepTitle: true,
    sources: [{ id: 'a', path: 'a.md' }], referenceGroups: [{ id: 'turn' }], replyStep: { step: 1 }, failedLine: () => {}
  };
  const seen = [];
  Object.assign(view, {
    mergeDrafts: { failedDraft: task, has: () => false },
    mergeOpen: false,
    startMergeDraft: (_title, _snapshot, _started, _signal, options) => { seen.push(options); return Promise.resolve(true); }
  });
  view.retryFailedMerge(task, null);
  assert.equal(seen[0].keepTitle, true);
  assert.equal(seen[0].replyStep, task.replyStep);
  assert.equal(seen[0].failedLine, task.failedLine);
  assert.deepEqual(seen[0].referenceGroups, task.referenceGroups);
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
    topicChatBusy: () => false,
    researchAllLeafKey: () => 'all-leaf',
    render: () => {},
    hydrate: async () => {},
    currentModelId: () => 'm',
    subtreePlanNodes: () => [
      { id: 'r', parentId: null, title: 'Root', summary: '', researched: true },
      { id: 'a', parentId: 'r', title: 'Topic', summary: '', researched: false }
    ],
    startMultiResearch: async (request, _retry, _settled, onOutcome) => { sent.push(request); onOutcome({ kind: 'not_started' }); }
  });
  await view.startResearchAll();
  const request = sent.at(-1);
  for (const key of ['researchMode', 'researchDepth', 'imageSearch']) assert.equal(key in request, false, `no ${key}: the batch reads the settings`);
  assert.deepEqual(JSON.parse(JSON.stringify(request.referenceGroups)), MAP_GROUPS, 'map sources');
  assert.equal(view.modeOptions().researchDepth, 'deep');
});

test('images and videos follow the find-images / find-videos settings on every research (no Quick exception); both default to on', () => {
  for (const on of [true, false]) {
    const options = aiModeOptions(on, on);
    assert.equal(options.visualMode, on ? 'on' : 'off'); assert.equal(options.videoMode, on ? 'on' : 'off');
    assert.equal(options.researchMode, 'research'); assert.equal(options.searchOptional, true);
  }
  assert.equal(aiModeOptions().videoMode, 'on', 'findVideos defaults to on'); assert.equal(aiModeOptions().visualMode, 'on');
});

test('research depth fast turns charts off only: images and videos still follow the settings', () => {
  const fast = aiModeOptions(true, true, 'fast');
  assert.equal(fast.researchDepth, 'fast'); assert.equal(fast.visualMode, 'on'); assert.equal(fast.videoMode, 'on');
  assert.equal(aiModeOptions(false, true, 'fast').visualMode, 'off'); assert.equal(aiModeOptions(true, false, 'fast').videoMode, 'off');
});

test('every research entry in the view builds its mode settings through modeOptions; aiModeOptions is called only inside it', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const calls = [...src.matchAll(/aiModeOptions\(/g)].map(m => m.index);
  const inside = calls.filter(at => /private modeOptions\(\): AiModeOptions/.test(src.slice(Math.max(0, at - 260), at)));
  assert.equal(calls.length, inside.length, 'aiModeOptions is only called inside modeOptions');
  assert.equal(inside.length, 1);
  const uses = [...src.matchAll(/this\.modeOptions\(/g)].length;
  // topic chat, outline import (new map, into a map), expand new subtopics, batch choices, chat builder.
  assert.ok(uses >= 6, `modeOptions is used by every research entry (found ${uses})`);
  // The setting is read in one place only.
  assert.equal([...src.matchAll(/settings\.researchDepth|researchDepth \} = this\.plugin\.settings/g)].length, 1, 'only modeOptions reads it');
  // The brief research of new subtopics asks for charts like every research; the depth rule in researchChild turns them off for "fast".
  assert.match(src, /\{ \.\.\.pendingOptions, sharedReferenceCondense: sources\.sharedCondense \},\s*true,/, 'brief research passes charts true');
  assert.equal([...src.matchAll(/researchDepth !== "fast"/g)].length, 2, 'researchChild and the topic chat apply the depth rule');
});

test('chat one-time words: imagesOff, videos and videosOff become imagesOff, videosRequired and videosOff on every request; nothing is saved', () => {
  const { chatResearchRequest, withChatImages } = S.load('core/map-chat-plan.ts');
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
  // "No pictures this time" is not turned back on by the chat's find-images default.
  const withFlag = withChatImages([{ ...action, imagesOff: true }, { ...action }, { ...action, mode: 'quick' }], true);
  assert.equal(withFlag[0].images, false);
  assert.equal(withFlag[1].images, true);
  assert.equal(withFlag[2].images, true, 'a Quick-named reply is still researched with images');
});

test('settings: findVideos defaults to on, an old saved file without it loads as on, an old mapChatFindImages false stays false', () => {
  const { settingsFromSaved } = S.load('settings-from-saved.ts');
  const { DEFAULT_SETTINGS } = S.load('core/repository-settings.ts');
  assert.equal(DEFAULT_SETTINGS.findVideos, true);
  assert.equal(settingsFromSaved(null).findVideos, true);
  assert.equal(settingsFromSaved({ mapChatFindImages: true }).findVideos, true, 'an old file has no findVideos');
  assert.equal(settingsFromSaved({ findVideos: false }).findVideos, false);
  assert.equal(settingsFromSaved({ mapChatFindImages: false }).mapChatFindImages, false, 'the old chat switch stays off after load');
  assert.equal(settingsFromSaved({ mapChatFindImages: false }).findVideos, true, 'and does not turn videos off');
  assert.equal(settingsFromSaved(null).mapChatFindImages, true);
});

test('settings: researchDepth, autoShortResearch and maxAutoCalls default to normal / off / 300, an old file loads the defaults, bad values fall back', () => {
  const { settingsFromSaved } = S.load('settings-from-saved.ts');
  const { DEFAULT_SETTINGS } = S.load('core/repository-settings.ts');
  assert.equal(DEFAULT_SETTINGS.researchDepth, 'normal'); assert.equal(DEFAULT_SETTINGS.autoShortResearch, false); assert.equal(DEFAULT_SETTINGS.maxAutoCalls, 300);
  for (const old of [null, {}, { findVideos: false }]) {
    const loaded = settingsFromSaved(old);
    assert.deepEqual([loaded.researchDepth, loaded.autoShortResearch, loaded.maxAutoCalls], ['normal', false, 300]);
  }
  for (const depth of ['fast', 'normal', 'deep']) assert.equal(settingsFromSaved({ researchDepth: depth }).researchDepth, depth);
  for (const calls of [100, 300, 600, 1000]) assert.equal(settingsFromSaved({ maxAutoCalls: calls }).maxAutoCalls, calls);
  assert.equal(settingsFromSaved({ maxAutoCalls: '600' }).maxAutoCalls, 600, 'a number saved as text');
  assert.equal(settingsFromSaved({ autoShortResearch: true }).autoShortResearch, true);
  for (const bad of ['slow', '', 5, null, {}, 'Deep']) assert.equal(settingsFromSaved({ researchDepth: bad }).researchDepth, 'normal', String(bad));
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
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  // The topic chat reply goes through the same action schema and planFor.
  const run = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/topic-chat-run.ts'), 'utf8');
  assert.match(run, /planFor\(/);
  const at = src.indexOf('private async runTopicChatAction');
  const body = src.slice(at, at + 4000);
  assert.match(body, /action\.images \? \{ visualMode: "on" as const \} : action\.imagesOff \? \{ visualMode: "off" as const \}/);
  assert.match(body, /action\.videos \? \{ videoMode: "on" as const \} : action\.videosOff \? \{ videoMode: "off" as const \}/);
  // The override is spread after the settings (so it wins) and never written to settings.
  assert.match(src, /\.\.\.this\.modeOptions\(\),\s*\.\.\.once,/);
  assert.doesNotMatch(body, /settings\.(mapChatFindImages|findVideos)\s*=/);
  // The map chat batch applies the same words with the same precedence (required wins over off).
  assert.match(src, /request\.imagesOff && !request\.imagesRequired \? \{ visualMode: "off" as const \}/);
});
