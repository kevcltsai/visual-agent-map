// CI sharding (scripts/test-integration.mjs shardParts, scripts/ci-shard-gate.mjs, .github/workflows/ci.yml): the shards partition the parts, the gate rejects an incomplete or red run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const YAML = require('yaml');
const { test, root } = require('../support.cjs');
const mod = name => import(pathToFileURL(path.join(root, 'scripts', name)).href);
const FILES = Array.from({ length: 23 }, (_, i) => `tests/f${String(i).padStart(2, '0')}.cjs`);
const sizeOf = file => 100 + (Number(file.slice(7, 9)) * 37) % 11; // varied, with ties

test('ci shard: unset VAM_CI_SHARD leaves the parts untouched', async () => {
  const { shardParts, parseShard } = await mod('test-integration.mjs');
  const list = [{ name: 'a', args: ['tests/run.cjs'] }, { name: 'b', args: ['--test', ...FILES] }];
  assert.equal(parseShard(''), null);
  assert.equal(shardParts(list, parseShard(''), { splitNodeTest: true, sizeOf }), list);
});
test('ci shard: bad VAM_CI_SHARD values throw', async () => {
  const { parseShard } = await mod('test-integration.mjs');
  for (const bad of ['0/4', '5/4', 'x', '1/', '1-4']) assert.throws(() => parseShard(bad), /bad VAM_CI_SHARD/);
  assert.deepEqual(parseShard('2/4'), { index: 2, count: 4 });
});
test('ci shard: for n = 1..5 the shards cover every file and every whole part exactly once', async () => {
  const { shardParts } = await mod('test-integration.mjs');
  const list = [1, 2, 3, 4].map(j => ({ name: `run ${j}`, args: ['tests/run.cjs', `--shard=${j}/4`] })).concat({ name: 'node', args: ['--test', ...FILES] });
  for (let n = 1; n <= 5; n++) {
    const names = [], files = [];
    for (let i = 1; i <= n; i++) {
      for (const part of shardParts(list, { index: i, count: n }, { splitNodeTest: true, sizeOf })) {
        if (part.args[0] === '--test') files.push(...part.args.slice(1)); else names.push(part.name);
      }
    }
    assert.deepEqual(names.sort(), list.slice(0, 4).map(part => part.name).sort(), `n=${n} parts`);
    assert.deepEqual(files.sort(), FILES.slice().sort(), `n=${n} files`);
  }
});
test('ci shard: whole parts go round robin by position, also the single-file node --test part when not split', async () => {
  const { shardParts } = await mod('test-integration.mjs');
  const list = [1, 2, 3].map(j => ({ name: `run ${j}`, args: ['tests/run.cjs', `--shard=${j}/3`] })).concat({ name: 'vault', args: ['--test', 'tests/test-vault.mjs'] });
  const names = i => shardParts(list, { index: i, count: 4 }, { sizeOf }).map(part => part.name);
  assert.deepEqual([1, 2, 3, 4].map(names), [['run 1'], ['run 2'], ['run 3'], ['vault']]);
  const reversed = i => shardParts(list, { index: i, count: 4 }, { sizeOf, reverse: true }).map(part => part.name);
  assert.deepEqual([1, 2, 3, 4].map(reversed), [['vault'], ['run 3'], ['run 2'], ['run 1']]);
});
test('ci shard: file split is deterministic, balanced to within one file and orders ties by path', async () => {
  const { splitFiles } = await mod('test-integration.mjs');
  const a = splitFiles(FILES, 4, sizeOf), b = splitFiles(FILES.slice().reverse(), 4, sizeOf);
  assert.deepEqual(a, b);
  const bytes = a.map(group => group.reduce((sum, file) => sum + sizeOf(file), 0));
  assert.ok(Math.max(...bytes) - Math.min(...bytes) <= 110, `unbalanced: ${bytes}`);
});

