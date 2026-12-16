// 「先做企劃再查」 (2026-12-14): off by default. Off: two or more cards still get the division of labour, nothing is looked up
// point by point. On: every card gets its points and they are looked up, one card and knowledge trees included.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const S = require('./support.cjs');
const { fast, harness, raHarness, goodPlan, allIds, startRaw, found, figures } = require('./support-research-plan.cjs');

const { aiModeOptions } = load('experiences/visual-map/ai-mode.ts');
const { settingsFromSaved } = load('settings-from-saved.ts');
const { DEFAULT_SETTINGS } = load('core/repository-settings.ts');
const POINT = /要點：p|Point to cover:p/;
const EACH = /look up each point|逐點上網查/i;

test('the setting: off by default and for an old data.json; a saved on stays on; the web switch off turns it off for the run', () => {
  assert.equal(DEFAULT_SETTINGS.planThenSearch, false);
  assert.equal(settingsFromSaved(null).planThenSearch, false);
  assert.equal(settingsFromSaved({ planThenSearch: true }).planThenSearch, true);
  assert.equal(aiModeOptions(true, true, 'normal', true, true, true).switches.plan, true);
  assert.ok(!aiModeOptions(true, true, 'normal', false, true, true).switches.plan);
  assert.ok(!aiModeOptions().switches.plan);
});

test('the fifth switch row: saved on press, greyed with the web off', () => {
  const { researchSwitchItems } = S.load('experiences/visual-map/web-switch.ts', { obsidian: S.obsidian });
  const plugin = { settings: { ...DEFAULT_SETTINGS }, saveSettings: async () => {} };
  const row = () => researchSwitchItems(plugin).find(item => item.key === 'plan');
  assert.equal(row().key, 'plan');
  assert.equal(row().checked, false);
  row().toggle();
  assert.equal(plugin.settings.planThenSearch, true);
  plugin.settings.webResearch = false;
  assert.equal(row().disabled, true);
});

test('off, several cards: one plan divides the work, no points in the brief', async () => {
  const h = await fast();
  h.host.settings.planThenSearch = false;
  await h.start(); await h.finished();
  assert.equal(h.planCalls.length, 1);
  // Each card still looks up once before it is written, without points; the parent only combines.
  assert.deepEqual(h.looks.map(entry => entry.title).sort(), ['Kid1', 'Kid2']);
  assert.ok(h.looks.every(entry => !POINT.test(entry.request.scope)));
  assert.equal(h.state().succeeded, 3);
  for (const entry of h.asks) {
    assert.match(entry.planBrief, /Q (Root|Kid\d)/, 'the division of labour is kept');
    // The card that combines the ones below searches nothing and keeps the judgement it must make.
    if (entry.title !== 'Root') assert.doesNotMatch(entry.planBrief, POINT);
    assert.doesNotMatch(entry.planBrief, EACH);
  }
});

test('on, one card: its own plan call, then one write that looks up each point', async () => {
  const h = await harness({ plan: goodPlan });
  h.select([h.kids[1].id]); await startRaw(h); await h.finished();
  assert.equal(h.planCalls.length, 1);
  assert.equal(h.asks.length, 1);
  assert.match(h.asks[0].planBrief, POINT);
  assert.match(h.asks[0].planBrief, EACH);
});

test('on, one card with a look-up step: the look-up reads the points and is told to check each; the offline writer is not', async () => {
  const h = await fast({ plan: goodPlan });
  h.select([h.kids[1].id]); await startRaw(h); await h.finished();
  assert.equal(h.looks.length, 1);
  assert.match(h.looks[0].request.scope, POINT);
  assert.match(h.looks[0].request.scope, EACH);
  assert.match(h.asks[0].planBrief, POINT);
  assert.doesNotMatch(h.asks[0].planBrief, EACH);
});

test('off, one card: no plan call', async () => {
  const h = await harness({ plan: goodPlan });
  h.host.settings.planThenSearch = false;
  h.select([h.kids[1].id]); await startRaw(h); await h.finished();
  assert.equal(h.planCalls.length, 0);
});

test('research all on a knowledge tree: on plans it and looks every lower card up by its points; off looks it up from the outline', async () => {
  for (const on of [true, false]) {
    const h = await fast({ make: raHarness, knowledge: true });
    h.host.settings.planThenSearch = on;
    await h.view.researchAll.startResearchAll();
    assert.equal(h.planCalls.length, on ? 1 : 0, `plan calls, switch ${on}`);
    assert.ok(h.looks.length > 0, `look-ups, switch ${on}`);
    assert.equal(h.looks.some(entry => POINT.test(entry.request.scope)), on, `points, switch ${on}`);
  }
});

test('research all on a knowledge tree with the switch on leaves a card that is already researched alone', async () => {
  const h = await fast({ make: raHarness, knowledge: true, children: 3 });
  h.view.notes.get(h.kids[0].id).status = 'completed';
  await h.view.researchAll.startResearchAll();
  assert.ok(h.asks.length > 0);
  assert.ok(!h.asks.some(entry => entry.title === 'Kid1'), 'the researched card is not written again');
  assert.ok(!h.looks.some(entry => entry.title === 'Kid1'));
});

test('with the switch on, a card researched alone again follows its stored plan instead of planning twice', async () => {
  const h = await fast({ children: 2 });
  await h.start();
  await h.finished();
  const planned = h.planCalls.length;
  h.view.notes.get(h.kids[0].id).status = 'idea';
  h.asks.length = 0;
  h.select([h.kids[0].id]);
  await startRaw(h);
  await h.finished();
  assert.equal(h.planCalls.length, planned);
  assert.deepEqual(h.asks.map(entry => entry.title), ['Kid1']);
});
