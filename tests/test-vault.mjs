import { fromPlugin } from '../scripts/obsidian-cdp.mjs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { canonicalVault, restorePreviousInstall, prepareTestVault, updateCurrentTestVault, verifyTestVault, sameRepoCleanCandidate, assertMayInstall, root, main, sourceFingerprint, assertSourceUnchanged, prepareObsidianProfile, ensureSessionProfile, selectObsidianRuntime, sessionVault, sessionVaultPrefix, ownerVaultPath, focusAction, whichInstalled, runHarnessCli, greenInstallRun, prepareSessionCandidate, assertBuildMatchesManifest, verificationSatisfies, assertSessionOwner, withSessionLock, sessionDisableExpression, reloadSessionVault, reloadPluginExpression, reloadRunningPlugin, reloadOwnerObsidian, backUpUndoMaps, ownerBusyViaCli, ownerHolds, vaultOpenInObsidian, ensureTestApp, testAppBundleId, launchArgs, launchEnv } from '../scripts/test-harness.mjs';
import { fetchDepsTable, refreshDepsTable } from '../scripts/test-affected.mjs';
import { typecheckArgs } from '../scripts/build-product.mjs';
import { viewerCacheEnabled, viewerInputs, viewerCacheKey, viewerCacheHit, readViewerCache, saveViewerCache } from '../scripts/viewer-cache.mjs';
import { matchingEvidence, recordDevEvent } from '../scripts/dev-metrics.mjs';
import { ownerHoldsExpression, ownerConfirmedExpression, ownerUndoExpression, undoMapPaths, ownerRunningWork, probeRunningWork, profileRunning, recordBusyReasons, runningWorkExpression, waitOwnerIdle } from '../scripts/owner-idle.mjs';
import { policyAction, applyPolicy, policyExpression, parseFrontApp } from '../scripts/keep-background.mjs';

function environment(t) {
  const folder = mkdtempSync(join(tmpdir(), 'vam-harness-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { folder, vault: join(folder, 'current') };
}

test('canonical reset installs exact artifacts/settings/fixtures and detects tampering', t => {
  const { vault } = environment(t);
  const record = prepareTestVault({ vault });
  assert.equal(record.version, JSON.parse(readFileSync(join(root, 'manifest.json'))).version);
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  writeFileSync(join(vault, 'stale.md'), 'old fixture');
  writeFileSync(join(plugin, 'main.js'), 'stale build');
  assert.throws(() => verifyTestVault(vault), /hash mismatch/);
  prepareTestVault({ vault });
  assert.equal(existsSync(join(vault, 'stale.md')), false);
  assert.deepEqual(verifyTestVault(vault).hashes, record.hashes);
  writeFileSync(join(plugin, 'data.json'), '{}');
  assert.throws(() => verifyTestVault(vault), /Fixture\/settings/);
});

test('in-place plugin refresh updates only installed artifacts and preserves test-vault data', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  const note = join(vault, 'Agent Workspace/Topics/Taiwan Travel Regression (zh-TW test fixture)/Notes/owner-test.md');
  const attachment = join(vault, 'Agent Workspace/Attachments/owner-test.bin');
  mkdirSync(join(vault, 'Agent Workspace/Topics/Taiwan Travel Regression (zh-TW test fixture)/Notes'), { recursive: true });
  mkdirSync(join(vault, 'Agent Workspace/Attachments'), { recursive: true });
  writeFileSync(note, '---\nuser: keep\n---\nKeep this note.'); writeFileSync(attachment, Buffer.from([0, 255, 3, 128]));
  writeFileSync(join(plugin, 'main.js'), 'stale plugin build');
  const updated = updateCurrentTestVault({ vault, source: { branch: 'codex/test-harness' } });
  assert.deepEqual(updated.hashes, verifyTestVault(vault).hashes);
  assert.equal(readFileSync(note, 'utf8'), '---\nuser: keep\n---\nKeep this note.');
  assert.deepEqual(readFileSync(attachment), Buffer.from([0, 255, 3, 128]));
  assert.equal(readFileSync(join(plugin, 'main.js'), 'utf8'), readFileSync(join(root, 'main.js'), 'utf8'));
});

test('owner vault update neither seeds nor requires fixture maps; other vaults still do', t => {
  const { folder, vault } = environment(t);
  const fixtures = ['Topics/Local Source Fixture', 'Topics/Taiwan Travel Regression (zh-TW test fixture)'];
  prepareTestVault({ vault });
  for (const f of fixtures) rmSync(join(vault, 'Agent Workspace', f), { recursive: true, force: true });
  // Non-owner vault: verify still fails and update re-seeds the local-source fixture.
  assert.throws(() => verifyTestVault(vault), /Fixture\/settings/);
  assert.throws(() => updateCurrentTestVault({ vault }), /Fixture\/settings/);
  // Owner vault: update does not create fixtures and verify passes without them.
  const ownerFolder = join(folder, 'owner'); const owner = join(ownerFolder, 'current');
  prepareTestVault({ vault: owner });
  for (const f of fixtures) rmSync(join(owner, 'Agent Workspace', f), { recursive: true, force: true });
  writeFileSync(join(owner, '.obsidian/plugins/visual-agent-map/main.js'), 'stale plugin build');
  assert.throws(() => verifyTestVault(owner), /hash mismatch|Fixture\/settings/);
  updateCurrentTestVault({ vault: owner, owner, ownerIdleConfirmed: true });
  for (const f of fixtures) assert.equal(existsSync(join(owner, 'Agent Workspace', f)), false);
  verifyTestVault(owner, root, owner);
  assert.throws(() => verifyTestVault(owner), /Fixture\/settings/);
});

test('--update-current on the owner vault never writes or changes codexPath / claudePath (the stub guard is not applied)', t => {
  const { folder } = environment(t);
  const owner = join(folder, 'owner', 'current');
  prepareTestVault({ vault: owner });
  const file = join(owner, '.obsidian/plugins/visual-agent-map/data.json');
  const saved = JSON.parse(readFileSync(file, 'utf8')); delete saved.codexPath; delete saved.claudePath;
  writeFileSync(file, JSON.stringify(saved, null, 2));
  rmSync(join(owner, '.obsidian/vam-provider-guard'), { recursive: true });
  const before = readFileSync(file, 'utf8');
  writeFileSync(join(owner, '.obsidian/plugins/visual-agent-map/main.js'), 'stale plugin build');
  updateCurrentTestVault({ vault: owner, owner, ownerIdleConfirmed: true });
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(existsSync(join(owner, '.obsidian/vam-provider-guard')), false);
});

// HX-guardpath: the vault is built in a temp fixture dir and then renamed; the guard must point at the FINAL path.
for (const live of [null, { provider: 'claude', model: 'sonnet' }]) {
  test(`a new session vault's guard paths sit under the final vault, not the deleted temp fixture dir (${live ? '--live=sonnet' : 'stub'})`, t => {
    const { folder, vault } = environment(t);
    const bin = join(folder, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const before = process.env.PATH; process.env.PATH = `${bin}:${before}`;
    t.after(() => { process.env.PATH = before; });
    prepareTestVault({ vault, live, owner: join(folder, 'other-owner') });
    const config = join(vault, '.obsidian');
    const saved = JSON.parse(readFileSync(join(config, 'plugins/visual-agent-map/data.json'), 'utf8'));
    const shims = [saved.claudePath, saved.codexPath];
    for (const shim of shims) {
      assert.ok(shim.startsWith(join(vault, '.obsidian/vam-provider-guard') + '/'), `${shim} is under the final vault`);
      assert.ok(existsSync(shim), `${shim} exists`);
      const text = readFileSync(shim, 'utf8');
      assert.doesNotMatch(text, /\.vam-fixture-/, 'no shim references the temp fixture dir');
      assert.ok(text.includes(join(vault, '.obsidian/vam-provider-guard/calls.log')), 'calls.log path is under the final vault');
      if (live && shim === saved.claudePath) assert.ok(text.includes(join(vault, '.obsidian/vam-provider-guard/live.log')), 'live.log path is under the final vault');
    }
    for (const file of [join(config, 'plugins/visual-agent-map/data.json')]) assert.doesNotMatch(readFileSync(file, 'utf8'), /\.vam-fixture-/);
  });
}

test('in-place refresh preserves complete user-modified source-selection fixtures', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  const fixture = join(vault, 'Agent Workspace/Topics/Local Source Fixture');
  const files = [join(fixture, 'Map.md'), join(fixture, 'Notes/alpha.md'), join(fixture, 'Notes/beta.md')];
  const contents = ['User map', 'User alpha note', 'User beta note'];
  files.forEach((path, index) => writeFileSync(path, contents[index]));

  updateCurrentTestVault({ vault });

  assert.deepEqual(files.map(path => readFileSync(path, 'utf8')), contents);
  assert.deepEqual(verifyTestVault(vault).hashes, JSON.parse(readFileSync(join(vault, '.vam-test-environment.json'), 'utf8')).hashes);
});

test('in-place refresh upgrades an older owned test build without replacing vault data', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  const recordPath = join(vault, '.vam-test-environment.json');
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  const installed = JSON.parse(readFileSync(join(plugin, 'manifest.json'), 'utf8'));
  record.version = installed.version = '0.9.5';
  writeFileSync(recordPath, JSON.stringify(record));
  writeFileSync(join(plugin, 'manifest.json'), JSON.stringify(installed));
  const note = join(vault, 'keep.md'); writeFileSync(note, 'Keep existing content.');

  const updated = updateCurrentTestVault({ vault });

  assert.equal(updated.version, JSON.parse(readFileSync(join(root, 'manifest.json'))).version);
  assert.equal(JSON.parse(readFileSync(join(plugin, 'manifest.json'))).version, updated.version);
  assert.equal(readFileSync(note, 'utf8'), 'Keep existing content.');
});

test('in-place refresh refuses a stale ownership record that disagrees with the installed plugin', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  const recordPath = join(vault, '.vam-test-environment.json');
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  record.version = '0.9.5'; writeFileSync(recordPath, JSON.stringify(record));
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map'), mainPath = join(plugin, 'main.js');
  writeFileSync(mainPath, 'keep the existing build');
  assert.throws(() => updateCurrentTestVault({ vault }), /does not match the owned test-vault record/);
  assert.equal(readFileSync(mainPath, 'utf8'), 'keep the existing build');
});

test('in-place refresh refuses vaults owned by another checkout without changing data', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  const record = join(vault, '.vam-test-environment.json');
  const original = readFileSync(record, 'utf8'); writeFileSync(record, original.replace(root.replace(/\/$/, ''), '/another/checkout'));
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map'), main = join(plugin, 'main.js');
  writeFileSync(main, 'keep the existing build');
  assert.throws(() => updateCurrentTestVault({ vault }), /another checkout: \/another\/checkout \(branch unknown\)\. Run --update-current from that checkout/);
  assert.equal(readFileSync(main, 'utf8'), 'keep the existing build');
});

// Builds a real repo + worktree + origin so the same-repo rule runs against actual git state.
function repoWithWorktree(folder, { behind = false, dirty = false, ahead = false, edit = null, untracked = false } = {}) {
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const origin = join(folder, 'origin.git'), main = join(folder, 'main'), wt = join(folder, 'wt');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  mkdirSync(main); g(main, 'init', '-q', '-b', 'main'); g(main, 'config', 'user.email', 't@t'); g(main, 'config', 'user.name', 't');
  writeFileSync(join(main, 'a.txt'), '1'); g(main, 'add', 'a.txt'); g(main, 'commit', '-qm', 'one');
  g(main, 'remote', 'add', 'origin', origin); g(main, 'push', '-q', 'origin', 'main'); g(main, 'fetch', '-q', 'origin');
  g(main, 'worktree', 'add', '-q', '--detach', wt, 'origin/main');
  if (behind) { writeFileSync(join(main, 'a.txt'), '2'); g(main, 'commit', '-qam', 'two'); g(main, 'push', '-q', 'origin', 'main'); g(main, 'fetch', '-q', 'origin'); }
  if (dirty) writeFileSync(join(wt, 'a.txt'), 'edited');
  if (ahead) { writeFileSync(join(wt, 'a.txt'), 'exp'); g(wt, 'config', 'user.email', 't@t'); g(wt, 'config', 'user.name', 't'); g(wt, 'commit', '-qam', 'experiment'); }
  if (edit) writeFileSync(join(wt, edit), 'edited');
  if (untracked) writeFileSync(join(wt, 'new.tsx'), 'x');
  return { main, wt };
}
const vaultWithOwner = (vault, owner) => {
  prepareTestVault({ vault });
  const record = join(vault, '.vam-test-environment.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), owner }));
  const main = join(vault, '.obsidian/plugins/visual-agent-map/main.js');
  writeFileSync(main, 'keep the existing build');
  return main;
};

const sub = (folder, name) => { const d = join(folder, name); mkdirSync(d); return d; };

test('a same-repo worktree exactly at origin/main may update a vault owned by the main checkout', t => {
  const { folder } = environment(t); const { main, wt } = repoWithWorktree(folder);
  const vault = join(folder, 'v'); vaultWithOwner(vault, main);
  assert.equal(sameRepoCleanCandidate(main, wt), true);
});

test('only the generated main.js may differ from HEAD; styles.css is source', t => {
  const { folder } = environment(t);
  const base = (name, file) => { const r = repoWithWorktree(sub(folder, name)); writeFileSync(join(r.main, 'main.js'), '1'); writeFileSync(join(r.main, 'styles.css'), '1'); execFileSync('git', ['add', 'main.js', 'styles.css'], { cwd: r.main }); execFileSync('git', ['commit', '-qm', 'assets'], { cwd: r.main }); execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: r.main }); execFileSync('git', ['fetch', '-q', 'origin'], { cwd: r.main }); execFileSync('git', ['checkout', '-q', '--detach', 'origin/main'], { cwd: r.wt }); writeFileSync(join(r.wt, file), 'edited'); return r; };
  const js = base('g', 'main.js'), css = base('h', 'styles.css');
  assert.equal(sameRepoCleanCandidate(js.main, js.wt), true);
  assert.equal(sameRepoCleanCandidate(css.main, css.wt), false);
});

