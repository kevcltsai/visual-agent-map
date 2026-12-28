// The second half of the push check (scripts/test-push.mjs): the tests that belong to what this branch changes, and the ones that were red in its
// last CI run. Of the 97 red CI runs of 2026-12-22 to 12-28 none failed in a file the push check ran; most failed in an older test of the file that
// was changed (vam-ai-team research/2026-12-28-ci-red).
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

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

/** The test files that belong to the changed files, the closest first: a changed test, then one that names a file few others name.
    `sources`: test file -> its text. */
export function relatedTests(changed, sources) {
  const score = new Map(), named = new Map([...sources].map(([test, source]) => [test, namedIn(source)]));
  for (const file of changed) {
    if (sources.has(file)) { score.set(file, 2); continue; }
    if (SILENT.test(file)) continue;
    const names = [...namesOf(file)], users = [...named].filter(([, inTest]) => names.some(name => inTest.has(name))).map(([test]) => test);
    for (const test of users) score.set(test, Math.max(score.get(test) ?? 0, 1 / users.length));
  }
  return [...score].filter(([test]) => !NOT_ALONE.has(test)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([test]) => test);
}

export const readTests = (root, files) => new Map(files.map(file => [file, readFileSync(join(root, file), "utf8")]));

function runOne(root, file, killAfterMs) {
  return new Promise(resolve => {
    const { NODE_TEST_CONTEXT: _outer, ...env } = process.env; // set inside a test run; with it `node --test` runs nothing
    const child = spawn(process.execPath, ["--test", "--test-reporter=dot", file], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", stopped = false;
    child.stdout.on("data", part => { out += part; });
    child.stderr.on("data", part => { out += part; });
    const timer = setTimeout(() => { stopped = true; child.kill(); }, killAfterMs);
    child.on("close", code => { clearTimeout(timer); resolve({ file, out, failed: !stopped && code !== 0, stopped }); });
  });
}

/** Runs the files, `workers` at a time, until `until` (ms since the epoch). `seconds`: file -> what it takes alone, for the slow ones; one that no
    longer fits is left out. Nothing left out counts as passed: it comes back in `left`. */
export async function runUntil(files, { root, until, seconds = {}, workers = 4, run = runOne, now = Date.now }) {
  const queue = [...files], failed = [], left = [];
  let ran = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const rest = until - now();
      if (rest <= 0 || (seconds[file] ?? 0) * 1000 > rest) { left.push(file); continue; }
      const result = await run(root, file, rest);
      if (result.stopped) left.push(file); else ran++;
      if (result.failed) failed.push(result);
    }
  }));
  return { ran, failed, left };
}

/** The test files that failed in this branch's newest finished CI run; none when it was green, or when GitHub cannot be asked. */
export async function lastRed(root, branch, { api = askGithub, filesOf } = {}) {
  if (!branch || branch === "HEAD") return [];
  try {
    const { workflow_runs: runs } = JSON.parse(await api(root, `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&per_page=10`));
    const newest = runs.find(run => run.status === "completed" && run.conclusion !== "cancelled");
    if (newest?.conclusion !== "failure") return [];
    const { failuresOfRun } = filesOf ? { failuresOfRun: filesOf } : await import("./ci-repeat-failures.mjs");
    return (await failuresOfRun(newest.id)).files;
  } catch (error) {
    process.stdout.write(`test-push: could not read this branch's last CI run (${error instanceof Error ? error.message.split("\n")[0] : error}); its red tests are not run first.\n`);
    return [];
  }
}
const askGithub = async (root, path) => (await promisify(execFile)("gh", ["api", path], { cwd: root, timeout: 20000, maxBuffer: 64 * 1024 * 1024 })).stdout;
