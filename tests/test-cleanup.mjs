import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { finishSession, main } from "../scripts/test-harness.mjs";
import { KEEP_MS, cloneModules, closeForgotten, lockVault, makeCopy, markVaultLive, recordScenario, removeCopy, removeVault, report, stampVault, sweep, sweepInBackground, system, touchVault, vaultOutcome } from "../scripts/test-cleanup.mjs";

const DAY = KEEP_MS;
const APP = "/Users/x/Library/Caches/vam-test-obsidian/Obsidian-1.0-hidden.app/Contents";
const MARKER = ".vam-test-environment.json";
// Sets every file, folder and link (not what it points to) back, as if nothing happened for that long.
function age(path, days = 2) {
  const then = new Date(Date.now() - days * DAY);
  if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) age(join(path, name), days);
  lutimesSync(path, then, then);
}
function box(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "vam-cleanup-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "tmp"));
  const state = { procs: [], open: [], killed: [] };
  const me = { pid: process.pid, ppid: 1, command: "node" };
  const sys = {
    now: () => Date.now(), pause() {}, ownerObsidianConfig: () => join(dir, "obsidian.json"),
    processes: () => [me, ...state.procs], openFiles: () => state.open,
    terminate: pids => { state.killed.push(...pids); state.procs = state.procs.filter(p => !pids.includes(p.pid)); },
  };
  const ownerVault = join(dir, "vaults", "vam-e2e-current");
  mkdirSync(ownerVault, { recursive: true });
  writeFileSync(join(ownerVault, "mine.md"), "mine");
  return { dir, state, sys, ownerVault, prefix: join(dir, "tmp", "vam-e2e-"), copies: join(dir, "tmp", "vam-copy-"), evidence: join(dir, "evidence") };
}
function vault(b, name = "a", { stamp = true, old = true, live = false } = {}) {
  const path = `${b.prefix}${name}`;
  for (const folder of [".vam-app/Cache", ".obsidian/plugins/visual-agent-map", "Agent Workspace/Topics"]) mkdirSync(join(path, folder), { recursive: true });
  writeFileSync(join(path, ".vam-app/obsidian-1.0.0.asar"), "big");
  writeFileSync(join(path, ".vam-app/electron.log"), "log");
  writeFileSync(join(path, ".obsidian/plugins/visual-agent-map/main.js"), "code");
  writeFileSync(join(path, ".obsidian/plugins/visual-agent-map/data.json"), "{}");
  writeFileSync(join(path, "Agent Workspace/Topics/Map.md"), "map");
  writeFileSync(join(path, MARKER), JSON.stringify({ kind: "vam-disposable-test-vault", owner: "/x" }));
  if (stamp) stampVault(path, { prefix: b.prefix, live });
  if (old) age(path);
  return path;
}
const remove = (b, path, options = {}) => removeVault(path, { prefix: b.prefix, ownerVault: b.ownerVault, evidence: b.evidence, sys: b.sys, ...options });
const stays = (b, path, reason, options) => {
  const result = remove(b, path, options);
  assert.equal(result.removed, false);
  assert.match(result.reason, reason);
  assert.ok(existsSync(join(path, "Agent Workspace/Topics/Map.md")), "nothing in it was touched");
};
const saved = b => readdirSync(b.evidence).map(name => join(b.evidence, name));

test("an old stamped vault goes; its notes, records and logs are saved first, the rebuildable parts are not", t => {
  const b = box(t), path = vault(b);
  const result = remove(b, path);
  assert.equal(result.removed, true, result.reason);
  assert.equal(existsSync(path), false);
  const [folder] = saved(b);
  assert.equal(result.evidence, folder);
  assert.equal(readFileSync(join(folder, "vault/Agent Workspace/Topics/Map.md"), "utf8"), "map");
  for (const kept of [".vam-app/electron.log", ".obsidian/plugins/visual-agent-map/data.json", MARKER]) assert.ok(existsSync(join(folder, "vault", kept)), kept);
  for (const gone of [".vam-app/obsidian-1.0.0.asar", ".vam-app/Cache", ".obsidian/plugins/visual-agent-map/main.js"]) assert.equal(existsSync(join(folder, "vault", gone)), false, gone);
});

