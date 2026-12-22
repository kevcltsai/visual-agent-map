// node scripts/merge-pr.mjs <PR number> [--check]: squash-merges a PR only when its head already holds the latest main and has a green full CI run.
// Two PRs that are each green can break main together (#721 and #722 each grew one file; the sum passed its line limit), and CI tests
// a branch as it is, not as it will be after the merge. It also refuses while a test file that failed on this branch and on another one
// within 14 days is unknown to the push check (scripts/test-push.mjs), so a repeated failure becomes a check before the work lands. Exit 1 with the next step when the PR is not ready.
// --check only says whether it would merge.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { failuresOfRun } from "./ci-repeat-failures.mjs";

// pr: GitHub's pull object; behind: commits on main the head does not have; runs: the ci.yml runs of the head commit.
export function refusal(pr, behind, runs) {
  if (pr.state !== "open") return "the PR is not open";
  if (pr.draft) return "the PR is a draft";
  if (pr.base.ref !== "main") return "the PR does not go into main";
  if (behind > 0) return `main has ${behind} commit(s) this branch was not tested with. Run: git fetch origin main && git merge origin/main, push, wait for green CI, then try again`;
  if (!runs.some(run => run.head_sha === pr.head.sha && run.conclusion === "success" && run.display_title.startsWith("CI full"))) return `no green full CI run for ${pr.head.sha}`;
  return "";
}

// The files that test-push.mjs, as it is at the PR's head, names neither as a push check nor as CI only.
export const unknownTo = (pushSource, files) => files.filter(file => !pushSource.includes(`"${file}"`));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const number = process.argv[2];
  if (!/^\d+$/.test(number ?? "")) throw new Error("usage: node scripts/merge-pr.mjs <PR number> [--check]");
  const gh = (...args) => JSON.parse(execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  const repo = "repos/{owner}/{repo}";
  const pr = gh(`${repo}/pulls/${number}`);
  const behind = gh(`${repo}/compare/main...${pr.head.sha}`).behind_by;
  const runs = gh(`${repo}/actions/workflows/ci.yml/runs?head_sha=${pr.head.sha}&per_page=50`).workflow_runs;
  let why = refusal(pr, behind, runs);
  if (!why) {
    const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
    const failed = gh(`${repo}/actions/workflows/ci.yml/runs?status=failure&created=%3E%3D${since}&per_page=100`).workflow_runs;
    const filesOf = async list => [...new Set((await Promise.all(list.map(run => failuresOfRun(run.id)))).flatMap(result => result.files))];
    const source = Buffer.from(gh(`${repo}/contents/scripts/test-push.mjs?ref=${pr.head.sha}`).content, "base64").toString("utf8");
    const own = unknownTo(source, await filesOf(failed.filter(run => run.head_branch === pr.head.ref)));
    // Other branches' logs are only read when this branch has a failure the push check does not know.
    const others = own.length ? await filesOf(failed.filter(run => run.head_branch !== pr.head.ref).slice(0, 60)) : [];
    const missing = own.filter(file => others.includes(file));
    if (missing.length) why = `these tests keep failing in CI and the push check does not know them. Run, commit and push: ${missing.map(file => `node scripts/test-push.mjs --add ${file}`).join(" && ")}`;
  }
  if (why) {
    process.stderr.write(`merge-pr: #${number} not merged: ${why}.\n`);
    process.exitCode = 1;
  } else if (process.argv.includes("--check")) {
    process.stdout.write(`merge-pr: #${number} is ready; not merged (--check).\n`);
  } else {
    // `sha` makes GitHub refuse the merge when the branch got a new push after the checks above.
    const merged = gh("-X", "PUT", `${repo}/pulls/${number}/merge`, "-f", "merge_method=squash", "-f", `sha=${pr.head.sha}`);
    process.stdout.write(`merge-pr: #${number} merged as ${merged.sha}\n`);
  }
}