test('a same-repo worktree behind origin/main, edited, or a different repo is refused', t => {
  const { folder } = environment(t);
  const behind = repoWithWorktree(mkdirSync(join(folder, 'b'), { recursive: true }) ?? join(folder, 'b'), { behind: true });
  assert.equal(sameRepoCleanCandidate(behind.main, behind.wt), false);
  const dirty = repoWithWorktree(mkdirSync(join(folder, 'd'), { recursive: true }) ?? join(folder, 'd'), { dirty: true });
  assert.equal(sameRepoCleanCandidate(dirty.main, dirty.wt), false);
  const a = repoWithWorktree(mkdirSync(join(folder, 'x'), { recursive: true }) ?? join(folder, 'x'));
  const other = repoWithWorktree(mkdirSync(join(folder, 'y'), { recursive: true }) ?? join(folder, 'y'));
  assert.equal(sameRepoCleanCandidate(a.main, other.wt), false);
  assert.equal(sameRepoCleanCandidate('/does/not/exist', a.wt), false);
  const ahead = repoWithWorktree(sub(folder, 'e'), { ahead: true });
  assert.equal(sameRepoCleanCandidate(ahead.main, ahead.wt), true, 'a committed branch on top of origin/main is installed before it is merged');
  const untracked = repoWithWorktree(sub(folder, 'f'), { untracked: true });
  assert.equal(sameRepoCleanCandidate(untracked.main, untracked.wt), false);
});

test('--update-current refuses a candidate that does not contain origin/main, after fetching origin', t => {
  const { folder } = environment(t);
  const behind = repoWithWorktree(sub(folder, 'b'), { behind: true });
  assert.throws(() => assertMayInstall(behind.wt), /does not contain origin\/main.*git fetch origin && git rebase origin\/main/s);
  const ahead = repoWithWorktree(sub(folder, 'a'), { ahead: true });
  assert.doesNotThrow(() => assertMayInstall(ahead.wt));
  const same = repoWithWorktree(sub(folder, 's'));
  assert.doesNotThrow(() => assertMayInstall(same.main));
  // origin moves on without a local fetch: the check must fetch, not trust the stale origin/main ref.
  const stale = repoWithWorktree(sub(folder, 'f')), other = join(folder, 'f', 'other');
  execFileSync('git', ['clone', '-q', join(folder, 'f', 'origin.git'), other]);
  writeFileSync(join(other, 'a.txt'), 'new'); execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'new'], { cwd: other }); execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: other });
  assert.throws(() => assertMayInstall(stale.wt), /does not contain origin\/main/);
});

test('an older commit of main may be installed when it contains the installed one and its full CI is green', t => {
  const { folder } = environment(t);
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const { main, wt } = repoWithWorktree(sub(folder, 'o'), { behind: true });
  const head = g(wt, 'rev-parse', 'HEAD'), newest = g(main, 'rev-parse', 'HEAD'), green = () => ({ id: '1' }), red = () => null;
  assert.doesNotThrow(() => assertMayInstall(wt, head, green), 'main moved on while the install waited');
  assert.equal(sameRepoCleanCandidate(main, wt, head, green), true);
  assert.throws(() => assertMayInstall(wt, head, red), /no green full CI run/);
  assert.equal(sameRepoCleanCandidate(main, wt, head, red), false);
  assert.throws(() => assertMayInstall(wt, newest, green), /is not part of it.*take merged fixes away/, 'the installed commit is newer: this would go back');
  assert.throws(() => assertMayInstall(wt, null, green), /installed commit is unknown/);
  writeFileSync(join(wt, 'a.txt'), 'exp'); g(wt, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'own commit');
  assert.throws(() => assertMayInstall(wt, head, green), /drop fixes already merged/, 'a branch that is behind main is not a commit of main');
});

test('a fetch that meets another one at the same moment is tried again', t => {
  const { folder } = environment(t); const { main, wt } = repoWithWorktree(sub(folder, 'l'));
  const other = join(folder, 'l', 'other');
  execFileSync('git', ['clone', '-q', join(folder, 'l', 'origin.git'), other]);
  writeFileSync(join(other, 'a.txt'), 'new'); execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'new'], { cwd: other }); execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: other });
  const lock = join(main, '.git/refs/remotes/origin/main.lock');
  writeFileSync(lock, ''); spawn('sh', ['-c', 'sleep 1; rm "$1"', 'sh', lock], { stdio: 'ignore' });
  assert.throws(() => assertMayInstall(wt, null, () => null), /does not contain origin\/main/, 'it got as far as the comparison');
});

test('the refusal names the branch the owning checkout is on', t => {
  const { folder, vault } = environment(t); prepareTestVault({ vault });
  const owner = join(folder, 'owner');
  mkdirSync(owner); execFileSync('git', ['init', '-q', '-b', 'fix/someone-else', owner]);
  const record = join(vault, '.vam-test-environment.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), owner }));
  assert.throws(() => updateCurrentTestVault({ vault }), /owner \(on branch fix\/someone-else\)/);
});

test('reset refuses unowned directories and symlinks without touching user data', t => {
  const { folder, vault } = environment(t);
  mkdirSync(vault); writeFileSync(join(vault, 'keep.md'), 'keep');
  assert.throws(() => prepareTestVault({ vault }), /unowned/);
  const link = join(folder, 'link'); symlinkSync(vault, link, 'dir');
  assert.throws(() => prepareTestVault({ vault: link }), /symlink/);
  assert.equal(readFileSync(join(vault, 'keep.md'), 'utf8'), 'keep');
});

test('invalid fixtures preserve the previous managed vault', t => {
  const { folder, vault } = environment(t);
  prepareTestVault({ vault }); writeFileSync(join(vault, 'keep.md'), 'keep');
  for (const options of [{ profile: 'invalid' }, { workspaceRoot: '../escape' }, { artifact: folder }]) {
    assert.throws(() => prepareTestVault({ vault, ...options }));
    assert.equal(readFileSync(join(vault, 'keep.md'), 'utf8'), 'keep');
  }
  verifyTestVault(vault);
});

test('onboarding is clean and reinstall preserves Markdown and attachment bytes without UI', t => {
  const { vault } = environment(t);
  prepareTestVault({ vault, profile: 'onboarding' });
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  assert.equal(existsSync(join(plugin, 'data.json')), false);
  assert.equal(existsSync(join(vault, 'Agent Workspace')), false);
  prepareTestVault({ vault, profile: 'reinstall' });
  const verify = phase => execFileSync(process.execPath, [join(root, 'scripts/verify-reinstall-test-vault.mjs'), vault, phase], { stdio: 'pipe' });
  rmSync(plugin, { recursive: true }); verify('uninstalled');
  mkdirSync(plugin);
  for (const name of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(join(root, name), join(plugin, name));
  verify('reinstalled');
  writeFileSync(join(vault, 'Agent Workspace/Topics/Taiwan Travel Regression (zh-TW test fixture)/Map.md'), 'damaged');
  assert.throws(() => verify('reinstalled'));
});

test('unknown launch/profile options fail before executing build or opening Obsidian', () => {
  assert.throws(() => main(['--unexpected']), /Unknown argument/);
  assert.throws(() => main(['--profile=normal']), /requires/);
});

test('source fingerprint includes untracked inputs and rejects edits after build', t => {
  const { folder } = environment(t);
  const git = (...args) => execFileSync('git', args, { cwd: folder, stdio: 'pipe' });
  git('init'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'fixture');
  writeFileSync(join(folder, 'source.ts'), 'before');
  const fingerprint = sourceFingerprint(folder);
  assertSourceUnchanged(fingerprint, folder);
  writeFileSync(join(folder, 'main.js'), 'generated output');
  assertSourceUnchanged(fingerprint, folder);
  writeFileSync(join(folder, 'source.ts'), 'after');
  assert.throws(() => assertSourceUnchanged(fingerprint, folder), /Source changed/);
});

test('isolated app profile opens only the canonical vault without changing personal registration', t => {
  const { vault } = environment(t);
  prepareTestVault({ vault });
  const profile = prepareObsidianProfile(vault);
  const config = JSON.parse(readFileSync(join(profile, 'obsidian.json')));
  assert.equal(Object.keys(config.vaults).length, 1);
  assert.deepEqual(Object.values(config.vaults)[0], { path: vault, ts: 0, open: true });
  assert.equal(config.updateDisabled, true);
  assert.equal(config.cli, true, 'the isolated profile enables Obsidian CLI without changing personal settings');
});

test('harness stops at the first failing layer', t => {
  const { folder } = environment(t);
  const bin = join(folder, 'bin'); mkdirSync(bin);
  const log = join(folder, 'commands');
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$VAM_TEST_COMMAND_LOG"\n[ "$2" != "$VAM_FAIL_STAGE" ]\n', { mode: 0o755 });
  const stages = ['build', 'test:unit', 'test:integration'];
  for (const [index, stage] of stages.entries()) {
    writeFileSync(log, '');
    assert.throws(() => execFileSync(process.execPath, [join(root, 'scripts/test-harness.mjs')], {
      // npm is a stand-in here, so the rule against whole suites on this machine has nothing to stop.
      stdio: 'pipe', env: { ...process.env, VAM_LOCAL_FULL_TEST: '1', PATH: `${bin}:${process.env.PATH}`, VAM_TEST_COMMAND_LOG: log, VAM_FAIL_STAGE: stage }
    }));
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), stages.slice(0, index + 1).map(value => `run ${value}`));
  }
});

test('isolated profile uses a compatible installed runtime, including updates outside the app bundle', t => {
  const { folder, vault } = environment(t);
  const archive = version => {
    const data = Buffer.from(JSON.stringify({ version }));
    const header = Buffer.from(JSON.stringify({ files: { 'package.json': { offset: '0', size: data.length } } }));
    const bytes = Buffer.alloc(16 + header.length + data.length);
    bytes.writeUInt32LE(8 + header.length, 4); bytes.writeUInt32LE(header.length, 12);
    header.copy(bytes, 16); data.copy(bytes, 16 + header.length);
    const file = join(folder, `obsidian-${version}.asar`); writeFileSync(file, bytes); return file;
  };
  const old = archive('1.12.7'), update = archive('1.13.7');
  assert.throws(() => selectObsidianRuntime('1.13.7', [old]), /No installed Obsidian/);
  const runtime = selectObsidianRuntime('1.13.7', [old, update]);
  assert.equal(runtime.version, '1.13.7');
  prepareTestVault({ vault });
  const profile = prepareObsidianProfile(vault, runtime);
  assert.deepEqual(readFileSync(join(profile, 'obsidian-1.13.7.asar')), readFileSync(update));
});

