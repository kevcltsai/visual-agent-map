// Runs in the CI gate job when a run fails: node scripts/ci-repeat-failures.mjs <runId>
// Reports every test of this run that also failed on another commit (any branch) in the last DAYS days, so a failure that keeps
// coming back is moved to `test:push` or fixed at its cause, not only patched on each branch. Needs GH_TOKEN and GH_REPO (gh).
// Exit 1 when something repeats, so `gh run view --log-failed` shows this step. The run has already failed, so the verdict is unchanged;
// a lookup error only warns. It compares test names; a lint, format or build failure is not compared, because the push checks cover those.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const DAYS = 14;
const MAX_RUNS = 60; // newest earlier failed runs read, to bound the time of the gate job
const exec = promisify(execFile);
const gh = async (...args) => (await exec("gh", args, { maxBuffer: 256 * 1024 * 1024 })).stdout;

// Top-level `not ok` lines of a job log (subtests are indented).
export const failedTests = log => [...new Set([...log.matchAll(/^(?:\S+Z )?not ok \d+ - (.+?)\r?$/gm)].map(match => match[1]))];

// current: { sha, branch, tests }; earlier: the same with id. Returns one entry per test of this run that also failed on another commit.
export function repeats(current, earlier) {
  return current.tests.flatMap(test => {
    const hits = earlier.filter(run => run.sha !== current.sha && run.tests.includes(test));
    if (!hits.length) return [];
    return [{ test, commits: new Set([current.sha, ...hits.map(run => run.sha)]).size, branches: [...new Set([current.branch, ...hits.map(run => run.branch)])], runs: hits.map(run => run.id) }];
  });
}

// Newer gh versions refuse to print a log that holds terminal escape sequences unless told to; older ones do not know the flag.
async function jobLog(job) {
  const path = `repos/{owner}/{repo}/actions/jobs/${job.id}/logs`;
  try { return await gh("api", path); } catch { return gh("api", "--allow-escape-sequences", path); }
}

async function testsOfRun(id) {
  const jobs = JSON.parse(await gh("api", `repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=100`)).jobs;
  const logs = await Promise.all(jobs.filter(job => job.conclusion === "failure" && job.name !== "gate").map(jobLog));
  return [...new Set(logs.flatMap(failedTests))];
}

async function main(id) {
  const run = JSON.parse(await gh("api", `repos/{owner}/{repo}/actions/runs/${id}`));
  const current = { sha: run.head_sha, branch: run.head_branch, tests: await testsOfRun(id) };
  if (!current.tests.length) { process.stdout.write("ci-repeat-failures: no failed test in this run's logs.\n"); return 0; }
  const since = new Date(Date.parse(run.created_at) - DAYS * 86400000).toISOString().slice(0, 10);
  const listed = JSON.parse(await gh("run", "list", "--workflow", "ci.yml", "--status", "failure", "--created", `>=${since}`, "--limit", String(MAX_RUNS), "--json", "databaseId,headSha,headBranch"));
  const earlier = [];
  let unread = 0;
  const queue = listed.filter(item => String(item.databaseId) !== String(id));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try { earlier.push({ id: item.databaseId, sha: item.headSha, branch: item.headBranch, tests: await testsOfRun(item.databaseId) }); } catch { unread++; }
    }
  }));
  const found = repeats(current, earlier);
  process.stdout.write(`ci-repeat-failures: compared with ${earlier.length} failed run(s) since ${since}${unread ? `, ${unread} could not be read` : ""}.\n`);
  for (const { test, commits, branches, runs } of found) {
    process.stdout.write(`::error title=Repeated CI failure::REPEAT "${test}" failed on ${commits} commits, ${branches.length} branch(es): ${branches.join(", ")} (runs ${runs.join(", ")}). ` +
      "Do not only patch this branch: add its file to scripts/test-push.mjs (test:push) if it is fast, or fix the flaky test or the cause. If test:push already has it, merge main.\n");
  }
  if (!found.length) process.stdout.write("ci-repeat-failures: no test of this run failed before.\n");
  return found.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { process.exitCode = await main(process.argv[2]); } catch (error) { process.stdout.write(`::warning::ci-repeat-failures could not compare this run: ${error.message}\n`); }
}
