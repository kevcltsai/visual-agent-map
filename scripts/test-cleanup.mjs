// Removes what the live-test tools themselves made, so test vaults and code copies do not fill the disk (2026-12-22: 407 vaults, 33 GB).
//
//   node scripts/test-cleanup.mjs                    list what would be removed now and why the rest stays; changes nothing
//   node scripts/test-cleanup.mjs --sweep            remove what is over its time (test-harness.mjs --session starts this in the background)
//   node scripts/test-cleanup.mjs --copy=<name> [--ref=origin/main]   make a throwaway code copy (git worktree) that the sweep may remove;
//                                                    its packages share disk space with this checkout's when the lock file asks for the same ones
//   node scripts/test-cleanup.mjs --copy-done=<name> remove that copy now
//
// What may be removed: only a folder that carries a cleanup stamp this tool wrote into it, at the exact path and inode the stamp names. A
// copied or moved folder, a symlink, a vault made before stamps existed, the owner's vault and a vault registered in the owner's own
// Obsidian never qualify. Every check fails closed: what cannot be read or decided stays, with the reason.
// When: a session vault goes at --stop; one that was never stopped, or was stopped with --keep, once nothing in it changed for a day.
// Before a vault goes, all of it except the app profile and the installed plugin files is copied to the evidence folder (notes, records, logs,
// screenshots). Evidence is removed after a week, except that of a run that could call a real AI model: that cannot be made again for free.
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, setPriority, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ancestorsOf, descendantsOf, ownerAlive, startTimeOf } from "./heavy-lock.mjs";
import { recordBusyReasons } from "./owner-idle.mjs";

const HOUR = 60 * 60 * 1000;
export const KEEP_MS = 24 * HOUR;
export const EVIDENCE_KEEP_MS = 7 * 24 * HOUR;
const SWEEP_EVERY_MS = HOUR;
const VAULT_MARKER = ".vam-test-environment.json";
const COPY_MARKER = "vam-test-copy.json";
const EVIDENCE_MARKER = "evidence.json";
const RESULTS = ".vam-test-results.jsonl";
const LAST_USED = ".vam-last-used";
const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const RESERVED = ["current", "smoke"];
const temp = process.platform === "darwin" ? "/private/tmp" : tmpdir();
export const vaultPrefix = join(temp, "vam-e2e-");
export const copyPrefix = join(temp, "vam-copy-");
export const evidenceRoot = (env = process.env) => env.VAM_TEST_EVIDENCE_DIR ? resolve(env.VAM_TEST_EVIDENCE_DIR)
  : process.platform === "darwin" ? join(homedir(), "Library/Application Support/vam-test-evidence") : join(homedir(), ".local/state/vam-test-evidence");

