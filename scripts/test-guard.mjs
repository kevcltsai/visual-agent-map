// Stops a test run that never ends, or whose starter is gone. 2026-12-17 to 12-22 one `node --test` held a CPU core for five days: when a test
// process ends in the middle of a message to `node --test`, Node 22 loops for ever reading the rest (FileTest #drainRawBuffer). It cannot answer a
// timer or a signal handler in that state, so the watching is done by a separate process.
//
//   guardRun()                                            called by the test entries (test-unit, -integration, -affected, -runtime, -push) once their run starts
//   node scripts/test-guard.mjs <pid> <limit ms> <poll ms>  the watcher itself; ends when the run has ended
//
// It only ever stops the run it was started for: the entry, and the descendants it has seen of it that share its process group. What a run
// starts detached on purpose is left alone, and a pid is stopped only while its command and group are still the ones that were seen.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { ancestorsOf, descendantsOf, snapshot } from "./heavy-lock.mjs";

export const LIMIT_MS = 60 * 60 * 1000;
const POLL_MS = 5000;

export function guardRun({ env = process.env, limitMs = LIMIT_MS, pollMs = POLL_MS } = {}) {
  if (env.CI === "true" || env.VAM_TEST_GUARD || process.platform === "win32") return; // CI jobs have their own limit; a nested entry is covered by the outer one
  env.VAM_TEST_GUARD = String(process.pid);
  const { VAM_HEAVY_LOCK_HELD: _held, ...rest } = env; // the watcher is not one of the run's own processes, whose end the lock waits for
  spawn(process.execPath, [fileURLToPath(import.meta.url), String(process.pid), String(limitMs), String(pollMs)], { detached: true, stdio: "ignore", env: rest }).on("error", () => {}).unref();
}

/** The process group's outermost process above `pid`, and who started it. */
function starterOf(pid, procs) {
  const by = new Map(procs.map(p => [p.pid, p]));
  let top = by.get(pid);
  for (const id of ancestorsOf(pid, procs)) { if (by.get(id)?.pgid !== by.get(pid)?.pgid) break; top = by.get(id); }
  return top;
}

export async function watchRun(pid, { limitMs = LIMIT_MS, pollMs = POLL_MS, list = snapshot, sleep = delay, kill = (id, signal) => { try { process.kill(id, signal); } catch { /* gone */ } }, now = Date.now } = {}) {
  let procs = list();
  const entry = procs.find(p => p.pid === pid);
  if (!entry) return "ended";
  const top = starterOf(pid, procs), seen = new Map();
  let ran = 0, last = now(), reason = null;
  const same = p => { const was = seen.get(p.pid); return was && was.command === p.command && was.pgid === p.pgid; };
  for (;;) {
    const current = procs.find(p => p.pid === pid);
    const alive = current?.command === entry.command && current.pgid === entry.pgid;
    if (alive) for (const id of [pid, ...descendantsOf(pid, procs)]) { const p = procs.find(q => q.pid === id); if (p && p.pgid === entry.pgid && id !== process.pid) seen.set(id, p); }
    const starter = procs.find(p => p.pid === top.pid);
    if (!alive) reason = "ended";
    else if (ran >= limitMs) reason = "limit";
    else if (!starter || (top.ppid !== 1 && starter.ppid === 1)) reason = "starter gone";
    if (reason) break;
    await sleep(pollMs);
    // A sleeping laptop does not use up the limit.
    ran += Math.min(now() - last, pollMs * 3);
    last = now();
    procs = list();
  }
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    const left = list().filter(same);
    if (!left.length) break;
    for (const p of left) kill(p.pid, signal);
    await sleep(Math.min(pollMs, 3000));
  }
  return reason;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [pid, limitMs, pollMs] = process.argv.slice(2).map(Number);
  watchRun(pid, { limitMs, pollMs }).catch(() => { process.exitCode = 1; });
}