test("links that lead outside are removed as links: their targets are neither copied nor touched", t => {
  const b = box(t), path = vault(b), outside = join(b.dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "precious.md"), "precious");
  symlinkSync(outside, join(path, "Agent Workspace/linked-folder"));
  symlinkSync(join(outside, "precious.md"), join(path, "linked.md"));
  symlinkSync(join(b.dir, "nowhere"), join(path, "broken"));
  age(path);
  assert.equal(remove(b, path).removed, true);
  assert.equal(readFileSync(join(outside, "precious.md"), "utf8"), "precious");
  assert.ok(lstatSync(join(saved(b)[0], "vault/Agent Workspace/linked-folder")).isSymbolicLink());
});

test("a vault path that is itself a link, a copy, or a moved folder stays", t => {
  const b = box(t), path = vault(b);
  symlinkSync(path, `${b.prefix}link`);
  stays(b, `${b.prefix}link`, /捷徑/);
  cpSync(path, `${b.prefix}copy`, { recursive: true, preserveTimestamps: true });
  stays(b, `${b.prefix}copy`, /對不上/);
  renameSync(path, `${b.prefix}moved`);
  stays(b, `${b.prefix}moved`, /對不上/);
  // The same path again, but another folder: the stamp was copied back in.
  renameSync(`${b.prefix}copy`, path);
  stays(b, path, /對不上/);
});

test("a vault without a stamp, a reserved name, a path elsewhere and an unreadable marker stay", t => {
  const b = box(t);
  stays(b, vault(b, "old", { stamp: false }), /沒有自動清理標記/);
  stays(b, vault(b, "current", { stamp: false }), /路徑不是/);
  assert.throws(() => vault(b, "smoke"), /路徑不是/);
  const elsewhere = { ...b, prefix: join(b.dir, "vaults", "vam-e2e-") };
  stays(b, vault(elsewhere, "x"), /路徑不是/); // stamped, but not where session vaults are made
  const broken = vault(b, "broken");
  writeFileSync(join(broken, MARKER), "{");
  age(broken);
  stays(b, broken, /判斷不出來/);
  stays(b, `${vault(b, "dotted")}/../vam-e2e-dotted`, /路徑不是/);
});

test("the owner's vault and any vault registered in the owner's Obsidian stay, also through a link", t => {
  const b = box(t), path = vault(b);
  stays(b, path, /Kevin/, { ownerVault: path });
  symlinkSync(path, join(b.dir, "alias"));
  stays(b, path, /Kevin/, { ownerVault: join(b.dir, "alias") });
  stays(b, path, /Kevin/, { ownerVault: join(path, "Agent Workspace") });
  writeFileSync(join(b.dir, "obsidian.json"), JSON.stringify({ vaults: { 1: { path: join(b.dir, "alias") } } }));
  stays(b, path, /Kevin/);
  writeFileSync(join(b.dir, "obsidian.json"), "not json");
  stays(b, path, /判斷不出來/);
});

test("--stop waits for the app's last helpers to leave", t => {
  const b = box(t), path = vault(b, "a", { old: false });
  b.state.procs = [{ pid: 900002, ppid: 1, command: `${APP}/Frameworks/Obsidian Helper.app/Contents/MacOS/Obsidian Helper --user-data-dir=${path}/.vam-app` }];
  let waits = 0;
  stays(b, path, /使用中/, { finished: true });
  const result = remove(b, path, { finished: true, sys: { ...b.sys, pause() { if (++waits === 3) b.state.procs = []; } } });
  assert.equal(result.removed, true, result.reason);
  assert.equal(waits, 3);
});

test("a pipe, which has no content to keep, does not hold a vault back", t => {
  const b = box(t), path = vault(b);
  execFileSync("mkfifo", [join(path, "pipe")]);
  age(path);
  const result = remove(b, path);
  assert.equal(result.removed, true, result.reason);
});

