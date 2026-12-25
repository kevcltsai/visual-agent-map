// Pass-through recorder for the harness provider shims (harness side only; never part of the product bundle; off unless asked for).
// `test-harness.mjs --session=<name> --live=<model> --record=<folder> [--token-limit=<n>]` copies this file next to the claude shim, and the
// shim runs `node record.mjs <folder> <limit> <real claude> <args...>` instead of the real CLI. Each call that gets a prompt becomes
// <folder>/call-NNN.json: arguments, input, output, stderr, exit code and token use. The environment, the working folder and the path of the
// real CLI are never written, and anything that looks like a credential is blanked. A pre-started process that never gets a prompt starts nothing.
//
// Token brake: a call is sent only when every earlier call of the folder has ended with a readable token count and their sum is below the
// limit. Calls therefore run one at a time. It CANNOT stop one call that passes the limit while it runs: the use is known only when the call
// ends, so the real total can pass the limit by the size of one call. A call whose use cannot be read fails, and nothing is sent after it.
// The count belongs to the folder: a new folder starts at 0.
import { spawn } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

export const DEFAULT_TOKEN_LIMIT = 200_000;
/** The brake refused the call: nothing was sent. */
export const refusedExitCode = 98;
/** The call ran, but its token use could not be read. */
export const unreadableExitCode = 96;

const isCount = value => Number.isSafeInteger(value) && value >= 0;

// The records a CLI call printed: one JSON array (--output-format json) or one JSON record per line (stream-json).
export function outputRecords(stdout) {
  try { const whole = JSON.parse(stdout); return Array.isArray(whole) ? whole : [whole]; } catch { /* one record per line */ }
  return stdout.split("\n").filter(line => line.trim().startsWith("{")).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
}

// Adds up one row of counts; null when input or output is missing or any count is not a whole number.
function sum(row, [input, output, cacheRead, cacheWrite]) {
  const parts = { input: row?.[input], output: row?.[output], cacheRead: row?.[cacheRead] ?? 0, cacheWrite: row?.[cacheWrite] ?? 0 };
  return Object.values(parts).every(isCount) ? { ...parts, total: parts.input + parts.output + parts.cacheRead + parts.cacheWrite } : null;
}

