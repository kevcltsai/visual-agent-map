// Test selection (scripts/test-affected.mjs): which test files a change reaches, and every condition that must fall back to the full suite.
// Also the "only a full CI run counts" rule of scripts/find-green-ci-run.sh and .githooks/pre-push, and the dependency recording in tests/build.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { test, root } = require('../support.cjs');
const affected = () => import(pathToFileURL(path.join(root, 'scripts', 'test-affected.mjs')).href);
const integration = () => import(pathToFileURL(path.join(root, 'scripts', 'test-integration.mjs')).href);

/** A table over two tests: map-model reads map-model.ts and core/steps/ai-task/language.en.md; a spawning test is always run. */
async function table(extra = {}) {
  const { buildDeps } = await affected();
  return buildDeps({
    testFiles: ['tests/suites/map-model.cjs', 'tests/suites/spawner.cjs', 'tests/steps-x.cjs'],
    records: { 'tests/suites/map-model.cjs': ['map-model.ts', 'core/steps/ai-task/language.en.md'], 'tests/steps-x.cjs': ['ui/x.ts', 'README.md'] },
    scans: { 'tests/suites/map-model.cjs': { sources: [], prefixes: ['tests/snapshots/'], requires: [], reasons: [] }, 'tests/suites/spawner.cjs': { sources: [], prefixes: [], requires: [], reasons: ['spawns a child process'] }, ...extra },
    sha: 'a'.repeat(40), generatedAt: 'now'
  });
}
const files = ['tests/suites/map-model.cjs', 'tests/suites/spawner.cjs', 'tests/steps-x.cjs'];
async function pick(changed, options = {}) {
  const { selectTests } = await affected();
  return selectTests({ changed, deps: options.deps === undefined ? await table() : options.deps, testFiles: files, shaIsAncestor: options.shaIsAncestor ?? true });
}

