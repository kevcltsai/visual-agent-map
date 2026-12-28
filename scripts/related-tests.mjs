// The second half of the push check (scripts/test-push.mjs): the tests that belong to what this branch changes, and the ones that were red in its
// last CI run. Of the 97 red CI runs of 2026-12-22 to 12-28 three failed in a file the push check ran; most of the others in an older test of what was
// changed (vam-ai-team research/2026-12-28-ci-red).
import { execFile, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { stopTree } from "./heavy-lock.mjs";

const CODE = /\.(?:[cm]?js|ts)$/;
// Written by a program or named by nearly every test: they say nothing about what belongs together.
const SILENT = /(?:^|\/)(?:main\.js|package(?:-lock)?\.json|manifest\.json|versions\.json|CHANGELOG\.md|support\.cjs|test-push\.mjs)$|\.generated\.ts$/;
// Pass only under their own runner (tests/run.cjs), not alone under `node --test`.
const NOT_ALONE = new Set(["tests/suites/test-affected.cjs", "tests/suites/heavy-lock.cjs"]);

/** What a test can call a file: its path from the second folder on, with or without the extension, and its bare name with the extension. */
export function namesOf(file) {
  const parts = file.split("/"), names = new Set([parts.at(-1), file]);
  if (parts.length > 1) for (let from = 0; from < parts.length - 1; from++) names.add(parts.slice(from).join("/"));
  for (const name of [...names]) if (name.includes("/") && CODE.test(name)) names.add(name.replace(CODE, ""));
  return names;
}

/** The names of files that stand in a test's source. */
export function namedIn(source) {
  const found = new Set();
  for (const [token] of source.matchAll(/[\w@.-]+(?:\/[\w@.-]+)*/g)) {
    if (!token.includes("/") && !/\.\w+$/.test(token)) continue;
    const parts = token.split("/").filter(part => part !== "." && part !== "..");
    for (let from = 0; from < parts.length; from++) found.add(parts.slice(from).join("/"));
  }
  return found;
}

const WORDS = /[A-Za-z_][\w.-]{6,}|[\u4e00-\u9fff]{3,}/g;
const RARE = 5; // a word in more test files than this points at none of them

/** The test files that belong to the changed files, the closest first: a changed test; then the more, the fewer other tests name the same file or hold
    the same word the change took away (an older test that still expects it). `sources`: test file -> its text. `removed`: the lines taken out of the program. */
export function relatedTests(changed, sources, removed = "") {
  const score = new Map(), add = (tests, points) => { for (const test of tests) score.set(test, (score.get(test) ?? 0) + points); };
  const named = [...sources].map(([test, source]) => [test, namedIn(source)]);
  for (const file of changed) {
    if (sources.has(file)) { add([file], Infinity); continue; }
    if (SILENT.test(file)) continue;
    const names = [...namesOf(file)], users = named.filter(([, inTest]) => names.some(name => inTest.has(name))).map(([test]) => test);
    add(users, 1 / users.length);
  }
  const gone = new Set(removed.match(WORDS) ?? []), holders = new Map();
  if (gone.size) for (const [test, source] of sources) for (const word of new Set(source.match(WORDS) ?? [])) if (gone.has(word)) holders.set(word, [...(holders.get(word) ?? []), test]);
  for (const tests of holders.values()) if (tests.length <= RARE) add(tests, 1 / tests.length);
  return [...score].filter(([test]) => !NOT_ALONE.has(test)).sort((a, b) => (a[1] === b[1] ? 0 : b[1] - a[1]) || (a[0] < b[0] ? -1 : 1)).map(([test]) => test);
}

/** The lines this branch takes out of the program (not out of tests or built files) since it left `base`, also those not committed yet. */
export function removedLines(root, base, changed) {
  const files = changed.filter(file => !file.startsWith("tests/") && !SILENT.test(file));
  if (!files.length) return "";
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).stdout ?? "";
  const from = git("merge-base", base, "HEAD").trim();
  return from ? git("diff", "-U0", "--no-renames", from, "--", ...files).split("\n").filter(line => line.startsWith("-") && !line.startsWith("---")).join("\n") : "";
}

export const readTests = (root, files) => new Map(files.map(file => [file, readFileSync(join(root, file), "utf8")]));

function runOne(root, file, killAfterMs) {
  return new Promise(resolve => {
    const { NODE_TEST_CONTEXT: _outer, ...env } = process.env; // set inside a test run; with it `node --test` runs nothing
    const child = spawn(process.execPath, ["--test", "--test-reporter=dot", file], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", late = false;
    child.stdout.on("data", part => { out += part; });
    child.stderr.on("data", part => { out += part; });
    const timer = setTimeout(async () => {
      late = true;
      // The dot reporter shows an X at once, and the reason only at the end.
      const failed = /^[.X]*X/m.test(out);
      const before = failed ? `${out}\n(stopped for lack of time; run it alone for the reason)` : out;
      // With its Chrome, and with SIGKILL: `node --test` can stop answering a signal (test-guard.mjs).
      await stopTree(child.pid, 2000);
      child.kill("SIGKILL");
      resolve({ file, out: before, failed, stopped: !failed });
    }, killAfterMs);
    child.on("close", code => { clearTimeout(timer); if (!late) resolve({ file, out, failed: code !== 0, stopped: false }); });
  });
}

const BESIDE_OTHERS = 1.5; // a slow file takes this much longer while three others run (topic-chat.cjs: 99 s alone, over 150 s here)

/** Runs the files, `workers` at a time, until `until` (ms since the epoch). `seconds`: file -> what it takes alone, for the slow ones; one that no
    longer fits is left out. Nothing left out counts as passed: it comes back in `left`. */
export async function runUntil(files, { root, until, seconds = {}, workers = 4, run = runOne, now = Date.now }) {
  const queue = [...files], failed = [], left = [];
  let ran = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const rest = until - now();
      if (rest <= 0 || (seconds[file] ?? 0) * BESIDE_OTHERS * 1000 > rest) { left.push(file); continue; }
      const result = await run(root, file, rest);
      if (result.stopped) left.push(file); else ran++;
      if (result.failed) failed.push(result);
    }
  }));
  return { ran, failed, left };
}

/** The test files that failed in this branch's newest finished CI run; none when it was green, or when GitHub does not answer in `limitMs`. */
export async function lastRed(root, branch, { api = askGithub, filesOf = runId => import("./ci-repeat-failures.mjs").then(({ failuresOfRun }) => failuresOfRun(runId)), limitMs = 25000 } = {}) {
  if (!branch || branch === "HEAD") return [];
  let timer;
  const ask = async () => {
    const { workflow_runs: runs } = JSON.parse(await api(root, `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&per_page=10`));
    const newest = runs.find(run => run.status === "completed" && run.conclusion !== "cancelled");
    return newest?.conclusion === "failure" ? (await filesOf(newest.id)).files : [];
  };
  const tooLate = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${limitMs / 1000} s`)), limitMs); });
  try { return await Promise.race([ask(), tooLate]); } catch (error) {
    process.stdout.write(`test-push: could not read this branch's last CI run (${error instanceof Error ? error.message.split("\n")[0] : error}); its red tests are not run first.\n`);
    return [];
  } finally { clearTimeout(timer); }
}
const askGithub = async (root, path) => (await promisify(execFile)("gh", ["api", path], { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