const unitsFor = layerUnits => layerUnits.slice();
function greenReports(expected, shards) {
  const reports = [];
  for (const layer of ['unit', 'integration']) {
    expected[layer].forEach((unit, i) => reports.push({ layer, shard: `${(i % shards) + 1}/${shards}`, part: `p${i}`, units: [unit], tests: 5, pass: 5, fail: 0, code: 0 }));
  }
  return reports;
}
const EXPECTED = { unit: ['run.cjs --layer=unit --shard=1/2', 'run.cjs --layer=unit --shard=2/2', 'tests/a.cjs', 'tests/b.cjs'], integration: ['run.cjs --layer=integration --shard=1/2', 'tests/test-vault.mjs'] };

test('ci gate: a complete green run passes and counts tests per shard', async () => {
  const { checkReports } = await mod('ci-shard-gate.mjs');
  const result = checkReports(greenReports(EXPECTED, 2), 2, EXPECTED);
  assert.deepEqual(result.errors, []);
  assert.equal(result.total, 30);
  assert.equal(result.perShard[1].unit + result.perShard[1].integration + result.perShard[2].unit + result.perShard[2].integration, 30);
});
test('ci gate: a missing unit fails', async () => {
  const { checkReports } = await mod('ci-shard-gate.mjs');
  const reports = greenReports(EXPECTED, 2).filter(report => report.units[0] !== 'tests/b.cjs');
  assert.match(checkReports(reports, 2, EXPECTED).errors.join('\n'), /tests\/b\.cjs was not run/);
});
test('ci gate: a unit reported twice fails', async () => {
  const { checkReports } = await mod('ci-shard-gate.mjs');
  const reports = greenReports(EXPECTED, 2);
  reports.push({ ...reports[2], shard: '2/2' });
  assert.match(checkReports(reports, 2, EXPECTED).errors.join('\n'), /ran 2 times/);
});
test('ci gate: an unknown unit fails', async () => {
  const { checkReports } = await mod('ci-shard-gate.mjs');
  const reports = greenReports(EXPECTED, 2).concat({ layer: 'unit', shard: '1/2', part: 'x', units: ['tests/zzz.cjs'], tests: 1, pass: 1, fail: 0, code: 0 });
  assert.match(checkReports(reports, 2, EXPECTED).errors.join('\n'), /zzz\.cjs is not in the part list/);
});
test('ci gate: a part with fail, non-zero exit or a non-positive test count fails', async () => {
  const { checkReports } = await mod('ci-shard-gate.mjs');
  for (const [patch, pattern] of [[{ fail: 1 }, /fail is 1/], [{ code: 1 }, /exit code 1/], [{ tests: 0 }, /positive integer/], [{ tests: null }, /positive integer/], [{ tests: 1.5 }, /positive integer/]]) {
    const reports = greenReports(EXPECTED, 2);
    reports[0] = { ...reports[0], ...patch };
    assert.match(checkReports(reports, 2, EXPECTED).errors.join('\n'), pattern);
  }
});
test('ci gate: a shard without a report for either layer fails', async () => {
  const { checkReports } = await mod('ci-shard-gate.mjs');
  const missing = greenReports(EXPECTED, 2).map(report => (report.shard === '2/2' ? { ...report, shard: '1/2' } : report));
  assert.match(checkReports(missing, 2, EXPECTED).errors.join('\n'), /shard 2\/2: no unit report/);
  assert.match(checkReports(missing, 2, EXPECTED).errors.join('\n'), /shard 2\/2: no integration report/);
  assert.match(checkReports(greenReports(EXPECTED, 2), 3, EXPECTED).errors.join('\n'), /shard is not i\/3/);
});
test('ci gate: the real part lists give a non-empty expected set that the real shards cover once', async () => {
  const { expectedUnits } = await mod('ci-shard-gate.mjs');
  const { shardParts, integrationShardParts, unitsOf } = await mod('test-integration.mjs');
  const { parts: unitParts, runnable } = await mod('test-unit.mjs');
  const { partsFor } = await mod('test-integration.mjs');
  for (const n of [1, 2, 3, 4, 5]) {
    // The shards and the gate build the integration list from the same CI shard count.
    const expected = expectedUnits(n);
    const integrationParts = partsFor(n);
    assert.ok(expected.unit.length > 10 && expected.integration.length >= 2);
    assert.ok(expected.unit.some(unit => unit.startsWith('tests/steps-')));
    const unit = [], integration = [];
    for (let i = 1; i <= n; i++) {
      unit.push(...shardParts(runnable(unitParts), { index: i, count: n }, { splitNodeTest: true }).flatMap(unitsOf));
      integration.push(...integrationShardParts(integrationParts, { index: i, count: n }).flatMap(unitsOf));
    }
    assert.deepEqual(unit.sort(), expected.unit.slice().sort(), `n=${n} unit`);
    assert.deepEqual(integration.sort(), expected.integration.slice().sort(), `n=${n} integration`);
  }
});

