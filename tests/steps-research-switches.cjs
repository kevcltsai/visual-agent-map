// The four research switches (上網研究 / 找圖 / 找影片 / 圖表): one setting each, read by every research entry.
// Web on = the research really searches; web off = no web tool at all, and no images or videos.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');

const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
const { aiModeOptions } = load('experiences/visual-map/ai-mode.ts');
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

test('the switch rows: one setting each, saved on press; images and videos greyed with the web off, their values kept', () => {
  const { researchSwitchItems } = S.load('experiences/visual-map/web-switch.ts', { obsidian: S.obsidian });
  let saved = 0;
  const plugin = { settings: { ...DEFAULT_SETTINGS }, saveSettings: async () => { saved++; } };
  const items = () => researchSwitchItems(plugin);
  const KNOWN = ['web', 'images', 'videos', 'charts', 'plan'];
  const row = key => items().find(item => item.key === key);
  assert.deepEqual(S.plain(items().map(item => item.key).filter(key => KNOWN.includes(key))), KNOWN);
  assert.ok(KNOWN.slice(0, 4).every(key => row(key).checked && !row(key).disabled));
  row('web').toggle();
  assert.equal(plugin.settings.webResearch, false);
  assert.equal(saved, 1);
  assert.deepEqual(KNOWN.map(key => row(key).disabled), [false, true, true, false, true]);
  assert.equal(plugin.settings.mapChatFindImages, true);
  row('charts').toggle();
  assert.equal(plugin.settings.addDiagramsAfterResearch, false);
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