// Token use of a finished call, or null when it cannot be read (never 0). `usage` is the main model's; `modelUsage` also has the small calls the
// CLI makes by itself (reading a page, a web search), so the larger one counts and the total can be above what VAM's own usage page shows.
export function callTokens(stdout) {
  const result = outputRecords(stdout).filter(record => record?.type === "result").at(-1);
  const usage = sum(result?.usage, ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]);
  if (!usage) return null;
  let most = usage;
  if (result.modelUsage !== undefined) {
    const rows = Object.values(result.modelUsage ?? {}).map(row => sum(row, ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"]));
    if (rows.includes(null)) return null;
    const all = rows.reduce((a, b) => Object.fromEntries(Object.keys(a).map(key => [key, a[key] + b[key]])), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
    if (all.total > most.total) most = all;
  }
  return most.total > 0 ? most : null;
}

// Blanks credentials: known token shapes, and the value of every environment variable whose name says it is one.
export function redact(text, env = process.env) {
  let out = text.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "[redacted]").replace(/\b(Bearer\s+)[\w.~+/=-]{8,}/gi, "$1[redacted]");
  for (const [name, value] of Object.entries(env)) if (/TOKEN|SECRET|PASSW|CREDENTIAL|API_?KEY/i.test(name) && value && value.length >= 12) out = out.replaceAll(value, "[redacted]");
  return out;
}

// A recording holds prompts and replies, so it stays out of every repository.
export function assertRecordFolder(folder) {
  if (!folder || !isAbsolute(folder)) throw new Error(`--record=${folder}: give an absolute path to a temporary folder.`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (let at = realpathSync(folder); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) throw new Error(`--record=${folder} is inside the repository ${at}; recordings never go into a repository.`);
    if (dirname(at) === at) return realpathSync(folder);
  }
}

const fileOf = (folder, number) => join(folder, `call-${String(number).padStart(3, "0")}.json`);
export function readCalls(folder) {
  return readdirSync(folder).filter(name => /^call-\d+\.json$/.test(name)).sort().map(name => JSON.parse(readFileSync(join(folder, name), "utf8")));
}
function save(folder, call, fresh = false) {
  const file = fileOf(folder, call.number), draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, JSON.stringify(call, null, 2), { mode: 0o600 });
  if (!fresh) return renameSync(draft, file);
  try { linkSync(draft, file); } finally { rmSync(draft); } // fails when another call already has this number
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
const open = call => (call.state === "waiting" || call.state === "running" || call.ending) && alive(call.pid);

// What the folder's calls used so far. `unknown` lists the calls that were sent and have no readable count.
export function tally(calls) {
  const sent = calls.filter(call => call.state === "running" || call.state === "done");
  return { sent: sent.length, spent: sent.reduce((total, call) => total + (call.tokens?.total ?? 0), 0), unknown: sent.filter(call => !call.tokens).map(call => call.number) };
}
// Why the next call must not be sent, or null.
export function refusal(calls, limit) {
  const { spent, unknown } = tally(calls);
  if (unknown.length) return `token use of call ${unknown.join(", ")} could not be read, so the total is unknown. 讀不到第 ${unknown.join("、")} 次呼叫的用量，不再送出。`;
  return spent >= limit ? `${spent} tokens used, the limit is ${limit}. 已用 ${spent} token，到上限 ${limit}，這次沒有送出。` : null;
}

async function main([folder, limitText, real, ...args]) {
  const limit = Number(limitText);
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error(`bad token limit ${limitText}`);
  const first = await new Promise(done => { process.stdin.once("data", done); process.stdin.once("end", () => done(null)); });
  if (first === null) { process.stderr.write("VAM recorder: no prompt arrived; nothing was sent.\n"); process.exit(refusedExitCode); }
  process.stdin.pause();
  const input = [first], call = { number: 0, state: "waiting", pid: process.pid, startedAt: new Date().toISOString(), args: args.map(arg => redact(arg)) };
  while (!call.number) {
    call.number = (readCalls(folder).at(-1)?.number ?? 0) + 1;
    try { save(folder, call, true); } catch (error) { if (error.code !== "EEXIST") throw error; call.number = 0; }
  }
  const before = () => readCalls(folder).filter(other => other.number < call.number);
  while (before().some(open)) await delay(200);
  const why = refusal(before(), limit);
  if (why) {
    save(folder, { ...call, state: "refused", why });
    process.stderr.write(`VAM token brake: ${why}\n`);
    process.exit(refusedExitCode);
  }
  const started = Date.now();
  save(folder, { ...call, state: "running" }); // before the start: a crash from here on counts as unknown use, not as 0
  let stopped = null, ended = false, child = null;
  // In place before the CLI starts: a stop that comes right after the start is written down too.
  // The product follows a stop with SIGKILL after 1.5 s. On a busy computer that can come before the CLI is gone, so the stop is written down
  // at once, with unknown use; `ending`: the full record still follows while this process lives.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {
    if (!stopped && !ended) save(folder, { ...call, state: "done", ending: true, stopped: signal, tokens: null });
    stopped ??= signal; child.kill(signal); setTimeout(() => child.kill("SIGKILL"), 800);
  });
  child = spawn(real, args, { stdio: ["pipe", "pipe", "pipe"] });
  const out = [], err = [];
  child.stdin.on("error", () => { /* the exit code says why */ });
  child.stdin.write(first);
  process.stdin.on("data", chunk => { input.push(chunk); child.stdin.write(chunk); });
  process.stdin.on("end", () => child.stdin.end());
  process.stdin.resume();
  child.stdout.on("data", chunk => { out.push(chunk); process.stdout.write(chunk); });
  child.stderr.on("data", chunk => { err.push(chunk); process.stderr.write(chunk); });
  const { code, failed } = await new Promise(done => {
    child.on("error", error => done({ code: 127, failed: error })); child.on("close", status => done({ code: status }));
    child.on("exit", status => { if (stopped) done({ code: status }); }); // a process the CLI left behind may hold its output open
  });
  ended = true;
  const text = chunks => redact(Buffer.concat(chunks).toString("utf8"));
  const tokens = failed ? null : callTokens(Buffer.concat(out).toString("utf8"));
  save(folder, { ...call, state: failed ? "not-started" : "done", ms: Date.now() - started, exit: code, ...(stopped ? { stopped } : {}), tokens, input: text(input), stdout: text(out), stderr: text(err) });
  let exit = code ?? 1;
  if (failed) process.stderr.write(`VAM recorder: could not start the CLI: ${failed.message}\n`);
  else if (!tokens && !stopped) {
    process.stderr.write(`VAM token brake: the token use of this call could not be read; it counts as failed and no further call is sent. 讀不到這次呼叫的用量，當作失敗並停止。\n`);
    exit ||= unreadableExitCode;
  }
  process.stdout.write("", () => process.exit(exit));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url)))
  main(process.argv.slice(2)).catch(error => { process.stderr.write(`VAM recorder failed: ${error.stack}\n`); process.exit(unreadableExitCode); });
