// The workflow YAML check (scripts/check-workflows.mjs): an unparsable workflow file is reported; valid files and a missing directory pass.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, root } = require('../support.cjs');
const checker = () => import(pathToFileURL(path.join(root, 'scripts', 'check-workflows.mjs')).href);

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-workflows-'));
  if (files) {
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, '.github', 'workflows', name), text);
  }
  return dir;
}
const VALID = 'name: ok\non: push\nrun-name: "CI: ${{ github.ref_name }}"\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n';

test('check workflows: an unquoted colon in run-name is reported with the file name', async () => {
  const { checkWorkflows } = await checker();
  const dir = fixture({ 'bad.yml': 'name: x\non: push\nrun-name: CI: ${{ github.ref_name }}\njobs: {}\n', 'good.yml': VALID });
  try {
    const { errors } = checkWorkflows(dir);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^bad\.yml: /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('check workflows: valid files (yml and yaml) pass', async () => {
  const { checkWorkflows } = await checker();
  const dir = fixture({ 'a.yml': VALID, 'b.yaml': VALID });
  try { assert.deepEqual(checkWorkflows(dir), { checked: 2, missing: false, errors: [] }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('check workflows: a file that is not a mapping is reported', async () => {
  const { checkWorkflows } = await checker();
  const dir = fixture({ 'empty.yml': '', 'list.yml': '- a\n- b\n' });
  try { assert.deepEqual(checkWorkflows(dir).errors.map(line => line.split(':')[0]), ['empty.yml', 'list.yml']); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('check workflows: a missing .github/workflows directory passes and says so', async () => {
  const { checkWorkflows } = await checker();
  const dir = fixture(null);
  try { assert.deepEqual(checkWorkflows(dir), { checked: 0, missing: true, errors: [] }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('check workflows: the repository workflows parse', async () => {
  const { checkWorkflows } = await checker();
  assert.deepEqual(checkWorkflows(root).errors, []);
});

test('CI shard builds once, runs both layers and rejects failure or generated artifact drift', () => {
  const { spawnSync } = require('node:child_process');
  const { parse } = require('yaml');
  const workflow = parse(fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8'));
  const script = workflow.jobs.test.steps.find(step => step.env?.VAM_CI_REPORT_DIR)?.run;
  assert.equal(typeof script, 'string');
  const cases = [
    ['normal', ['build', 'unit', 'integration'], true],
    ['build-fail', ['build'], false],
    ['unit-fail', ['build', 'unit'], false],
    ['unit-drift', ['build', 'unit'], false],
    ['unit-missing', ['build', 'unit'], false],
    ['integration-fail', ['build', 'unit', 'integration'], false],
    ['integration-drift', ['build', 'unit', 'integration'], false],
    ['integration-missing', ['build', 'unit', 'integration'], false]
  ];
  for (const [mode, expected, ok] of cases) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-ci-build-'));
    try {
      fs.mkdirSync(path.join(dir, 'bin'));
      fs.mkdirSync(path.join(dir, 'experiences/sharing'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'bin/node'), [
        '#!/bin/sh',
        'echo build >> "$LOG"',
        '[ "$MODE" != build-fail ] || exit 1',
        '[ -z "$VAM_BUNDLE_BUILT" ] || exit 2',
        'printf a > main.js',
        'printf b > experiences/sharing/viewer-bundle.generated.ts'
      ].join('\n') + '\n', { mode: 0o755 });
      fs.writeFileSync(path.join(dir, 'bin/npm'), [
        '#!/bin/sh',
        '[ "$VAM_BUNDLE_BUILT" = 1 ] || exit 2',
        'layer=${2#test:}; echo "$layer" >> "$LOG"',
        'case "$MODE" in',
        '  "$layer-fail") exit 1;;',
        '  "$layer-drift") printf changed >> main.js;;',
        '  "$layer-missing") rm experiences/sharing/viewer-bundle.generated.ts;;',
        'esac'
      ].join('\n') + '\n', { mode: 0o755 });
      const log = path.join(dir, 'log');
      const result = spawnSync('bash', ['-c', script], { cwd: dir, encoding: 'utf8',
        env: { ...process.env, PATH: path.join(dir, 'bin') + path.delimiter + process.env.PATH,
          LOG: log, MODE: mode, RUNNER_TEMP: dir, VAM_BUNDLE_BUILT: '1' } });
      assert.equal(result.status === 0, ok, mode + ': ' + result.stdout + result.stderr);
      assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), expected, mode);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