test('reset never replaces the owner testing vault; it is only updated in place', t => {
  // Only exercised where the testing vault exists, so the test can never create or remove it.
  if (!existsSync(canonicalVault)) return t.skip('no testing vault on this machine');
  const before = readdirSync(canonicalVault).sort();
  for (const profile of ['normal', 'onboarding', 'reinstall'])
    assert.throws(() => prepareTestVault({ vault: canonicalVault, profile }), /owner's testing vault/);
  assert.deepEqual(readdirSync(canonicalVault).sort(), before);
});

test('session vaults get their own path, refuse reserved names and bad options before building', () => {
  assert.equal(sessionVault('md-rich-syntax'), `${sessionVaultPrefix}md-rich-syntax`);
  for (const name of ['', 'Upper', 'has space', '../escape', '-lead', 'x'.repeat(33)]) assert.throws(() => sessionVault(name), /lowercase letters/);
  for (const name of ['current', 'smoke']) assert.throws(() => sessionVault(name), /reserved/);
  assert.throws(() => main(['--session=current']), /reserved/);
  assert.throws(() => main(['--session=a', '--ui']), /cannot be combined/);
  assert.throws(() => main(['--session=a', '--update-current']), /cannot be combined/);
});

test('session app profiles enable the CLI; each test instance has its own HOME so its socket is its own', t => {
  const { vault } = environment(t);
  prepareTestVault({ vault });
  const config = JSON.parse(readFileSync(join(prepareObsidianProfile(vault, undefined, { cli: true }), 'obsidian.json')));
  assert.equal(config.cli, true);
  assert.equal(Object.keys(config.vaults).length, 1);
});

test('owner vault is outside the temp session prefix, shared by worktrees, and overridable', () => {
  assert.ok(!canonicalVault.startsWith(sessionVaultPrefix));
  assert.ok(!canonicalVault.startsWith('/private/tmp/'));
  assert.equal(canonicalVault, ownerVaultPath(root, {}));
  assert.equal(ownerVaultPath(root, { VAM_OWNER_VAULT: '/somewhere/else' }), '/somewhere/else');
  assert.equal(ownerVaultPath(root, {}).endsWith(join('vaults', 'vam-e2e-current')), true);
  const main = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
  assert.equal(canonicalVault, join(dirname(dirname(resolve(root, main))), 'vaults', 'vam-e2e-current'));
  assert.equal(ownerVaultPath(join(root, 'scripts'), {}), canonicalVault);
});

const focusOwner = { pid: 10, path: '/Applications/Terminal.app' };
const focusBase = { instancePid: 99, ownerApp: focusOwner, allowFocus: false };
const obsidianPath = '/Applications/Obsidian.app';

test('focusAction reopens the recorded owner app when the test instance stole the foreground', () => {
  assert.deepEqual(focusAction({ ...focusBase, frontPid: 99, frontPath: obsidianPath }), { ownerApp: focusOwner, reopen: true });
});

test('focusAction remembers a non-test foreground app as the owner app without reopening', () => {
  assert.deepEqual(focusAction({ ...focusBase, ownerApp: null, frontPid: 11, frontPath: '/Applications/Safari.app' }), { ownerApp: { pid: 11, path: '/Applications/Safari.app' }, reopen: false });
  assert.deepEqual(focusAction({ ...focusBase, frontPid: NaN, frontPath: undefined }), { ownerApp: focusOwner, reopen: false });
});

test('focusAction does not reopen when the owner\'s own Obsidian (same bundle, other pid) is in front', () => {
  assert.equal(focusAction({ ...focusBase, frontPid: 50, frontPath: obsidianPath }).reopen, false);
});

test('focusAction does not reopen and keeps the owner app when another test instance is in front', () => {
  assert.deepEqual(focusAction({ ...focusBase, testPids: [99, 77], frontPid: 77, frontPath: obsidianPath }), { ownerApp: focusOwner, reopen: false });
});

test('focusAction clears the owner app instead of reopening when the owner app has quit', () => {
  assert.deepEqual(focusAction({ ...focusBase, ownerAlive: false, frontPid: 99, frontPath: obsidianPath }), { ownerApp: null, reopen: false });
});

test('focusAction never reopens when the recorded owner app is the Obsidian bundle', () => {
  const ownObsidian = { pid: 50, path: obsidianPath };
  assert.deepEqual(focusAction({ ...focusBase, ownerApp: ownObsidian, obsidianPath, frontPid: 99, frontPath: obsidianPath }), { ownerApp: ownObsidian, reopen: false });
});

test('focusAction with allow-focus does not reopen and keeps the recorded owner app', () => {
  assert.deepEqual(focusAction({ ...focusBase, allowFocus: true, frontPid: 99, frontPath: obsidianPath }), { ownerApp: focusOwner, reopen: false });
});

test('focusAction does not reopen when no owner app was recorded', () => {
  assert.deepEqual(focusAction({ ...focusBase, ownerApp: null, frontPid: 99, frontPath: obsidianPath }), { ownerApp: null, reopen: false });
});

// Prevention (activation policy) decisions; the real macOS effect is checked by the UI sampling in the task handoff.
const policyProfile = '/private/tmp/vam-e2e-x/.vam-app';

test('policyAction prohibits activation for a harness profile and goes back to regular when allow-focus exists', () => {
  assert.equal(policyAction({ appProfile: policyProfile, portFileExists: true, allowFocus: false }), 'prohibited');
  assert.equal(policyAction({ appProfile: policyProfile, portFileExists: true, allowFocus: true }), 'regular');
  assert.equal(policyAction({ appProfile: policyProfile, portFileExists: true, allowFocus: true, applied: 'regular' }), null);
  assert.equal(policyAction({ appProfile: policyProfile, portFileExists: true, allowFocus: false, applied: 'regular' }), 'prohibited');
});

test('policyAction never targets a non-harness profile or an instance without a DevToolsActivePort', () => {
  assert.equal(policyAction({ appProfile: policyProfile, portFileExists: false }), null);
  assert.equal(policyAction({ appProfile: '/Users/someone/Library/Application Support/obsidian', portFileExists: true }), null);
  assert.equal(policyAction({ appProfile: undefined, portFileExists: true }), null);
});

test('applyPolicy evaluates the requested policy and reports failure instead of throwing', async () => {
  const calls = [];
  const fake = { evaluate: async expression => { calls.push(expression); }, close: () => calls.push('close') };
  assert.equal(await applyPolicy(policyProfile, 'prohibited', async vault => { calls.push(vault); return fake; }), true);
  assert.deepEqual(calls, ['/private/tmp/vam-e2e-x', policyExpression('prohibited'), 'close']);
  assert.equal(await applyPolicy(policyProfile, 'prohibited', async () => { throw new Error('no port'); }), false);
  assert.equal(await applyPolicy(policyProfile, 'prohibited', async () => ({ evaluate: async () => { throw new Error('eval failed'); }, close() {} })), false);
  assert.equal(await applyPolicy(policyProfile, 'prohibited', () => new Promise(() => {}), 50), false);
});

test('new test vaults write appearance.json with native menus off', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  assert.deepEqual(JSON.parse(readFileSync(join(vault, '.obsidian/appearance.json'), 'utf8')), { nativeMenus: false });
});

test('in-place refresh turns native menus off for session vaults only when unset, keeping other keys', t => {
  const { folder, vault } = environment(t);
  const appearance = join(vault, '.obsidian/appearance.json');
  const read = () => JSON.parse(readFileSync(appearance, 'utf8'));
  prepareTestVault({ vault });
  rmSync(appearance); updateCurrentTestVault({ vault });
  assert.deepEqual(read(), { nativeMenus: false });
  writeFileSync(appearance, '{"theme":"system"}'); updateCurrentTestVault({ vault });
  assert.deepEqual(read(), { theme: 'system', nativeMenus: false });
  writeFileSync(appearance, '{"nativeMenus":true,"theme":"moonstone"}'); updateCurrentTestVault({ vault });
  assert.deepEqual(read(), { nativeMenus: true, theme: 'moonstone' });
  // Owner vault: appearance.json stays byte-identical (and is not created when absent).
  const owner = join(folder, 'owner', 'current'); prepareTestVault({ vault: owner });
  const ownerAppearance = join(owner, '.obsidian/appearance.json');
  writeFileSync(ownerAppearance, '{"theme":"system"}');
  const before = readFileSync(ownerAppearance);
  updateCurrentTestVault({ vault: owner, owner, ownerIdleConfirmed: true });
  assert.deepEqual(readFileSync(ownerAppearance), before);
  rmSync(ownerAppearance); updateCurrentTestVault({ vault: owner, owner, ownerIdleConfirmed: true });
  assert.equal(existsSync(ownerAppearance), false);
});