test("in use stays: a process naming it, an open file, or no answer from ps or lsof", t => {
  const b = box(t), path = vault(b);
  for (const command of [`Obsidian Helper --user-data-dir=${path}/.vam-app`, `node scripts/run-scenario.mjs x.json --vault=${path}`, "node scripts/book-fixture.mjs --session=a"]) {
    b.state.procs = [{ pid: 999999, ppid: 1, command }];
    stays(b, path, /使用中/);
  }
  b.state.procs = [{ pid: 999999, ppid: 1, command: `node x --vault=${path}-other --session=a-other` }]; // a longer name is another vault
  b.state.open = [{ pid: 999998, path: join(path, "Agent Workspace") }];
  stays(b, path, /使用中/);
  b.state.open = [{ pid: 999998, path: `${path}-other/x` }];
  stays(b, path, /判斷不出來/, { sys: { ...b.sys, processes() { throw new Error("no ps"); } } });
  stays(b, path, /判斷不出來/, { sys: { ...b.sys, openFiles() { throw new Error("no lsof"); } } });
  assert.equal(remove(b, path).removed, true);
});

test("a change within a day stays, whether in a file or only in a folder; a repository inside stays", t => {
  const b = box(t), path = vault(b), now = new Date();
  utimesSync(join(path, "Agent Workspace/Topics/Map.md"), now, now);
  stays(b, path, /還有異動/);
  age(path);
  utimesSync(join(path, "Agent Workspace"), now, now);
  stays(b, path, /還有異動/);
  age(path);
  mkdirSync(join(path, "work/.git"), { recursive: true });
  age(path);
  stays(b, path, /程式碼庫/);
  stays(b, path, /程式碼庫/, { finished: true });
});

test("nothing is deleted when saving fails, or when something changes while saving", t => {
  const b = box(t), path = vault(b);
  writeFileSync(join(b.dir, "blocked"), "a file where the folder should be");
  stays(b, path, /判斷不出來/, { evidence: join(b.dir, "blocked") });
  let calls = 0;
  stays(b, path, /又有異動/, { sys: { ...b.sys, openFiles() { if (++calls === 2) writeFileSync(join(path, "late.md"), "late"); return []; } } });
  age(path);
  calls = 0;
  stays(b, path, /使用中/, { sys: { ...b.sys, openFiles: () => (++calls === 2 ? [{ pid: 999998, path: join(path, "x") }] : []) } });
  assert.equal(readdirSync(b.evidence).some(name => name.startsWith(".partial-")), false);
});

test("a removal cut off half-way keeps its proof of origin; what is there later is saved again before it goes", t => {
  const b = box(t), path = vault(b);
  rmSync(join(path, ".vam-app"), { recursive: true });
  writeFileSync(join(path, "new.md"), "written after the interruption");
  assert.match(remove(b, path).reason, /還有異動/);
  const result = remove(b, path, { finished: true });
  assert.equal(result.removed, true, result.reason);
  assert.equal(readFileSync(join(result.evidence, "vault/new.md"), "utf8"), "written after the interruption");
});

test("a copy of the evidence that was cut off is cleaned up after a day, a folder that only looks like one is not", t => {
  const b = box(t), path = vault(b);
  const kept = remove(b, path).evidence, partial = join(b.evidence, ".partial-x");
  renameSync(kept, partial);
  mkdirSync(join(b.evidence, ".partial-mine"));
  const at = days => sweep({ vaults: b.prefix, copies: b.copies, ownerVault: b.ownerVault, evidence: b.evidence, sys: { ...b.sys, now: () => Date.now() + days * DAY } }).removed;
  assert.deepEqual(at(0), []);
  assert.deepEqual(at(2), [partial]);
  assert.ok(existsSync(join(b.evidence, ".partial-mine")));
});

