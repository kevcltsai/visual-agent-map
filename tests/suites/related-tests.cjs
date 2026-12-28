// The push check also runs the tests that belong to what a branch changes, and those that were red in its last CI run (scripts/related-tests.mjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, root } = require('../support.cjs');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const mod = name => import(pathToFileURL(path.join(root, 'scripts', name)));

test('push check: the tests that name a changed file run, the closest first', async () => {
  const { relatedTests } = await mod('related-tests.mjs');
  const sources = new Map(Object.entries({
    'tests/steps-a.cjs': "bundle(\"export * from './visual-map/guide/guide'\")",
    'tests/steps-b.cjs': "fs.readFileSync(path.join(root, 'experiences', 'visual-map', 'view.ts'))",
    'tests/steps-c.cjs': "require('./support-figures.cjs'); read('visual-map/view')",
    'tests/steps-d.cjs': "const review = 'preview.ts and a guide to maps'; // main.js",
    'tests/steps-e.cjs': 'nothing',
  }));
  assert.deepEqual(relatedTests(['experiences/visual-map/view.ts', 'experiences/visual-map/guide/guide.ts'], sources), ['tests/steps-a.cjs', 'tests/steps-b.cjs', 'tests/steps-c.cjs'], 'one that names a file few others name comes first');
  assert.deepEqual(relatedTests(['tests/support-figures.cjs'], sources), ['tests/steps-c.cjs'], 'a changed helper of the tests');
  assert.deepEqual(relatedTests(['experiences/visual-map/guide/guide.ts', 'tests/steps-e.cjs'], sources), ['tests/steps-e.cjs', 'tests/steps-a.cjs'], 'a changed test comes first');
  assert.deepEqual(relatedTests(['main.js', 'docs/x.md', 'core/new.ts', 'tests/gone.cjs'], sources), [], 'a built file, one no test names, a removed one');
  sources.set('tests/steps-old.cjs', "assert.equal(button.text, '全部研究一次')");
  assert.deepEqual(relatedTests(['i18n/zh-TW.ts'], sources, "-  run_all: '全部研究一次',"), ['tests/steps-old.cjs'], 'an older test that still expects a text the change took away');
  for (let i = 0; i < 6; i++) sources.set(`tests/steps-many-${i}.cjs`, 'commonWord');
  assert.deepEqual(relatedTests(['i18n/en.ts'], sources, '-commonWord'), [], 'a word that stands everywhere points at nothing');
});

