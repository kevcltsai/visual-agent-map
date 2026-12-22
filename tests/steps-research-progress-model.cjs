// MS-08 P8a: every shared progress stage text carries the model that really runs the task (D4: "{0} ({1})" in English,
// "{0}・{1}" in Chinese); the chart step shows the model of the task it belongs to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const replay = require('./support-replay.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const { ResearchProgressStore, researchStepOf } = S.load('experiences/visual-map/research-progress.ts');
const { default: Plugin } = S.load('main.ts', { obsidian: S.obsidian });
const { VisualAgentMapView } = replay.load(
  'experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } },
  { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } }
);
const { t } = S.load('i18n.ts');
const view = () =>
  Object.assign(Object.create(VisualAgentMapView.prototype), { plugin: { modelLabel: id => `L:${id}` } });
const clock = { now: () => 0, setTimeout: () => 0, clearTimeout() {} };

test('the progress store keeps the model across stage, attempt and slow changes', () => {
  const store = new ResearchProgressStore(clock);
  store.begin('A.md', 'a1', 0, 'gpt-x');
  assert.equal(store.get('A.md').model, 'gpt-x');
  store.stage('A.md', 'a1', 'reading', 1);
  store.markSlow('A.md', 'a1', true, () => {});
  store.newAttempt('A.md', 'a2', 2);
  assert.equal(store.get('A.md').model, 'gpt-x');
  store.begin('B.md', 'b1', 0);
  assert.equal(store.get('B.md').model, undefined);
});

test('every stage text gains the model; an entry without one keeps the bare stage name', () => {
  const v = view();
  const base = { attemptId: 'a', startedAt: 0, stageAt: 0, slow: false };
  for (const stage of ['waiting', 'searching', 'reading', 'writing', 'charts']) {
    const bare = v.researchStageClock.researchStageText({ ...base, stage });
    const withModel = v.researchStageClock.researchStageText({ ...base, stage, model: 'm1' });
    assert.equal(withModel, t('ui.progress_stage_with_model_0_1', bare, 'L:m1'), stage);
    assert.ok(withModel.includes('L:m1'));
    assert.ok(!bare.includes('L:'));
  }
  assert.equal(v.researchStageClock.researchStageText({ ...base, stage: 'searching', query: 'q', model: 'm1' }).includes('q'), true);
});

test('the second look has its own words, counts as the proofread step and starts only from the proofread', () => {
  const store = new ResearchProgressStore(clock);
  store.begin('A.md', 'a1', 0, undefined, undefined, { list: ['lookup', 'write', 'proof', 'image'] });
  store.stage('A.md', 'a1', 'writing', 1);
  store.secondLook('A.md', 2);
  assert.equal(store.get('A.md').stage, 'writing');
  store.stage('A.md', 'a1', 'proof', 3);
  store.secondLook('A.md', 4);
  const entry = store.get('A.md');
  assert.equal(entry.stage, 'recheck');
  assert.equal(entry.stageAt, 4);
  assert.equal(JSON.stringify(researchStepOf(entry)), JSON.stringify({ index: 3, total: 4 }));
  assert.ok(view().researchStageClock.researchStageText(entry).includes(t('ui.research_stage_recheck')));
  store.secondLook('missing.md', 5);
});

test('the progress formats follow decision #14 D4 in every language', () => {
  const text = file => read(file).match(/"ui\.progress_stage_with_model_0_1": "([^"]*)"/)?.[1];
  assert.equal(text('i18n/en.ts'), '{0} ({1})');
  assert.equal(text('i18n/zh-TW.ts'), '{0}・{1}');
  assert.equal(text('i18n/zh-CN.ts'), '{0}・{1}');
});

test('counterexample: the chart step shows "Adding diagrams" with the model of the task it belongs to', async () => {
  const plugin = new Plugin();
  plugin.app = { vault: {}, fileManager: {}, workspace: { getLeavesOfType: () => [] } };
  plugin.logs = { appendLog() {} };
  plugin.mutate = async work => { await work(); };
  plugin.aiTasks = { chartEligible: () => true, chartDetail: () => new Promise(() => {}), failExchange() {} };
  plugin.addChartsAfterWrite({ path: 'A.md', context: { title: 'A' }, detail: 'body', model: 'claude:sonnet', apply: async () => true });
  const entry = plugin.researchProgress.get('A.md');
  assert.equal(entry.stage, 'charts');
  assert.equal(entry.model, 'claude:sonnet');
  assert.equal(view().researchStageClock.researchStageText(entry), t('ui.progress_stage_with_model_0_1', t('ui.research_stage_charts'), 'L:claude:sonnet'));
  plugin.abortChartJobs('A.md');
});

test('startTaskProgress takes the task model and every call site passes the model that runs the task', () => {
  const source = `${read('experiences/visual-map/view.ts')}\n${read('experiences/visual-map/selection-synthesis.ts')}`;
  const sites = [...source.matchAll(/this\.noteRecord\.startTaskProgress\(([^;]*)\);/g)].map(m => m[1]);
  // The selection synthesis moved into the run module (04b): the view site forwards the model the module passes (chosen.model).
  assert.equal(sites.length, 2);
  for (const site of sites) assert.match(site, /, (task\.model|note\.model|chosen\.model|used\.model|model)$/, site);
  assert.equal(sites.filter(site => /, model$/.test(site)).length, 1);
  assert.match(read('experiences/visual-map/selection-synthesis-run.ts'), /options\.startProgress\(chosen\.model\)/);
  // The two synthesis runs and the topic research run start their progress in the run module with the model that runs the task.
  // The two wiring lines that hand the method to the modules are set aside; their call sites are read below.
  const wiring = '    startProgress: (path, model) => this.startProgress(path, model),\n';
  const runModule = read('experiences/visual-map/topic-run.ts');
  assert.equal(runModule.split(wiring).length, 2);
  const moduleSites = [...(runModule.replaceAll(wiring, '') + read('experiences/visual-map/integrate-children.ts')).matchAll(/this\.(?:host\.)?startProgress\(([^;]*)\);/g)].map(m => m[1]);
  assert.equal(moduleSites.length, 2);
  for (const site of moduleSites) assert.match(site, /^path, (used\.model|firstModel)(, styleLabel, planSteps\(context, online, options, this\.ports\))?$/, site);
  const progress = view();
  const store = new ResearchProgressStore(clock);
  progress.plugin.researchProgress = store;
  const started = progress.noteRecord.startTaskProgress('task:merge:M.md', 'm2');
  assert.equal(store.get('task:merge:M.md').model, 'm2');
  started.end();
  assert.equal(store.get('task:merge:M.md'), undefined);
});

test('the research chip is a flex row whose stage text alone shrinks, so a narrow card keeps the step and the seconds (live check: 254px chip hid the stage)', () => {
  assert.match(read('experiences/visual-map/card-run-face.ts'), /cls: "vam-status vam-status-running vam-research-chip"/);
  const css = read('styles.css');
  assert.match(css, /\.vam-research-chip \{ display: inline-flex;/);
  assert.match(css, /\.vam-research-chip \.vam-research-step, \.vam-research-chip \.vam-research-elapsed \{ flex: none; \}/);
  assert.match(css, /\.vam-research-chip \.vam-research-stage \{ flex: 0 1 auto; min-width: 0; \}/);
});