// Session reload guard (recordBusyReasons in scripts/owner-idle.mjs): every refusal condition and the matching allowed case, on fixture vaults.
const NOW = Date.parse('2026-11-15T02:00:00.000Z');
const ago = minutes => new Date(NOW - minutes * 60000).toISOString();
function busyVault(t, { records = { 'Mind Maps/甲': { '20261115-010000-aaaaaa': [] } }, exchanges = [{ startedAt: ago(120), completedAt: ago(119) }] } = {}) {
  const { vault } = environment(t);
  for (const [map, files] of Object.entries(records)) {
    const dir = join(vault, 'Agent Workspace', map, 'Chats/records'); mkdirSync(dir, { recursive: true });
    for (const [name, lines] of Object.entries(files)) writeFileSync(join(dir, `${name}.jsonl`), [{ v: 1, type: 'conversation', id: name }, ...lines].map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n') + '\n');
  }
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map'); mkdirSync(plugin, { recursive: true });
  if (exchanges !== 'missing') writeFileSync(join(plugin, 'ai-exchanges.json'), typeof exchanges === 'string' ? exchanges : JSON.stringify(exchanges));
  return vault;
}
const start = (turn, minutes, extra = {}) => ({ v: 1, type: 'turn_start', turn, message: 'x', at: ago(minutes), ...extra });
const end = (turn, status, minutes) => ({ v: 1, type: 'turn_end', turn, status, at: ago(minutes) });
const one = lines => ({ records: { 'Mind Maps/甲': { '20261115-010000-aaaaaa': lines } } });
const reasons = (t, setup) => recordBusyReasons(busyVault(t, setup), { now: NOW });

test('session record guard: idle vault passes; a finished chain and an applied plan pass', t => {
  assert.deepEqual(reasons(t, one([start(1, 60), end(1, 'done', 59), start(2, 59, { auto: true, round: 2 }), end(2, 'plan', 58), { v: 1, type: 'plan', turn: 2, state: 'applied', at: ago(57) }, { v: 1, type: 'event', turn: 2, kind: 'chain_end', reason: 'done', at: ago(57) }])), []);
  assert.deepEqual(reasons(t, { records: {} }), []);
});

test('session record guard: a plan nobody applied or cancelled refuses; applied, cancelled or chain_end after it passes', t => {
  const pending = [start(1, 60), end(1, 'plan', 59)];
  assert.match(reasons(t, one(pending)).join('\n'), /甲：最後一輪（第 1 輪）有待套用的計畫/);
  for (const state of ['applied', 'cancelled', 'stopped']) assert.deepEqual(reasons(t, one([...pending, { v: 1, type: 'plan', turn: 1, state, at: ago(58) }])), []);
  assert.deepEqual(reasons(t, one([...pending, { v: 1, type: 'event', turn: 1, kind: 'chain_end', reason: 'plan_cancelled', at: ago(58) }])), []);
  // A plan left for more than 24 hours was abandoned and passes; one just inside the window still refuses.
  assert.deepEqual(reasons(t, one([start(1, 24 * 60 + 2), end(1, 'plan', 24 * 60 + 1)])), []);
  assert.match(reasons(t, one([start(1, 24 * 60), end(1, 'plan', 24 * 60 - 1)])).join('\n'), /待套用的計畫/);
  assert.match(reasons(t, one([start(1, 24 * 60 + 2), { v: 1, type: 'turn_end', turn: 1, status: 'plan' }])).join('\n'), /待套用的計畫/);
  // Only the newest conversation of a map decides: an older one left on a plan does not refuse.
  assert.deepEqual(reasons(t, { records: { 'Mind Maps/甲': { '20261114-010000-old000': pending, '20261115-010000-new000': [start(1, 50), end(1, 'done', 49)] } } }), []);
  // Every map counts.
  assert.match(reasons(t, { records: { 'Mind Maps/甲': { '20261115-010000-aaaaaa': [] }, 'Topics/乙': { '20261115-010000-bbbbbb': pending } } }).join('\n'), /乙：最後一輪/);
});

test('session record guard: an automatic continuation with no chain_end refuses; chain_end or a later user turn passes', t => {
  const running = [start(1, 60), end(1, 'done', 59), start(2, 59, { auto: true, round: 2 })];
  assert.match(reasons(t, one(running)).join('\n'), /自動接續還在跑（第 2 輪/);
  assert.match(reasons(t, one([...running, end(2, 'done', 40)])).join('\n'), /自動接續還在跑/);
  assert.deepEqual(reasons(t, one([...running, end(2, 'done', 40), { v: 1, type: 'event', turn: 2, kind: 'chain_end', reason: 'done', at: ago(40) }])), []);
  assert.deepEqual(reasons(t, one([...running, end(2, 'done', 40), start(3, 30), end(3, 'done', 29)])), []);
});

test('session record guard: a turn or an AI call still running (no end, under 60 minutes) refuses; an older leftover passes', t => {
  assert.match(reasons(t, one([start(1, 20)])).join('\n'), /第 1 輪（.*開始）還沒結束/);
  assert.deepEqual(reasons(t, one([start(1, 61)])), []);
  assert.match(reasons(t, { exchanges: [{ startedAt: ago(20), sentAt: ago(20) }] }).join('\n'), /開始的 AI 呼叫還沒結束/);
  assert.deepEqual(reasons(t, { exchanges: [{ startedAt: ago(61), sentAt: ago(61) }] }), []);
});

test('owner install --wait-idle: re-checks while AI work runs, returns once it ends, refuses after the timeout', () => {
  let clock = NOW; const slept = []; const out = [];
  const options = { clock: () => clock, sleep: ms => { slept.push(ms); clock += ms; }, out: text => out.push(text) };
  waitOwnerIdle('/v', { ...options, probe: () => slept.length < 6 ? ['AI 在跑'] : [] });
  assert.equal(slept.length, 6);
  assert.equal(out.length, 1, 'the same reasons are printed once');
  // A quiet minute between two cards is not the end: the quiet time starts again.
  clock = NOW; slept.length = 0;
  waitOwnerIdle('/v', { ...options, quietMs: 5 * 60000, probe: () => (slept.length === 3 ? ['AI 在跑'] : []) });
  assert.equal(slept.length, 9, 'busy at minute 3, then quiet from minute 4 to 9');
  clock = NOW; slept.length = 0;
  assert.throws(() => waitOwnerIdle('/v', { ...options, probe: () => ['AI 在跑'], timeoutMs: 3 * 60000 }), /Refusing to install[\s\S]*AI 在跑/);
  assert.equal(slept.length, 3);
});

test('owner install guard: only running work in the open Obsidian refuses; a waiting plan, finished batches or no Obsidian pass', async () => {
  const plugin = (extra = {}) => ({ activeTasks: new Map(), running: new Set(), writing: 0, expansionBatches: new Map([['a', { status: 'done' }]]), ...extra });
  const connect = (p, view = {}) => async () => ({ evaluate: expression => vm.runInNewContext(expression, { app: { plugins: { plugins: p ? { 'visual-agent-map': p } : {} }, workspace: { getLeavesOfType: () => [{ view: {} }, { view }] } } }), close() {} });
  const busy = async (p, view) => [...(await probeRunningWork('/v', connect(p, view)))];
  const one = new Map([['a', {}]]);
  assert.deepEqual(await busy(plugin()), []);
  assert.deepEqual(await busy(null), [], 'the plugin is switched off');
  assert.deepEqual(await busy({}), ['unknown']);
  for (const [extra, name] of [[{ activeTasks: one }, 'activeTasks'], [{ running: one }, 'running'], [{ chartJobs: one }, 'chartJobs'], [{ quickExpandPending: one }, 'quickExpandPending'],
    [{ bookPipelineRuns: { drives: one } }, 'bookPipelineDrives'], [{ bookPipelineRuns: { notesJobs: one } }, 'bookPipelineNotes'], [{ bookNotesApply: { jobs: one } }, 'bookNotesApply'],
    [{ bookRefindSlot: { jobs: one } }, 'bookRefind'], [{ livingNodes: { runs: one } }, 'livingRuns'], [{ livingNodes: { background: one } }, 'livingBackground'], [{ markdownAnnotations: { runs: one } }, 'annotations'], [{ expansionBatches: new Map([['a', { status: 'running' }]]) }, 'expansionBatches'], [{ writing: 1 }, 'writing']])
    assert.deepEqual(await busy(plugin(extra)), [name]);
  // A chat continuation runs between its rounds and while it waits for research; one that waits on a plan does not refuse.
  // `old`: how a build before 2026-12-25 names it; the owner's Obsidian may still run one.
  const chain = (phase, old) => (old ? { chatChainRunner: { current: { state: { phase } } } } : { chatTurns: { chain: { current: { state: { phase } } }, conversation: { applying: false } } });
  for (const old of [false, true]) for (const phase of ['round', 'waiting']) assert.deepEqual(await busy(plugin(), chain(phase, old)), ['chatChain']);
  for (const phase of ['plan', 'ended']) assert.deepEqual(await busy(plugin(), chain(phase)), []);
  for (const view of [{ chatTurns: { conversation: { applying: true } } }, { mapChatConversation: { applying: true } }]) assert.deepEqual(await busy(plugin(), view), ['chatApplying']);
  assert.deepEqual(await busy(plugin(), { researchAllRuns: { runs: one } }), ['researchAll']);
  // Not reachable: idle only when no Obsidian runs on the vault's profile.
  const failing = message => async () => { throw new Error(message); };
  for (const message of ['No DevTools port for /v.', 'Obsidian for /v is not answering on DevTools port 1; it may have quit.']) {
    assert.deepEqual(await probeRunningWork('/v', failing(message), () => false), []);
    await assert.rejects(probeRunningWork('/v', failing(message), () => true), /DevTools port/);
  }
  // pgrep: 0 = found, 1 = no match; a failed lookup (2, 3, null) is unknown and must not count as no process.
  for (const [status, alive] of [[0, true], [1, false], [2, true], [3, true], [null, true]]) assert.equal(profileRunning('/v', () => ({ status })), alive);
  assert.deepEqual(await probeRunningWork('/v', failing('No Obsidian main window on DevTools port 1.'), () => true), []);
  // The names the probe reads exist in the plugin source: a rename must not silently turn the guard off.
  const source = name => readFileSync(join(root, name), 'utf8');
  for (const name of ['activeTasks', 'running', 'chartJobs', 'quickExpandPending', 'expansionBatches', 'writing', 'bookPipelineRuns', 'bookNotesApply', 'bookRefindSlot', 'markdownAnnotations']) {
    assert.ok(runningWorkExpression.includes(`p.${name}`));
    assert.match(source('main.ts'), new RegExp(`^  (private |readonly |get )*${name}\\b`, 'm'), name);
  }
  for (const [file, name] of [['book-pipeline-run', 'drives'], ['book-note-jobs', 'notesJobs'], ['book-pipeline-notes-apply', 'jobs'], ['book-pipeline-refind-slot', 'jobs'], ['research-all', 'runs'], ['../markdown-context/annotations/controller', 'runs']])
    assert.match(source(`experiences/visual-map/${file}.ts`), new RegExp(`private readonly ${name} = new (Path)?(Map|Set)`), `${file}.${name}`);
  // The probe reads the notes jobs through the run.
  assert.match(source('experiences/visual-map/book-pipeline-run.ts'), /^  get notesJobs\(\)/m);
  assert.match(source('experiences/visual-map/view.ts'), /(?:private )?readonly researchAllRuns = new /);
  assert.match(source('experiences/visual-map/view.ts'), /(?:private )?get chatTurns\(\): ChatTurns \{/);
  for (const name of ['chain', 'conversation']) assert.match(source('experiences/visual-map/chat-turns.ts'), new RegExp(`^  private readonly ${name}: `, 'm'), name);
});

test('owner install: a waiting plan, typed words and an open window hold the install; use of Obsidian and undo do not', () => {
  const plugin = { activeTasks: new Map(), running: new Set(), writing: 0, expansionBatches: new Map() };
  const holds = (view, focused, p = plugin, modal = false) => [...vm.runInNewContext(ownerHoldsExpression, { document: { hasFocus: () => focused, querySelector: () => (modal ? {} : null) }, app: { plugins: { plugins: { 'visual-agent-map': p } }, workspace: { getLeavesOfType: () => [{ view: {} }, { view: { chat: null } }, { view }] } } })];
  assert.deepEqual(holds({ chat: { pendingPlan: () => null } }, false), []);
  assert.deepEqual(holds({ chat: { pendingPlan: () => ({}) } }, false), ['chatPlan']);
  assert.deepEqual(holds({}, true), [], 'the owner at work does not hold it');
  const fields = (...values) => ({ mapPath: 'M.md', containerEl: { querySelectorAll: () => values.map(value => ({ value })) } });
  assert.deepEqual(holds({ mapPath: 'M.md', containerEl: { querySelectorAll: () => [{ value: 'x', className: 'vam-map-search-input' }] } }, false), [], 'a search box loses nothing');
  assert.deepEqual(holds({ mapPath: 'M.md', topicChatRequest: { topicChatSessions: new Map([['a', { session: { draftText: '還沒送' } }]]) } }, false), ['typing:M.md']);
  assert.deepEqual(holds({ mapPath: 'M.md', noteRecord: { justDone: { drafts: new Map([['m', [{}]]]) } } }, false), ['draft:M.md']);
  assert.deepEqual(holds({ mapPath: 'M.md', mergeFlow: { mergeDrafts: { failedDraft: {} } } }, false), ['draft:M.md']);
  assert.deepEqual(holds(fields('', '  '), false), []);
  assert.deepEqual(holds(fields('', '打到一半'), true), ['typing:M.md']);
  assert.deepEqual(holds({}, false, plugin, true), ['modal']);
  for (const extra of [{ pendingRenames: {} }, { externalReconcileTimer: 1 }]) assert.deepEqual(holds({}, false, { ...plugin, ...extra }), ['saving']);
  // A card whose answer still waits to be saved says running although no AI call is on.
  const cards = (...states) => ({ notes: new Map(states.map((status, i) => [`${i}`, { status }])) });
  assert.deepEqual(holds(cards('completed', 'running'), false), ['unsaved']);
  assert.deepEqual(holds(cards('completed', 'idea', 'error'), false), []);
  assert.match(ownerBusyViaCli('/x/v', () => ({ status: 0, stdout: '=> ["unsaved"]', stderr: '' })).join(), /還沒存進筆記/);
  assert.deepEqual(ownerBusyViaCli('/x/v', () => ({ status: null, error: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) })), ['Obsidian 忙到沒有回應']);
  assert.deepEqual(holds({ mapPath: 'M.md', history: { canUndo: true } }, false), [], 'undo does not hold it: the map is copied first');
  const undo = view => [...vm.runInNewContext(ownerUndoExpression, { app: { workspace: { getLeavesOfType: () => [{ view: {} }, { view }] } } })];
  assert.deepEqual(undoMapPaths(undo({ mapPath: 'A/Map.md', history: { canUndo: true } })), ['A/Map.md']);
  assert.deepEqual(undo({ mapPath: 'A/Map.md', history: { canUndo: false } }), []);
  assert.deepEqual(holds({}, false, { ...plugin, writing: 1 }), ['writing']);
  const said = ownerBusyViaCli('/x/v', () => ({ status: 0, stdout: '=> ["writing","chatPlan","typing","modal"]', stderr: '' }));
  assert.equal(said.length, 4);
  assert.match(said[0], /（writing）/); assert.match(said[1], /等使用者確認的計畫/); assert.match(said[2], /還沒送出/); assert.match(said[3], /開著一個視窗/);
  // Asked before the build: the owner's Obsidian counts, a CLI that cannot answer or a closed vault does not.
  const ask = extra => ownerHolds('/x/v', { running: () => [], isOpen: () => true, viaCli: () => ['plan'], ...extra });
  assert.deepEqual(ask({}), ['plan']);
  assert.deepEqual(ask({ isOpen: () => false }), []);
  assert.deepEqual(ask({ running: () => ['AI'], viaCli: () => { throw new Error('no CLI'); } }), ['AI']);
  // The names it reads exist in the product.
  assert.match(readFileSync(join(root, 'experiences/visual-map/view.ts'), 'utf8'), /^  private get history\(\): History<Action>[^]*^  get mapPath\(\): string/m);
  assert.match(readFileSync(join(root, 'experiences/visual-map/view.ts'), 'utf8'), /^  private chat: MapChatPanel/m);
  assert.match(readFileSync(join(root, 'experiences/visual-map/map-chat.ts'), 'utf8'), /^  pendingPlan\(\)/m);
});

test('owner install: what waits for the owner says which map it is in', () => {
  // 2026-12-28: three messages asked the owner to answer "a plan", none said where; the owner had to ask 「哪一個對話」「給我連結」.
  const plan = mapPath => ({ view: { mapPath, chat: { pendingPlan: () => ({}) } } });
  const first = 'Agent Workspace/Mind Maps/怎麼種 [番茄]？/Map.md', second = 'Maps/天氣.md';
  const leaves = [plan(first), plan(first), plan(second), { view: { mapPath: 'Other/Map.md', chat: null } }];
  const names = [...vm.runInNewContext(ownerHoldsExpression, { app: { plugins: { plugins: {} }, workspace: { getLeavesOfType: () => leaves } } })];
  const said = ownerBusyViaCli('/x/v', () => ({ status: 0, stdout: `=> ${JSON.stringify(names)}`, stderr: '' }));
  assert.equal(said.length, 1, 'one reason, however many maps');
  assert.match(said[0], /等使用者確認的計畫/);
  assert.match(said[0], /在已經開著的這張圖：「怎麼種 \[番茄\]？」、「天氣」。/, 'each map once');
  assert.doesNotMatch(said[0], /obsidian:\/\/open\?/, 'a link would open a second tab without the plan');
  assert.doesNotMatch(said[0], /Other/, 'a map with nothing waiting is not named');
});

test('owner install guard: the child process probe reports busy, idle and unknown', t => {
  const { vault } = environment(t);
  assert.deepEqual(ownerRunningWork(vault), [], 'no Obsidian on this vault');
  assert.match(ownerRunningWork(vault, { command: ['-e', 'process.stdout.write(JSON.stringify(["activeTasks"]))'] }).join(), /正在執行 AI 工作.*activeTasks/);
  assert.match(ownerRunningWork(vault, { command: ['-e', 'throw new Error("boom")'] }).join(), /問不到/);
});

test('session record guard: anything it cannot read refuses', t => {
  assert.match(reasons(t, one(['{not json'])).join('\n'), /格式不對/);
  assert.match(reasons(t, one([{ v: 1, type: 'turn_start', turn: 1 }])).join('\n'), /沒有可讀的時間/);
  assert.match(reasons(t, { exchanges: 'missing' }).join('\n'), /檔案不存在/);
  assert.match(reasons(t, { exchanges: '{"a":1}' }).join('\n'), /not a list/);
  assert.match(reasons(t, { exchanges: '[{"startedAt":' }).join('\n'), /判斷不出狀態/);
  assert.match(reasons(t, { exchanges: [{ id: 'no time' }] }).join('\n'), /no readable time/);
  assert.match(recordBusyReasons(join(tmpdir(), 'vam-no-such-vault-owner-idle'), { now: NOW }).join('\n'), /無法讀取 vault/);
});

test('owner install guard: updating the owner vault refuses while AI work runs and leaves main.js; a waiting plan installs; --owner-idle-confirmed installs', t => {
  const { folder } = environment(t);
  const owner = join(folder, 'owner', 'current'); prepareTestVault({ vault: owner });
  const main = join(owner, '.obsidian/plugins/visual-agent-map/main.js'), built = readFileSync(join(root, 'main.js'), 'utf8');
  // A plan nobody applied and a chat that just ended do not refuse.
  const dir = join(owner, 'Agent Workspace/Mind Maps/甲/Chats/records'); mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  writeFileSync(join(dir, '20261115-010000-aaaaaa.jsonl'), [{ ...start(1, 0), at: now }, { ...end(1, 'plan', 0), at: now }].map(l => JSON.stringify(l)).join('\n'));
  writeFileSync(main, 'stale plugin build');
  updateCurrentTestVault({ vault: owner, owner });
  assert.equal(readFileSync(main, 'utf8'), built);
  const probe = () => ['AI 在跑'];
  writeFileSync(main, 'stale plugin build');
  assert.throws(() => updateCurrentTestVault({ vault: owner, owner, probe }), /Refusing to install into the owner's vault[\s\S]*AI 在跑[\s\S]*--owner-idle-confirmed/);
  assert.equal(readFileSync(main, 'utf8'), 'stale plugin build');
  updateCurrentTestVault({ vault: owner, owner, probe, ownerIdleConfirmed: true });
  assert.equal(readFileSync(main, 'utf8'), built);
  // A session vault is never checked.
  const { vault } = environment(t); prepareTestVault({ vault });
  updateCurrentTestVault({ vault, probe });
});

test('--owner-idle-confirmed only goes with --update-current; --which-installed stands alone and names the installed commit', t => {
  assert.throws(() => main(['--owner-idle-confirmed']), /applies only to --update-current/);
  assert.throws(() => main(['--wait-idle']), /--wait-idle applies only/);
  assert.throws(() => main(['--update-current', '--owner-idle-confirmed', '--wait-idle']), /--wait-idle applies only/);
  assert.throws(() => main(['--prepare', '--owner-idle-confirmed']), /cannot be combined|applies only/);
  assert.throws(() => main(['--which-installed', '--ui']), /takes no other options/);
  const { vault } = environment(t);
  prepareTestVault({ vault, source: { branch: 'main', commit: 'abc1234deadbeef', status: '' } });
  const text = whichInstalled(vault);
  assert.match(text, /commit: abc1234deadbeef\n/);
  assert.match(text, /branch at install: main/);
  writeFileSync(join(vault, '.obsidian/plugins/visual-agent-map/main.js'), 'hand edited');
  assert.match(whichInstalled(vault), /commit: unknown \(main\.js changed after the recorded install\)/);
});

test('session prep reuses full CI only for the exact clean pushed commit (main or a feature branch)', t => {
  const { folder } = environment(t);
  const { main: checkout } = repoWithWorktree(folder);
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const viewer = 'experiences/sharing/viewer-bundle.generated.ts';
  mkdirSync(join(checkout, 'experiences/sharing'), { recursive: true });
  for (const name of ['main.js', 'manifest.json', 'styles.css', viewer]) writeFileSync(join(checkout, name), 'committed ' + name);
  git('add', 'main.js', 'manifest.json', 'styles.css', viewer); git('commit', '-qm', 'artifacts'); git('push', '-q', 'origin', 'main'); git('fetch', '-q', 'origin');
  const sha = git('rev-parse', 'HEAD');
  const lookup = (dir, candidate) => { assert.equal(dir, checkout); assert.equal(candidate, sha); return '12345'; };
  assert.deepEqual(greenInstallRun(checkout, lookup), { sha, id: '12345' });
  git('update-index', '--assume-unchanged', 'a.txt');
  assert.equal(greenInstallRun(checkout, () => { throw new Error('must not look up hidden source'); }), null);
  git('update-index', '--no-assume-unchanged', 'a.txt');
  assert.equal(greenInstallRun(checkout, () => { throw new Error('no full green CI'); }), null);
  assert.equal(greenInstallRun(checkout, () => 'not a run id'), null);
  for (const name of ['a.txt', 'main.js', 'manifest.json', 'styles.css', viewer, 'new.ts']) {
    const path = join(checkout, name);
    const original = existsSync(path) ? readFileSync(path) : null;
    writeFileSync(path, 'dirty');
    let called = false;
    assert.equal(greenInstallRun(checkout, () => { called = true; return '12345'; }), null);
    assert.equal(called, false);
    if (original) writeFileSync(path, original); else rmSync(path);
  }
  assert.equal(greenInstallRun(checkout, () => { writeFileSync(join(checkout, 'a.txt'), 'changed during lookup'); return '12345'; }), null);
  git('restore', 'a.txt');
  writeFileSync(join(checkout, 'a.txt'), 'new candidate'); git('commit', '-qam', 'ahead');
  assert.equal(greenInstallRun(checkout, () => '12345'), null, 'an unpushed commit has no CI run of its own');
  git('push', '-q', 'origin', 'HEAD:refs/heads/task/x');
  const branchSha = git('rev-parse', 'HEAD');
  assert.deepEqual(greenInstallRun(checkout, (_dir, candidate) => { assert.equal(candidate, branchSha); return '67890'; }), { sha: branchSha, id: '67890' }, 'a feature-branch full run for the exact sha counts');
  assert.equal(greenInstallRun(checkout, () => { throw new Error('no full green CI'); }), null);
});

test('plain npm test (the whole suite) asks the local full-run gate first; a mode argument does not', async () => {
  const events = [];
  const refuse = label => events.push(`refuse ${label}`);
  const enter = async () => events.push('lock');
  const execute = async args => events.push(args);
  await runHarnessCli([], { refuse, enter, execute });
  assert.deepEqual(events, ['refuse npm test', 'lock', []]);
  events.length = 0;
  await runHarnessCli(['--ui'], { refuse, enter, execute });
  assert.deepEqual(events, ['lock', ['--ui']]);
});

test('owner idle wait happens before the heavy lock and rechecks without waiting inside it', async () => {
  const events = [];
  const wait = () => events.push('wait');
  const enter = async () => events.push('lock');
  const execute = async args => events.push(args);
  await runHarnessCli(['--update-current', '--wait-idle'], { wait, enter, execute });
  assert.deepEqual(events, ['wait', 'lock', ['--update-current']]);
  events.length = 0;
  // A queued install waits outside the lock too, up to 12 hours, and stays marked as queued.
  const steps = [], mark = `--queued=ab:${'0'.repeat(40)}`;
  await runHarnessCli(['--update-current', '--wait-idle', mark], { wait: () => { steps.push('wait'); }, enter: async () => { steps.push('lock'); }, execute: async argv => { steps.push(argv.join(' ')); } });
  assert.deepEqual(steps, ['wait', 'lock', `--update-current --wait-idle ${mark}`]);
  await assert.rejects(runHarnessCli(['--update-current', '--wait-idle'], { wait: () => { throw new Error('busy timeout'); }, enter, execute }), /busy timeout/);
  assert.deepEqual(events, []);
  await runHarnessCli(['--update-current', '--owner-idle-confirmed', '--wait-idle'], { wait, enter, execute });
  assert.deepEqual(events, ['lock', ['--update-current', '--owner-idle-confirmed', '--wait-idle']]);
});

test('dependency download does not touch CI cache or an explicitly selected table', t => {
  const { folder } = environment(t);
  let called = false;
  const lookup = () => { called = true; return ''; };
  assert.equal(fetchDepsTable(folder, lookup, { CI: 'true' }), false);
  assert.equal(fetchDepsTable(folder, lookup, { VAM_TEST_DEPS_FILE: '/custom/table.json' }), false);
  assert.equal(called, false);
  assert.equal(existsSync(join(folder, 'test-deps.json')), false);
});

test('build uses the native incremental compiler only locally and clean builds retain full checking', () => {
  assert.ok(typecheckArgs(root, {}).includes('--incremental'));
  for (const env of [{ CI: 'true' }, { VAM_CLEAN_BUILD: '1' }]) {
    const args = typecheckArgs(root, env);
    assert.ok(args.includes('-noEmit') && args.includes('-skipLibCheck'));
    assert.ok(!args.includes('--incremental'));
  }
});

test('development telemetry stores only allowlisted fields and evidence matches the exact candidate', t => {
  const { folder } = environment(t);
  const file = join(folder, 'dev-events.jsonl');
  const opts = { env: { VAM_DEV_TELEMETRY_FILE: file } };
  const identity = { commit: 'a'.repeat(40), fingerprint: 'b'.repeat(64) };
  assert.equal(recordDevEvent('affected-verification', 125, 'ok', { ...identity, mode: 'files', prompt: 'SECRET' }, opts), true);
  assert.equal(recordDevEvent('affected-verification', 200, 'error', identity, opts), true);
  assert.equal(recordDevEvent('unrecognized', 1, 'ok', {}, opts), false);
  assert.equal(recordDevEvent('test-unit', 1, 'ok', {}, { env: { ...opts.env, CI: 'true' } }), false);
  assert.equal(recordDevEvent('test-unit', 3, 'error', { failed: ['tests/suites/a.cjs', 'bad\nname', 7] }, opts), true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1)).failed, ['tests/suites/a.cjs', '7']);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /SECRET|prompt/);
  assert.equal(matchingEvidence(file, identity).length, 1);
  assert.deepEqual(matchingEvidence(file, { ...identity, fingerprint: 'c'.repeat(64) }), []);
});

