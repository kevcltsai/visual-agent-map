// CI sharding (scripts/test-integration.mjs shardParts, scripts/ci-shard-gate.mjs, .github/workflows/ci.yml): the shards partition the parts, the gate rejects an incomplete or red run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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
  assert.equal(shardParts(list, parseShard(''), { splitNodeTest: true, weight: sizeOf }), list);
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
      for (const part of shardParts(list, { index: i, count: n }, { splitNodeTest: true, weight: sizeOf })) {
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
  const names = i => shardParts(list, { index: i, count: 4 }, { weight: sizeOf }).map(part => part.name);
  assert.deepEqual([1, 2, 3, 4].map(names), [['run 1'], ['run 2'], ['run 3'], ['vault']]);
  const reversed = i => shardParts(list, { index: i, count: 4 }, { weight: sizeOf, reverse: true }).map(part => part.name);
  assert.deepEqual([1, 2, 3, 4].map(reversed), [['vault'], ['run 3'], ['run 2'], ['run 1']]);
});
test('ci shard: file split is deterministic, balanced to within one file and orders ties by path', async () => {
  const { splitFiles } = await mod('test-integration.mjs');
  const a = splitFiles(FILES, 4, sizeOf), b = splitFiles(FILES.slice().reverse(), 4, sizeOf);
  assert.deepEqual(a, b);
  const loads = a.map(group => group.reduce((sum, file) => sum + sizeOf(file), 0));
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 110, `unbalanced: ${loads}`);
});

test('ci shard: long files run beside the others in a process of their own, and what a runner does afterwards counts', async () => {
  const { shardParts, splitFiles } = await mod('test-integration.mjs');
  const weight = file => (file === 'tests/f22.cjs' ? 400 : file > 'tests/f19.cjs' ? 120 : 5);
  const list = [{ name: 'node', args: ['--test', ...FILES] }];
  const runners = [1, 2, 3, 4].map(index => shardParts(list, { index, count: 4 }, { splitNodeTest: true, weight }));
  for (const parts of runners) for (const part of parts) {
    const files = part.args.slice(1), long = files.filter(file => weight(file) >= 100);
    assert.ok(long.length === 0 || long.length === files.length, `${part.name} mixes long and short files`);
    assert.deepEqual(part.flags, [`--test-concurrency=${long.length ? 1 : 2}`]);
  }
  const longs = runners.flat().filter(part => part.name.endsWith('long')).map(part => part.args.slice(1));
  assert.deepEqual(longs.map(files => files.length), [1, 1, 1], 'three long files, three runners');
  assert.deepEqual(splitFiles(['a', 'b', 'c'], 2, () => 10, [25, 0]), [[], ['a', 'b', 'c']], 'the busy runner gets nothing until the other caught up');
});
test('ci shard: the runner whose long file keeps every processor busy gets less beside it', async () => {
  const { shardParts } = await mod('test-integration.mjs');
  const busy = 'tests/steps-screen-contrast.cjs', weight = file => (file === busy ? 400 : 20), list = [{ name: 'node', args: ['--test', busy, ...FILES.flatMap(file => [file, `${file}x`])] }];
  const others = [1, 2, 3, 4].map(index => shardParts(list, { index, count: 4 }, { splitNodeTest: true, weight }).map(part => part.args.slice(1)));
  const at = others.findIndex(parts => parts.flat().includes(busy)), counts = others.map(parts => parts.flat().filter(file => file !== busy).length);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), FILES.length * 2, 'every other file still runs once');
  assert.ok(counts.every((count, i) => i === at || count > counts[at]), `${counts}, the busy one is ${at + 1}`);
});
// The gate counts a part of run.cjs as one unit and cannot see which suites are in it.
test('ci shard: the parts of run.cjs hold every suite exactly once, in both layers', () => {
  const { shardOf } = require('../support-shards.cjs');
  const suites = fs.readdirSync(__dirname).filter(file => file.endsWith('.cjs')).sort();
  for (const layer of ['unit', 'integration', undefined]) for (let n = 1; n <= 5; n++) {
    const all = Array.from({ length: n }, (_, i) => shardOf(suites, layer, i + 1, n));
    assert.deepEqual(all.flat().sort(), suites, `${layer}, n=${n}`);
    assert.ok(all.every(list => list.length), `${layer}, n=${n}: an empty part`);
  }
});
test('ci shard: the seconds name only suites that exist, and those of the files are read from the log of a run', async () => {
  const listed = JSON.parse(fs.readFileSync(path.join(root, 'scripts/test-seconds.json'), 'utf8'));
  for (const layer of ['unit', 'integration']) assert.deepEqual(Object.keys(listed[layer]).filter(suite => !fs.existsSync(path.join(root, 'tests/suites', suite))), []);
  const { secondsIn } = await mod('test-seconds.mjs');
  assert.deepEqual(secondsIn(['2026-12-29T00:00:00Z test seconds: {"tests/b.cjs":12.4,"tests/a.cjs":1.9}\nother', '2026-12-29T00:00:01Z test seconds: {"tests/a2.cjs":2}']), { 'tests/a2.cjs': 2, 'tests/b.cjs': 12 });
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
  const { shardParts, unitsOf } = await mod('test-integration.mjs');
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
      integration.push(...shardParts(integrationParts, { index: i, count: n }, { reverse: true }).flatMap(unitsOf));
    }
    assert.deepEqual(unit.sort(), expected.unit.slice().sort(), `n=${n} unit`);
    assert.deepEqual(integration.sort(), expected.integration.slice().sort(), `n=${n} integration`);
  }
});