test("a lock left by a killed run is taken over; a live one, and one that does not say whose it is, are not", t => {
  const b = box(t), path = vault(b), lock = `${path}.lock`;
  const release = lockVault(path);
  assert.throws(() => lockVault(path), /EEXIST/);
  release();
  mkdirSync(lock);
  assert.throws(() => lockVault(path), /EEXIST/);
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: 2 ** 22 + 1, procStart: "x" }));
  lockVault(path)();
  assert.deepEqual(readdirSync(join(b.dir, "tmp")), ["vam-e2e-a"]);
});

test("the outcome of a session: only when the last run of every scenario passed; a killed or unreadable run is not a pass", t => {
  const b = box(t), path = vault(b);
  assert.equal(vaultOutcome(path), "none");
  recordScenario(path, { name: "one", started: true });
  assert.equal(vaultOutcome(path), "failed");
  recordScenario(path, { name: "one", exitCode: 1 });
  recordScenario(path, { name: "one", exitCode: 0 });
  assert.equal(vaultOutcome(path), "passed");
  recordScenario(path, { name: "two", exitCode: 2 });
  assert.equal(vaultOutcome(path), "failed");
  writeFileSync(join(path, ".vam-test-results.jsonl"), "{");
  assert.equal(vaultOutcome(path), "failed");
  const plain = vault(b, "plain", { stamp: false });
  recordScenario(plain, { name: "one", exitCode: 0 });
  touchVault(plain);
  assert.equal(existsSync(join(plain, ".vam-test-results.jsonl")) || existsSync(join(plain, ".vam-last-used")), false, "a vault without a stamp gets no extra files");
});

test("--stop removes the session's vault, passed or failed, with its screenshots and result saved; --keep and an old vault stay", t => {
  const b = box(t), logs = join(b.dir, "logs");
  mkdirSync(logs);
  writeFileSync(join(logs, "shot.png"), "png");
  writeFileSync(join(logs, "private.txt"), "not a log or a picture");
  const finish = (path, args = []) => finishSession(path, args, { owner: b.ownerVault, remove: (target, options) => removeVault(target, { ...options, prefix: b.prefix, evidence: b.evidence, sys: b.sys }) });
  for (const [name, exitCode, outcome] of [["passed", 0, "passed"], ["failed", 1, "failed"]]) {
    const path = vault(b, name, { old: false });
    recordScenario(path, { name: "one", logDir: logs, exitCode });
    assert.equal(finish(path, ["--keep"]).removed, false);
    const result = finish(path);
    assert.equal(result.removed, true, result.reason);
    assert.equal(existsSync(path), false);
    assert.deepEqual(readdirSync(join(result.evidence, "scenarios/1")), ["shot.png"]);
    assert.equal(JSON.parse(readFileSync(join(result.evidence, "evidence.json"), "utf8")).outcome, outcome);
  }
  const legacy = vault(b, "legacy", { old: false, stamp: false });
  assert.match(finish(legacy).reason, /沒有自動清理標記/);
  assert.ok(existsSync(legacy));
  assert.throws(() => main(["--session=a", "--keep"]), /only to --stop/);
});