test('ci.yml: gate runs always, needs checks and test, and the matrix size matches --shards', () => {
  const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const { gate, test: shardJob, checks } = workflow.jobs;
  assert.match(String(gate.if), /always\(\)/);
  for (const name of ['reuse', 'checks', 'test']) assert.ok(gate.needs.includes(name), `gate needs ${name}`);
  const shards = shardJob.strategy.matrix.shard;
  const gateText = JSON.stringify(gate.steps);
  assert.match(gateText, new RegExp(`--shards=${shards.length}\\b`));
  assert.equal(shardJob.env.VAM_CI_SHARD, '${{ matrix.shard }}/' + shards.length);
  assert.deepEqual(shards, Array.from({ length: shards.length }, (_, i) => i + 1));
  assert.equal(shardJob.strategy['fail-fast'], false);
  assert.equal(gate.env, undefined);
  assert.ok(checks && workflow.jobs.reuse);
});
// Runs the gate's "every job must succeed" step itself, so a skipped, cancelled or failed job is proven to fail the gate (a text match would pass with the check deleted).
test('ci.yml: the gate step fails unless checks and, in full mode, every test shard succeeded', () => {
  const { spawnSync } = require('node:child_process');
  const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const step = workflow.jobs.gate.steps.find(item => item.name === 'Require checks and every test shard to succeed');
  assert.ok(step && step.run, 'gate has the require-success step');
  const cases = [
    ['full', 'success', 'success', 0],
    ['full', 'success', 'skipped', 1],
    ['full', 'success', 'cancelled', 1],
    ['full', 'success', 'failure', 1],
    ['full', 'skipped', 'success', 1],
    ['full', 'failure', 'success', 1],
    ['affected', 'success', 'skipped', 0],
    ['affected', 'skipped', 'skipped', 1],
  ];
  for (const [MODE, CHECKS_RESULT, TEST_RESULT, expected] of cases) {
    const result = spawnSync('bash', ['-e', '-c', step.run], { env: { PATH: process.env.PATH, MODE, CHECKS_RESULT, TEST_RESULT }, encoding: 'utf8' });
    assert.equal(result.status, expected, `MODE=${MODE} checks=${CHECKS_RESULT} test=${TEST_RESULT}: ${result.stdout}${result.stderr}`);
  }
});

