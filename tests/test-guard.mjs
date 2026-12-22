import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { guardRun, watchRun } from "../scripts/test-guard.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async pid => { for (let i = 0; i < 100 && alive(pid); i++) await delay(50); return !alive(pid); };
// A made-up machine: `at(step)` gives the processes of each look; what is killed is noted and disappears.
function machine(at, options = {}) {
  let step = 0;
  const killed = [], dead = new Set();
  const list = () => at(step).filter(p => !dead.has(p.pid));
  const watch = watchRun(10, { limitMs: 100, pollMs: 10, list, now: () => step * 10, sleep: async () => { step++; }, kill: (pid, signal) => { killed.push([pid, signal]); if (!options.stubborn || signal === "SIGKILL") dead.add(pid); }, ...options });
  return watch.then(reason => ({ reason, killed, step }));
}
const shell = { pid: 5, ppid: 2, pgid: 5, command: "bash" };
const run = { pid: 10, ppid: 5, pgid: 5, command: "node test-unit.mjs" };
const child = { pid: 11, ppid: 10, pgid: 5, command: "node --test x" };
const apart = { pid: 12, ppid: 10, pgid: 12, command: "started detached on purpose" };
const other = { pid: 20, ppid: 5, pgid: 5, command: "someone else's in the same shell" };
const base = [shell, run, child, apart, other];

test("a run over its limit is stopped with its children; the shell, a neighbour and a detached process are not", async () => {
  const { reason, killed, step } = await machine(() => base);
  assert.equal(reason, "limit");
  assert.ok(step >= 10);
  assert.deepEqual(killed, [[10, "SIGTERM"], [11, "SIGTERM"]]);
  assert.deepEqual((await machine(() => base, { stubborn: true })).killed.map(([pid, signal]) => `${pid} ${signal}`), ["10 SIGTERM", "11 SIGTERM", "10 SIGKILL", "11 SIGKILL"]);
});

test("the run stops when the job that started it is gone, whether the shell died or was only left behind", async () => {
  assert.equal((await machine(step => (step < 3 ? base : [{ ...run, ppid: 1 }, child]))).reason, "starter gone");
  const orphaned = await machine(step => (step < 3 ? base : [{ ...shell, ppid: 1 }, run, child]));
  assert.equal(orphaned.reason, "starter gone");
  assert.deepEqual(orphaned.killed.map(([pid]) => pid), [10, 11]);
  // Started in the background on purpose (its shell never had a living parent): only the limit applies.
  assert.equal((await machine(() => [{ ...shell, ppid: 1 }, run])).reason, "limit");
});

test("a run that ends leaves nothing to stop, a killed one takes its leftover children along, and a reused pid is not touched", async () => {
  assert.deepEqual(await machine(step => (step < 3 ? base : [shell, apart, other])).then(r => [r.reason, r.killed]), ["ended", []]);
  assert.deepEqual((await machine(step => (step < 3 ? base : [shell, { ...child, ppid: 1 }]))).killed, [[11, "SIGTERM"]]);
  assert.deepEqual((await machine(step => (step < 3 ? base : [shell, { ...child, command: "something new" }]))).killed, []);
  assert.equal((await machine(() => [shell])).reason, "ended");
});

test("a real node --test that spins after its test file was cut off is stopped by the watcher", { skip: process.platform === "win32" }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "vam-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // The first bytes of a message to the outer runner and then nothing: the state Node 22 does not get out of.
  writeFileSync(join(dir, "cut.cjs"), "process.on('exit', () => require('fs').writeSync(1, Buffer.from([0xff, 0x0f, 0, 0, 9])));");
  writeFileSync(join(dir, "entry.mjs"), `import { spawnSync } from "node:child_process"; import { guardRun } from ${JSON.stringify(new URL("../scripts/test-guard.mjs", import.meta.url).href)}; guardRun({ limitMs: 3000, pollMs: 200 }); process.stdout.write("up"); spawnSync(process.execPath, ["--test", ${JSON.stringify(join(dir, "cut.cjs"))}]);`);
  const env = { ...process.env };
  for (const name of ["CI", "VAM_TEST_GUARD", "NODE_TEST_CONTEXT"]) delete env[name];
  env.VAM_HEAVY_LOCK_DIR = dir; // where the note goes
  const entry = spawn(process.execPath, [join(dir, "entry.mjs")], { env, stdio: ["ignore", "pipe", "ignore"], detached: true });
  const closed = new Promise(done => entry.once("exit", done));
  await new Promise(done => entry.stdout.once("data", done));
  await delay(1000);
  const inner = Number(spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).stdout.split("\n").map(line => line.trim().split(/\s+/)).find(([, ppid]) => Number(ppid) === entry.pid)?.[0]);
  assert.ok(alive(entry.pid) && inner, "still running long after its test file ended");
  await closed;
  assert.ok(await gone(inner));
  assert.match(readFileSync(join(dir, "test-guard.log"), "utf8"), /SIGTERM \d+ \(limit\)/);
});

test("one odd look, or ps failing for a moment, stops nothing", async () => {
  const odd = step => (step === 3 ? [shell, child] : step === 5 ? [{ ...shell, ppid: 1 }, run, child] : base);
  assert.equal((await machine(odd)).reason, "limit");
  let failures = 0;
  assert.equal((await machine(step => { if (step === 4 && failures++ < 3) throw new Error("EAGAIN"); return base; })).reason, "limit");
});

test("without a limit only the starter counts", async () => {
  const { reason, step } = await machine(step => (step < 50 ? base : [{ ...run, ppid: 1 }, child]), { limitMs: 0 });
  assert.deepEqual([reason, step >= 50], ["starter gone", true]);
});

test("CI and a nested entry start no watcher", () => {
  for (const env of [{ CI: "true" }, { VAM_TEST_GUARD: "1" }]) { const before = { ...env }; guardRun({ env }); assert.deepEqual(env, before); }
});

test("tests/run.cjs refuses to be wrapped in node --test", () => {
  const env = { ...process.env, NODE_TEST_CONTEXT: "child-v8" };
  for (const name of ["CI", "VAM_TEST_GUARD"]) delete env[name];
  const result = spawnSync(process.execPath, ["tests/run.cjs", "--layer=unit"], { cwd: root, env, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Do not run tests\/run\.cjs with `node --test`/);
});