test("a test Obsidian unused for a day is closed and its vault kept; one in use, busy or being watched is not", t => {
  const b = box(t), path = vault(b), app = join(path, ".vam-app");
  const instance = [{ pid: 900001, ppid: 1, command: `${APP}/MacOS/Obsidian --user-data-dir=${app} --enable-logging` }, { pid: 900002, ppid: 900001, command: `${APP}/Frameworks/Obsidian Helper.app/Contents/MacOS/Obsidian Helper --type=gpu --user-data-dir=${app}` }, { pid: 900007, ppid: 1, command: `${APP}/Frameworks/Electron Framework.framework/Helpers/chrome_crashpad_handler --database=${app}/Crashpad` }, { pid: 900003, ppid: 1, command: `node keep-background.mjs ${app} x` }];
  const close = () => { b.state.killed = []; return closeForgotten(path, { prefix: b.prefix, ownerVault: b.ownerVault, sys: b.sys }); };
  const refused = reason => { const result = close(); assert.equal(result.removed, false); assert.match(result.reason, reason); assert.deepEqual(b.state.killed, []); };
  b.state.procs = [...instance, { pid: 900004, ppid: 900001, command: "claude -p" }];
  refused(/其他程式/);
  b.state.procs = [...instance, { pid: 900005, ppid: 1, command: `node watch.mjs --vault=${path}` }];
  refused(/使用中/);
  // Something that only quotes the app's command line is a user of the vault, never the app itself.
  b.state.procs = [...instance, { pid: 900008, ppid: 1, command: `node agent.mjs ${instance[0].command}` }];
  refused(/使用中/);
  const exchanges = join(path, ".obsidian/plugins/visual-agent-map/ai-exchanges.json");
  b.state.procs = [...instance];
  writeFileSync(exchanges, "{");
  age(path);
  refused(/可能還有工作/);
  rmSync(exchanges);
  age(path);
  b.state.open = [{ pid: 900006, path }];
  refused(/使用中/);
  b.state.open = [{ pid: 900001, path: join(app, "Cache/x") }];
  touchVault(path);
  refused(/還有異動/);
  age(path);
  writeFileSync(join(app, "allow-focus"), "");
  refused(/有人在看/);
  rmSync(join(app, "allow-focus")); // the app profile changes by itself all the time, so it does not count as use
  const result = close();
  assert.equal(result.removed, true, result.reason);
  assert.deepEqual(b.state.killed, [900001]);
  assert.ok(existsSync(join(path, "Agent Workspace/Topics/Map.md")));
});

const gitIn = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))) }).trim();
function repo(b) {
  const remote = join(b.dir, "remote.git"), main = join(b.dir, "main");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  writeFileSync(join(main, ".gitignore"), "node_modules/\nmain.js\nsecret.txt\n");
  writeFileSync(join(main, "a.txt"), "a");
  gitIn(main, "add", ".");
  gitIn(main, "commit", "-qm", "one");
  gitIn(main, "remote", "add", "origin", remote);
  gitIn(main, "push", "-q", "origin", "main");
  return main;
}

test("a finished code copy goes; uncommitted, hidden, ignored, unpushed or half-merged work stays", t => {
  const b = box(t), main = repo(b);
  const drop = (copy, options = {}) => removeCopy(copy, { finished: true, prefix: b.copies, sys: b.sys, ...options });
  const refused = (copy, reason, options) => { const result = drop(copy, options); assert.equal(result.removed, false); assert.match(result.reason, reason); assert.ok(existsSync(join(copy, "a.txt"))); };
  const copy = makeCopy("one", { repo: main, prefix: b.copies });
  assert.equal(gitIn(copy, "status", "--porcelain"), "", "the marker is not a change");
  refused(copy, /還有異動/, { finished: false });
  writeFileSync(join(copy, "new.txt"), "new");
  refused(copy, /未提交.*new\.txt/);
  rmSync(join(copy, "new.txt"));
  gitIn(copy, "update-index", "--assume-unchanged", "a.txt");
  writeFileSync(join(copy, "a.txt"), "hidden edit");
  refused(copy, /不顯示修改/);
  gitIn(copy, "update-index", "--no-assume-unchanged", "a.txt");
  gitIn(copy, "checkout", "-q", "a.txt");
  writeFileSync(join(copy, "secret.txt"), "only here");
  refused(copy, /不在版本紀錄裡.*secret\.txt/);
  rmSync(join(copy, "secret.txt"));
  gitIn(copy, "commit", "-q", "--allow-empty", "-m", "two");
  refused(copy, /1 筆還沒上傳/);
  gitIn(copy, "push", "-q", "origin", "HEAD:refs/heads/two");
  gitIn(copy, "fetch", "-q", "origin");
  gitIn(copy, "commit", "-q", "--allow-empty", "-m", "left behind");
  gitIn(copy, "checkout", "-q", "origin/main");
  refused(copy, /不在任何分支上/);
  gitIn(copy, "branch", "rescued", "HEAD@{1}");
  const gitDir = gitIn(copy, "rev-parse", "--absolute-git-dir");
  writeFileSync(join(gitDir, "MERGE_HEAD"), "x");
  refused(copy, /做到一半/);
  rmSync(join(gitDir, "MERGE_HEAD"));
  b.state.open = [{ pid: 900001, path: copy }];
  refused(copy, /使用中/);
  b.state.open = [];
  // Files the tools make again do not hold it back, and a linked node_modules keeps what it points to.
  writeFileSync(join(copy, "main.js"), "built");
  mkdirSync(join(main, "node_modules"));
  writeFileSync(join(main, "node_modules/package"), "shared");
  symlinkSync(join(main, "node_modules"), join(copy, "node_modules"));
  assert.equal(drop(copy, { dryRun: true }).removed, true);
  assert.ok(existsSync(copy));
  const result = drop(copy);
  assert.equal(result.removed, true, result.reason);
  assert.equal(existsSync(copy), false);
  assert.equal(readFileSync(join(main, "node_modules/package"), "utf8"), "shared");
  assert.doesNotMatch(gitIn(main, "worktree", "list"), /vam-copy-one/);
});