test('ci.yml: gate runs unless the whole run was cancelled, needs checks and test, and the matrix size matches --shards', () => {
  const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const { gate, test: shardJob, checks } = workflow.jobs;
  assert.equal(gate.if, '${{ !cancelled() }}');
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

test('ci-repeat-failures: names a test that failed on another commit, on any branch, and nothing else', async () => {
  const { failedTests, repeats } = await import(pathToFileURL(path.join(root, 'scripts/ci-repeat-failures.mjs')).href);
  const log = '2026-12-12T22:51:46.70Z not ok 135 - guard: a\n2026-12-12T22:51:46.71Z     not ok 1 - a subtest\n2026-12-12T22:51:46.72Z ok 2 - b\nnot ok 9 - c\r\n2026-12-12T22:51:46.73Z not ok 135 - guard: a\n';
  assert.deepEqual(failedTests(log), ['guard: a', 'c']);
  const current = { sha: 's1', branch: 'x', tests: ['guard: a', 'new'] };
  const found = repeats(current, [
    { id: 1, sha: 's1', branch: 'x', tests: ['new'] }, // a re-run of the same commit is not a repeat
    { id: 2, sha: 's2', branch: 'y', tests: ['guard: a'] },
    { id: 3, sha: 's3', branch: 'x', tests: ['guard: a', 'other'] },
  ]);
  assert.deepEqual(found, [{ test: 'guard: a', commits: 3, branches: ['x', 'y'], runs: [2, 3] }]);
  assert.deepEqual(repeats(current, []), []);
});

test('ci.yml: the repeat report runs only when the gate has failed, after every verdict step; the push checks run test:push', () => {
  const { gate } = YAML.parse(fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8')).jobs;
  const report = gate.steps.at(-1);
  assert.match(report.run, /ci-repeat-failures\.mjs/);
  assert.equal(report.if, 'failure()');
  assert.match(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts['verify:push'], /npm run test:push/);
});

test('merge-pr: merges only an open PR into main with a green full run of its head', async () => {
  const { refusal } = await mod('merge-pr.mjs');
  const pr = { state: 'open', draft: false, base: { ref: 'main' }, head: { sha: 'a1' } };
  const green = { head_sha: 'a1', conclusion: 'success', display_title: 'CI full: x' };
  assert.equal(refusal(pr, [green]), '');
  for (const run of [{ ...green, conclusion: 'failure' }, { ...green, conclusion: 'cancelled' }, { ...green, conclusion: null }, { ...green, head_sha: 'b2' }, { ...green, display_title: 'CI affected: x' }]) {
    assert.match(refusal(pr, [run]), /no green full CI run/);
  }
  assert.match(refusal({ ...pr, state: 'closed' }, [green]), /not open/);
  assert.match(refusal({ ...pr, draft: true }, [green]), /draft/);
  assert.match(refusal({ ...pr, base: { ref: 'other' } }, [green]), /into main/);
});

test('merge-pr: while a release is being published only the PR that sets the release channel back goes in', async () => {
  const { releaseRefusal } = await mod('merge-pr.mjs');
  const none = '{ "release": null }', named = '{ "release": "1.2.3" }';
  const file = ['release-channel.json'];
  assert.equal(releaseRefusal(none, named, file), '', 'the release commit itself');
  assert.match(releaseRefusal(named, named, []), /1\.2\.3 is being released/);
  assert.match(releaseRefusal(named, none, ['main.ts']), /being released/, 'a branch made before the release commit');
  assert.equal(releaseRefusal(named, none, file), '', 'setting it back, or reverting the release');
});

test('merge-pr: nothing merges without the pass of a checker on this very content', async () => {
  const { checkerRefusal, readVerdicts, sameChange, wayBack } = await mod('checker-pass.mjs');
  const code = ['main.ts'], none = () => false;
  assert.match(checkerRefusal(7, 'h', code, {}, none), /no checker has passed it/);
  assert.equal(checkerRefusal(7, 'h', code, { h: '過' }, none), '');
  assert.match(checkerRefusal(7, 'h', code, { h: '不過' }, none), /did not pass/);
  assert.match(checkerRefusal(7, 'h', code, { old: '過' }, none), /other content/);
  assert.equal(checkerRefusal(7, 'h', code, { old: '過' }, commit => commit === 'old'), '');
  assert.match(checkerRefusal(7, 'h', code, { a: '過', b: '不過' }, () => true), /did not pass/);
  assert.equal(checkerRefusal(7, 'h', code, { a: '不過', b: '過' }, () => true), '');
  assert.match(checkerRefusal(7, 'h', ['CLAUDE.md'], {}, none), /no checker/);
  assert.equal(checkerRefusal(7, 'h', ['docs/a.md', 'README.md'], {}, none), '');
  assert.match(checkerRefusal(7, 'h', code, null, none), /cannot be read/);
  const { execFileSync } = require('node:child_process'), fs = require('node:fs'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'vam-checker-'));
  try {
    assert.equal(readVerdicts(7, dir), null);
    fs.mkdirSync(path.join(dir, 'dcs/merges'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'dcs/since.json'), '{}');
    assert.deepEqual(readVerdicts(7, dir), {});
    fs.writeFileSync(path.join(dir, 'dcs/merges/visual-agent-map-7.json'), '{"h":"過"}');
    assert.deepEqual(readVerdicts(7, dir), { h: '過' });
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
    const save = (file, text) => { fs.writeFileSync(path.join(dir, file), text); git('add', file); git('commit', '-qm', file); return git('rev-parse', 'HEAD'); };
    git('init', '-qb', 'main'); save('a.txt', 'one\n');
    git('checkout', '-qb', 'work'); const seen = save('b.txt', 'two\n');
    git('checkout', '-q', 'main'); save('c.txt', 'three\n'); git('update-ref', 'refs/remotes/origin/main', 'main');
    git('checkout', '-q', 'work'); git('merge', '-q', '--no-edit', 'main'); const synced = git('rev-parse', 'HEAD');
    assert.equal(sameChange(dir, seen, synced), true, 'merging main keeps the pass');
    assert.equal(sameChange(dir, seen, save('b.txt', '  two\n')), false, 'spaces count too');
    git('reset', '-q', '--hard', synced);
    assert.equal(wayBack(dir, synced), false);
    git('checkout', '-q', 'main'); save('c.txt', 'worse\n'); git('update-ref', 'refs/remotes/origin/main', 'main');
    git('revert', '--no-edit', 'HEAD'); assert.equal(wayBack(dir, 'HEAD'), true, 'a plain revert needs no checker');
    save('d.txt', 'more\n'); assert.equal(wayBack(dir, 'HEAD'), false, 'a revert with something added does');
    git('checkout', '-q', 'work');
    assert.equal(sameChange(dir, seen, save('b.txt', 'changed\n')), false, 'a later change needs a new one');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('merge-pr: a change that ran real AI names a complete sheet; an ordinary change needs none', async () => {
  const { usageRefusal } = await mod('merge-pr.mjs');
  const sheets = { '2026-12-26-try-tone': '', '2026-12-26-試語氣': '', '2026-12-26-half': '「上限」還沒填' };
  const view = ['experiences/visual-map/view.ts', 'i18n/zh-TW.ts', 'styles.css', 'tests/a.cjs'];
  const refuse = (body, files = view) => usageRefusal(body, files, id => sheets[id] ?? 'not on main');
  for (const body of [null, '', 'A new button on the card', 'DCS: 2026-12-24-old-sheet']) assert.equal(refuse(body), '', 'an ordinary change');
  for (const body of ['Real AI: 2026-12-26-try-tone', 'Text\r\nReal AI: 2026-12-26-try-tone, 2026-12-26-試語氣\r\nmore', 'No real AI was run.\nReal AI: none']) assert.equal(refuse(body), '');
  for (const body of ['Real AI: 2026-12-26-made-up', 'Real AI: 2026-12-26-try-tone 2026-12-26-made-up', 'Real AI: ../../secrets', 'Real AI: none\nReal AI: 2026-12-26-made-up', 'Real AI: yes, 3 runs']) {
    assert.match(refuse(body), /is not ready: (not on main|no such sheet)/);
    assert.match(refuse(body, ['tests/a.cjs']), /is not ready/, 'also when only tests changed');
  }
  assert.match(refuse('Real AI: 2026-12-26-half'), /half is not ready: 「上限」還沒填/);
  for (const body of ['Tried with real AI, 3 cards', 'Two live Claude runs', '用真的 AI 跑了三次', 'see Real AI: none']) assert.match(refuse(body), /speaks of real AI/);
  for (const prompt of ['core/steps/map-chat/a.md', 'ai/prompt-presets/a.md', 'core/blocks/format/a.md', 'experiences/visual-map/steps/a.md']) {
    assert.match(refuse('', [prompt]), /changes what the AI is sent/);
    assert.equal(refuse('Real AI: none', [prompt]), '');
  }
  const tools = ['tests/a.cjs', 'docs/x.png', 'README.md', 'scripts/merge-pr.mjs'];
  assert.equal(refuse('', tools), '');
  assert.match(refuse('Ran real AI with the new script', tools), /speaks of real AI/);
});

test('merge-pr: a text taken off the screen needs the owner\'s own words and the id of his message', async () => {
  const { goneKeys, removalRefusal } = await mod('merge-pr.mjs');
  const gone = goneKeys('@@ -1,4 +1,3 @@\n-  "ui.old": "閱讀器",\n-  "ui.older": "書",\n-  "ui.kept": "舊",\n+  "ui.kept": "新",\n+  "ui.new": "筆記",\n   "ui.same": "x",');
  assert.deepEqual(gone, ['ui.old', 'ui.older']);
  assert.deepEqual(goneKeys('-  "share.leak_vault-path": "路徑",\n-  "ui.emptied": "字",\n+  "ui.emptied": "",\n-  "ui.long": "字",\n+  "ui.long":\n+    "長字",'), ['share.leak_vault-path', 'ui.emptied'], 'a key with a hyphen, a text made empty');
  assert.deepEqual(goneKeys('-  "log.run": "x",\n-  "research.rule": "x",\n-  "schema.a": "x",\n-  "ui.a": "x",'), ['ui.a'], 'the log and what only the AI reads are not on the screen');
  const id = 'cmsg_019FpzVaC7q4FXLaoAXCBhwV5c8yMXKgefAGHFmWj1SYQ1';
  const refuse = body => removalRefusal(body, gone);
  assert.equal(removalRefusal('', []), '', 'nothing was taken away');
  for (const body of [`Removed: ui.old, ui.older | 「拿掉，做完再說」 | ${id}`, `Removed: ui.old* | 「拿掉」 | https://claude.ai/code/project/chan_1?thread=${id}\r\nmore`, `Removed: ui.old | 「拿掉」 | ${id}\nReworded: ui.older | ui.new says the same`]) assert.equal(refuse(body), '');
  for (const body of [null, '', 'He agreed', 'DCS: 2026-12-24-quiet-mark', 'DCS: none - tidied the header', `see Removed: ui.old* | 「拿掉」 | ${id}`]) assert.match(refuse(body), /takes 2 text\(s\) off the screen \(ui\.old, ui\.older\).*「<his words, copied>」/);
  for (const body of [`Removed: ui.old* | he agreed | ${id}`, `Removed: ui.old* | 「」 | ${id}`, `Removed: ui.old* | 「…」 | ${id}`, `Removed: ui.old* | 「<his words, copied>」 | ${id}`]) assert.match(refuse(body), /without the owner's own words/);
  for (const body of ['Removed: ui.old* | 「拿掉」', 'Removed: ui.old* | 「拿掉」 | cmsg_…', 'Removed: ui.old* | 「拿掉」 | 2026-12-26']) assert.match(refuse(body), /without the id/);
  for (const body of [`Removed: ui.old | 「拿掉」 | ${id}`, 'Reworded: ui.old | ui.new says the same', `Removed: ui.old, ui.other | 「拿掉」 | ${id}`]) assert.match(refuse(body), /takes 1 text\(s\) off the screen \(ui\.older\)/, 'one line does not excuse the others');
  for (const body of ['Reworded: ui.new says the same', 'Reworded: ui.old* | <what replaced them>', 'Reworded: ui.old* | ui.new']) assert.match(refuse(body), /takes 2 text/);
});

test('merge-pr: the program asks for both before it merges', () => {
  const source = fs.readFileSync(path.join(root, 'scripts/merge-pr.mjs'), 'utf8');
  assert.match(source, /usageRefusal\(pr\.body, [^\n]+checkSheet\(id, read\)\);\n {2}if \(unpaid\) return unpaid;/);
  assert.match(source, /removalRefusal\(pr\.body, goneKeys\([^\n]+\);\n {2}if \(unagreed\) return unagreed;/);
});

test('merge-pr: a sheet is judged by the team repository\'s own program', async () => {
  const { checkSheet } = await mod('merge-pr.mjs');
  const program = 'import sys\nbad = "empty" in open(sys.argv[2], encoding="utf-8").read() or sys.argv[3:] != ["--at", "merge"]\nprint("line one\\nline two" if bad else "ok")\nsys.exit(bad)\n';
  const read = files => path => files[path] ?? null;
  const full = '# a\n- **這張單**：花用量\n';
  assert.equal(checkSheet('a', read({ 'decisions/a.md': full, 'scripts/sheet.py': program })), '');
  assert.equal(checkSheet('a', read({ 'decisions/a.md': `${full}empty`, 'scripts/sheet.py': program })), 'line one; line two');
  for (const other of ['# a\n', '# a\n- **這張單**：改畫面\n- **原話**：花用量\n']) assert.match(checkSheet('a', read({ 'decisions/a.md': other, 'scripts/sheet.py': program })), /not a sheet for real AI/);
  const looks = 'import origin, os, sys\nsys.exit(origin.OK and os.path.isfile(os.path.join(os.environ["VAM_PRODUCT"], "scripts/merge-pr.mjs")) and 0)\n';
  assert.equal(checkSheet('a', read({ 'decisions/a.md': full, 'scripts/sheet.py': looks, 'scripts/origin.py': 'OK = True\n' })), '');
  assert.match(checkSheet('a', read({ 'decisions/a.md': full, 'scripts/sheet.py': looks })), /No module named 'origin'/);
  assert.match(checkSheet('a', read({ 'scripts/sheet.py': program })), /decisions\/a\.md is not on main/);
  assert.match(checkSheet('a', read({ 'decisions/a.md': full })), /sheet\.py is not on main/);
});

// The case of #721 and #722: each branch adds a line and stays within the limit, the two together do not.
test('merge-pr: two branches that each pass but break the check together are not merged', async () => {
  const { checkMerged } = await mod('merge-pr.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-merged-'));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: os.devNull };
  const git = (...args) => { const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, env, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
  const commit = (branch, from, file, text) => { git('checkout', '-q', '-B', branch, ...(from ? [from] : [])); fs.writeFileSync(path.join(dir, file), text); git('add', '-A'); git('commit', '-qm', branch); return git('rev-parse', 'HEAD'); };
  const limit = ['node', '-e', "process.exit(require('fs').readFileSync('f.txt', 'utf8').split('\\n').length > 12 ? 1 : 0)"];
  const lines = Array.from({ length: 10 }, (_, i) => String(i));
  try {
    git('init', '-q');
    const start = commit('start', '', 'f.txt', lines.join('\n') + '\n');
    const head = commit('one', start, 'f.txt', ['top', ...lines].join('\n') + '\n');
    const base = commit('two', start, 'f.txt', [...lines, 'end'].join('\n') + '\n');
    const apart = commit('apart', start, 'g.txt', 'x\n');
    const clash = commit('clash', start, 'f.txt', ['other', ...lines].join('\n') + '\n');
    assert.match(checkMerged(dir, head, base, limit), /fails the push check/);
    assert.equal(checkMerged(dir, head, apart, limit), '');
    assert.match(checkMerged(dir, head, clash, limit), /conflicts with main/);
    assert.equal(git('worktree', 'list').split('\n').length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a repeated failure: its file is read from the log, an unchecked push is named, and merge-pr wants the file in the push check', async () => {
  const { failedFiles, uncheckedPush } = await mod('ci-repeat-failures.mjs');
  const { withFile, files, ciOnly, MAX_SECONDS } = await mod('test-push.mjs');
  const { unknownTo } = await mod('merge-pr.mjs');
  const at = '2026-12-22T17:46:00.0000000Z ';
  const log = [
    'not ok 1 - in a suite', "  location: '/r/tests/support.cjs:14:42'", '  stack: |-', '    x (/r/tests/suites/topic-chat.cjs:9:1)', '  ...',
    'not ok 2 - in a steps file', "  location: '/r/tests/steps-new.cjs:3:1'", '  ...',
    'not ok 5 - in a steps file that registers through support', "  location: '/r/tests/support.cjs:15:8'", '    read tests/steps-other.cjs', '  stack: |-', '    x (/r/tests/steps-screens.cjs:19:10)', '  ...',
    'not ok 3 - timed out without a stack', "  location: '/r/tests/support.cjs:14:42'", '  ...',
    'ok 4 - fine', "  location: '/r/tests/steps-fine.cjs:3:1'",
  ].map(line => at + line).join('\n');
  assert.deepEqual(failedFiles(log), ['tests/steps-new.cjs', 'tests/steps-screens.cjs', 'tests/suites/topic-chat.cjs']);
  assert.deepEqual(uncheckedPush(['tests/suites/architecture.cjs', 'tests/steps-new.cjs', 'tests/suites/map-chat.cjs']), ['tests/suites/architecture.cjs']);

  const source = 'export const files = [\n  "tests/a.cjs",\n  "tests/z.cjs",\n];\nexport const ciOnly = {\n};\n';
  const fast = withFile(source, 'tests/m.cjs', MAX_SECONDS);
  assert.match(fast, /"tests\/a\.cjs",\n {2}"tests\/m\.cjs",\n {2}"tests\/z\.cjs",\n\];/);
  assert.equal(withFile(fast, 'tests/m.cjs', 1), fast);
  const slow = withFile(source, 'tests/m.cjs', 74.4);
  assert.match(slow, /ciOnly = \{\n {2}"tests\/m\.cjs": 74,\n\};/);
  assert.deepEqual(unknownTo(source, ['tests/m.cjs', 'tests/a.cjs']), ['tests/m.cjs']);
  for (const known of [fast, slow]) assert.deepEqual(unknownTo(known, ['tests/m.cjs']), []);
  const { SCREEN_TESTS } = await mod('merge-pr.mjs');
  assert.deepEqual(Object.keys(ciOnly).filter(file => file.startsWith('tests/steps-screen')).sort(), [...SCREEN_TESTS].sort(), 'the merge runs every test of the screens on the two together');
  assert.deepEqual(Object.keys(ciOnly).filter(file => files.includes(file) || !fs.existsSync(path.join(root, file))), []);
});

test('npm ci switches on the git hooks, so a clone without them cannot push unchecked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-prepare-'));
  try {
    const { prepare } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const run = (command, args, options) => spawnSync(command, args, { cwd: dir, env, encoding: 'utf8', ...options });
    assert.equal(run(prepare, [], { shell: true }).status, 0, 'outside a git checkout it does nothing and does not fail the install');
    assert.equal(run('git', ['init', '-q']).status, 0);
    assert.equal(run(prepare, [], { shell: true }).status, 0);
    assert.equal(run('git', ['config', '--local', 'core.hooksPath']).stdout.trim(), '.githooks');
    assert.ok(fs.existsSync(path.join(root, '.githooks', 'pre-push')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('test:push lists only files that exist (node --test skips a missing one without failing) and adds map-chat for a chat change', async () => {
  const { files, filesFor, chatSuite } = await import(pathToFileURL(path.join(root, 'scripts', 'test-push.mjs')));
  assert.deepEqual([...files, chatSuite].filter(file => !fs.existsSync(path.join(root, file))), []);
  assert.equal(new Set(files).size, files.length);
  assert.ok(filesFor(['core/map-chat-plan.ts']).includes(chatSuite));
  assert.ok(filesFor([chatSuite]).includes(chatSuite));
  assert.ok(!filesFor(['main.ts', 'tests/steps-chat-record-codec.cjs']).includes(chatSuite));
});
test('merge gate: a product change says what was seen when it was opened and when someone tried to break it', async () => {
  const { testedRefusal } = await mod('merge-pr.mjs');
  const product = ['experiences/visual-map/view.ts'], refuse = (...lines) => testedRefusal(lines.map(line => `Tested: ${line}`).join('\r\n'), product);
  const looked = 'looked | 30, a reader who did not make it | one pale label, repaired', opened = 'opened | removed a card in 逐層看 | the map stayed where it was | Linux', broke = 'broke | removed ten in a row, then undo | all came back';
  const big = 'big | 675 cards, 128 at once | all finished', rounds = 'rounds | 2 | nothing';
  assert.equal(refuse(opened, looked, broke, big, rounds), '');
  assert.equal(testedRefusal('', ['scripts/a.mjs', '.claude/skills/verify/SKILL.md']), '', 'nothing a user meets');
  assert.match(testedRefusal('DCS: none - a plain fix', product), /done and seen in a real Obsidian/);
  assert.match(refuse(opened.replace('Linux', 'CI'), looked, broke, big, rounds), /Linux or Mac/);
  assert.match(refuse(opened, looked, big, rounds), /tried to break it/);
  assert.match(refuse(opened, looked, broke, rounds), /big map/);
  assert.match(refuse(opened, looked, broke, 'big | not needed', rounds), /big map/);
  assert.equal(refuse(opened, looked, broke, 'big | not needed: one label, no list behind it', rounds), '');
  assert.match(refuse(opened, looked, broke, big, 'rounds | 1 | one card still jumps'), /has to find nothing/);
  assert.equal(refuse('opened | 移除卡片 | 都還在 | Linux', 'looked | 30 張，沒參與的人看 | 沒有問題', 'broke | 連按復原 | 都回來', big, 'rounds | 2 | 沒有問題'), '');
  assert.match(refuse('opened | <what you did> | <what you saw> | Linux or Mac', broke, big, rounds), /done and seen/, 'the pattern itself says nothing');
  assert.match(refuse(opened, looked, broke, big, 'rounds | 2 | nothing new, one card still jumps'), /has to find nothing/);
  assert.match(refuse(opened, looked, 'none - no reason to try the rest'), /tried to break it/);
  assert.match(refuse(opened, broke, big, rounds), /who looked at the pictures/);
  assert.match(refuse('none'), /needs a reason/);
  assert.equal(refuse('none - only a type that no screen shows'), '');
});
test('merge gate: a repair names its kind, where else it could happen, and a test', async () => {
  const { fixedLines } = await mod('fixed.mjs');
  const why = (body, product = true) => fixedLines(body, product).why;
  const elsewhere = 'cut, merge, split and remove: merge lost them too, repaired', line = `Fixed: 1 | ${elsewhere} | tests/steps-a.cjs | words stay`;
  assert.deepEqual(fixedLines(`${line}\r\nFixed: 4 | 也查了讀和逐層看，都沒有蓋住 | tests/steps-b.cjs | a | b`, true), { why: '', plays: [{ test: 'tests/steps-a.cjs', name: 'words stay' }, { test: 'tests/steps-b.cjs', name: 'a | b' }], unproven: [] });
  assert.equal(why('Fixed: none - a new view, nothing was broken'), '');
  assert.equal(why('', false), '', 'nothing a user meets');
  assert.match(why(''), /does not say whether it repairs a fault/);
  assert.match(why('Fixed: none'), /needs a reason/);
  assert.match(why(`Fixed: none - a new view, nothing was broken\n${line}`), /beside a repair/);
  assert.match(why(line.replace(': 1', ': 7')), /no kind of fault/);
  assert.match(why(line.replace(elsewhere, 'no')), /where else/);
  assert.match(why('Fixed: <kind> | <where else the same could happen, and what was found there> | <test file> | <name of its test>'), /no kind/);
  for (const test of ['tests/steps-a.cjs', '../a.cjs | words', 'main.ts | words']) assert.match(why(`Fixed: 1 | ${elsewhere} | ${test}`), /names no test file/);
  assert.match(why(`Fixed: 4 | ${elsewhere} | not provable`), /no test can see/);
  assert.equal(fixedLines(`Fixed: 4 | ${elsewhere} | not provable: only a Mac trackpad does it`, true).unproven.length, 1);
  assert.match(why(line.replace(': 1', ': 9'), false), /no kind/, 'also when only tests changed');
});

test('merge gate: the test of a repair has to fail on the program as it was before', async () => {
  const { unprovenBy } = await mod('fixed.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-proof-'));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: os.devNull };
  const git = (...args) => { const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, env, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
  const commit = files => { for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); } git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  const file = 'tests/a.cjs';
  try {
    git('init', '-q');
    const base = commit({ 'core/a.js': 'exports.keep = () => [];\n' });
    const head = commit({ 'core/a.js': 'exports.keep = words => words;\nexports.count = () => 1;\n', 'core/new.js': 'exports.more = 1;\n', [file]: `const { test } = require('node:test'), assert = require('node:assert/strict'), { keep } = require('../core/a.js');
test('the words stay (all)', () => assert.deepEqual(keep(['a']), ['a']));
test('it gives a list', () => assert.ok(Array.isArray(keep(['a']))));
test('still broken', () => assert.equal(1, 2));
test('later', { todo: 'x' }, () => assert.equal(1, 2));
test('the new part', () => assert.equal(require('../core/new.js').more, 1));
test('a new way', () => assert.equal(require('../core/a.js').count(), 1));\n` });
    const play = name => unprovenBy(dir, head, base, [{ test: file, name }], null);
    assert.equal(play('the words stay (all)'), '');
    assert.match(play('it gives a list'), /passes on the program as it was before/);
    assert.match(play('still broken'), /fails on the change itself/);
    assert.match(play('no such name'), /does not run/);
    assert.match(play('later'), /does not run/);
    assert.match(play('a new way'), /cannot run on the program as it was before/, 'a function that was not there yet');
    assert.match(play('the new part'), /cannot run on the program as it was before/);
    assert.match(unprovenBy(dir, head, base, [{ test: 'tests/b.cjs', name: 'x' }], null), /does not exist/);
    assert.equal(git('worktree', 'list').split('\n').length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('merge gate: faults main has too do not stop a merge when the same play shows them there and each is listed; a new one does', async () => {
  const { testedRefusal, marksRefusal } = await mod('merge-pr.mjs'), { oldMarks } = await mod('wander/old-marks.mjs');
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)], play = { seed: 8, rounds: 1, limit: 45, cards: 675, view: 'levels', many: false, steps: 43 };
  const report = (commit, keys, more = {}) => ({ commit, ...play, ...more, found: keys.map(key => ({ key })) });
  const stop = '畫面停住｜讀｜⌘ 捲動', covered = '按鈕被蓋住｜全開｜按鍵', jump = '畫面跳走｜逐層｜點';
  const same = oldMarks(report(A, [stop, covered]), report(B, [covered, stop, jump]));
  assert.deepEqual([same.lines.length, [...same.fresh], same.refusal], [2, [], '']);
  assert.deepEqual([...oldMarks(report(A, [stop, jump]), report(B, [stop])).fresh], [jump], 'a new fault');
  for (const [other, why] of [[{ seed: 9 }, /seed/], [{ cards: 60 }, /cards/], [{ many: true }, /many/], [{ limit: 20 }, /limit/], [{ commit: undefined }, /commit/], [{ commit: A }, /same commit/], [{ stopped: { text: 'x' } }, /end/]])
    assert.match(oldMarks(report(A, [stop]), report(B, [stop], other)).refusal, why);
  const product = ['experiences/visual-map/view.ts'], owned = same.lines.map(line => line.replace('owner: ?', 'owner: Leon'));
  const body = (last, lines = []) => ['Tested: opened | opened a map | nothing moved | Linux', 'Tested: looked | 3, a reader | one pale label', 'Tested: broke | random play | as below', 'Tested: big | 675 cards | as below', `Tested: rounds | 2 | ${last}`, ...lines].join('\n');
  assert.equal(testedRefusal(body('2 old', owned), product), '');
  assert.match(testedRefusal(body('2 old', same.lines), product), /owner/, 'nobody keeps it');
  assert.match(testedRefusal(body('2 old', owned.slice(1)), product), /says 2 old, and lists 1/);
  assert.match(testedRefusal(body('2 old', [owned[0], owned[0]]), product), /lists 1/, 'the same one twice');
  assert.match(testedRefusal(body('1 old', owned), product), /lists 2/);
  assert.match(testedRefusal(body('2 old', [owned[0], owned[1].replace(/main b+/, 'main')]), product), /commit of main/);
  for (const last of ['2 old, 1 new', 'old ones', '0 old', 'one new fault']) assert.match(testedRefusal(body(last, owned), product), /has to find nothing/, last);
  assert.equal(marksRefusal(body('2 old', owned), commit => commit === B), '');
  assert.match(marksRefusal(body('2 old', owned), () => false), /not a commit of main/);
  assert.equal(marksRefusal(body('nothing'), () => false), '');
});
test('merge gate: the exception the owner gave holds for one version of one PR, and only for its last round', async () => {
  const { EXCEPTION, excused, testedRefusal } = await mod('merge-pr.mjs');
  assert.deepEqual(EXCEPTION, { pr: 835, commit: 'e7ad4c91c78fc589aa1171ff0742a8204428c98e', files: ['scripts/merge-pr.mjs', 'tests/suites/ci-shard.cjs'] }, 'what he chose, no more');
  assert.match(fs.readFileSync(path.join(root, 'scripts/merge-pr.mjs'), 'utf8'), /testedRefusal\(pr\.body, [^\n]+, exception\);/, 'the program asks for it instead of taking it for granted');
  const later = 'f'.repeat(40), pr = (number, sha) => ({ number, head: { sha } });
  const since = (files, more = {}) => ({ status: 'ahead', merge_base_commit: { sha: EXCEPTION.commit }, files: files.map(filename => ({ filename, status: 'modified' })), ...more });
  assert.ok(excused(pr(835, EXCEPTION.commit)));
  assert.ok(excused(pr(835, later), since(EXCEPTION.files)), 'only the note itself came after');
  assert.ok(!excused(pr(836, EXCEPTION.commit)) && !excused(pr(836, later), since(EXCEPTION.files)), 'another PR');
  assert.ok(!excused(pr(835, later), since([...EXCEPTION.files, 'experiences/visual-map/view.ts'])), 'the product changed after he chose');
  assert.ok(!excused(pr(835, later), since([...EXCEPTION.files, 'scripts/wander/judge.mjs'])), 'so did what judges it');
  assert.ok(!excused(pr(835, later), since(EXCEPTION.files, { status: 'diverged' })) && !excused(pr(835, later), since(EXCEPTION.files, { merge_base_commit: { sha: later } })), 'the version he chose is not in it');
  assert.ok(!excused(pr(835, later), since([], { files: [{ filename: EXCEPTION.files[0], status: 'renamed' }] })), 'only edited');
  assert.ok(!excused(pr(835, later), since([])) && !excused(pr(835, later)), 'nothing known');
  const product = ['experiences/visual-map/view.ts'], body = (last, broke = 'broke | removed ten in a row | all came back') => ['opened | removed a card | the map stayed | Linux', 'looked | 30, a reader | one pale label', broke, 'big | 675 cards | all finished', `rounds | 13${last}`].map(line => `Tested: ${line}`).join('\n');
  const listed = ' | five things, none a jump';
  assert.equal(testedRefusal(body(listed), product, false, true), '');
  assert.match(testedRefusal(body(listed), product), /has to find nothing/, 'every other PR');
  assert.match(testedRefusal(body(''), product, false, true), /has to find nothing/, 'it still says what the round listed');
  assert.match(testedRefusal(body(listed, 'broke'), product, false, true), /tried to break it/, 'the other gates stay');
});
test('merge gate: a change to keys, mouse or scrolling was seen on a Mac, or says why not', async () => {
  const { forMac, testedRefusal } = await mod('merge-pr.mjs');
  const file = 'experiences/visual-map/view.ts';
  assert.ok(forMac([{ filename: file, patch: '@@ -1 +1 @@\n+  root.addEventListener("wheel", move);' }]));
  assert.ok(!forMac([{ filename: file, patch: '@@ -1 +1 @@\n-  root.addEventListener("wheel", move);\n+  const title = "a";' }]), 'taken out or only beside it');
  assert.ok(!forMac([{ filename: 'scripts/wander/app.mjs', patch: '+ keydown' }, { filename: file }]));
  const body = (where, more = '') => `Tested: opened | scrolled the card list | it stayed | ${where}\nTested: looked | not needed: nothing looks different\nTested: broke | scrolled while it saves | it stayed there\nTested: big | not needed: one list only\nTested: rounds | 1 | nothing\n${more}`;
  assert.match(testedRefusal(body('Linux'), [file], true), /count only when seen on a Mac/);
  assert.match(testedRefusal(body('Linux', 'Tested: mac | not seen'), [file], true), /count only when seen on a Mac/);
  assert.equal(testedRefusal(body('Linux and Mac'), [file], true), '');
  assert.equal(testedRefusal(body('Linux', 'Tested: mac | not seen: the owner is away, listed as open'), [file], true), '');
  assert.equal(testedRefusal(body('Linux'), [file], false), '');
});
test('merge gate: a new or rewritten text on the screen must answer the three questions', async () => {
  const { newKeys, textRefusal } = await mod('merge-pr.mjs');
  const patch = [
    '@@ -1,6 +1,8 @@',
    '   "ui.kept": "舊的",',
    '-  "ui.reworded": "其中 {0} 個待確認問題",',
    '+  "ui.reworded": "{0} 個問題待確認",',
    '-  "ui.gone": "拿掉的",',
    '   "ui.long":',
    '-    "很長的舊句子",',
    '+    "很長的新句子",',
    '+  "ui.card_ai_expand": "展開",',
    '+  "ui.card_ai_note":',
    '+    "拆成幾張子卡片",',
    '+  "log.quiet": "只進記錄檔",'
  ].join('\n');
  const added = newKeys(patch);
  assert.deepEqual(added, ['ui.reworded', 'ui.long', 'ui.card_ai_expand', 'ui.card_ai_note']);
  assert.equal(textRefusal('', []), '');
  assert.match(textRefusal('DCS: x', added), /4 text\(s\).*ui\.reworded/);
  const names = 'Text: ui.long, ui.card_ai_* | 名稱\r\n';
  // The hint the owner rejected on 2026-12-23: nothing goes wrong without it, and nobody could close it.
  assert.match(textRefusal(`${names}Text: ui.reworded | 可能想知道 | 給你參考 | 下一步：無`, added), /ui\.reworded does not say what goes wrong/);
  const line = (kind, rest) => `${names}Text: ui.reworded | 做錯：把沒查到的事當成定論 | ${kind} | ${rest}`;
  assert.match(textRefusal(line('提示', '下一步：按研究；消失：按略過'), added), /is none of/);
  assert.match(textRefusal(line('給你參考', '消失：按略過'), added), /next step/);
  assert.match(textRefusal(line('給你參考', '下一步：按研究'), added), /goes away/);
  assert.match(textRefusal(line('給你參考', '下一步：按研究；消失：不會'), added), /close it for good/);
  assert.equal(textRefusal(line('給你參考', '下一步：按研究；消失：按略過，不再出現'), added), '');
  assert.match(textRefusal(line('給你參考', '下一步：按研究；消失：按略過').replace('ui.card_ai_*', 'ui.card_ai_expand'), added), /1 text\(s\).*ui\.card_ai_note/);
  assert.match(textRefusal('Text: ui.* | 名稱', added), /4 text\(s\)/);
});
