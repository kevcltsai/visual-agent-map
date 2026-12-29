// Refreshes the `files` of scripts/test-seconds.json, by which the CI run is split over its runners (scripts/test-integration.mjs), from the log of a green full CI run:
//   node scripts/test-seconds.mjs [run id]     without an id: the newest green run of a branch
// A list that is out of date only makes the runners less even; every test still runs once (scripts/ci-shard-gate.mjs). `unit` and `integration` hold the seconds of
// the suites that tests/run.cjs runs in one process; no log says those, so they are changed by hand.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SECONDS_LINE } from "./test-integration.mjs";

/** The seconds of each file in the logs of the runners; files under 2 seconds are left out, as they all count the same. */
export function secondsIn(logs) {
  const all = logs.flatMap(log => log.split("\n").filter(line => line.includes(SECONDS_LINE)).flatMap(line => Object.entries(JSON.parse(line.slice(line.indexOf(SECONDS_LINE) + SECONDS_LINE.length)))));
  return Object.fromEntries(all.filter(([, took]) => took >= 2).map(([file, took]) => [file, Math.round(took)]).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function main(id) {
  const repo = "repos/kevcltsai/visual-agent-map", api = path => execFileSync("gh", ["api", `${repo}/${path}`], { encoding: "utf8", maxBuffer: 1 << 28 });
  const run = id ?? JSON.parse(api("actions/workflows/ci.yml/runs?status=success&event=push&per_page=30")).workflow_runs.find(one => one.head_branch !== "main" && one.display_title.startsWith("CI full"))?.id;
  if (!/^\d+$/.test(String(run))) throw new Error("no green full run found; usage: node scripts/test-seconds.mjs [run id]");
  const jobs = JSON.parse(api(`actions/runs/${run}/jobs`)).jobs.filter(job => job.name.startsWith("test ("));
  const files = secondsIn(jobs.map(job => api(`actions/jobs/${job.id}/logs`)));
  if (!Object.keys(files).length) throw new Error(`run ${run} says no seconds`);
  const path = fileURLToPath(new URL("test-seconds.json", import.meta.url));
  writeFileSync(path, `${JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), files }, null, 2)}\n`);
  process.stdout.write(`test-seconds: ${Object.keys(files).length} files from run ${run}\n`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