test('fetchDepsTable fetches the latest green full main run once and fails soft', t => {
  const { folder } = environment(t);
  const calls = [];
  const fake = (command, args) => {
    calls.push([command, ...args]);
    if (args[1] === 'list') return 'noise\n111\n222\n';
    writeFileSync(join(args[args.indexOf('-D') + 1], 'test-deps.json'), JSON.stringify({ version: 1, sha: 'a'.repeat(40), paths: [], tests: {} }));
  };
  assert.equal(fetchDepsTable(folder, fake, {}), true);
  assert.equal(JSON.parse(readFileSync(join(folder, 'test-deps.json'), 'utf8')).sha, 'a'.repeat(40));
  assert.deepEqual(calls[1].slice(0, 5), ['gh', 'run', 'download', '111', '-n']);
  assert.equal(fetchDepsTable(folder, () => { throw new Error('must not run'); }, {}), false); // table already present
  rmSync(join(folder, 'test-deps.json'));
  assert.equal(fetchDepsTable(folder, () => { throw new Error('gh missing'); }, {}), false);
  assert.equal(existsSync(join(folder, 'test-deps.json')), false);
  assert.equal(fetchDepsTable(folder, () => '', {}), false); // no green full run
});

test('a refresh that fails part-way puts back the replaced artifacts and the ownership record', t => {
  const { folder } = environment(t);
  const plugin = join(folder, 'plugin'), staging = join(folder, 'staging');
  mkdirSync(plugin); mkdirSync(staging);
  const recordPath = join(plugin, '.vam-test-environment.json');
  writeFileSync(join(plugin, 'main.js'), 'new main'); writeFileSync(join(plugin, 'styles.css'), 'new css'); writeFileSync(recordPath, 'new record');
  writeFileSync(join(staging, 'main.js.previous'), 'old main'); writeFileSync(join(staging, 'styles.css.previous'), 'old css');
  restorePreviousInstall({ staging, plugin, replaced: ['main.js'], recordPath });
  assert.equal(readFileSync(join(plugin, 'main.js'), 'utf8'), 'old main', 'a replaced artifact comes back');
  assert.equal(readFileSync(join(plugin, 'styles.css'), 'utf8'), 'new css', 'one that was never replaced is left alone');
  assert.equal(readFileSync(recordPath, 'utf8'), 'new record', 'no record copy in staging: the record stays');
  writeFileSync(join(staging, '.vam-test-environment.json.previous'), 'old record');
  restorePreviousInstall({ staging, plugin, replaced: [], recordPath });
  assert.equal(readFileSync(recordPath, 'utf8'), 'old record');
});

test('an unreadable appearance.json stops a refresh before any installed file or the record changes', t => {
  const { vault } = environment(t); prepareTestVault({ vault });
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  writeFileSync(join(vault, '.obsidian/appearance.json'), '{ not json');
  writeFileSync(join(plugin, 'main.js'), 'stale plugin build');
  const record = readFileSync(join(vault, '.vam-test-environment.json'), 'utf8');
  assert.throws(() => updateCurrentTestVault({ vault }));
  assert.equal(readFileSync(join(plugin, 'main.js'), 'utf8'), 'stale plugin build');
  assert.equal(readFileSync(join(vault, '.vam-test-environment.json'), 'utf8'), record);
  assert.deepEqual(readdirSync(plugin).filter(name => name.startsWith('.vam-update-')), [], 'no staging left behind');
});