test('push check: the lines a branch takes out of the program are read, committed or not, without those of the tests', async () => {
  const { removedLines } = await mod('related-tests.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-removed-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env }).status, 0, args.join(' '));
    const write = (file, text) => fs.writeFileSync(path.join(dir, file), text);
    git('init', '-q', '-b', 'main'); fs.mkdirSync(path.join(dir, 'tests')); write('a.ts', 'first\nsecond\nthird\n'); write('tests/steps-a.cjs', 'expected\n'); git('add', '.'); git('commit', '-qm', 'x');
    git('checkout', '-qb', 'work'); write('a.ts', 'second\nthird\n'); write('tests/steps-a.cjs', 'new\n'); git('commit', '-qam', 'y'); write('a.ts', 'second\n');
    assert.equal(removedLines(dir, 'main', ['a.ts', 'tests/steps-a.cjs']), '-first\n-third');
    assert.equal(removedLines(dir, 'main', ['tests/steps-a.cjs']), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('push check: extra tests stop in time, and what did not run is said and never counts as passed', async () => {
  const { runUntil } = await mod('related-tests.mjs');
  let clock = 0;
  const run = async (_root, file, rest) => { const takes = file === 'long' ? 90 : 20; clock += Math.min(takes, rest); return { file, out: 'why', failed: file === 'red', stopped: takes > rest }; };
  const result = await runUntil(['a', 'red', 'slow', 'long', 'late'], { root, until: 100, seconds: { slow: 0.08 }, workers: 1, run, now: () => clock });
  assert.deepEqual(result.failed.map(item => item.file), ['red']);
  assert.equal(result.ran, 2);
  assert.deepEqual(result.left, ['slow', 'long', 'late'], 'one that no longer fits, one stopped half-way, one that never began');
});

test('push check: a real test file that fails is found, one that is stopped is not called failed', async () => {
  const { runUntil } = await mod('related-tests.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-related-'));
  try {
    fs.writeFileSync(path.join(dir, 'good.cjs'), "require('node:test')('good', () => {});");
    fs.writeFileSync(path.join(dir, 'bad.cjs'), "require('node:test')('bad one', () => { throw new Error('broken here'); });");
    fs.writeFileSync(path.join(dir, 'hangs.cjs'), "require('node:test')('hangs', () => new Promise(() => setInterval(() => {}, 1000)));");
    const both = await runUntil(['good.cjs', 'bad.cjs'], { root: dir, until: Date.now() + 60000, workers: 2 });
    assert.equal(both.ran, 2);
    assert.match(both.failed.map(item => item.out).join(), /broken here/);
    const stopped = await runUntil(['hangs.cjs'], { root: dir, until: Date.now() + 1500, workers: 1 });
    assert.deepEqual(stopped, { ran: 0, failed: [], left: ['hangs.cjs'] });
    // What `node --test` starts does not listen to SIGTERM: the push goes on all the same.
    fs.writeFileSync(path.join(dir, 'deaf.cjs'), "require('node:fs').writeFileSync('deaf.pid', String(process.pid)); process.on('SIGTERM', () => {}); require('node:test')('deaf', () => new Promise(() => setInterval(() => {}, 1000)));");
    assert.deepEqual((await runUntil(['deaf.cjs'], { root: dir, until: Date.now() + 3000, workers: 1 })).left, ['deaf.cjs']);
    // Gone, or dead and not yet cleared away by the system (Z).
    const pid = fs.readFileSync(path.join(dir, 'deaf.pid'), 'utf8');
    const running = () => /^[^Z]/.test(spawnSync('ps', ['-o', 'stat=', '-p', pid], { encoding: 'utf8' }).stdout.trim());
    for (let tries = 0; tries < 50 && running(); tries += 1) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(running(), false, 'and nothing of it stays behind');
    fs.writeFileSync(path.join(dir, 'half.cjs'), "const test = require('node:test'); test('red', () => { throw new Error('x'); }); test('hangs', () => new Promise(() => setInterval(() => {}, 1000)));");
    assert.deepEqual((await runUntil(['half.cjs'], { root: dir, until: Date.now() + 3000, workers: 1 })).failed.map(item => item.file), ['half.cjs'], 'a failure seen before the time was up is told');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('push check: the red tests of the last finished CI run of this branch; none after a green one or without GitHub', async () => {
  const { lastRed } = await mod('related-tests.mjs');
  const asked = [], filesOf = async id => { asked.push(id); return { files: ['tests/steps-red.cjs'] }; };
  const runs = (...list) => async () => JSON.stringify({ workflow_runs: list.map(([id, status, conclusion]) => ({ id, status, conclusion })) });
  assert.deepEqual(await lastRed(root, 'b', { api: runs([4, 'in_progress', null], [3, 'completed', 'cancelled'], [2, 'completed', 'failure'], [1, 'completed', 'success']), filesOf }), ['tests/steps-red.cjs']);
  assert.deepEqual(asked, [2]);
  assert.deepEqual(await lastRed(root, 'b', { api: runs([2, 'completed', 'success'], [1, 'completed', 'failure']), filesOf }), []);
  assert.deepEqual(await lastRed(root, 'HEAD', { api: () => { throw new Error('not asked'); }, filesOf }), [], 'merge-pr checks a commit without a branch');
  assert.deepEqual(await lastRed(root, 'b', { api: async () => { throw new Error('no network'); }, filesOf }), [], 'a push does not depend on GitHub answering');
  assert.deepEqual(await lastRed(root, 'b', { api: runs([2, 'completed', 'failure']), filesOf: () => new Promise(() => {}), limitMs: 50 }), [], 'nor on it answering in time');
});