test("a copy gets separate packages only when its lock file asks for the same ones; test results are not passed on", t => {
  const b = box(t), from = join(b.dir, "from"), copy = join(b.dir, "copy");
  const lock = (folder, packages, name = "package-lock.json") => writeFileSync(join(folder, name), JSON.stringify({ packages }));
  mkdirSync(join(from, "node_modules/x"), { recursive: true });
  mkdirSync(join(from, "node_modules/.cache"));
  mkdirSync(copy);
  writeFileSync(join(from, "node_modules/x/index.js"), "one");
  writeFileSync(join(from, "node_modules/.cache/passed"), "yes");
  const x = { version: "1.0.0", integrity: "sha-x" };
  lock(copy, { "": {}, "node_modules/x": x });
  assert.equal(cloneModules(copy, from), false, "an unfinished install has no record of its packages");
  lock(join(from, "node_modules"), { "node_modules/x": x }, ".package-lock.json");
  for (const other of [{ "node_modules/x": { ...x, version: "1.0.1" } }, { "node_modules/x": { ...x, integrity: "sha-y" } }, { "node_modules/x": x, "node_modules/y": x }, {}]) {
    lock(copy, { "": {}, ...other });
    assert.equal(cloneModules(copy, from), false);
    assert.equal(existsSync(join(copy, "node_modules")), false);
  }
  lock(copy, { "": {}, "node_modules/x": x, "node_modules/other-platform": { ...x, optional: true } });
  assert.equal(cloneModules(copy, from), true);
  assert.equal(existsSync(join(copy, "node_modules/.cache")), false);
  writeFileSync(join(copy, "node_modules/x/index.js"), "two");
  assert.equal(readFileSync(join(from, "node_modules/x/index.js"), "utf8"), "one");
  assert.equal(cloneModules(copy, from), false, "packages already there are left alone");
});

test("a checkout this tool did not make, a separate clone and a copied copy stay; looking never makes a copy newer", t => {
  const b = box(t), main = repo(b), drop = copy => removeCopy(copy, { prefix: b.copies, sys: b.sys });
  gitIn(main, "worktree", "add", "-q", "--detach", `${b.copies}by-hand`, "origin/main");
  execFileSync("git", ["clone", "-q", join(b.dir, "remote.git"), "-b", "main", `${b.copies}clone`]);
  const copy = makeCopy("mine", { repo: main, prefix: b.copies });
  cpSync(copy, `${b.copies}copied`, { recursive: true });
  for (const [name, reason] of [["by-hand", /沒有自動清理標記/], ["clone", /不是一份獨立/], ["copied", /對不上/]]) {
    age(`${b.copies}${name}`);
    const result = drop(`${b.copies}${name}`);
    assert.equal(result.removed, false);
    assert.match(result.reason, reason);
  }
  age(copy);
  age(gitIn(copy, "rev-parse", "--absolute-git-dir"));
  const index = join(gitIn(copy, "rev-parse", "--absolute-git-dir"), "index"), before = statSync(index).mtimeMs;
  assert.equal(removeCopy(copy, { prefix: b.copies, sys: b.sys, dryRun: true }).removed, true);
  assert.equal(statSync(index).mtimeMs, before);
  assert.equal(drop(copy).removed, true);
});

