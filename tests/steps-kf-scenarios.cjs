// KF-T10/T11: every Knowledge Flow harness scenario is well formed (JSON, every eval/wait string compiles, the runner
// accepts the steps) and the fixture seeder only writes into a harness-marked temp vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const dir = path.join(__dirname, '..', 'scripts', 'scenarios');
const files = fs.readdirSync(dir).filter(name => /^kf-.*\.json$/.test(name)).sort();

test('the KF scenario set is present', () => {
  assert.deepEqual(files, ['kf-build-live.json', 'kf-build.json', 'kf-explore.json', 'kf-legacy-live.json', 'kf-legacy.json', 'kf-locale.json', 'kf-recovery.json', 'kf-runall-live.json', 'kf-runall.json', 'kf-single-task.json', 'kf-stale.json', 'kf-theme.json']);
});

for (const name of files) {
  test(`${name}: parses, every script compiles, the runner finds no invalid step`, async () => {
    const scenario = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    assert.ok(Array.isArray(scenario.steps) && scenario.steps.length > 0);
    let assertions = 0;
    for (const step of scenario.steps) {
      if (step.assert !== undefined) assertions++;
      for (const key of ['eval', 'waitUntil']) {
        if (typeof step[key] === 'string') assert.doesNotThrow(() => new vm.Script(step[key]), `${name}: ${step[key].slice(0, 80)}`);
      }
    }
    assert.ok(assertions > 0, 'a scenario needs at least one assertion');
    const { runScenario } = await import('../scripts/run-scenario.mjs');
    const result = await runScenario({ ...scenario, vault: '/nonexistent' }, {
      logDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kf-scn-')),
      connect: async () => { throw new Error('no app in this test'); },
      wait: async () => { throw new Error('no app in this test'); }
    });
    assert.ok(!result.lines.join('\n').includes('invalid scenario'), result.lines.join('\n'));
  });
}

test('kf-fixture seeds a marked temp vault, is idempotent, and refuses an unmarked vault', async () => {
  const { seedKfFixture } = await import('../scripts/kf-fixture.mjs');
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-fixture-'));
  assert.throws(() => seedKfFixture({ vault }), /not a harness-owned/);
  fs.writeFileSync(path.join(vault, '.vam-test-environment.json'), '{}');
  const first = seedKfFixture({ vault });
  assert.equal(first.created.length, 2);
  assert.ok(fs.existsSync(path.join(vault, first.sourceMap)));
  assert.deepEqual(seedKfFixture({ vault }).created, []);
  assert.throws(() => seedKfFixture({ vault, owner: vault }), /owner's testing vault/);
});
