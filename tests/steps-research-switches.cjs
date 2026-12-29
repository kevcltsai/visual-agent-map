// The four research switches (上網研究 / 找圖 / 找影片 / 圖表): one setting each, read by every research entry.
// Web on = the research really searches; web off = no web tool at all, and no images or videos.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');

const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
const { aiModeOptions, quickOptions, researchContext } = load('experiences/visual-map/ai-mode.ts');
const { settingsFromSaved } = load('settings-from-saved.ts');
const { DEFAULT_SETTINGS } = load('core/repository-settings.ts');

const MODEL = 'gpt-6-luna';
const reply = JSON.stringify({ summary: 'S', detail: '## Overview\nBody', suggestions: [], visualReferences: [] });

function service(options = {}) {
  const calls = [];
  const runtime = { runTask: async (prompt, _model, _effort, _schema, controls) => { calls.push({ prompt, controls }); return reply; } };
  const instance = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false,
    codexRuntime: () => runtime, claudeRuntime: () => runtime, ...options
  });
  return { instance, calls };
}
const context = (extra = {}) => ({
  title: 'Topic', summary: 'Sum', rules: '', detail: '', task: 'Do the task', ancestors: '', sourceContext: '',
  mode: 'task', outputLanguage: 'en', ...extra
});
const run = async (input, options) => {
  const rig = service(options);
  const result = await rig.instance.askModel(input, MODEL, 'low');
  return { result, call: rig.calls[0], calls: rig.calls };
};

test('webResearch: on by default, on for an old data.json, a saved off stays off', () => {
  assert.equal(DEFAULT_SETTINGS.webResearch, true);
  assert.equal(settingsFromSaved(null).webResearch, true);
  assert.equal(settingsFromSaved({ findVideos: false }).webResearch, true);
  assert.equal(settingsFromSaved({ webResearch: false }).webResearch, false);
});

test('mode options: web on searches; web off is a local quick run with no images or videos; both carry the switches of this run', () => {
  const on = aiModeOptions(true, true, 'normal', true, false);
  assert.equal(on.researchMode, 'research');
  assert.deepEqual({ ...on.switches }, { web: true, charts: false });
  const off = aiModeOptions(true, true, 'normal', false, true);
  assert.equal(off.researchMode, 'local');
  assert.equal(off.mapAiMode, 'quick');
  assert.equal(off.visualMode, 'off');
  assert.equal(off.videoMode, 'off');
  assert.deepEqual({ ...off.switches }, { web: false, charts: true });
});

test('switch on: the research is told to search; no switch keeps the old judgement wording', async () => {
  const forced = await run(context({ ...aiModeOptions(false, false) }));
  const judged = await run(context({ researchMode: 'research', researchDepth: 'normal', visualMode: 'off', searchOptional: true }));
  assert.notEqual(forced.call.prompt, judged.call.prompt);
  assert.match(forced.call.prompt, /Search the web before you answer/);
  assert.doesNotMatch(judged.call.prompt, /Search the web before you answer/);
  assert.equal(forced.call.controls.webSearch, true);
  assert.equal(forced.call.controls.optionalWebSearch, true, 'no retry and no failure when nothing was searched');
});

test('switch off: an entry that asks for research without switches still gets no web tool (live setting)', async () => {
  const { call } = await run(
    context({ researchMode: 'research', researchDepth: 'normal', visualMode: 'auto', videoMode: 'on', searchOptional: true }),
    { webAllowed: () => false }
  );
  assert.equal(call.controls.webSearch, false);
  assert.ok(!call.controls.webSearchOnly);
  assert.match(call.prompt, /Do not search the web/);
  assert.match(call.prompt, /unverified/i, 'volatile figures are marked');
});

test('the switches taken when the research started win over a later change of the setting', async () => {
  const started = await run(context({ ...aiModeOptions(false, false) }), { webAllowed: () => false });
  assert.equal(started.call.controls.webSearch, true);
  const offAtStart = await run(context({ ...aiModeOptions(true, true, 'normal', false, true) }), { webAllowed: () => true });
  assert.equal(offAtStart.call.controls.webSearch, false);
});

test('charts: the switch taken at the start decides; without one the live setting does', () => {
  const { instance } = service({ diagramsEnabled: () => false });
  const input = context({ addCharts: true, researchMode: 'local', styleSelection: undefined });
  assert.equal(instance.chartEligible(input), false);
  assert.equal(instance.chartEligible({ ...input, switches: { web: true, charts: true } }), true);
  const on = service({ diagramsEnabled: () => true }).instance;
  assert.equal(on.chartEligible(input), true);
  assert.equal(on.chartEligible({ ...input, switches: { web: true, charts: false } }), false);
});