test("the sweep removes what is due, explains the rest, and a dry run changes nothing", t => {
  const b = box(t), old = vault(b, "old"), fresh = vault(b, "fresh", { old: false }), locked = vault(b, "locked"), legacy = vault(b, "legacy", { stamp: false });
  mkdirSync(`${locked}.lock`);
  const run = options => sweep({ vaults: b.prefix, copies: b.copies, ownerVault: b.ownerVault, evidence: b.evidence, sys: b.sys, ...options });
  assert.deepEqual(run({ dryRun: true }).removed, [old]);
  assert.ok(existsSync(old));
  const result = run();
  assert.deepEqual(result.removed, [old]);
  assert.equal(result.unmarked, 1);
  assert.match(result.kept.find(k => k.path === fresh).reason, /還有異動/);
  assert.match(result.kept.find(k => k.path === locked).reason, /另一個測試操作/);
  assert.ok(existsSync(legacy) && existsSync(`${locked}.lock`) && !existsSync(`${old}.lock`));
  assert.match(report(result), /^已清掉 1 個.*1 個沒有標記的舊測試庫/);
  assert.equal(readFileSync(join(b.ownerVault, "mine.md"), "utf8"), "mine");
});

test("evidence goes after a week; that of a run with a real model, and folders this tool did not make, stay", t => {
  const b = box(t), live = vault(b, "live"), plain = vault(b, "plain");
  markVaultLive(live);
  age(live);
  const kept = remove(b, live).evidence, dropped = remove(b, plain).evidence;
  mkdirSync(join(b.evidence, "mine-2026"));
  const at = days => sweep({ vaults: b.prefix, copies: b.copies, ownerVault: b.ownerVault, evidence: b.evidence, sys: { ...b.sys, now: () => Date.now() + days * DAY } });
  at(6);
  assert.ok(existsSync(dropped));
  assert.deepEqual(at(8).removed, [dropped]);
  assert.ok(existsSync(kept) && existsSync(join(b.evidence, "mine-2026")));
});

test("the background sweep starts at most once an hour, passes on the last summary and never throws", t => {
  const b = box(t);
  let started = 0;
  const go = now => sweepInBackground({ evidence: b.evidence, now, start: () => { started++; } });
  assert.equal(go(Date.now()), null);
  assert.equal(go(Date.now()), null);
  assert.equal(started, 1);
  writeFileSync(join(b.evidence, "last-sweep.txt"), "已清掉 3 個\n- x\n");
  assert.match(go(Date.now() + 2 * 60 * 60 * 1000), /已清掉 3 個/);
  assert.equal(started, 2);
  writeFileSync(join(b.dir, "file"), "");
  assert.match(sweepInBackground({ evidence: join(b.dir, "file/x") }), /沒有啟動/);
});

test("with the real ps and lsof: a process working inside the vault keeps it, and it goes once that process ends", { skip: process.platform === "win32" }, async t => {
  const b = box(t), path = vault(b), sys = { ...system, ownerObsidianConfig: b.sys.ownerObsidianConfig };
  try { system.openFiles(); } catch { return t.skip("no lsof here"); }
  const child = spawn(process.execPath, ["-e", "process.stdout.write('up');setInterval(() => {}, 1000)"], { cwd: join(path, "Agent Workspace"), stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => child.kill());
  await new Promise(done => child.stdout.once("data", done));
  stays(b, path, /使用中/, { sys });
  child.kill();
  await new Promise(done => child.once("exit", done));
  const result = remove(b, path, { sys });
  assert.equal(result.removed, true, result.reason);
});
