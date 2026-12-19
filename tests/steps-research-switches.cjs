// The four research switches (上網研究 / 找圖 / 找影片 / 圖表): one setting each, read by every research entry.
// Web on = the research really searches; web off = no web tool at all, and no images or videos.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');

const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
const { aiModeOptions, briefOptions, researchContext } = load('experiences/visual-map/ai-mode.ts');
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

test('the switch row: 上網研究 alone, saved on press; pictures, videos and charts follow the depth and a saved off is dropped (the next full research says so once)', () => {
  const { researchSwitchItems } = S.load('experiences/visual-map/web-switch.ts', { obsidian: S.obsidian });
  const { researchSwitchesDropped } = load('settings-from-saved.ts');
  let saved = 0;
  const plugin = { settings: { ...DEFAULT_SETTINGS }, saveSettings: async () => { saved++; } };
  const items = () => researchSwitchItems(plugin);
  assert.deepEqual(S.plain(items().map(item => item.key)), ['web']);
  assert.ok(items()[0].checked && !items()[0].disabled);
  items()[0].toggle();
  assert.equal(plugin.settings.webResearch, false);
  assert.equal(saved, 1);
  assert.equal(items()[0].checked, false);
  const old = { mapChatFindImages: false, findVideos: false, addDiagramsAfterResearch: false };
  const now = settingsFromSaved(old);
  assert.deepEqual([now.mapChatFindImages, now.findVideos, now.addDiagramsAfterResearch], [true, true, true]);
  assert.equal(researchSwitchesDropped(old), true);
  assert.equal(researchSwitchesDropped({ findVideos: false }), true);
  assert.equal(researchSwitchesDropped({ webResearch: false }), false);
  assert.equal(researchSwitchesDropped(null), false);
  assert.equal(now.researchSwitchesDropped, true, 'the next full research says so');
  assert.equal(settingsFromSaved({ ...now }).researchSwitchesDropped, true, 'kept until it is said');
  assert.equal(researchSwitchesDropped({ ...now, researchSwitchesDropped: undefined }), false, 'saved again, not said twice');
  assert.equal(settingsFromSaved({ webResearch: false }).researchSwitchesDropped, undefined);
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
  assert.equal(researchContext(briefOptions(fast), true).addCharts, true, '快速研究');
  assert.equal(researchContext(briefOptions(aiModeOptions(true, true, 'fast', false, true)), true).addCharts, true, 'without the web too');
  assert.equal(researchContext(aiModeOptions(true, true, 'normal', true, true), true).addCharts, true);
  assert.equal(researchContext(briefOptions(fast), false).addCharts, false, 'a caller with charts off');
});