// The owner's 2026-11-22 book ran a days-old build: --update-current replaced the files while Obsidian was open and never reloaded the plugin.
test('a running Obsidian is made to load the new build: the plugin is disabled and enabled (enabled list untouched), a stale instance or a switched-off plugin is reported', async () => {
  const fakeApp = (enabled, loads = true) => {
    const calls = [];
    const plugins = { enabledPlugins: new Set(enabled ? ['visual-agent-map'] : []), plugins: enabled ? { 'visual-agent-map': { manifest: { version: '0.34.0' } } } : {} };
    plugins.disablePlugin = async id => { calls.push(`disable ${id}`); delete plugins.plugins[id]; };
    plugins.enablePlugin = async id => { calls.push(`enable ${id}`); plugins.plugins[id] = loads ? { manifest: { version: '0.34.0' } } : undefined; };
    plugins.disablePluginAndSave = plugins.enablePluginAndSave = async () => calls.push('saved');
    return { app: { plugins }, calls };
  };
  const connect = fake => async () => ({ evaluate: expression => vm.runInNewContext(expression, { app: fake.app }), close() {} });
  const live = fakeApp(true);
  assert.deepEqual({ ...(await reloadRunningPlugin('/v', connect(live))) }, { enabled: true, reloaded: true });
  assert.deepEqual(live.calls, ['disable visual-agent-map', 'enable visual-agent-map'], 'the plugin is reloaded; the saved enabled list is never written');
  await assert.rejects(reloadRunningPlugin('/v', connect(fakeApp(true, false))), /old plugin is still running/);
  const off = fakeApp(false);
  assert.equal((await reloadRunningPlugin('/v', connect(off))).enabled, false);
  assert.deepEqual(off.calls, [], 'a plugin the owner switched off is left off');
  assert.doesNotMatch(reloadPluginExpression, /AndSave|focus|activate/);
});

// 2026-11-24: the test Obsidian was running with its last window closed; the install succeeded but --update-current exited 1.
test('a running Obsidian with no window open is not a failed install: the new files load when a window opens', async () => {
  const noWindow = async () => { throw new Error('No Obsidian main window on DevTools port 60274.'); };
  assert.deepEqual(await reloadRunningPlugin('/v', noWindow), { enabled: true, window: false });
  await assert.rejects(reloadRunningPlugin('/v', async () => { throw new Error('Obsidian for /v is not answering on DevTools port 1; it may have quit.'); }), /not answering/);
});

test('session preparation selects exactly one verification policy, preserves full fallback and never labels preview as verified', () => {
  const simulate = (mode, green, env = {}, fail = null) => {
    const calls = [];
    const options = {
      mode, env, lookup: () => { calls.push('lookup'); return green; },
      execute: (_command, args) => { const name = args.join(' '); calls.push(name); if (name === fail) throw new Error('verification failed'); },
      fingerprint: () => 'same-source', artifactHashes: () => ({ 'main.js': 'same', viewer: 'same' })
    };
    return { calls, options, result: () => prepareSessionCandidate(options) };
  };
  const green = { sha: 'a'.repeat(40), id: '123' };
  for (const [mode, proof, env, expected, calls] of [
    ['affected', green, {}, 'ci-full', ['lookup', '--test tests/test-vault.mjs']],
    ['affected', null, {}, 'local-affected', ['lookup', 'run build', 'run test:affected']],
    ['affected', green, { VAM_CLEAN_BUILD: '1' }, 'local-affected', ['run build', 'run test:affected']],
    ['affected', green, { CI: 'true' }, 'local-affected', ['run build', 'run test:affected']],
    ['preview', green, {}, 'preview-unverified', ['run build']],
    ['owner', green, {}, 'ci-full', ['lookup', 'run build', '--test tests/test-vault.mjs']],
    ['owner', null, {}, 'preview-unverified', ['lookup', 'run build']],
    ['full', green, {}, 'local-full', ['run build', 'run test:unit', 'run test:integration']]
  ]) {
    const s = simulate(mode, proof, env);
    assert.equal(s.result().verification.kind, expected);
    assert.deepEqual(s.calls, calls);
  }
  const failed = simulate('affected', null, {}, 'run test:affected');
  assert.throws(failed.result, /verification failed/);
  const localFailure = simulate('affected', green, {}, '--test tests/test-vault.mjs');
  assert.throws(localFailure.result, /verification failed/);
  const changed = simulate('preview', null);
  let reads = 0;
  changed.options.fingerprint = () => String(reads++);
  assert.throws(changed.result, /Source changed/);
  const changedArtifact = simulate('affected', green);
  reads = 0;
  changedArtifact.options.artifactHashes = () => ({ viewer: String(reads++) });
  assert.throws(changedArtifact.result, /artifacts changed/);
  assert.throws(() => main(['--session=a', '--preview', '--full']), /Conflicting session options/);
  assert.throws(() => main(['--session=a', '--stop', '--preview']), /Conflicting session options/);
  assert.throws(() => main(['--update-current', '--preview']), /Unknown argument/);
});

test('same session bytes skip asset replacement but update preview verification record', t => {
  const { vault } = environment(t);
  const previous = { fingerprint: 'same', verification: { kind: 'preview-unverified' } };
  prepareTestVault({ vault, source: previous });
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  const file = join(plugin, 'main.js');
  const before = readFileSync(file), inode = statSync(file).ino;
  const current = { fingerprint: 'same', verification: { kind: 'local-full' } };
  assert.deepEqual(updateCurrentTestVault({ vault, source: current }).source, current);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(statSync(file).ino, inode, 'same bytes were not replaced');
  assert.deepEqual(verifyTestVault(vault).source, current);
  writeFileSync(file, 'tampered');
  updateCurrentTestVault({ vault, source: current });
  assert.deepEqual(readFileSync(file), before, 'tamper forces normal repair');
});
test('an unchanged source and build reuses the last successful session preparation; a weaker or failed one does not', () => {
  let stored = null;
  const cache = { read: () => stored, write: value => { stored = value; } };
  let source = 'a', bytes = 'x';
  const calls = [];
  const prepare = (mode, fail = false) => prepareSessionCandidate({
    mode, env: {}, cache, lookup: () => null, fingerprint: () => source, artifactHashes: () => ({ 'main.js': bytes }),
    execute: (_command, args) => { calls.push(args.join(' ')); if (fail) throw new Error('verification failed'); }
  });
  assert.throws(() => prepare('affected', true), /verification failed/);
  assert.equal(stored, null, 'a failed preparation is never cached');
  assert.equal(prepare('affected').verification.kind, 'local-affected');
  calls.length = 0;
  assert.equal(prepare('affected').verification.kind, 'local-affected');
  assert.equal(prepare('owner').verification.kind, 'local-affected');
  assert.deepEqual(calls, [], 'reuse runs no build or test');
  prepare('full');
  assert.ok(calls.includes('run test:unit'), 'full is never satisfied by an affected run');
  calls.length = 0; source = 'b';
  prepare('affected');
  assert.ok(calls.includes('run test:affected'), 'changed source prepares again');
  calls.length = 0; bytes = 'y';
  prepare('affected');
  assert.ok(calls.includes('run test:affected'), 'changed build bytes prepare again');
  assert.equal(verificationSatisfies('ci-full', 'affected'), true);
  assert.equal(verificationSatisfies('ci-full', 'full'), false);
  assert.equal(verificationSatisfies('preview-unverified', 'affected'), false);
});
test('session full does not inherit selective test or CI shard settings', () => {
  const env = { VAM_AFFECTED_TESTS: 'other', VAM_CI_SHARD: '1/4', VAM_ISOLATED_SUITES: '1' };
  const calls = [];
  prepareSessionCandidate({ mode: 'full', env, fingerprint: () => 'x', artifactHashes: () => ({ x: 'y' }), execute: (_command, args, childEnv) => calls.push({ args, env: childEnv }) });
  for (const call of calls.slice(1)) for (const key of Object.keys(env)) assert.equal(call.env[key], undefined);
});
test('session backend verification opts in to the local full-run gate for its test children (full and affected)', () => {
  for (const mode of ['full', 'affected']) {
    const calls = [];
    // No CI proof: the real lookup finds one on a pushed green HEAD and skips the test children this checks.
    prepareSessionCandidate({ mode, env: {}, lookup: () => null, fingerprint: () => 'x', artifactHashes: () => ({ x: 'y' }), execute: (_command, args, childEnv) => calls.push({ args, env: childEnv }) });
    const tests = calls.filter(call => call.args.some(arg => /^test:/.test(arg)));
    assert.ok(tests.length, mode);
    for (const call of tests) assert.equal(call.env.VAM_LOCAL_FULL_TEST, '1', `${mode} ${call.args.join(' ')}`);
  }
});

test('expensive affected plans refresh stale dependency tables without accepting unrelated or older proof', t => {
  const { folder } = environment(t);
  const { main: checkout } = repoWithWorktree(folder, { behind: true });
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const base = git('rev-parse', 'origin/main'), old = git('rev-parse', 'HEAD^');
  const data = sha => JSON.stringify({ version: 1, sha, paths: [], tests: {} });
  const path = join(checkout, 'test-deps.json');
  writeFileSync(path, data(old));
  let calls = 0;
  const mock = sha => (_command, args) => {
    calls++;
    if (args[1] === 'list') return '111\n';
    writeFileSync(join(args[args.indexOf('-D') + 1], 'test-deps.json'), data(sha));
  };
  const full = { mode: 'full', files: [] };
  assert.equal(refreshDepsTable(checkout, 'origin/main', { mode: 'files', files: ['a'] }, mock(base), {}, 1000), false);
  assert.equal(calls, 0);
  assert.equal(refreshDepsTable(checkout, 'origin/main', full, mock('f'.repeat(40)), {}, 1000), false);
  assert.equal(readFileSync(path, 'utf8'), data(old));
  assert.equal(refreshDepsTable(checkout, 'origin/main', full, mock(base), {}, 1001), false, 'cooldown');
  assert.equal(calls, 2);
  assert.equal(refreshDepsTable(checkout, 'origin/main', full, mock(base), {}, 601001), true);
  assert.equal(readFileSync(path, 'utf8'), data(base));
  assert.equal(refreshDepsTable(checkout, 'origin/main', full, mock(old), {}, 1202000), false);
  assert.equal(readFileSync(path, 'utf8'), data(base));
});

test('viewer cache uses actual local graph and config, detects added resolution paths and output tampering', t => {
  const { folder } = environment(t);
  const output = 'experiences/sharing/viewer-bundle.generated.ts';
  const fixed = ['scripts/build-viewer.mjs', 'scripts/viewer-css.mjs', 'scripts/viewer-cache.mjs', 'scripts/html-parity.json', 'styles.css',
    'experiences/sharing/viewer/viewer.css', 'experiences/sharing/ebook/ebook.css', 'package.json', 'package-lock.json', 'tsconfig.json', '.prettierrc.json',
    'experiences/sharing/viewer/index.ts', 'core/used.ts', 'core/other.ts', output,
    'node_modules/esbuild/index.js', 'node_modules/@esbuild/platform/bin', 'node_modules/prettier/index.js'];
  for (const path of fixed) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), path.endsWith('.json') ? '{}' : path);
  }
  const entry = 'experiences/sharing/viewer/index.ts', used = 'core/used.ts';
  const inputs = viewerInputs({ inputs: { [entry]: { imports: [{ path: used, original: '../../../core/used' }] }, [used]: { imports: [] } } });
  assert.deepEqual(inputs, [used, entry]);
  assert.equal(viewerInputs({ inputs: { [entry]: { imports: [{ path: 'node_modules/pkg/index.js', original: 'pkg' }] } } }), null);
  assert.equal(viewerCacheEnabled({ CI: 'true' }), false);
  assert.equal(viewerCacheEnabled({ VAM_CLEAN_BUILD: '1' }), false);
  const key = () => viewerCacheKey(folder, inputs, {}, {});
  const initial = key();
  assert.match(initial, /^[0-9a-f]{64}$/);
  saveViewerCache(folder, inputs, null, output);
  assert.equal(viewerCacheHit(folder, readViewerCache(folder), initial), false);
  saveViewerCache(folder, inputs, initial, output);
  assert.equal(viewerCacheHit(folder, readViewerCache(folder), initial), true);
  writeFileSync(join(folder, 'core/other.ts'), 'unrelated content');
  assert.equal(key(), initial);
  writeFileSync(join(folder, used), 'changed dependency');
  assert.notEqual(key(), initial);
  writeFileSync(join(folder, used), used);
  writeFileSync(join(folder, 'core/used.js'), 'new resolver candidate');
  assert.notEqual(key(), initial);
  rmSync(join(folder, 'core/used.js'));
  assert.equal(key(), initial);
  writeFileSync(join(folder, 'scripts/html-parity.json'), '{"notInPage":[]}');
  assert.notEqual(key(), initial, 'the list decides which rules the page gets');
  writeFileSync(join(folder, 'scripts/html-parity.json'), '{}');
  writeFileSync(join(folder, output), 'tampered output');
  assert.equal(viewerCacheHit(folder, readViewerCache(folder), initial), false);
  writeFileSync(join(folder, 'node_modules/esbuild/index.js'), 'changed tool');
  assert.notEqual(key(), initial);
});