test('the switch row: 上網研究 and the three of a quick research, off until turned on, saved on press and kept', () => {
  const { researchSwitchItems } = S.load('experiences/visual-map/web-switch.ts', { obsidian: S.obsidian });
  let saved = 0;
  const plugin = { settings: { ...DEFAULT_SETTINGS }, saveSettings: async () => { saved++; } };
  const items = () => researchSwitchItems(plugin);
  const on = () => S.plain(items().map(item => [item.key, item.quick, item.checked, item.disabled]));
  assert.deepEqual(on(), [['web', false, true, false], ['images', true, false, false], ['videos', true, false, false], ['proof', true, false, false]]);
  items()[1].toggle(); items()[3].toggle();
  assert.equal(saved, 2);
  const kept = settingsFromSaved(JSON.parse(JSON.stringify(plugin.settings)));
  assert.deepEqual([kept.quickFindImages, kept.quickFindVideos, kept.quickProof], [true, false, true]);
  items()[0].toggle();
  assert.deepEqual(on(), [['web', false, false, false], ['images', true, true, true], ['videos', true, false, true], ['proof', true, true, true]], 'without the web they wait, their values stay');
  const old = { mapChatFindImages: false, findVideos: false, addDiagramsAfterResearch: false };
  const now = settingsFromSaved(old);
  assert.deepEqual([now.mapChatFindImages, now.findVideos, now.addDiagramsAfterResearch], [true, true, true]);
  assert.deepEqual([now.quickFindImages, now.quickFindVideos, now.quickProof], [false, false, false]);
});

test('快速研究 does what the user turned on and nothing more: each switch alone, all, none, and without the web', () => {
  const { writesForCheck } = load('ai/types.ts');
  const { quickResearchCalls } = load('core/research-calls.ts');
  const does = (more, none) => {
    const run = quickOptions({ ...DEFAULT_SETTINGS, ...more }, none);
    assert.equal(run.researchDepth, 'fast');
    return [run.visualMode, run.videoMode, writesForCheck(run), !!run.switches.briefPictures].map(String).join(' ');
  };
  assert.equal(does({}), 'off off false true');
  assert.equal(does({ quickFindImages: true }), 'on off false true');
  assert.equal(does({ quickFindVideos: true }), 'off on false true');
  assert.equal(does({ quickProof: true }), 'off off true true');
  const all = { quickFindImages: true, quickFindVideos: true, quickProof: true };
  assert.equal(does(all), 'on on true true');
  assert.equal(does(all, true), 'off on true false', 'no pictures this time');
  assert.equal(does({ ...all, webResearch: false }), 'off off false true');
  assert.equal(writesForCheck(aiModeOptions()), true, 'a full one always');
  assert.equal(writesForCheck(aiModeOptions(true, true, 'fast')), false, 'a new card\'s overview never');
  const calls = more => quickResearchCalls(10, more);
  assert.equal(calls({ quickImages: true }) - calls({}), 10);
  assert.equal(calls({ quickProof: true }) - calls({}), 40, 'the proofread in two calls, the fix and the recheck, as in a full research');
  assert.equal(calls({ web: false, quickImages: true, quickProof: true }), calls({ web: false }));
});

test('features that need the web say so and do nothing with the switch off', () => {
  const { refusedWithoutWeb } = S.load('experiences/visual-map/web-switch.ts', { obsidian: S.obsidian });
  assert.equal(refusedWithoutWeb({ webResearch: true }), false);
  assert.equal(refusedWithoutWeb({ webResearch: false }), true);
});

test('switch off: a request with no research mode set gets no web tool either', async () => {
  const { call } = await run(context({ researchDepth: 'normal', visualMode: 'auto' }), { webAllowed: () => false });
  assert.equal(call.controls.webSearch, false);
  assert.ok(!call.controls.webSearchOnly);
});

test('charts by depth: 快速研究 adds them (briefCharts), a new card\'s overview at the same depth does not, standard and deep do', () => {
  const fast = aiModeOptions(true, true, 'fast', true, true);
  assert.equal(researchContext(fast, true).addCharts, false, 'the overview of a newly expanded card');
  assert.equal(researchContext(quickOptions(DEFAULT_SETTINGS), true).addCharts, true, '快速研究');
  assert.equal(researchContext(quickOptions({ webResearch: false }), true).addCharts, true, 'without the web too');
  assert.equal(researchContext(aiModeOptions(true, true, 'normal', true, true), true).addCharts, true);
  assert.equal(researchContext(quickOptions(DEFAULT_SETTINGS), false).addCharts, false, 'a caller with charts off');
});