const json = path => JSON.parse(readFileSync(path, "utf8"));
const present = path => { try { lstatSync(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
const isRealFile = path => { try { return lstatSync(path).isFile(); } catch { return false; } };
const writeJson = (path, value) => { const next = `${path}.${process.pid}.tmp`; writeFileSync(next, JSON.stringify(value, null, 2)); renameSync(next, path); };
const inside = (path, folder) => path === folder || path.startsWith(folder + sep);
/** A reason to leave something alone. */
class Keep extends Error {}
const keep = reason => { throw new Keep(reason); };
// Runs one check-and-remove; any error, expected or not, means "it stays".
const attempt = work => { try { return { removed: true, ...work() }; } catch (error) { return { removed: false, reason: error instanceof Keep ? error.message : `判斷不出來（${error.message}），保留` }; } };

// ---------- what the machine is doing (tests replace these) ----------
export const system = {
  now: () => Date.now(),
  processes() {
    // -ww: without it ps may cut a long command line, and with it the path that shows a vault is in use.
    const result = spawnSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    const found = (result.stdout ?? "").split("\n").map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(m => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
    if (result.error || result.status !== 0 || !found.some(p => p.pid === process.pid)) throw new Error("ps 讀不到程序清單");
    return found;
  },
  openFiles() {
    // lsof exits 1 for harmless reasons (a process ended meanwhile), so the proof that it worked is that it lists this process.
    const result = spawnSync("lsof", ["-w", "-n", "-P", "-Fpn"], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, timeout: 120_000 });
    const found = [];
    let pid = 0;
    for (const line of (result.stdout ?? "").split("\n")) {
      if (line[0] === "p") pid = Number(line.slice(1));
      else if (line[0] === "n") found.push({ pid, path: line.slice(1) });
    }
    if (result.error || !found.some(file => file.pid === process.pid)) throw new Error("lsof 讀不到開啟中的檔案");
    return found;
  },
  terminate(pids) { for (const pid of pids) try { process.kill(pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; } },
  pause: ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  ownerObsidianConfig: () => join(homedir(), "Library/Application Support/obsidian/obsidian.json"),
};

// Judged by the executable, the first word of the command: a script or an agent whose arguments merely quote these paths is not the app.
const testApp = /^\/[^ ]*\/vam-test-obsidian\/Obsidian-[^/ ]+-hidden\.app\/Contents\//;
const mainInstances = (vault, procs) => procs.filter(p => testApp.test(p.command) && new RegExp(`^[^ ]*/Contents/MacOS/Obsidian --user-data-dir=${literal(join(vault, ".vam-app"))}(?: |$)`).test(p.command));
const isWatcher = (vault, p) => p.command.includes("keep-background.mjs") && p.command.includes(join(vault, ".vam-app"));

const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Processes that name the folder in their command line (or the session by name), apart from this one, the shells that started it and `ignore`.
function mentions(path, procs, { session = null, ignore = [] } = {}) {
  const skip = new Set([process.pid, ...ancestorsOf(process.pid, procs), ...ignore]);
  const spellings = [path, path.replace(/^\/private(?=\/tmp\/)/, "")].map(literal);
  if (session) spellings.push(`--session=${session}`);
  const pattern = new RegExp(`(?:${spellings.join("|")})(?![A-Za-z0-9-])`);
  return procs.filter(p => !skip.has(p.pid) && pattern.test(p.command));
}
function assertUnused(path, { session, sys }) {
  const procs = sys.processes();
  const users = mentions(path, procs, { session }).filter(p => !isWatcher(path, p));
  if (users.length) keep(`使用中：程序 ${users[0].pid} 還指向它`);
  const open = sys.openFiles().find(file => file.pid !== process.pid && inside(file.path, path));
  if (open) keep(`使用中：程序 ${open.pid} 開著裡面的檔案或以它為工作目錄`);
}

// Walks a folder without following links. Newest change of any file or folder; a nested repository or another disk mounted inside is a reason to stay.
function survey(folder, { skip = [] } = {}) {
  const device = lstatSync(folder).dev;
  const seen = { newest: 0, files: 0, bytes: 0 };
  const visit = path => {
    const info = lstatSync(path);
    if (info.dev !== device) keep(`裡面掛著另一個磁碟：${path}`);
    seen.newest = Math.max(seen.newest, info.mtimeMs);
    if (!info.isDirectory()) { seen.files++; if (info.isFile()) seen.bytes += info.size; return; }
    for (const name of readdirSync(path)) {
      const child = join(path, name);
      if (skip.includes(child)) continue;
      if (name === ".git") keep("裡面有程式碼庫，可能有還沒上傳的內容");
      visit(child);
    }
  };
  visit(folder);
  return seen;
}
const assertOld = (newest, sys, limit = KEEP_MS) => { if (!(sys.now() - newest > limit)) keep(`${Math.round(limit / HOUR)} 小時內還有異動`); };

// The folder must be a real directory directly under the temp folder, with the tool's own name.
function assertOwnPath(path, prefix) {
  const name = path.startsWith(prefix) ? path.slice(prefix.length) : "";
  if (!NAME.test(name) || RESERVED.includes(name) || resolve(path) !== path) keep("路徑不是測試工具會用的位置");
  const info = lstatSync(path);
  if (info.isSymbolicLink() || !info.isDirectory()) keep("不是一般資料夾（可能是捷徑）");
  if (realpathSync(path) !== join(realpathSync(dirname(path)), basename(path))) keep("實際位置和路徑不同");
  return { name, info };
}
const stampFor = (path, extra = {}) => { const info = lstatSync(path); return { version: 1, id: randomBytes(8).toString("hex"), path: realpathSync(path), ino: info.ino, ...extra }; };
function assertStamp(stamp, path, info) {
  if (!stamp) keep("沒有自動清理標記（舊檔，或不是這個工具建立的）");
  if (stamp.version !== 1 || typeof stamp.id !== "string" || stamp.path !== realpathSync(path) || stamp.ino !== info.ino) keep("標記和這個資料夾對不上（可能是複製或搬動過的）");
}

// ---------- session vaults ----------
/** Takes <vault>.lock and returns its release. A lock whose process is gone is taken over; one that does not say whose it is, never. */
export function lockVault(vault) {
  const lock = `${vault}.lock`, owner = join(lock, "owner.json");
  const read = file => { try { return json(file); } catch { return null; } };
  const take = () => { mkdirSync(lock); writeFileSync(owner, JSON.stringify({ pid: process.pid, procStart: startTimeOf(process.pid) })); };
  try { take(); } catch (error) {
    const held = error.code === "EEXIST" ? read(owner) : null;
    if (!Number.isInteger(held?.pid) || ownerAlive(held)) throw error;
    const stale = `${lock}.${randomBytes(4).toString("hex")}.lock`;
    renameSync(lock, stale);
    // Another run may have taken it over in between: then it is theirs, and goes back.
    if (JSON.stringify(read(join(stale, "owner.json"))) !== JSON.stringify(held)) { renameSync(stale, lock); throw error; }
    rmSync(stale, { recursive: true });
    take();
  }
  return () => rmSync(lock, { recursive: true });
}
export function vaultRecord(vault) {
  const path = join(vault, VAULT_MARKER);
  if (!isRealFile(path)) return null;
  const record = json(path);
  return record.kind === "vam-disposable-test-vault" ? record : null;
}
/** Marks a vault this run has just created as removable. Never called for a vault that already existed. */
export function stampVault(vault, { live = false, prefix = vaultPrefix } = {}) {
  assertOwnPath(vault, prefix);
  const record = vaultRecord(vault);
  if (!record) throw new Error(`No test-vault record in ${vault}.`);
  writeJson(join(vault, VAULT_MARKER), { ...record, cleanup: stampFor(vault, { live }) });
}
/** Notes that this run could reach a real model: what it made is then kept for good. Does nothing for a vault without a stamp. */
export function markVaultLive(vault) {
  const record = vaultRecord(vault);
  if (record?.cleanup && !record.cleanup.live) writeJson(join(vault, VAULT_MARKER), { ...record, cleanup: { ...record.cleanup, live: true } });
}
const stamped = vault => { try { return Boolean(vaultRecord(vault)?.cleanup); } catch { return false; } };
/** Called by every CDP connection, so a session that is only looked at still counts as used. Best effort. */
export function touchVault(vault) {
  if (!stamped(vault)) return;
  try { const file = join(vault, LAST_USED); if (existsSync(file)) utimesSync(file, new Date(), new Date()); else writeFileSync(file, ""); } catch { /* the vault's own changes still count */ }
}
/** One line when a scenario starts and one when it ends: a run that was killed has no end, so it never reads as passed. */
export function recordScenario(vault, entry) {
  if (stamped(vault)) appendFileSync(join(vault, RESULTS), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}
function scenarioRuns(vault) {
  const file = join(vault, RESULTS);
  return present(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}
/** "passed": the last run of every scenario passed. "none": no scenario ran. Anything else is "failed". */
export function vaultOutcome(vault) {
  let runs;
  try { runs = scenarioRuns(vault); } catch { return "failed"; }
  if (!runs.length) return "none";
  return [...new Map(runs.map(run => [run.name, run])).values()].every(run => run.exitCode === 0) ? "passed" : "failed";
}

function assertRemovableVault(vault, { prefix, ownerVault, sys }) {
  const { name, info } = assertOwnPath(vault, prefix);
  const record = vaultRecord(vault);
  assertStamp(record?.cleanup, vault, info);
  const real = realpathSync(vault);
  const owned = [resolve(ownerVault)];
  if (present(ownerVault)) owned.push(realpathSync(ownerVault));
  const config = sys.ownerObsidianConfig();
  if (present(config)) for (const entry of Object.values(json(config).vaults ?? {})) { owned.push(resolve(entry.path)); if (present(entry.path)) owned.push(realpathSync(entry.path)); }
  if (owned.some(path => inside(path, real) || inside(real, path))) keep("這是 Kevin 自己 Obsidian 裡的筆記庫");
  return { name, record };
}

// Everything a person may want again; the rest (app profile, Obsidian archive, installed plugin) is rebuilt by the next session.
function worthKeeping(vault) {
  const app = join(vault, ".vam-app"), plugin = join(vault, ".obsidian/plugins/visual-agent-map");
  const rebuilt = ["main.js", "manifest.json", "styles.css"].map(name => join(plugin, name));
  return path => {
    if (rebuilt.includes(path)) return false;
    if (path !== app && inside(path, app)) return dirname(path) === app && path.endsWith(".log") && lstatSync(path).isFile();
    const info = lstatSync(path);
    return info.isDirectory() || info.isFile() || info.isSymbolicLink(); // a socket or pipe has no content to keep
  };
}
function saveEvidence(vault, { name, record, evidence, sys }) {
  mkdirSync(evidence, { recursive: true, mode: 0o700 });
  let runs = [];
  try { runs = scenarioRuns(vault); } catch { /* the unreadable file itself is copied below */ }
  const logDirs = [...new Set(runs.map(run => run.logDir).filter(path => typeof path === "string"))];
  const id = `${name}-${new Date(sys.now()).toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
  const partial = join(evidence, `.partial-${id}`), target = join(evidence, id);
  mkdirSync(partial);
  // Written first, for the folder's final path: a copy that is cut off can then be told apart and cleaned up.
  writeJson(join(partial, EVIDENCE_MARKER), { kind: "vam-test-evidence", savedAt: sys.now(), outcome: vaultOutcome(vault), live: record.cleanup.live !== false, missingLogs: logDirs.filter(path => !existsSync(path)), cleanup: { ...stampFor(partial), path: join(realpathSync(evidence), id) } });
  try {
    // Links are copied as links: what they point to is not the vault's and is neither copied nor touched.
    cpSync(vault, join(partial, "vault"), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, filter: worthKeeping(vault) });
    const wanted = worthKeeping(vault), missing = [];
    const compare = path => {
      if (!wanted(path)) return;
      const copy = join(partial, "vault", path.slice(vault.length)), info = lstatSync(path);
      if (!present(copy) || (info.isFile() && lstatSync(copy).size !== info.size)) return void missing.push(path);
      if (info.isDirectory()) for (const child of readdirSync(path)) compare(join(path, child));
    };
    compare(vault);
    if (missing.length) keep(`截圖和紀錄沒有完整搬出來：${missing[0]}`);
    // Scenario logs and screenshots are written outside the vault, in a folder the temp cleaner may empty.
    for (const [index, folder] of logDirs.entries()) {
      if (!existsSync(folder)) continue;
      const files = readdirSync(folder).filter(file => /^scenario\.log$|\.(?:png|jpe?g)$/i.test(file) && isRealFile(join(folder, file)));
      if (!files.length) continue;
      const copy = join(partial, "scenarios", String(index + 1));
      mkdirSync(copy, { recursive: true });
      for (const file of files) copyFileSync(join(folder, file), join(copy, file));
    }
    renameSync(partial, target);
    return target;
  } catch (error) { rmSync(partial, { recursive: true, force: true }); throw error; }
}

/**
 * Removes one session vault. The caller holds the session lock (<vault>.lock), so no harness run can start on it meanwhile.
 * `finished`: its test has just ended, so the one-day wait does not apply; every other check does.
 */
export function removeVault(vault, { finished = false, dryRun = false, prefix = vaultPrefix, ownerVault, evidence = evidenceRoot(), sys = system }) {
  return attempt(() => {
    const { name, record } = assertRemovableVault(vault, { prefix, ownerVault, sys });
    // Obsidian's helpers outlive its main process for a moment after --stop.
    const app = join(vault, ".vam-app");
    if (finished) for (let wait = 0; wait < 30 && sys.processes().some(p => testApp.test(p.command) && p.command.includes(app)); wait++) sys.pause(500);
    if (!finished) assertOld(survey(vault).newest, sys);
    const { newest } = survey(vault, { skip: [app] }); // the app profile is not saved, so a late write there loses nothing
    assertUnused(vault, { session: name, sys });
    if (dryRun) return {};
    const saved = saveEvidence(vault, { name, record, evidence, sys });
    // Copying takes a while: whatever started or changed meanwhile keeps the vault.
    assertUnused(vault, { session: name, sys });
    if (survey(vault, { skip: [app] }).newest !== newest) keep("搬出紀錄時內容又有異動");
    // The marker goes last: what an interrupted removal leaves behind still has its proof of origin, and is saved and removed like any other vault.
    for (const entry of readdirSync(vault)) if (entry !== VAULT_MARKER) rmSync(join(vault, entry), { recursive: true, force: true });
    unlinkSync(join(vault, VAULT_MARKER));
    rmdirSync(vault);
    return { evidence: saved };
  });
}

/** Closes a test Obsidian that nobody used for a day. It gets SIGTERM only, as with --stop; its vault stays for one more day. */
export function closeForgotten(vault, { dryRun = false, prefix = vaultPrefix, ownerVault, sys = system }) {
  return attempt(() => {
    const { name } = assertRemovableVault(vault, { prefix, ownerVault, sys });
    const app = join(vault, ".vam-app");
    if (existsSync(join(app, "allow-focus"))) keep("測試視窗被設成顯示，可能有人在看");
    assertOld(survey(vault, { skip: [app] }).newest, sys);
    const busy = recordBusyReasons(vault, { now: sys.now(), exchangesOptional: true });
    if (busy.length) keep(`可能還有工作：${busy[0]}`);
    const procs = sys.processes();
    const mains = mainInstances(vault, procs).map(p => p.pid);
    const tree = new Set([...mains, ...mains.flatMap(pid => descendantsOf(pid, procs)), ...procs.filter(p => testApp.test(p.command) && p.command.includes(app)).map(p => p.pid)]);
    const helper = procs.find(p => tree.has(p.pid) && !testApp.test(p.command));
    if (helper) keep(`測試用 Obsidian 還在執行其他程式（程序 ${helper.pid}）`);
    const other = mentions(vault, procs, { session: name, ignore: [...tree] }).find(p => !isWatcher(vault, p));
    if (other) keep(`使用中：程序 ${other.pid} 還指向它`);
    const open = sys.openFiles().find(file => file.pid !== process.pid && !tree.has(file.pid) && inside(file.path, vault));
    if (open) keep(`使用中：程序 ${open.pid} 開著裡面的檔案或以它為工作目錄`);
    if (dryRun) return {};
    sys.terminate(mainInstances(vault, sys.processes()).map(p => p.pid).filter(pid => mains.includes(pid))); // listed again: the checks took a while
    for (let wait = 0; wait < 40 && mainInstances(vault, sys.processes()).length; wait++) sys.pause(250);
    if (mainInstances(vault, sys.processes()).length) keep("測試用 Obsidian 沒有關掉");
    return {};
  });
}

// ---------- code copies ----------
// A hook's GIT_DIR would point every call at another checkout. Without optional locks `git status` leaves the index alone, so checking is not a change.
const gitEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))), GIT_OPTIONAL_LOCKS: "0" });
function git(folder, ...args) {
  const result = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", env: gitEnv(), maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]}：${(result.error?.message ?? result.stderr).trim().split("\n")[0]}`);
  return result.stdout.replace(/\n$/, "");
}
const lines = text => text.split("\n").filter(Boolean);
// The marker lives in git's own folder for the worktree, so it neither shows as a change nor travels with a copied folder.
function copyGitDir(copy) {
  const own = realpathSync(git(copy, "rev-parse", "--absolute-git-dir"));
  if (realpathSync(git(copy, "rev-parse", "--show-toplevel")) !== realpathSync(copy)) keep("不是一份獨立的程式碼副本");
  const common = realpathSync(resolve(copy, git(copy, "rev-parse", "--git-common-dir")));
  if (dirname(own) !== join(common, "worktrees")) keep("不是一份獨立的程式碼副本");
  return { own, common };
}
const copyPath = (name, prefix) => { if (!NAME.test(name ?? "") || RESERVED.includes(name)) throw new Error("A copy needs a name of lowercase letters, digits and hyphens (at most 32)."); return `${prefix}${name}`; };
export function makeCopy(name, { repo = fileURLToPath(new URL("..", import.meta.url)), ref = "origin/main", prefix = copyPrefix } = {}) {
  const copy = copyPath(name, prefix);
  if (present(copy)) throw new Error(`${copy} already exists.`);
  git(repo, "worktree", "add", "-q", "--detach", copy, ref);
  writeJson(join(copyGitDir(copy).own, COPY_MARKER), { kind: "vam-test-copy", cleanup: stampFor(copy) });
  return copy;
}
/** The installed packages are exactly those the lock file names; only optional ones (other platforms' binaries) may be absent. */
function installMatches(modules, lockFile) {
  const installed = json(join(modules, ".package-lock.json")).packages, wanted = json(lockFile).packages;
  const same = Object.entries(installed).every(([name, entry]) => wanted[name] && wanted[name].version === entry.version && wanted[name].integrity === entry.integrity);
  return same && Object.entries(wanted).every(([name, entry]) => !name || installed[name] || entry.optional);
}
/**
 * Gives a new copy the packages of `repo` as copy-on-write clones (APFS): they take no extra space until one side changes a file, and a change on
 * one side never reaches the other. A link would not do: `npm ci` in the copy would empty the shared folder. False when the packages
 * differ or anything goes wrong; the copy then needs its own `npm ci`.
 */
export function cloneModules(copy, repo = fileURLToPath(new URL("..", import.meta.url))) {
  const from = join(repo, "node_modules"), to = join(copy, "node_modules");
  try {
    if (present(to) || !lstatSync(from).isDirectory() || !installMatches(from, join(copy, "package-lock.json"))) return false;
  } catch { return false; }
  const before = readFileSync(join(from, ".package-lock.json"), "utf8");
  try {
    const result = spawnSync("cp", process.platform === "darwin" ? ["-cR", from, to] : ["-R", "--reflink=auto", from, to], { stdio: "ignore" });
    if (result.status !== 0 || readFileSync(join(from, ".package-lock.json"), "utf8") !== before) throw new Error("packages changed or could not be cloned");
    rmSync(join(to, ".cache"), { recursive: true, force: true }); // it holds this checkout's test results, which say nothing about the copy
    return true;
  } catch { rmSync(to, { recursive: true, force: true }); return false; }
}
// Ignored files the build, npm or macOS makes again. Any other ignored file may be someone's only copy.
const REBUILT = /^(?:node_modules\/?|main\.js|test-deps\.json|experiences\/sharing\/viewer-bundle\.generated\.ts|(?:.*\/)?\.DS_Store)$/;
const IN_PROGRESS = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply"];
export function removeCopy(copy, { finished = false, dryRun = false, prefix = copyPrefix, sys = system }) {
  return attempt(() => {
    const { info } = assertOwnPath(copy, prefix);
    const { own, common } = copyGitDir(copy);
    const marker = join(own, COPY_MARKER);
    const record = isRealFile(marker) ? json(marker) : null;
    assertStamp(record?.kind === "vam-test-copy" ? record.cleanup : null, copy, info);
    const modules = join(copy, "node_modules");
    const inspect = () => {
      if (!finished) assertOld(Math.max(survey(copy, { skip: [modules, join(copy, ".git")] }).newest, statSync(join(own, "HEAD")).mtimeMs, statSync(join(own, "index")).mtimeMs), sys);
      else survey(copy, { skip: [modules, join(copy, ".git")] });
      const busy = IN_PROGRESS.find(name => present(join(own, name)));
      if (busy) keep(`合併或改寫紀錄做到一半（${busy}）`);
      // A linked node_modules is not covered by the "node_modules/" ignore rule, so git lists it as new.
      const linked = present(modules) && lstatSync(modules).isSymbolicLink();
      const changed = lines(git(copy, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")).filter(line => !(linked && line === "?? node_modules"));
      if (changed.length) keep(`有未提交的內容：${changed[0].slice(3)}`);
      if (lines(git(copy, "ls-files", "-v")).some(line => !line.startsWith("H "))) keep("有檔案被設成不顯示修改");
      const ignored = lines(git(copy, "status", "--porcelain", "--ignored", "--untracked-files=normal")).filter(line => line.startsWith("!! ")).map(line => line.slice(3)).filter(file => !REBUILT.test(file));
      if (ignored.length) keep(`有不在版本紀錄裡的檔案：${ignored[0]}`);
      const unpushed = git(copy, "rev-list", "--count", "HEAD", "--not", "--remotes");
      if (unpushed !== "0") keep(`有 ${unpushed} 筆還沒上傳的提交`);
      // Commits made here and then left behind (a copy starts on no branch) are only reachable through this copy's own history of HEAD.
      const visited = [...new Set(lines(git(copy, "log", "-g", "--format=%H", "HEAD")))];
      if (visited.length && git(copy, "rev-list", "--count", ...visited, "--not", "--remotes", "--branches") !== "0") keep("有做過但沒有上傳、也不在任何分支上的提交");
      return linked;
    };
    inspect();
    assertUnused(copy, { sys });
    if (dryRun) return {};
    if (inspect()) unlinkSync(modules); // the link only; what it points to stays
    git(dirname(common), "worktree", "remove", copy); // no --force: git refuses by itself when anything is left to lose
    return {};
  });
}

// ---------- evidence ----------
function removeEvidence(folder, { dryRun, sys }) {
  return attempt(() => {
    const info = lstatSync(folder);
    if (!info.isDirectory() || !isRealFile(join(folder, EVIDENCE_MARKER))) keep("不是這個工具存的紀錄");
    const record = json(join(folder, EVIDENCE_MARKER));
    if (record.kind !== "vam-test-evidence") keep("不是這個工具存的紀錄");
    assertStamp(record.cleanup, folder, info);
    if (record.live !== false) keep("用過真的 AI 額度，不自動刪");
    assertOld(record.savedAt, sys, EVIDENCE_KEEP_MS);
    survey(folder);
    if (!dryRun) rmSync(folder, { recursive: true, force: true });
    return {};
  });
}

// A copy that was cut off. Its vault still exists: nothing is removed before the copy is complete.
function removePartial(folder, { dryRun, sys }) {
  return attempt(() => {
    const info = lstatSync(folder), marker = join(folder, EVIDENCE_MARKER);
    if (!info.isDirectory() || !isRealFile(marker) || json(marker).cleanup?.ino !== info.ino) keep("不是這個工具存的紀錄");
    assertOld(info.ctimeMs, sys);
    if (!dryRun) rmSync(folder, { recursive: true, force: true });
    return {};
  });
}

// ---------- sweep ----------
const listed = prefix => { const folder = dirname(prefix), start = basename(prefix); return readdirSync(folder).filter(name => name.startsWith(start) && !name.endsWith(".lock")).sort().map(name => join(folder, name)); };
function withLock(vault, dryRun, work) {
  if (dryRun) return present(`${vault}.lock`) ? { removed: false, reason: "另一個測試操作正在用它" } : work();
  let release;
  try { release = lockVault(vault); } catch (error) { return { removed: false, reason: error.code === "EEXIST" ? "另一個測試操作正在用它" : `不能鎖定（${error.message}）` }; }
  try { return work(); } finally { release(); }
}
/** One pass over everything this tool made. Vaults without a stamp are only counted. */
export function sweep({ dryRun = false, vaults = vaultPrefix, copies = copyPrefix, ownerVault, evidence = evidenceRoot(), sys = system }) {
  const result = { removed: [], closed: [], kept: [], unmarked: 0 };
  const note = (path, outcome) => { if (outcome.removed) result.removed.push(path); else result.kept.push({ path, reason: outcome.reason }); };
  for (const vault of listed(vaults)) {
    if (!stamped(vault)) { result.unmarked++; continue; }
    const options = { dryRun, prefix: vaults, ownerVault, evidence, sys };
    let running;
    try { running = mainInstances(vault, sys.processes()).length > 0; } catch (error) { note(vault, { removed: false, reason: error.message }); continue; }
    const outcome = withLock(vault, dryRun, () => running ? closeForgotten(vault, options) : removeVault(vault, options));
    if (running && outcome.removed) result.closed.push(vault); else note(vault, outcome);
  }
  for (const copy of listed(copies)) note(copy, removeCopy(copy, { dryRun, prefix: copies, sys }));
  if (existsSync(evidence)) for (const name of readdirSync(evidence).filter(entry => entry.startsWith(".partial-"))) note(join(evidence, name), removePartial(join(evidence, name), { dryRun, sys }));
  if (existsSync(evidence)) for (const name of readdirSync(evidence).filter(entry => NAME.test(entry.split("-20")[0]) && entry.includes("-20"))) note(join(evidence, name), removeEvidence(join(evidence, name), { dryRun, sys }));
  return result;
}
export function report({ removed, closed, kept, unmarked }, dryRun = false) {
  return [`${dryRun ? "可以清掉" : "已清掉"} ${removed.length} 個，${dryRun ? "可以關掉" : "已關掉"} ${closed.length} 個沒人用的測試 Obsidian，保留 ${kept.length} 個，另有 ${unmarked} 個沒有標記的舊測試庫（不會自動刪）`,
    ...removed.map(path => `- ${dryRun ? "可清" : "已清"} ${path}`), ...closed.map(path => `- ${dryRun ? "可關" : "已關"} ${path}`), ...kept.map(({ path, reason }) => `- 保留 ${path}：${reason}`)].join("\n");
}

/** Starts a sweep that does not hold up the test: detached, lowest priority, at most once an hour. Returns the last sweep's first line. */
export function sweepInBackground({ evidence = evidenceRoot(), now = Date.now(), start = log => spawn(process.execPath, [fileURLToPath(import.meta.url), "--sweep"], { detached: true, stdio: ["ignore", log, log] }).unref() } = {}) {
  try {
    mkdirSync(evidence, { recursive: true, mode: 0o700 });
    const file = join(evidence, "last-sweep.txt");
    const last = existsSync(file) ? { at: statSync(file).mtimeMs, line: readFileSync(file, "utf8").split("\n")[0] } : null;
    if (!last || now - last.at > SWEEP_EVERY_MS) start(openSync(file, "w", 0o600));
    return last?.line ? `上次自動清理：${last.line}（明細：${file}）` : null;
  } catch (error) { return `自動清理沒有啟動：${error.message}`; } // cleaning up must never stop a test
}

async function cli(args) {
  const value = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const known = args.every(arg => arg === "--sweep" || /^--(?:copy|copy-done|ref)=/.test(arg));
  if (!known || args.filter(arg => !arg.startsWith("--ref=")).length > 1 || (value("ref") !== undefined && value("copy") === undefined)) throw new Error("Usage: node scripts/test-cleanup.mjs [--sweep | --copy=<name> [--ref=<ref>] | --copy-done=<name>]");
  if (value("copy") !== undefined) {
    const copy = makeCopy(value("copy"), { ref: value("ref") });
    return process.stdout.write(`${copy}\n${cloneModules(copy) ? "Packages are in place (shared disk space, separate files)." : "Run npm ci in it first: its packages differ from this checkout's, or could not be cloned."}\n`);
  }
  if (value("copy-done") !== undefined) {
    const outcome = removeCopy(copyPath(value("copy-done"), copyPrefix), { finished: true });
    process.stdout.write(outcome.removed ? "已清掉這份程式碼副本。\n" : `保留：${outcome.reason}\n`);
    if (!outcome.removed) process.exitCode = 1;
    return;
  }
  const dryRun = !args.length;
  if (!dryRun) setPriority(19);
  const { canonicalVault } = await import("./test-harness.mjs"); // imported here: the harness imports this file
  process.stdout.write(`${report(sweep({ dryRun, ownerVault: canonicalVault }), dryRun)}\n`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(process.argv.slice(2)).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