test('session operations have exclusive locks and cannot stop a foreign owned vault', async t => {
  const { vault } = environment(t);
  const record = prepareTestVault({ vault });
  assert.equal(assertSessionOwner(vault).owner, record.owner);
  await withSessionLock(vault, async () => {
    assert.throws(() => withSessionLock(vault, () => {}), /EEXIST/);
  });
  assert.equal(existsSync(vault + '.lock'), false);
  await assert.rejects(withSessionLock(vault, async () => { throw new Error('failure'); }), /failure/);
  assert.equal(existsSync(vault + '.lock'), false);
  const marker = join(vault, '.vam-test-environment.json');
  writeFileSync(marker, JSON.stringify({ ...record, owner: '/other' }));
  assert.throws(() => assertSessionOwner(vault), /another checkout/);
});
test('hot reload refuses busy/unknown instances, restores files and record on failed load', async t => {
  const { folder, vault } = environment(t);
  const runtime = { version: '1.14.0', hash: 'h' };
  const old = { fingerprint: 'old', obsidianRuntime: runtime };
  const next = { fingerprint: 'new', obsidianRuntime: runtime };
  prepareTestVault({ vault, source: old });
  const plugin = join(vault, '.obsidian/plugins/visual-agent-map');
  const bytes = readFileSync(join(plugin, 'main.js'));
  const artifact = join(folder, 'build');
  mkdirSync(artifact);
  for (const name of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(join(root, name), join(artifact, name));
  writeFileSync(join(artifact, 'main.js'), 'new build');
  const connection = results => async () => ({ evaluate: async () => results.shift(), close() {} });
  const run = options => reloadSessionVault({ vault, source: next, artifact, idle() {}, settleMs: 0, ...options });
  await assert.rejects(run({ connect: connection([{ status: 'busy' }]) }), /busy/);
  assert.deepEqual(readFileSync(join(plugin, 'main.js')), bytes);
  await assert.rejects(run({ connect: connection([{ status: 'disabled' }, false, true, true]) }), /Previous files restored/);
  assert.deepEqual(readFileSync(join(plugin, 'main.js')), bytes);
  assert.deepEqual(verifyTestVault(vault).source, old);
  // A load that throws or logs a plugin error/warning is a failed load: rolled back, never installed.
  const noisy = results => async () => ({ evaluate: async () => results.shift(), clear() {}, pluginProblems: () => ['console.warn: Visual Agent Map initialization TypeError: x'], close() {} });
  await assert.rejects(run({ connect: noisy([{ status: 'disabled' }, true, true, true]) }), /logged 1 error\/warning line\(s\)[\s\S]*Visual Agent Map initialization[\s\S]*Previous files restored/);
  assert.deepEqual(readFileSync(join(plugin, 'main.js')), bytes);
  assert.deepEqual(verifyTestVault(vault).source, old);
  const installed = await run({ connect: connection([{ status: 'disabled' }, true]) });
  assert.deepEqual(installed.source, next);
  assert.equal(readFileSync(join(plugin, 'main.js'), 'utf8'), 'new build');
  assert.match(sessionDisableExpression('/test', runtime.version), /p\.activeTasks/);
  assert.match(sessionDisableExpression('/test', runtime.version), /wrong-vault/);
  assert.throws(() => main(['--session=a', '--stop', '--reload']), /Conflicting session options/);
});

test('plugin problems are told apart from Obsidian\'s own console lines', () => {
  assert.equal(fromPlugin('anything', 'plugin:visual-agent-map'), true);
  assert.equal(fromPlugin('Visual Agent Map initialization Error', ''), true);
  assert.equal(fromPlugin('VAM synthesis write', undefined), true);
  assert.equal(fromPlugin('[Violation] handler took 80ms', 'app://obsidian.md/app.js'), false);
  assert.equal(fromPlugin('VAMPIRE', ''), false);
});
test('an explicit owned session can reload after completed work', t => {
  const vault = busyVault(t, { ...one([start(1, 4), end(1, 'done', 3)]), exchanges: [{ startedAt: ago(4), completedAt: ago(3) }] });
  assert.deepEqual(recordBusyReasons(vault, { now: NOW }), []);
  const active = busyVault(t, one([start(1, 3)]));
  assert.match(recordBusyReasons(active, { now: NOW }).join('\n'), /還沒結束/);
});
test('session runtime profile reuses matching bytes, refuses running mismatch and repairs only stopped runtime', t => {
  const { folder, vault } = environment(t);
  prepareTestVault({ vault });
  const path = join(folder, 'runtime.asar');
  const bytes = Buffer.from('runtime bytes');
  writeFileSync(path, bytes);
  const runtime = { version: '1.14.0', path, hash: createHash('sha256').update(bytes).digest('hex') };
  const profile = ensureSessionProfile(vault, runtime);
  assert.equal(ensureSessionProfile(vault, runtime, { running: true }), profile);
  const asar = join(profile, 'obsidian-1.14.0.asar');
  writeFileSync(asar, 'tampered');
  assert.throws(() => ensureSessionProfile(vault, runtime, { running: true }), /archive changed/);
  assert.equal(readFileSync(asar, 'utf8'), 'tampered');
  ensureSessionProfile(vault, runtime);
  assert.deepEqual(readFileSync(asar), bytes);
  // An older profile with the CLI off: a running instance keeps it, a stopped one is switched on.
  const configPath = join(profile, 'obsidian.json');
  writeFileSync(configPath, JSON.stringify({ ...JSON.parse(readFileSync(configPath, 'utf8')), cli: false }));
  ensureSessionProfile(vault, runtime, { running: true });
  assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).cli, false);
  ensureSessionProfile(vault, runtime);
  assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).cli, true);
});

test('session reload CDP guard really executes: only an idle correct instance is unloaded', async () => {
  const id = 'visual-agent-map', empty = () => new Map();
  const setup = () => {
    const plugin = {
      repo: {}, unloaded: false, queue: Promise.resolve(), ready: Promise.resolve(), writing: 0,
      pendingRenames: null, externalReconcileTimer: null, languageSwitchPending: false,
      running: empty(), activeTasks: empty(), chartJobs: empty(), quickExpandPending: empty(),
      expansionBatches: empty(), externalReconcilePaths: empty(),
      bookPipelineRuns: { drives: empty(), gateWaiting: empty(), notesJobs: empty() },
      bookNotesApply: { jobs: empty() },
      coffeeManager: { engines: empty(), deletingIds: empty() }
    };
    const calls = [], plugins = { enabledPlugins: new Set([id]), plugins: { [id]: plugin } };
    plugins.disablePlugin = async key => { calls.push(key); delete plugins.plugins[key]; };
    const context = { app: { vault: { adapter: { basePath: '/test' } }, plugins }, document: { querySelector: () => null },
      require: () => ({ ipcRenderer: { sendSync: () => '1.14.0' } }), setTimeout };
    return { plugin, calls, context };
  };
  const execute = state => vm.runInNewContext(sessionDisableExpression('/test', '1.14.0'), state.context);
  const idle = setup();
  assert.equal((await execute(idle)).status, 'disabled');
  assert.deepEqual(idle.calls, [id]);
  for (const alter of [
    s => s.plugin.activeTasks.set('ai', {}),
    s => s.plugin.bookPipelineRuns.drives.set('book', {}),
    s => s.plugin.writing = 1,
    s => s.plugin.queue = new Promise(() => {}),
    s => delete s.plugin.chartJobs,
    s => s.context.document.querySelector = () => ({}),
    s => s.context.app.vault.adapter.basePath = '/other',
    s => s.context.require = () => ({ ipcRenderer: { sendSync: () => '1.13.0' } })
  ]) {
    const state = setup();
    alter(state);
    assert.notEqual((await execute(state)).status, 'disabled');
    assert.deepEqual(state.calls, []);
  }
});

test('front app is read from both lsappinfo formats', () => {
  assert.deepEqual(parseFrontApp('"pid"=828\n"LSBundlePath"="/Applications/LINE.app"\n'), { pid: 828, path: '/Applications/LINE.app' });
  const macos27 = '[ NULL ]  ASN:0x0-0x15015: (in front) \n    bundleID=[ NULL ] \n    bundle path="/Applications/LINE.app"\n    executable path=[ NULL ] \n    pid = 828 !cgsConnection !signalled type=[ NULL ]\n';
  assert.deepEqual(parseFrontApp(macos27), { pid: 828, path: '/Applications/LINE.app' });
  assert.ok(Number.isNaN(parseFrontApp('').pid));
});