test('test-affected: a source change selects the tests that use it plus the always-run tests, with the reason for each', async () => {
  const result = await pick(['map-model.ts']);
  assert.equal(result.mode, 'files');
  assert.deepEqual(result.files, ['tests/suites/map-model.cjs', 'tests/suites/spawner.cjs']);
  assert.ok(result.reasons.includes('tests/suites/map-model.cjs: uses map-model.ts'));
  assert.ok(result.reasons.some(reason => reason.startsWith('tests/suites/spawner.cjs: always runs: spawns a child process')));
});
test('test-affected: a changed test file runs itself; a file under a read directory selects its reader', async () => {
  assert.deepEqual((await pick(['tests/steps-x.cjs'])).files, ['tests/steps-x.cjs', 'tests/suites/spawner.cjs']);
  assert.deepEqual((await pick(['tests/snapshots/new.json'])).files, ['tests/suites/map-model.cjs', 'tests/suites/spawner.cjs']);
});
test('test-affected: every infrastructure, tooling and configuration change runs the full suite', async () => {
  for (const file of ['tests/support.cjs', 'tests/support-dom.cjs', 'tests/build.cjs', 'tests/run.cjs', 'tests/tools/aim-node.cjs', 'tests/fixtures/color/a.json', 'scripts/test-unit.mjs', 'package.json', 'package-lock.json', 'esbuild.config.mjs', 'tsconfig.json', 'tsconfig.build.json', '.github/workflows/ci.yml', '.githooks/pre-push']) {
    const result = await pick(['map-model.ts', file]);
    assert.equal(result.mode, 'full', file);
    assert.match(result.reasons[0], new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});
test('test-affected: a changed file the table does not know runs the full suite, also next to known files', async () => {
  const result = await pick(['map-model.ts', 'ui/brand-new.ts']);
  assert.equal(result.mode, 'full');
  assert.match(result.reasons[0], /ui\/brand-new\.ts is not in the dependency table/);
});
test('test-affected: a missing table, a table whose commit is not an ancestor of the base, and no changed file run the full suite', async () => {
  assert.match((await pick(['map-model.ts'], { deps: null })).reasons[0], /missing or unreadable/);
  assert.equal((await pick(['map-model.ts'], { deps: null })).mode, 'full');
  const stale = await pick(['map-model.ts'], { shaIsAncestor: false });
  assert.equal(stale.mode, 'full');
  assert.match(stale.reasons[0], /not an ancestor/);
  assert.equal((await pick([])).mode, 'full');
});
test('test-affected: an unreadable table, a script error and a bad base run the full suite', async () => {
  const { parseDeps, plan } = await affected();
  for (const text of ['', '{', '{"version":1}', '{"version":2,"sha":"abcdef1","paths":[],"tests":{}}', '{"version":1,"sha":"not a sha","paths":[],"tests":{}}']) assert.throws(() => parseDeps(text), undefined, text);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-affected-'));
  try {
    const result = plan(empty, 'origin/main'); // not a git repository: the git call throws
    assert.equal(result.mode, 'full');
    assert.match(result.reasons[0], /test-affected failed/);
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});
test('test-affected: a documentation-only change runs no tests, but product Markdown and documents a test reads count as code', async () => {
  for (const changed of [['docs/x.md'], ['README.md', 'CHANGELOG.md', 'INSTALL.md', 'README.zh-TW.md', 'docs/a/b.md']]) {
    const result = await pick(changed.filter(file => file !== 'README.md'));
    assert.deepEqual([result.mode, result.files], ['none', []], changed.join());
  }
  const prompt = await pick(['core/steps/ai-task/language.en.md']);
  assert.equal(prompt.mode, 'files');
  assert.ok(prompt.files.includes('tests/suites/map-model.cjs'));
  const unlisted = await pick(['core/steps/other-step/language.en.md']);
  assert.equal(unlisted.mode, 'full');
  assert.equal((await pick(['README.md'])).files.includes('tests/steps-x.cjs'), true); // a test reads README.md in this table
  assert.deepEqual((await pick(['docs/x.md', 'map-model.ts'])).files, ['tests/suites/map-model.cjs', 'tests/suites/spawner.cjs']);
});
test('test-affected: a test missing from the table is run, a deleted test is not', async () => {
  const { selectTests } = await affected();
  const result = selectTests({ changed: ['map-model.ts'], deps: await table(), testFiles: [...files, 'tests/suites/newer.cjs'], shaIsAncestor: true });
  assert.ok(result.files.includes('tests/suites/newer.cjs'));
  const without = selectTests({ changed: ['map-model.ts'], deps: await table(), testFiles: files.slice(1) });
  assert.ok(!without.files.includes('tests/suites/map-model.cjs'));
});

test('test-affected: the static scan lists literal paths and helpers, and marks spawning, direct esbuild and run-time paths as always run', async () => {
  const { scanTestFile } = await affected();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-scan-'));
  try {
    fs.mkdirSync(path.join(dir, 'tests/suites'), { recursive: true }); fs.mkdirSync(path.join(dir, 'core/steps'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'core/a.ts'), ''); fs.writeFileSync(path.join(dir, 'core/steps/s.md'), ''); fs.writeFileSync(path.join(dir, 'tests/support.cjs'), '');
    const scan = text => scanTestFile(dir, 'tests/suites/t.cjs', text);
    const literal = scan("const { x } = require('../support.cjs'); const fs = require('fs'); const path = require('path'); const root = path.resolve(__dirname, '..', '..');\nfs.readFileSync(path.join(root, 'core', 'a.ts'), 'utf8'); fs.readdirSync(path.join(root, 'core/steps'));");
    assert.deepEqual([literal.sources, literal.prefixes, literal.requires, literal.reasons], [['core/a.ts', 'tests/support.cjs'], ['core/steps/'], ['tests/support.cjs'], []]);
    assert.match(scan("require('node:child_process').spawnSync('x')").reasons[0], /spawns/);
    assert.match(scan("const esbuild = require('esbuild');").reasons[0], /esbuild/);
    assert.match(scan("fs.readFileSync(path.join(root, name))").reasons[0], /run time/);
    assert.match(scan("fs.readFileSync(`${root}/${name}`)").reasons[0], /run time/);
    assert.match(scan("fs.readFileSync(path.join(__dirname, '..', file))").reasons[0], /run time/);
    // A path finished at run time under a literal directory is covered by that directory; a bare variable has its repo paths in the literals.
    assert.deepEqual([scan("fs.readFileSync(path.join(root, 'core', 'steps', name, 'x.md'))").prefixes, scan("fs.readFileSync(path.join(root, 'core', 'steps', name, 'x.md'))").reasons], [['core/steps/'], []]);
    assert.deepEqual(scan("fs.readFileSync(`${root}/core/steps/${name}`)").prefixes, ['core/steps/']);
    assert.deepEqual(scan("const f = pick(); fs.readFileSync(f)").reasons, []);
    assert.deepEqual(scan("X ??= load('ai/a.ts').X; if (!Y) Y = load(\"core/b.ts\"); const Z = load('c.ts');").cachedLoads, ['ai/a.ts', 'core/b.ts']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('test-affected: the static scan marks a bare-variable read in a repo-aware test as always run, and keeps paths hidden by quotes, calls and absent files', async () => {
  const { scanTestFile } = await affected();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-scan-'));
  try {
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true }); fs.mkdirSync(path.join(dir, 'core'), { recursive: true }); fs.mkdirSync(path.join(dir, 'experiences/x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'core/ai-calls.ts'), '');
    const scan = text => scanTestFile(dir, 'tests/t.cjs', text);
    // A walker that gets its directory from a parameter, in a test that refers to the repo root.
    assert.match(scan("const root = process.cwd(); function walk(directory) { return fs.readdirSync(directory); } walk(root);").reasons.join(), /variable path/);
    assert.deepEqual(scan("const out = os.tmpdir(); fs.readdirSync(out);").reasons, []); // no repo reference: a scratch directory
    // A backtick in a comment pairs with a later one and swallows the quoted path; the plain path scan still finds it.
    const swallowed = scan("// uses `x\nconst f = `${a}`; const s = sources['core/ai-calls.ts']; // end `");
    assert.deepEqual(swallowed.sources, ['core/ai-calls.ts']);
    // A directory built by join and handed to a function, not to an fs call.
    assert.deepEqual(scan("const root = process.cwd(); visit(path.join(root, 'experiences', 'x'));").prefixes, ['experiences/x/']);
    // A path the test asserts to be absent still counts.
    assert.deepEqual(scan("const root = process.cwd(); assert.equal(fs.existsSync(path.join(root, 'experiences', 'x', 'gone.ts')), false);").sources, ['experiences/x/gone.ts']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('test-affected: a changed suite runs every suite, because the suites of a shard share one process', async () => {
  const { selectTests } = await affected();
  const deps = await table();
  const all = ['tests/suites/map-model.cjs', 'tests/suites/spawner.cjs', 'tests/suites/other.cjs', 'tests/steps-x.cjs'];
  const result = selectTests({ changed: ['tests/suites/other.cjs'], deps, testFiles: all });
  assert.deepEqual(result.files, ['tests/suites/map-model.cjs', 'tests/suites/other.cjs', 'tests/suites/spawner.cjs']);
  const isolated = selectTests({ changed: ['tests/suites/other.cjs'], deps, testFiles: all, isolatedSuites: true });
  assert.deepEqual(isolated.files, ['tests/suites/other.cjs', 'tests/suites/spawner.cjs']);
  assert.deepEqual(selectTests({ changed: ['tests/steps-x.cjs'], deps, testFiles: all }).files, ['tests/steps-x.cjs', 'tests/suites/other.cjs', 'tests/suites/spawner.cjs']); // other.cjs: not in the table
});
test('isolated targeted runner executes only the requested suite in a separate node:test process', () => {
  const env = { ...process.env, CI: 'false', VAM_CI_SHARD: '', VAM_ISOLATED_SUITES: '1', VAM_AFFECTED_TESTS: 'tests/suites/check-workflows.cjs' };
  const run = spawnSync(process.execPath, ['tests/run.cjs', '--layer=unit'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout, /check workflows:/);
  assert.doesNotMatch(run.stdout, /test-affected: a source change/);
});
test('test-affected: a rename lists both paths, and a table older or newer than HEAD adds every file that differs from its commit', async () => {
  const { changedFiles, plan, buildDeps } = await affected();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-git-'));
  const git = (...args) => spawnSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' }).stdout.trim();
  try {
    fs.mkdirSync(path.join(dir, 'core'), { recursive: true }); fs.mkdirSync(path.join(dir, 'tests/suites'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'core/old-name.ts'), 'export const a = 1;\n'.repeat(20)); fs.writeFileSync(path.join(dir, 'core/other.ts'), 'x\n'); fs.writeFileSync(path.join(dir, 'tests/suites/s.cjs'), '');
    git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'one');
    const tableSha = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'branch'); git('mv', 'core/old-name.ts', 'core/new-name.ts'); git('commit', '-q', '-m', 'rename');
    assert.deepEqual(changedFiles(dir, 'main').sort(), ['core/new-name.ts', 'core/old-name.ts']);
    // The table was made at a commit before main gained core/other.ts's new import: that file differs from the table's commit even though the branch did not touch it.
    git('checkout', '-q', 'main'); fs.writeFileSync(path.join(dir, 'core/other.ts'), 'import "./x";\n'); git('commit', '-q', '-am', 'main moves on');
    git('checkout', '-q', 'branch'); fs.writeFileSync(path.join(dir, 'core/new-name.ts'), 'export const b = 2;\n'); git('commit', '-q', '-am', 'edit');
    const upToMain = git('rev-parse', 'main');
    assert.ok(!changedFiles(dir, 'main').includes('core/other.ts')); // a plain three-dot diff misses it
    assert.ok(changedFiles(dir, 'main', upToMain).includes('core/other.ts')); // HEAD lacks main's newer commit: it differs from a table made at main
    assert.ok(changedFiles(dir, 'main', tableSha).includes('core/new-name.ts'));
    const deps = buildDeps({ testFiles: ['tests/suites/s.cjs'], records: { 'tests/suites/s.cjs': ['core/other.ts'] }, scans: {}, sha: tableSha });
    fs.writeFileSync(path.join(dir, 'deps.json'), JSON.stringify(deps));
    process.env.VAM_TEST_DEPS_FILE = path.join(dir, 'deps.json');
    try {
      const result = plan(dir, 'main');
      assert.equal(result.mode, 'full'); // core/new-name.ts is not in the table, and neither is the suite directory's reader
    } finally { delete process.env.VAM_TEST_DEPS_FILE; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('test-affected: tests/build.cjs records the sources of every bundle for the calling test file, cache hits included', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-deps-'));
  try {
    const script = path.join(root, 'tests', `affected-probe-${process.pid}.cjs`);
    fs.writeFileSync(script, "const { buildSync } = require('./build.cjs'); const o = { entryPoints: ['map-model.ts'], external: ['obsidian'] }; buildSync(o); buildSync(o);");
    try {
      const run = spawnSync(process.execPath, [script], { cwd: root, env: { ...process.env, VAM_TEST_DEPS_DIR: dir }, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
    } finally { fs.rmSync(script, { force: true }); }
    const [record] = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    assert.ok(record.callers[`tests/affected-probe-${process.pid}.cjs`].includes('map-model.ts'));
    assert.ok(record.bundles['map-model.ts'].includes('map-model.ts'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('test-affected: cached fixture modules credit every consumer without crediting unrelated helpers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-deps-cache-'));
  const names = ['a', 'b', 'unrelated'].map(name => `affected-cache-${name}-${process.pid}.cjs`);
  const files = names.map(name => path.join(root, 'tests', name));
  try {
    for (const file of files.slice(0, 2)) fs.writeFileSync(file, "const S = require('./support.cjs'); void S.core;\n");
    fs.writeFileSync(files[2], "const S = require('./support.cjs'); S.node('x');\n");
    const run = spawnSync(process.execPath, ['-e', files.map(file => `require(${JSON.stringify(file)});`).join('')], { cwd: root, env: { ...process.env, VAM_TEST_DEPS_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const records = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    const record = records.find(item => item.callers[`tests/${names[0]}`]);
    assert.ok(record, 'first consumer recorded');
    assert.deepEqual(record.callers[`tests/${names[0]}`], record.bundles['map-model.ts']);
    assert.deepEqual(record.callers[`tests/${names[1]}`], record.bundles['map-model.ts']);
    assert.equal(record.callers[`tests/${names[2]}`], undefined);
  } finally {
    for (const file of files) fs.rmSync(file, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('test-affected: without VAM_TEST_DEPS_DIR nothing is recorded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-deps-'));
  try {
    const run = spawnSync(process.execPath, ['-e', "require('./tests/build.cjs').buildSync({ entryPoints: ['map-model.ts'], external: ['obsidian'] })"], { cwd: root, env: { ...process.env, VAM_TEST_DEPS_DIR: '' }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('test-affected: VAM_AFFECTED_TESTS keeps the listed node --test files, drops a part left with none, and leaves run.cjs parts', async () => {
  const { applyAffected } = await integration();
  const parts = [{ name: 'run', args: ['tests/run.cjs', '--layer=unit'] }, { name: 'files', args: ['--test', 'tests/a.cjs', 'tests/b.cjs'] }, { name: 'vault', args: ['--test', 'tests/test-vault.mjs'] }];
  assert.equal(applyAffected(parts, {}), parts);
  assert.deepEqual(applyAffected(parts, { VAM_AFFECTED_TESTS: 'tests/b.cjs,tests/suites/x.cjs' }).map(part => part.args), [['tests/run.cjs', '--layer=unit'], ['--test', 'tests/b.cjs']]);
  assert.deepEqual(applyAffected(parts, { VAM_AFFECTED_TESTS: 'tests/suites/x.cjs' }).map(part => part.name), ['run']);
  assert.deepEqual(applyAffected(parts, { VAM_AFFECTED_TESTS: 'tests/b.cjs' }).map(part => part.name), ['files']);
});

// A fake gh answers `gh run list` with the given tab-separated rows (id, head sha, run name, optional conclusion; default success).
// Like the real listing, it returns nothing when `--status` is passed: the status filter lags behind finished workflow_dispatch runs.
function fakeGh(rows, exit = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-gh-'));
  const bin = path.join(dir, 'gh');
  fs.writeFileSync(path.join(dir, 'rows.tsv'), rows.map(row => (row.length < 4 ? [...row, 'success'] : row).join('\t')).join('\n'));
  fs.writeFileSync(bin, `#!/bin/sh\nfor a in "$@"; do [ "$a" = --status ] && exit 0; done\ncat "${path.join(dir, 'rows.tsv')}"\nexit ${exit}\n`, { mode: 0o755 });
  return { dir, bin };
}
const SHA = 'f'.repeat(40);
const green = (rows, sha = SHA, exit = 0) => {
  const gh = fakeGh(rows, exit);
  try { return spawnSync('sh', ['scripts/find-green-ci-run.sh', sha], { cwd: root, env: { ...process.env, GH_BIN: gh.bin }, encoding: 'utf8' }); } finally { fs.rmSync(gh.dir, { recursive: true, force: true }); }
};
test('find-green-ci-run: a green affected run is never returned; a full run is, whatever else is listed', () => {
  const affectedOnly = green([['101', SHA, 'CI affected: fix a thing']]);
  assert.equal(affectedOnly.status, 1);
  assert.equal(affectedOnly.stdout, '');
  const both = green([['101', SHA, 'CI affected: x'], ['100', SHA, 'CI full: x']]);
  assert.deepEqual([both.status, both.stdout.trim()], [0, '100']);
  assert.equal(green([['99', SHA, 'fix: an old run named after its commit']]).status, 1);
  assert.equal(green([['100', 'e'.repeat(40), 'CI full: other commit']]).status, 1);
  assert.equal(green([['100', SHA, 'CI full: x']], SHA, 1).status, 1);
  assert.equal(green([]).status, 1);
  // Regression: the `--status success` filter hid finished runs for over an hour, so the script must not pass it and must read conclusion itself.
  const unfiltered = green([['100', SHA, 'CI full: dispatch', 'success']]);
  assert.deepEqual([unfiltered.status, unfiltered.stdout.trim()], [0, '100']);
  assert.equal(green([['100', SHA, 'CI full: x', 'failure']]).status, 1);
  assert.equal(green([['100', SHA, 'CI affected: x', 'success']]).status, 1);
  assert.equal(green([['100', 'e'.repeat(40), 'CI full: x', 'success']]).status, 1);
});
test('pre-push: a push to main with only an affected green run still runs the full verify; a full green run skips it; a feature branch checks workflow syntax', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-hook-'));
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(dir, 'npm'), '#!/bin/sh\necho "npm $*"\n', { mode: 0o755 });
  const hook = (rows, ref) => {
    const gh = fakeGh(rows);
    try { return spawnSync('sh', ['.githooks/pre-push'], { cwd: root, input: `refs/heads/x ${head} ${ref} 0000\n`, env: { ...process.env, GH_BIN: gh.bin, PATH: `${dir}${path.delimiter}${process.env.PATH}` }, encoding: 'utf8' }); } finally { fs.rmSync(gh.dir, { recursive: true, force: true }); }
  };
  try {
    assert.match(hook([['7', head, 'CI affected: x']], 'refs/heads/main').stdout, /npm run verify\b(?!:)/);
    assert.match(hook([['7', head, 'CI affected: x']], 'refs/tags/v1').stdout, /npm run verify\b(?!:)/);
    const reused = hook([['7', head, 'CI full: x']], 'refs/heads/main');
    assert.match(reused.stdout, /green CI run 7/);
    assert.doesNotMatch(reused.stdout, /npm run verify/);
    const feature = hook([], 'refs/heads/feature');
    assert.equal(feature.status, 0, feature.stderr);
    assert.match(feature.stdout, /pre-push: workflow syntax only/);
    assert.match(feature.stdout, /check-workflows: .*parse as YAML/);
    assert.doesNotMatch(feature.stdout, /npm run verify/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('test-affected: the shared helper tests/support.cjs starts no child process, so requiring it does not make a test always run', async () => {
  const { scanTestFile } = await affected();
  const scan = scanTestFile(root, 'tests/support.cjs');
  assert.deepEqual(scan.reasons.filter(reason => /^spawns/.test(reason)), [], 'move process helpers to a separate tests/support-*.cjs that only the suites needing them require');
});

test('a fall back to the full suite is logged by kind, never as free text', async () => {
  const { fullReasonKind } = await import('../../scripts/test-affected.mjs');
  assert.equal(fullReasonKind('package-lock.json changes what every test runs on'), 'infra-package');
  assert.equal(fullReasonKind('scripts/build-viewer.mjs changes what every test runs on'), 'infra-script');
  assert.equal(fullReasonKind('tests/support.cjs changes what every test runs on'), 'infra-tests');
  assert.equal(fullReasonKind('esbuild.config.mjs changes what every test runs on'), 'infra-other');
  assert.equal(fullReasonKind('dependency table test-deps.json is missing or unreadable'), 'deps-missing');
  assert.equal(fullReasonKind('dependency table commit 0123abcd is not an ancestor of the base'), 'deps-stale');
  assert.equal(fullReasonKind('core/new-thing.ts is not in the dependency table'), 'not-in-table');
  assert.equal(fullReasonKind('test-affected failed: boom'), 'selector-error');
  assert.equal(fullReasonKind('no changed files'), 'no-changes');
  assert.equal(fullReasonKind('anything else'), 'other');
});


test('dependency ownership: a direct test process credits nested helper work only to its test file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-deps-owner-'));
  const helper = `support-deps-owner-${process.pid}.cjs`;
  const owner = `deps-owner-${process.pid}.cjs`;
  try {
    fs.writeFileSync(path.join(root, 'tests', helper), "const { buildSync } = require('./build.cjs'); module.exports = () => buildSync({ entryPoints: ['map-model.ts'], external: ['obsidian'] });");
    fs.writeFileSync(path.join(root, 'tests', owner), `require('./${helper}')();`);
    const result = spawnSync(process.execPath, [path.join(root, 'tests', owner)], { cwd: root, env: { ...process.env, VAM_TEST_DEPS_DIR: dir }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const [record] = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    assert.deepEqual(Object.keys(record.callers), [`tests/${owner}`]);
    assert.deepEqual(record.callers[`tests/${owner}`], record.bundles['map-model.ts']);
  } finally {
    for (const file of [helper, owner]) fs.rmSync(path.join(root, 'tests', file), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shared test loader does not declare unrelated shell or legacy-suite dependencies in its static scan', async () => {
  const { scanTestFile } = await affected();
  const loader = scanTestFile(root, 'tests/build.cjs');
  const support = scanTestFile(root, 'tests/support.cjs');
  assert.ok(!loader.sources.includes('main.ts'));
  assert.ok(!support.sources.includes('tests/suites/legacy-aim-map.cjs'));
});

test('dependency audit reports actual selection, including always-run and full-suite fallback', async () => {
  const { auditDependencyScope } = await affected();
  const deps = await table();
  const report = auditDependencyScope(deps, ['map-model.ts', 'unknown.ts']);
  assert.equal(report.sha, deps.sha);
  assert.equal(report.totalTests, 3);
  assert.equal(report.alwaysRun, 1);
  assert.deepEqual(report.rows.map(({ mode, selected }) => [mode, selected]), [['files', 2], ['full', 3]]);
});


test('dependency ownership: shared suite callbacks keep their registered owner after awaits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-suite-owner-'));
  const suffix = process.pid;
  const helper = `support-owner-${suffix}.cjs`;
  const a = `owner-a-${suffix}.cjs`;
  const b = `owner-b-${suffix}.cjs`;
  try {
    fs.writeFileSync(path.join(root, 'tests', helper), "const { buildSync } = require('./build.cjs'); exports.later = async () => { await Promise.resolve(); buildSync({ entryPoints: ['map-model.ts'], external: ['obsidian'] }); };");
    fs.writeFileSync(path.join(root, 'tests', a), `const { test } = require('./support.cjs'); const { later } = require('./${helper}'); test('owned async load', later);`);
    fs.writeFileSync(path.join(root, 'tests', b), "const { test } = require('./support.cjs'); test('unrelated suite', () => {});");
    const script = "const { withDependencyOwner } = require('./tests/build.cjs'); " + [a, b].map(file => `withDependencyOwner(${JSON.stringify('tests/' + file)}, () => require(${JSON.stringify('./tests/' + file)}));`).join(' ');
    const run = spawnSync(process.execPath, ['-e', script], { cwd: root, env: { ...process.env, VAM_TEST_DEPS_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const records = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    const record = records.find(item => item.callers['tests/' + a]);
    assert.ok(record, 'async dependency recorded');
    assert.ok(record.callers['tests/' + a].includes('map-model.ts'));
    assert.equal(record.callers['tests/' + helper], undefined);
    assert.equal(record.callers['tests/support.cjs'], undefined);
    assert.equal(record.callers['tests/' + b], undefined);
  } finally {
    for (const file of [helper, a, b]) fs.rmSync(path.join(root, 'tests', file), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('test-affected: dependency table rejects invalid entry shapes and source indices rather than losing readers', async () => {
  const { parseDeps } = await affected();
  const valid = await table();
  assert.deepEqual(parseDeps(JSON.stringify(valid)), valid);
  const key = 'tests/suites/map-model.cjs';
  for (const patch of [
    { sources: [valid.paths.length] }, { sources: [-1] }, { sources: [0.5] },
    { sources: ['0'] }, { sources: null }, { prefixes: [null] },
    { prefixes: '' }, { always: true }, { always: '' }
  ]) {
    const bad = { ...valid, tests: { ...valid.tests, [key]: { ...valid.tests[key], ...patch } } };
    assert.throws(() => parseDeps(JSON.stringify(bad)), /unexpected shape/);
  }
  assert.throws(() => parseDeps(JSON.stringify({ ...valid, paths: [null] })), /unexpected shape/);
  assert.throws(() => parseDeps(JSON.stringify({ ...valid, tests: [] })), /unexpected shape/);
});

test('test-affected: default large plan is bounded without changing selection; explicit full reasons and JSON preserve it', async () => {
  const { formatSelectionReport } = await affected();
  const files = Array.from({ length: 300 }, (_, i) => `tests/steps-${i}.cjs`);
  const reasons = files.flatMap(file => [`${file}: uses core/a.ts`, `${file}: uses core/b.ts`]);
  const result = { mode: 'files', files, reasons };
  const compact = formatSelectionReport(result);
  assert.match(compact, /files \(300 test files\)/);
  assert.match(compact, /588 more selection reasons/);
  assert.match(compact, /All 300 selected test files remain selected/);
  assert.equal(compact.split('\n').filter(line => line.includes(': uses ')).length, 12);
  assert.ok(compact.length < formatSelectionReport(result, { allReasons: true }).length / 10);
  assert.deepEqual(JSON.parse(formatSelectionReport(result, { json: true })), result);
  const verbose = formatSelectionReport(result, { allReasons: true });
  assert.ok(reasons.every(reason => verbose.includes(reason)));
  assert.deepEqual(result.files, files);
  assert.deepEqual(result.reasons, reasons);
});

test('test-affected: small plans and fail-closed reasons are shown in full by default', async () => {
  const { formatSelectionReport } = await affected();
  const small = { mode: 'files', files: ['tests/a.cjs'], reasons: ['tests/a.cjs: uses a.ts'], isolatedSuites: true };
  assert.match(formatSelectionReport(small), /1 test files, isolated suites/);
  assert.match(formatSelectionReport(small), /tests\/a\.cjs: uses a\.ts/);
  for (const mode of ['full', 'none']) {
    const result = { mode, files: [], reasons: ['the explicit fallback reason'] };
    assert.match(formatSelectionReport(result), /the explicit fallback reason/);
  }
});
