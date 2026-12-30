import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFile, execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { ownerInstallProblem } from '../scripts/owner-install-record.mjs';
import { switchedOff } from '../scripts/check-switched-off.mjs';
import { packedText, TEXT_MODULES } from '../scripts/packed-text.mjs';
const root = resolve(import.meta.dirname, '..');

test('strict lint rejects deprecated and unsafe code with real configured rules', () => {
  const source = `import { App } from "obsidian";
function typed(value: string): void { console.debug(value); }
export function regression(app: App): string {
  const value = JSON.parse("{}");
  value();
  console.debug(value.member, app.workspace.activeLeaf);
  typed(value);
  return value;
}`;
  const result = spawnSync(process.execPath, ['node_modules/eslint/bin/eslint.js', '--stdin', '--stdin-filename', 'main.ts', '--max-warnings=0', '--format', 'json'], { cwd: root, input: source, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  const rules = new Set(JSON.parse(result.stdout).flatMap(file => file.messages.map(message => message.ruleId)));
  for (const rule of ['no-deprecated', 'no-unsafe-assignment', 'no-unsafe-call', 'no-unsafe-member-access', 'no-unsafe-argument', 'no-unsafe-return']) assert.ok(rules.has(`@typescript-eslint/${rule}`), `Missing ${rule}`);
});

// What the official 0.40.0 scan flagged after `check:scan` had passed: each kind must fail `npm run lint` now.
test('lint reports what the 0.40.0 scan reported', () => {
  const source = `export interface Parts { global: number }
export const query = window.matchMedia.bind(window) as typeof window.matchMedia;
export const observer = (win: Window) => (win as Window & typeof globalThis).ResizeObserver;
export function draw(doc: Document): Element[] {
  return [doc.createElement("button"), doc.createElementNS("http://www.w3.org/2000/svg", "polygon")];
}
`;
  const result = spawnSync(process.execPath, ['node_modules/eslint/bin/eslint.js', '--stdin', '--stdin-filename', 'main.ts', '--max-warnings=0', '--format', 'json'], { cwd: root, input: source, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  const found = JSON.parse(result.stdout).flatMap(file => file.messages.map(message => `${message.line} ${message.ruleId}`));
  for (const each of ['1 obsidianmd-scan/no-global-this', '2 @typescript-eslint/no-unnecessary-type-assertion', '3 obsidianmd-scan/no-global-this', '5 obsidianmd-scan/prefer-create-el']) assert.ok(found.includes(each), `${each} not in ${found.join(', ')}`);
  assert.equal(found.filter(each => each === '5 obsidianmd-scan/prefer-create-el').length, 2);
});

test('a lint rule switched off by a comment is found', () => {
  const code = `const a = 1; // eslint-disable-line no-console
/* eslint-disable obsidianmd/no-static-styles-assignment */
// eslint-disable-next-line no-control-regex -- a control character is what is refused
const b = /\\u0000/;
// eslint-disable-next-line obsidianmd-scan/prefer-file-manager-trash-file -- why
`;
  assert.deepEqual(switchedOff('a.ts', code).map(line => line.split(':')[1]), ['1', '2', '5']);
});

// The tag's Release is created only when the three built files are the ones recorded as installed in the owner's Obsidian.
test('a tag is released only for the build that was installed in the owner\'s Obsidian', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vam-installed-'));
  try {
    mkdirSync(join(dir, 'release'));
    for (const name of ['main.js', 'manifest.json', 'styles.css']) writeFileSync(join(dir, name), name);
    const hash = name => createHash('sha256').update(name).digest('hex');
    const record = { version: '1.2.3', date: '2026-01-02', sha256: { 'main.js': hash('main.js'), 'manifest.json': hash('manifest.json'), 'styles.css': hash('styles.css') } };
    assert.match(ownerInstallProblem(dir, '1.2.3'), /no readable/);
    writeFileSync(join(dir, 'release/owner-install.json'), JSON.stringify(record));
    assert.equal(ownerInstallProblem(dir, '1.2.3'), '');
    assert.match(ownerInstallProblem(dir, '1.2.4'), /records version 1\.2\.3/);
    writeFileSync(join(dir, 'main.js'), 'changed after the install');
    assert.match(ownerInstallProblem(dir, '1.2.3'), /^main\.js of this build differ/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('artifact gate rejects invalid manifests, version drift and missing distribution files', async () => {
  const files = ['main.js', 'manifest.json', 'styles.css', 'README.md', 'README.zh-TW.md', 'INSTALL.md', 'LICENSE', 'NOTICE', 'LICENSES/AGPL-3.0-only.txt', 'LICENSES/Apache-2.0.txt', 'LICENSES/ASSET-ATTRIBUTIONS.md', '.github/workflows/release.yml', 'response-schema.json', 'package.json', 'package-lock.json', 'versions.json'];
  const parent = mkdtempSync(join(tmpdir(), 'vam-compliance-'));
  let count = 0;
  // Each case gets its own directory (a copy-on-write clone where the file system has one, a plain copy otherwise; the case only ever writes to the copy), so the cases run side by side.
  const prepare = change => { const directory = join(parent, String(count++)); mkdirSync(directory); for (const file of files) { const target = join(directory, file); mkdirSync(resolve(target, '..'), { recursive: true }); copyFileSync(join(root, file), target, constants.COPYFILE_FICLONE); } change?.(directory); return directory; };
  // A tag's own check is tried below; on a tag's CI run the other cases must not meet it.
  const usual = { ...process.env, GITHUB_REF: '' };
  const run = (directory, env = usual) => new Promise(done => execFile(process.execPath, [join(root, 'scripts/check-artifacts.mjs')], { cwd: directory, encoding: 'utf8', env }, (error, stdout, stderr) => done({ status: error ? error.code : 0, stderr })));
  const readJson = (directory, file) => JSON.parse(readFileSync(join(directory, file), 'utf8'));
  const edit = (file, change) => directory => { const path = join(directory, file); const data = readJson(directory, file); change(data, directory); writeFileSync(path, JSON.stringify(data)); };
  const cases = [];
  for (const [field, value, message] of [['author', '', 'Invalid manifest field'], ['minAppVersion', 'latest', 'Invalid manifest minAppVersion'], ['isDesktopOnly', false, 'must be desktop-only'], ['version', '99.0.0', 'versions must match']]) {
    cases.push({ change: edit('manifest.json', manifest => { manifest[field] = value; }), message });
  }
  for (const [file, change, message] of [
    ['package-lock.json', lock => { lock.packages[''].version = '0.0.1'; }, 'package-lock.json and manifest.json versions must match'],
    ['package-lock.json', lock => { lock.version = '0.0.1'; }, 'package-lock.json and manifest.json versions must match'],
    ['versions.json', (versions, directory) => { const manifest = readJson(directory, 'manifest.json'); versions[manifest.version] = '0.0.1'; }, 'versions.json must map the current release to manifest.minAppVersion'],
    ['manifest.json', manifest => { manifest.minAppVersion = '0.0.1'; }, 'versions.json must map the current release to manifest.minAppVersion']
  ]) cases.push({ change: edit(file, change), message });
  for (const file of ['main.js', 'styles.css', 'manifest.json', 'LICENSE', 'README.md', 'README.zh-TW.md', 'INSTALL.md']) {
    cases.push({ change: directory => rmSync(join(directory, file)), message: file });
  }
  cases.push({ change: directory => { const path = join(directory, 'NOTICE'); writeFileSync(path, `${readFileSync(path, 'utf8')}One more line.\n`); }, message: 'main.js is missing the complete NOTICE text' });
  cases.push({ change: directory => { const path = join(directory, '.github/workflows/release.yml'); writeFileSync(path, readFileSync(path, 'utf8').replace('styles.css --title', 'styles.css LICENSE --title')); }, message: 'A release carries exactly main.js, manifest.json, styles.css' });
  try {
    const intact = await run(prepare()); assert.equal(intact.status, 0, intact.stderr);
    const tagged = await run(prepare(), { ...usual, GITHUB_REF: `refs/tags/${readJson(root, 'manifest.json').version}` });
    assert.notEqual(tagged.status, 0); assert.match(tagged.stderr, /Not released: there is no readable release\/owner-install\.json/);
    // The hand-made opening-screen example (testData: true) may be in a candidate build, never in a release.
    const withTestData = prepare(directory => writeFileSync(join(directory, 'main.js'), `${readFileSync(join(directory, 'main.js'), 'utf8')}\nvar e={testData:!0};\n`));
    assert.equal((await run(withTestData, { ...usual, VAM_RELEASE_BUILD: '0' })).stderr.includes('test data'), false);
    const refused = await run(withTestData, { ...usual, VAM_RELEASE_BUILD: '1' }); assert.notEqual(refused.status, 0); assert.match(refused.stderr, /A release cannot ship test data/);
    const results = new Array(cases.length);
    let next = 0;
    const worker = async () => { while (next < cases.length) { const at = next++; results[at] = await run(prepare(cases[at].change)); } };
    await Promise.all(Array.from({ length: 4 }, worker));
    cases.forEach(({ message }, at) => { assert.notEqual(results[at].status, 0, message); assert.ok(results[at].stderr.includes(message), results[at].stderr); });
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

// main.js carries its texts packed (scripts/packed-text.mjs): what the program reads must be what the source files say.
test('the packed texts are the source texts', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'vam-packed-'));
  const evaluate = async (contents, plugins) => {
    const options = { absWorkingDir: root, stdin: { contents, resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'cjs', platform: 'node', charset: 'utf8', logLevel: 'silent', loader: { '.md': 'text', '.txt': 'text' } };
    const { outputFiles } = await build(plugins ? { ...options, plugins: [packedText(options)] } : options);
    const file = join(folder, `${plugins ? 'packed' : 'plain'}.cjs`); writeFileSync(file, outputFiles[0].text);
    return { size: outputFiles[0].contents.length, read: JSON.parse(execFileSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(file)})))`], { encoding: 'utf8', maxBuffer: 1 << 26 })) };
  };
  const prompts = execFileSync('git', ['ls-files', 'core/steps/**/*.md', 'ai/prompt-presets/*.md'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  assert.ok(prompts.length > 100, 'the prompts are found');
  const contents = [...TEXT_MODULES.map((file, at) => `export * as module${at} from "./${file}";`), ...prompts.map((file, at) => `export { default as prompt${at} } from "./${file}";`), 'export { default as agpl } from "./LICENSES/AGPL-3.0-only.txt";'].join('\n');
  try {
    const plain = await evaluate(contents, false), packed = await evaluate(contents, true);
    assert.deepEqual(packed.read, plain.read);
    assert.ok(packed.size < plain.size / 2, `${packed.size} of ${plain.size}`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('release workflow skips its tests only for a release-channel commit with a green full CI run', () => {
  const steps = parse(readFileSync(join(root, '.github/workflows/release.yml'), 'utf8')).jobs.release.steps;
  const lookup = steps.find(step => step.id === 'ci');
  assert.equal(steps.find(step => step.run === 'npm test').if, "steps.ci.outputs.run == ''");
  const directory = mkdtempSync(join(tmpdir(), 'vam-release-reuse-'));
  try {
    mkdirSync(join(directory, 'scripts'));
    copyFileSync(join(root, 'scripts/find-green-ci-run.sh'), join(directory, 'scripts/find-green-ci-run.sh'));
    const gh = join(directory, 'gh');
    const output = join(directory, 'output');
    const run = (channel, ghScript) => {
      writeFileSync(join(directory, 'release-channel.json'), JSON.stringify({ release: channel }));
      writeFileSync(gh, `#!/bin/sh\n${ghScript}\n`, { mode: 0o755 });
      writeFileSync(output, '');
      execFileSync('bash', ['-e', '-c', lookup.run], { cwd: directory, env: { ...process.env, GH_BIN: gh, GITHUB_SHA: 'abc', GITHUB_REF_NAME: '1.2.3', GITHUB_OUTPUT: output } });
      return readFileSync(output, 'utf8');
    };
    const green = `printf '7\\tabc\\tCI full: x\\tsuccess\\n'`;
    assert.equal(run('1.2.3', green), 'run=7\n');
    assert.equal(run(null, green), '');
    assert.equal(run('1.2.3', `printf '7\\tabc\\tCI full: x\\tfailure\\n'`), '');
    assert.equal(run('1.2.3', 'exit 1'), '');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