test('test Obsidian runs from a background-only copy with a mock keychain', { skip: process.platform !== 'darwin' && 'macOS bundle tools' }, t => {
  const folder = mkdtempSync(join(tmpdir(), 'vam-test-app-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'Obsidian.app');
  mkdirSync(join(source, 'Contents', 'MacOS'), { recursive: true });
  copyFileSync('/usr/bin/true', join(source, 'Contents', 'MacOS', 'Obsidian'));
  writeFileSync(join(source, 'Contents', 'Info.plist'), '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>md.obsidian</string><key>CFBundleExecutable</key><string>Obsidian</string><key>CFBundleVersion</key><string>1.2.3</string><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>obsidian</string></array></dict></array><key>CFBundleDocumentTypes</key><array/></dict></plist>');
  mkdirSync(join(source, 'Contents', 'Resources'));
  const asar = join(source, 'Contents', 'Resources', 'app.asar');
  const other = '{"name":"obsidian"}', mainText = 'started.push("original main");';
  const header = Buffer.from(JSON.stringify({ files: { 'main.js': { size: mainText.length, offset: '0', integrity: {} }, 'package.json': { size: other.length, offset: String(mainText.length) } } }));
  const padded = Math.ceil(header.length / 4) * 4, head = Buffer.alloc(16 + padded);
  [4, 8 + padded, 4 + padded, header.length].forEach((value, index) => head.writeUInt32LE(value, index * 4));
  header.copy(head, 16);
  writeFileSync(asar, Buffer.concat([head, Buffer.from(mainText + other)]));
  const copies = join(folder, 'copies');
  const app = ensureTestApp(source, copies);
  assert.equal(app, join(copies, 'Obsidian-1.2.3-hidden.app'));
  const readAsar = name => {
    const b = readFileSync(join(app, 'Contents', 'Resources', 'app.asar')), entry = JSON.parse(b.subarray(16, 16 + b.readUInt32LE(12))).files[name];
    const start = 8 + b.readUInt32LE(4) + Number(entry.offset);
    return b.subarray(start, start + entry.size).toString();
  };
  assert.equal(readAsar('package.json'), other, 'the other files of the archive are unchanged');
  // Runs the patched main.js against a fake Electron and returns what happened to a window created afterwards.
  const openWindow = userData => {
    const started = [], calls = [], handlers = {};
    const electron = { app: { getPath: () => userData, setAsDefaultProtocolClient: () => assert.fail('the copy must not take over obsidian:// links'), on: (name, handler) => { handlers[name] = handler; } } };
    new Function('require', 'started', 'setInterval', 'clearInterval', readAsar('main.js'))(name => name === 'electron' ? electron : process.getBuiltinModule(name), started, () => 1, () => {});
    assert.deepEqual(started, ['original main']);
    electron.app.setAsDefaultProtocolClient('obsidian');
    handlers['browser-window-created']?.({}, { isDestroyed: () => false, setOpacity: value => calls.push(value), setIgnoreMouseEvents: value => calls.push(value), once() {} });
    return calls;
  };
  assert.deepEqual(openWindow(`${sessionVaultPrefix}no-such-vault/.vam-app`), [0, true], 'a session vault window is transparent and click-through from creation');
  for (const userData of ['/Users/someone/Library/Application Support/obsidian', '/Users/someone/vaults/vam-e2e-current/.vam-app']) {
    const ran = [];
    const fake = name => name === 'electron' ? { app: { getPath: () => userData } } : name === 'node:child_process' ? { execFileSync: (...call) => ran.push(call) } : process.getBuiltinModule(name);
    const exit = () => { throw new Error('exited'); };
    assert.throws(() => new Function('require', 'started', 'process', readAsar('main.js'))(fake, ran, { exit }), /exited/);
    assert.deepEqual(ran, [['/usr/bin/open', ['-a', '/Applications/Obsidian.app']]], "the owner's profile goes to the installed Obsidian; the copy never starts on it");
  }
  const watched = mkdtempSync(`${sessionVaultPrefix}hide-test-`);
  t.after(() => rmSync(watched, { recursive: true, force: true }));
  writeFileSync(join(watched, 'allow-focus'), '');
  assert.deepEqual(openWindow(watched), [1, false], 'allow-focus shows the windows');
  const read = key => execFileSync('plutil', ['-extract', key, 'raw', join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
  assert.equal(read('CFBundleIdentifier'), testAppBundleId);
  assert.equal(read('LSBackgroundOnly'), 'true');
  for (const key of ['CFBundleURLTypes', 'CFBundleDocumentTypes']) assert.throws(() => execFileSync('plutil', ['-extract', key, 'xml1', '-o', '-', join(app, 'Contents', 'Info.plist')], { stdio: 'pipe' }), `${key} is not declared by the copy`);
  assert.match(readFileSync(join(source, 'Contents', 'Info.plist'), 'utf8'), /<string>md\.obsidian<\/string>/, 'the installed Obsidian is never changed');
  execFileSync('codesign', ['-v', app]);
  assert.equal(ensureTestApp(source, copies), app, 'an existing copy for the same build is reused');
  assert.deepEqual(readdirSync(copies), ['Obsidian-1.2.3-hidden.app'], 'no staging folder is left behind');
  const args = launchArgs(app, '/private/tmp/vam-e2e-x/.vam-app');
  assert.equal(args[args.indexOf('-a') + 1], app);
  assert.ok(args.includes('--use-mock-keychain') && args.includes('--password-store=basic'));
  const ownerArgs = launchArgs('/Applications/Obsidian.app', '/Users/someone/vaults/vam-e2e-current/.vam-app');
  assert.equal(args[args.indexOf('--env') + 1], 'HOME=/private/tmp/vam-e2e-x/.vam-app/home', 'a test instance binds its own CLI socket, not the owner\'s');
  assert.ok(!ownerArgs.includes('--env'), 'the owner keeps the real HOME');
  assert.ok(!ownerArgs.includes('--use-mock-keychain') && !ownerArgs.includes('--password-store=basic'), 'the installed Obsidian keeps the real keychain');
  // Electron's log goes into this test profile only, after --args so it never reaches `open` itself.
  assert.ok(args.indexOf('--enable-logging=file') > args.indexOf('--args'));
  assert.ok(args.includes('--log-file=/private/tmp/vam-e2e-x/.vam-app/electron.log'));
  // stderr (V8 "AndDie" fatals) goes to the test profile; it is an `open` option, so it comes before --args.
  assert.equal(args[args.indexOf('--stderr') + 1], '/private/tmp/vam-e2e-x/.vam-app/stderr.log');
  assert.ok(args.indexOf('--stderr') < args.indexOf('--args'));
});

test('owner install queue: a queued install goes ahead only as the newest ticket, at its own commit, from a clean worktree', async () => {
  const { writeTicket, readTicket, queuedInstallBlocked } = await import('../scripts/owner-install-queue.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'vam-queue-'));
  try {
    const env = { VAM_HEAVY_LOCK_DIR: dir };
    const commit = 'a'.repeat(40);
    const first = writeTicket({ commit, worktree: '/w', env });
    assert.equal(readTicket(env).token, first.token);
    const git = (head, status = '') => (...args) => (args[0] === 'rev-parse' ? `${head}\n` : status);
    assert.equal(queuedInstallBlocked({ token: first.token, commit, ticket: readTicket(env), git: git(commit) }), null);
    assert.match(queuedInstallBlocked({ token: first.token, commit, ticket: readTicket(env), git: git('b'.repeat(40)) }), /no longer at/);
    assert.match(queuedInstallBlocked({ token: first.token, commit, ticket: readTicket(env), git: git(commit, ' M main.ts') }), /uncommitted/);
    const second = writeTicket({ commit, worktree: '/w', env });
    assert.match(queuedInstallBlocked({ token: first.token, commit, ticket: readTicket(env), git: git(commit) }), /newer install/, 'an older queued install gives up');
    assert.equal(queuedInstallBlocked({ token: second.token, commit, ticket: readTicket(env), git: git(commit) }), null);
    assert.match(queuedInstallBlocked({ token: second.token, commit, ticket: null, git: git(commit) }), /newer install/, 'no ticket: nothing to install');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('owner install queue: --queue is only for --update-current and never with --wait-idle; --queued only with --wait-idle', () => {
  const run = (...args) => spawnSync(process.execPath, [join(root, 'scripts/test-harness.mjs'), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, VAM_DEV_TELEMETRY: '0' } });
  for (const args of [['--queue'], ['--update-current', '--queue', '--wait-idle'], ['--update-current', '--queue', '--owner-idle-confirmed'], ['--update-current', `--queued=ab:${'a'.repeat(40)}`]]) {
    const result = run(...args);
    assert.notEqual(result.status, 0, args.join(' '));
    assert.match(result.stderr, /--queue/, args.join(' '));
  }
});

// 2026-12-17: the owner's own Obsidian has no DevTools port, so installs never reloaded it; the official CLI does.
test('the owner\'s open Obsidian is reloaded through the official CLI, and a failed reload fails the install', () => {
  const ok = { isOpen: () => true, cliExists: () => true };
  let seen;
  const cli = stdout => args => { seen = args; return { status: 0, stdout, stderr: '' }; };
  assert.deepEqual(reloadOwnerObsidian('/x/vam-e2e-current', { ...ok, runCli: cli('=> {"enabled":true,"reloaded":true}\n') }), { open: true, enabled: true, reloaded: true });
  assert.equal(seen[0], 'vault=vam-e2e-current', 'vault= is the first argument');
  assert.deepEqual(reloadOwnerObsidian('/x/v', { ...ok, runCli: cli('{"enabled":false}') }), { open: true, enabled: false });
  assert.throws(() => reloadOwnerObsidian('/x/v', { ...ok, runCli: () => ({ status: 1, stdout: '', stderr: 'The CLI is unable to find Obsidian.' }) }), /old plugin is still running.*Restart Obsidian/s);
  assert.throws(() => reloadOwnerObsidian('/x/v', { ...ok, runCli: () => ({ status: null, error: new Error('ETIMEDOUT'), stdout: '' }) }), /ETIMEDOUT/);
  assert.throws(() => reloadOwnerObsidian('/x/v', { ...ok, runCli: cli('{"enabled":true,"reloaded":false}') }), /was not reloaded/);
  assert.throws(() => reloadOwnerObsidian('/x/v', { ...ok, cliExists: () => false, runCli: cli('') }), /not found/);
  let called = false;
  assert.deepEqual(reloadOwnerObsidian('/x/v', { isOpen: () => false, runCli: () => { called = true; return {}; } }), { open: false });
  assert.equal(called, false, 'a vault that is not open is never opened by the CLI');
  assert.throws(() => reloadOwnerObsidian('/x/v', { ...ok, waitIdle: () => { throw new Error('AI work is running'); }, runCli: () => { called = true; return {}; } }), /AI work is running/);
  assert.equal(called, false, 'no reload while AI work is running');
  const config = JSON.stringify({ vaults: { a: { path: '/x/v', open: true }, b: { path: '/x/w' } } });
  assert.equal(vaultOpenInObsidian('/x/v', () => config), true);
  assert.equal(vaultOpenInObsidian('/x/w', () => config), false);
  assert.equal(vaultOpenInObsidian('/x/v', () => { throw new Error('nope'); }), false);
});

test('the owner\'s busy list is read through the CLI, and an unreadable answer counts as busy', () => {
  const answer = (stdout, status = 0) => () => ({ status, stdout, stderr: '' });
  assert.deepEqual(ownerBusyViaCli('/x/v', answer('=> []\n')), []);
  assert.match(ownerBusyViaCli('/x/v', answer('=> ["activeTasks","writing"]'))[0], /activeTasks、writing/);
  // Cannot connect / vault not found / not a list: fail at once with the install-done message, never "busy" (which would wait an hour).
  const unreachable = { status: 1, stdout: '', stderr: 'The CLI is unable to find Obsidian.' };
  assert.throws(() => ownerBusyViaCli('/x/v', () => unreachable), /installed.*not reloaded.*cannot connect.*unable to find Obsidian.*test Obsidian.*Restart Obsidian/s);
  assert.throws(() => ownerBusyViaCli('/x/v', () => ({ status: null, error: new Error('ETIMEDOUT'), stdout: '' })), /ETIMEDOUT/);
  assert.throws(() => ownerBusyViaCli('/x/v', answer('Error: boom', 1)), /cannot connect/);
  assert.throws(() => ownerBusyViaCli('/x/v', answer('=> ok')), /cannot connect/);
});

test('an unreachable CLI fails the owner reload at once instead of waiting for idle', () => {
  const unreachable = () => ({ status: 1, stdout: '', stderr: 'The CLI is unable to find Obsidian.' });
  let slept = 0;
  const waitIdle = () => waitOwnerIdle('/x/v', { probe: v => ownerBusyViaCli(v, unreachable), sleep: () => { slept++; }, timeoutMs: 3600000 });
  assert.throws(() => reloadOwnerObsidian('/x/v', { isOpen: () => true, cliExists: () => true, runCli: unreachable, waitIdle }), /Restart Obsidian/);
  assert.equal(slept, 0, 'no waiting');
  // Vault not open: success-style message path, no CLI call. AI busy: waits (covered by waitOwnerIdle tests).
  assert.deepEqual(reloadOwnerObsidian('/x/v', { isOpen: () => false, runCli: unreachable }), { open: false });
});

test('an owner install refuses a main.js built for another manifest version', () => {
  const files = (banner) => ({ 'manifest.json': JSON.stringify({ version: '0.39.0' }), 'main.js': `/*! ${banner} — AGPL-3.0-only. */\n` });
  const check = (banner) => () => assertBuildMatchesManifest('/x', f => files(banner)[f]);
  assert.doesNotThrow(check('Visual Agent Map release 0.39.0'));
  assert.doesNotThrow(check('UNRELEASED CANDIDATE 0.39.0'));
  assert.throws(check('Visual Agent Map release 0.38.0'), /not built from manifest version 0\.39\.0/);
  assert.throws(check('UNRELEASED CANDIDATE 0.39.01'), /not built/);
  assert.throws(check('Visual Agent Map release 0x39x0'), /not built/);
});

test('the Obsidian the harness opens carries no marks of the Claude session that runs it', () => {
  // With them VAM's Claude calls would pass for that session's own.
  assert.deepEqual(launchEnv({ PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', ANTHROPIC_BASE_URL: 'x', VAM_X: '1' }), { PATH: '/bin', VAM_X: '1' });
});

test('owner install: the maps that could undo are copied beside the vault before the reload', t => {
  const { vault } = environment(t);
  mkdirSync(join(vault, 'Maps/天氣/Notes'), { recursive: true });
  writeFileSync(join(vault, 'Maps/天氣/Map.md'), 'map');
  writeFileSync(join(vault, 'Maps/天氣/Notes/a.md'), 'note');
  const to = backUpUndoMaps(vault, ['Maps/天氣/Map.md'], 'x');
  try {
    assert.equal(readFileSync(join(to, 'Maps/天氣/Notes/a.md'), 'utf8'), 'note');
    assert.equal(backUpUndoMaps(vault, [], 'y'), null);
    assert.throws(() => backUpUndoMaps(vault, ['../Map.md'], 'z'), /Cannot back up/);
  } finally { rmSync(to, { recursive: true, force: true }); }
});

test('owner install: the reload asks once more in the same call, waits again while held, and backs up right before', () => {
  const seen = [];
  const replies = ['=> {"held":true}', '=> {"enabled":true,"reloaded":true}'];
  const options = { isOpen: () => true, cliExists: () => true, guard: ownerHoldsExpression, waitIdle: () => seen.push('wait'), beforeReload: () => seen.push('backup'), runCli: args => { seen.push(args[2].includes('{held:true}') ? 'guarded' : 'bare'); return { status: 0, stdout: replies.shift() }; } };
  assert.equal(reloadOwnerObsidian('/x/v', options).reloaded, true);
  assert.deepEqual(seen, ['wait', 'backup', 'guarded', 'wait', 'backup', 'guarded']);
  assert.throws(() => reloadOwnerObsidian('/x/v', { ...options, runCli: () => ({ status: 0, stdout: '=> {"held":true}' }) }), /not reloaded/);
});

test('owner install: --owner-idle-confirmed covers a waiting plan and an open window, nothing that would be lost', () => {
  const plugin = { activeTasks: new Map(), running: new Set(), writing: 0, expansionBatches: new Map() };
  const held = view => [...vm.runInNewContext(ownerConfirmedExpression, { document: { querySelector: () => ({}) }, app: { plugins: { plugins: { 'visual-agent-map': plugin } }, workspace: { getLeavesOfType: () => [{ view }] } } })];
  assert.deepEqual(held({ mapPath: 'M.md', chat: { pendingPlan: () => ({}) } }), []);
  assert.deepEqual(held({ mapPath: 'M.md', containerEl: { querySelectorAll: () => [{ value: '打到一半' }] } }), ['typing:M.md']);
  assert.deepEqual(held({ mapPath: 'M.md', noteRecord: { justDone: { drafts: new Map([['m', [{}]]]) } } }), ['draft:M.md']);
  assert.deepEqual(held({ mapPath: 'M.md', notes: new Map([['n', { status: 'running' }]]) }), ['unsaved:M.md']);
});