test('ci.yml: shard builds once, preserves both test layers and fails on bundle drift', () => {
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const step = workflow.jobs.test.steps.find(item => item.name === 'Build once and run both test layers');
  assert.ok(step && step.run);
  const stub = [
    'node() {',
    '  [ "$1" = scripts/build-bundle.mjs ] && [ "$VAM_BUNDLE_BUILT" = 0 ] || return 9',
    '  echo build >> calls',
    '  [ "$CASE" != build-failure ] || return 8',
    '  mkdir -p experiences/sharing',
    '  printf main > main.js',
    '  printf viewer > experiences/sharing/viewer-bundle.generated.ts',
    '}',
    'npm() {',
    '  [ "$1" = run ] && [ "$VAM_BUNDLE_BUILT" = 1 ] || return 9',
    '  echo "$2" >> calls',
    '  if [ "$CASE" = unit-failure ] && [ "$2" = test:unit ]; then return 7; fi',
    '  if [ "$CASE" = unit-drift ] && [ "$2" = test:unit ]; then printf drift >> main.js; fi',
    '  if [ "$CASE" = integration-drift ] && [ "$2" = test:integration ]; then printf drift >> experiences/sharing/viewer-bundle.generated.ts; fi',
    '  if [ "$CASE" = missing-bundle ] && [ "$2" = test:integration ]; then rm main.js; fi',
    '}',
    ''
  ].join('\n');
  for (const [mode, expected, calls] of [
    ['ok', 0, ['build', 'test:unit', 'test:integration']],
    ['build-failure', 8, ['build']],
    ['unit-failure', 7, ['build', 'test:unit']],
    ['unit-drift', 1, ['build', 'test:unit']],
    ['integration-drift', 1, ['build', 'test:unit', 'test:integration']],
    ['missing-bundle', 1, ['build', 'test:unit', 'test:integration']]
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-ci-bundle-'));
    try {
      const result = spawnSync('bash', ['-e', '-c', stub + step.run], { cwd: dir, env: { ...process.env, CASE: mode }, encoding: 'utf8' });
      assert.equal(result.status, expected, `CASE=${mode}: ${result.stdout}${result.stderr}`);
      assert.deepEqual(fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n'), calls);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('pre-push: feature branches only check workflow syntax, main and tags keep fail-closed full verification', () => {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const hook = path.join(root, '.githooks', 'pre-push');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-push-policy-'));
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.mkdirSync(path.join(dir, 'scripts'));
    const stub = (name, code) => fs.writeFileSync(path.join(dir, 'bin', name), '#!/bin/sh\n' + code + '\n', { mode: 0o755 });
    stub('node', 'echo "node $*" >> calls; exit "${NODE_STATUS:-0}"');
    stub('npm', 'echo "npm $* full=${VAM_LOCAL_FULL_TEST:-0}" >> calls; exit 0');
    stub('git', 'echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    fs.writeFileSync(path.join(dir, 'scripts', 'find-green-ci-run.sh'), 'if [ "$GREEN" = 1 ]; then echo 123; else exit 1; fi\n');
    const refLine = remote => 'refs/heads/topic aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ' + remote + ' bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n';
    const cases = [
      { refs: ['refs/heads/topic'], green: '0', expected: ['node scripts/check-workflows.mjs'], status: 0 },
      { refs: ['refs/heads/topic'], green: '0', expected: ['node scripts/check-workflows.mjs'], nodeStatus: '2', status: 2 },
      { refs: ['refs/heads/main'], green: '0', expected: ['npm run verify full=1'], status: 0 },
      { refs: ['refs/tags/v1'], green: '0', expected: ['npm run verify full=1'], status: 0 },
      { refs: ['refs/heads/topic', 'refs/heads/main'], green: '0', expected: ['npm run verify full=1'], status: 0 },
      { refs: ['refs/heads/main', 'refs/tags/v1'], green: '1', expected: [], status: 0 }
    ];
    for (const item of cases) {
      const callFile = path.join(dir, 'calls');
      fs.writeFileSync(callFile, '');
      const result = spawnSync('sh', [hook], { cwd: dir, input: item.refs.map(refLine).join(''), encoding: 'utf8', env: { ...process.env, PATH: path.join(dir, 'bin') + path.delimiter + process.env.PATH, GREEN: item.green, NODE_STATUS: item.nodeStatus ?? '0', VAM_LOCAL_FULL_TEST: '0' } });
      assert.equal(result.status, item.status, result.stdout + result.stderr);
      assert.deepEqual(fs.readFileSync(callFile, 'utf8').trim().split('\n').filter(Boolean), item.expected);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ci.yml: full and affected checks both validate workflow syntax before their verification commands', () => {
  const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const steps = workflow.jobs.checks.steps;
  const syntax = steps.findIndex(step => step.run === 'node scripts/check-workflows.mjs' && !step.if);
  const verification = steps.filter(step => typeof step.run === 'string' && step.run.includes('npm run lint'));
  assert.equal(verification.length, 2);
  assert.ok(syntax >= 0 && verification.every(step => steps.indexOf(step) > syntax));
});

test('CI failure summary keeps every TAP failure and diagnostics but skips passing cases and routine logs', async () => {
  const { failureSummary } = await mod('test-integration.mjs');
  const raw = [
    'TAP version 13', '# Subtest: passed', 'ok 1 - passed', '# noise from passing case',
    '# Subtest: first failure', 'not ok 2 - first failure', '  ---', '  location: a.cjs:7', '  error: |-', '    expected 1', '  ...',
    '# Subtest: another passing case', 'ok 3 - passed', '# Subtest: second failure',
    'not ok 4 - second failure', '  ---', '  stack: |-', '    at second (b.cjs:8)', '  ...',
    '# tests 4', '# pass 2', '# fail 2', '# duration_ms 10'
  ].join('\n');
  const summary = failureSummary(raw);
  for (const expected of ['not ok 2 - first failure', 'location: a.cjs:7', 'expected 1', 'not ok 4 - second failure', 'at second (b.cjs:8)', '# tests 4', '# pass 2', '# fail 2']) assert.ok(summary.includes(expected), expected);
  assert.doesNotMatch(summary, /noise from passing|ok 1 - passed|ok 3 - passed/);
});

test('CI failure summary fails open for unknown diagnostics, and retains incomplete and nested TAP failures', async () => {
  const { failureSummary } = await mod('test-integration.mjs');
  const crash = 'Error: cannot start runner\nstack trace\n';
  assert.equal(failureSummary(crash), crash);
  const raw = '    not ok 1 - nested\n      error: details\nnot ok 2 - parent\n  ---\n  ...\n# fail 2\n';
  const summary = failureSummary(raw);
  assert.match(summary, /not ok 1 - nested/);
  assert.match(summary, /error: details/);
  assert.match(summary, /not ok 2 - parent/);
  assert.match(summary, /# fail 2/);
});

test('CI integration pairing exchanges the two lighter-numbered runners without losing any part', async () => {
  const { integrationShardParts, shardParts, partsFor, unitsOf } = await mod('test-integration.mjs');
  const list = partsFor(4);
  const assigned = Array.from({ length: 4 }, (_, i) => integrationShardParts(list, { index: i + 1, count: 4 }).flatMap(unitsOf));
  assert.deepEqual(assigned, [
    ['run.cjs --layer=integration --shard=3/4'],
    ['run.cjs --layer=integration --shard=4/4'],
    ['run.cjs --layer=integration --shard=2/4'],
    ['run.cjs --layer=integration --shard=1/4', 'tests/test-vault.mjs']
  ]);
  assert.deepEqual(assigned.flat().sort(), list.flatMap(unitsOf).sort());
  assert.equal(integrationShardParts(list, null), list);
  for (const n of [1, 2, 3, 5]) {
    const other = partsFor(n);
    for (let i = 1; i <= n; i++) {
      const shard = { index: i, count: n };
      assert.deepEqual(integrationShardParts(other, shard), shardParts(other, shard, { reverse: true }));
    }
  }
});

test('CI timing uses maximum parallel part time per layer and sums the sequential layers', async () => {
  const { summarizePartTiming } = await mod('ci-shard-gate.mjs');
  const report = (shard, layer, durationMs) => ({ shard, layer, durationMs });
  const reports = [
    report('1/2', 'unit', 20), report('1/2', 'unit', 30), report('1/2', 'integration', 10),
    report('2/2', 'unit', 15), report('2/2', 'integration', 50)
  ];
  const timing = summarizePartTiming(reports, 2);
  assert.deepEqual(timing.shards, [
    { shard: 1, unitMs: 30, integrationMs: 10, totalMs: 40 },
    { shard: 2, unitMs: 15, integrationMs: 50, totalMs: 65 }
  ]);
  assert.equal(timing.criticalPathMs, 65);
  assert.equal(summarizePartTiming(reports.slice(0, -1), 2), null);
  for (const invalid of [undefined, null, -1, Infinity, '20']) {
    assert.equal(summarizePartTiming([{ ...reports[0], durationMs: invalid }, ...reports.slice(1)], 2), null);
  }
});
