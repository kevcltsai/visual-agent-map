// Stops a test run that never ends, or whose starter is gone. 2026-12-17 to 12-22 one `node --test` held a CPU core for five days: when a test
// process ends in the middle of a message to `node --test`, Node 22 loops for ever reading the rest (FileTest #drainRawBuffer). It cannot answer a
// timer or a signal handler in that state, so the watching is done by a separate process.
//
//   guardRun({ limitMs: 0 })   called by a test entry (test-unit, -integration, -affected, -runtime) before it waits for the machine lock: starter only
//   guardRun()                 called once its tests start, so waiting does not count towards the limit
//   node scripts/test-guard.mjs <pid> <limit ms, 0 for none> <poll ms>  the watcher itself; ends when the run has ended
//
// A run ends with the shell that started it, also one started with `&`: keep that shell open (a background command of an agent does), or the run
// stops. Every stop is noted in test-guard.log beside the machine lock.
//
// It only ever stops the run it was started for: the entry, and the descendants it has seen of it that share its process group. What a run
// starts detached on purpose is left alone, and a pid is stopped only while its command and group are still the ones that were seen.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { ancestorsOf, descendantsOf, lockDir, snapshot } from "./heavy-lock.mjs";

export const LIMIT_MS = 60 * 60 * 1000;
const POLL_MS = 5000;

export function guardRun({ env = process.env, limitMs = LIMIT_MS, pollMs = POLL_MS } = {}) {
  const own = String(process.pid);
  if (env.CI === "true" || (env.VAM_TEST_GUARD && env.VAM_TEST_GUARD !== own) || process.platform === "win32") return; // CI jobs have their own limit; a nested entry is covered by the outer one
  env.VAM_TEST_GUARD = own;
  const { VAM_HEAVY_LOCK_HELD: _held, ...rest } = env; // the watcher is not one of the run's own processes, whose end the lock waits for
  // Started through a shell that ends at once: as a child of this process it would be stopped together with it (heavy-lock.mjs stopTree), before the rest.
  spawnSync("/bin/sh", ["-c", '"$0" "$@" &', process.execPath, fileURLToPath(import.meta.url), own, String(limitMs), String(pollMs)], { detached: true, stdio: "ignore", env: rest });
}

/** The process group's outermost process above `pid`, and who started it. */
function starterOf(pid, procs) {
  const by = new Map(procs.map(p => [p.pid, p]));
  let top = by.get(pid);
  for (const id of ancestorsOf(pid, procs)) { if (by.get(id)?.pgid !== by.get(pid)?.pgid) break; top = by.get(id); }
  return top;
}

export async function watchRun(pid, { limitMs = LIMIT_MS, pollMs = POLL_MS, list = snapshot, sleep = delay, kill = (id, signal) => { try { process.kill(id, signal); } catch { /* gone */ } }, now = Date.now, note = () => {} } = {}) {
  // ps can fail for a moment on a busy machine: that says nothing about the run.
  const look = async () => { for (;;) try { return list(); } catch { await sleep(pollMs); } };
  let procs = await look();
  const entry = procs.find(p => p.pid === pid);
  if (!entry) return "ended";
  const top = starterOf(pid, procs), seen = new Map();
  let ran = 0, last = now(), reason = null, doubts = 0;
  const same = p => { const was = seen.get(p.pid); return was && was.command === p.command && was.pgid === p.pgid; };
  for (;;) {
    const current = procs.find(p => p.pid === pid);
    const alive = current?.pgid === entry.pgid;
    if (alive) for (const id of [pid, ...descendantsOf(pid, procs)]) { const p = procs.find(q => q.pid === id); if (p && p.pgid === entry.pgid && id !== process.pid) seen.set(id, p); }
    const starter = procs.find(p => p.pid === top.pid);
    const left = (was, is) => was.ppid !== 1 && is.ppid === 1;
    if (!alive) reason = "ended";
    else if (limitMs && ran >= limitMs) reason = "limit";
    else if (!starter || left(top, starter) || left(entry, current)) reason = "starter gone";
    else { reason = null; doubts = 0; }
    // One odd look is not enough to stop anything.
    if (reason === "limit" || (reason && ++doubts >= 3)) break;
    await sleep(pollMs);
    // A sleeping laptop does not use up the limit.
    ran += Math.min(now() - last, pollMs * 3);
    last = now();
    procs = await look();
  }
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    const left = (await look()).filter(same);
    if (!left.length) break;
    for (const p of left) { kill(p.pid, signal); note(`${signal} ${p.pid} (${reason}) ${p.command.slice(0, 200)}`); }
    await sleep(Math.min(pollMs, 3000));
  }
  return reason;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [pid, limitMs, pollMs] = process.argv.slice(2).map(Number);
  const note = text => { try { appendFileSync(join(lockDir(), "test-guard.log"), `${new Date().toISOString()} ${text}\n`); } catch { /* the stop matters more than the note */ } };
  watchRun(pid, { limitMs, pollMs, note }).catch(() => { process.exitCode = 1; });
}
