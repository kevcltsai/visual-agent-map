// onboarding/coverage.json must list every chat action, map run action and first-screen tile, and nothing else.
// A failure means the beginner examples may no longer match what the product can do: use the vam-onboarding skill.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support-replay.cjs');

const root = path.resolve(__dirname, '..');
const NOT_SHOWN = new Set(['advanced', 'housekeeping', 'internal', 'no-room']);
const step = load('core/steps/map-chat/step.ts');
const tiles = load('experiences/visual-map/map-chat-examples.ts').MAP_CHAT_EXAMPLES;
const table = JSON.parse(fs.readFileSync(path.join(root, 'onboarding/coverage.json'), 'utf8'));
const SKILL = 'Use the vam-onboarding skill.';

const wanted = () => [
  ...step.MAP_CHAT_ACTION_KINDS.map(k => `action:${k}`),
  ...step.MAP_RUN_ACTIONS.map(a => `run:${a}`),
  ...tiles.map(t => `tile:${t.thumb}`)
];
const diff = (a, b) => a.filter(x => !b.includes(x));

test('onboarding coverage: every chat action, run action and tile has a row, and no row is stale', () => {
  const have = table.rows.map(r => r.id);
  assert.equal(new Set(have).size, have.length, `duplicate rows in onboarding/coverage.json. ${SKILL}`);
  const missing = diff(wanted(), have);
  assert.deepEqual(missing, [], `Not in onboarding/coverage.json (new ability?): ${missing.join(', ')}. ${SKILL}`);
  const stale = diff(have, wanted());
  assert.deepEqual(stale, [], `In onboarding/coverage.json but gone from the product: ${stale.join(', ')}. ${SKILL}`);
});

test('onboarding coverage: each row is shown by a known scenario or has a fixed reason', () => {
  for (const row of table.rows) {
    if (row.id.startsWith('tile:')) {
      assert.ok(row.scenario === null || table.scenarios.includes(row.scenario), `${row.id}: unknown scenario. ${SKILL}`);
      continue;
    }
    const shown = Array.isArray(row.shown) && row.shown.length > 0;
    assert.ok(shown !== (row.notShown !== undefined), `${row.id}: needs exactly one of shown / notShown. ${SKILL}`);
    if (shown) for (const s of row.shown) assert.ok(table.scenarios.includes(s), `${row.id}: unknown scenario ${s}. ${SKILL}`);
    else assert.ok(NOT_SHOWN.has(row.notShown), `${row.id}: notShown must be one of ${[...NOT_SHOWN].join(', ')}. ${SKILL}`);
  }
});

test('onboarding coverage: a recorded scenario really contains every action it claims to show', () => {
  for (const scenario of table.scenarios) {
    const file = path.join(root, 'onboarding', scenario, 'built.zh-TW.json');
    if (!fs.existsSync(file)) continue; // nothing recorded yet; the skill reports this as NOT RUN
    const text = fs.readFileSync(file, 'utf8');
    for (const row of table.rows.filter(r => r.shown?.includes(scenario))) {
      const name = row.id.replace(/^(action|run):/, '');
      assert.ok(text.includes(`"${name}"`), `${row.id} is marked shown by ${scenario} but the recorded example has no such step. ${SKILL}`);
    }
  }
});
