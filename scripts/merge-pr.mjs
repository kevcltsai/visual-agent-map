// node scripts/merge-pr.mjs <PR number> [--check]: squash-merges a PR only when its head has a green full CI run and, if main moved
// since, the two merged together pass the push check. Two PRs that are each green can break main together (#721 and #722 each grew one
// file; the sum passed its line limit), and CI tests a branch as it is, not as it will be after the merge. A full CI run of every
// combination would never end while main moves every few minutes; the full run on main after the merge covers the rest. It also refuses
// while a test file that failed on this branch and on another one within 14 days is unknown to the push check (scripts/test-push.mjs),
// so a repeated failure becomes a check before the work lands. Exit 1 with the next step when the PR is not ready.
// --check only says whether it would merge. Run it in the background or with a 10-minute timeout: the check of the merged result takes 4 to 6.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { failuresOfRun } from "./ci-repeat-failures.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// pr: GitHub's pull object; runs: the ci.yml runs of the head commit.
export function refusal(pr, runs) {
  if (pr.state !== "open") return "the PR is not open";
  if (pr.draft) return "the PR is a draft";
  if (pr.base.ref !== "main") return "the PR does not go into main";
  if (!runs.some(run => run.head_sha === pr.head.sha && run.conclusion === "success" && run.display_title.startsWith("CI full"))) return `no green full CI run for ${pr.head.sha}`;
  return "";
}

// The files that test-push.mjs, as it is at the PR's head, names neither as a push check nor as CI only.
export const unknownTo = (pushSource, files) => files.filter(file => !pushSource.includes(`"${file}"`));

// Checks the result of merging `base` into `head`, in a throwaway worktree. Returns "" or why it must not be merged.
export function checkMerged(repo, head, base, check = ["npm", "run", "verify:push"]) {
  const dir = mkdtempSync(join(tmpdir(), "vam-merge-pr-"));
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  try {
    if (git(repo, "worktree", "add", "-q", "--detach", dir, head).status) return `could not check out ${head}`;
    if (git(dir, "-c", "user.name=merge-pr", "-c", "user.email=merge-pr@localhost", "merge", "-q", "--no-verify", "--no-edit", base).status) return "it conflicts with main. Run: git fetch origin main && git merge origin/main, solve it, push";
    if (git(dir, "diff", "--quiet", git(repo, "rev-parse", "HEAD").stdout.trim(), "--", "package-lock.json").status) return "its packages differ from this checkout. Run it from the PR's branch, up to date with main, after npm ci";
    symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
    return spawnSync(check[0], check.slice(1), { cwd: dir, stdio: "inherit" }).status ? "together with the latest main it fails the push check above. Merge origin/main into the branch, fix it and push" : "";
  } finally {
    git(repo, "worktree", "remove", "--force", dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(number, checkOnly) {
  if (!/^\d+$/.test(number ?? "")) throw new Error("usage: node scripts/merge-pr.mjs <PR number> [--check]");
  const gh = (...args) => JSON.parse(execFileSync("gh", ["api", ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const repo = "repos/{owner}/{repo}";
  const pr = gh(`${repo}/pulls/${number}`);
  const why = refusal(pr, gh(`${repo}/actions/workflows/ci.yml/runs?head_sha=${pr.head.sha}&per_page=50`).workflow_runs);
  if (why) return why;

  const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const failed = gh(`${repo}/actions/workflows/ci.yml/runs?status=failure&created=%3E%3D${since}&per_page=100`).workflow_runs;
  const filesOf = async list => [...new Set((await Promise.all(list.map(run => failuresOfRun(run.id)))).flatMap(result => result.files))];
  const source = Buffer.from(gh(`${repo}/contents/scripts/test-push.mjs?ref=${pr.head.sha}`).content, "base64").toString("utf8");
  const own = unknownTo(source, await filesOf(failed.filter(run => run.head_branch === pr.head.ref)));
  // Other branches' logs are only read when this branch has a failure the push check does not know.
  const others = own.length ? await filesOf(failed.filter(run => run.head_branch !== pr.head.ref).slice(0, 60)) : [];
  const missing = own.filter(file => others.includes(file));
  if (missing.length) return `these tests keep failing in CI and the push check does not know them. Run, commit and push: ${missing.map(file => `node scripts/test-push.mjs --add ${file}`).join(" && ")}`;

  // main may move while the merged result is checked; then the newer one is checked, once more.
  for (let tested = "", tries = 0; ; tries++) {
    git("fetch", "-q", "origin", "main", `refs/pull/${number}/head`);
    const base = git("rev-parse", "origin/main");
    const behind = Number(git("rev-list", "--count", `${pr.head.sha}..${base}`));
    if (checkOnly) return void process.stdout.write(`merge-pr: #${number} is ready${behind ? `; main has ${behind} newer commit(s), so the merge first checks the two together` : ""}. Not merged (--check).\n`);
    if (!behind || tested === base) break;
    if (tries === 2) return "main moved twice during the check. Try again";
    process.stdout.write(`merge-pr: main has ${behind} newer commit(s); checking #${number} together with ${base.slice(0, 9)}\n`);
    const broken = checkMerged(root, pr.head.sha, base);
    if (broken) return broken;
    tested = base;
  }
  // `sha` makes GitHub refuse the merge when the branch got a new push after the checks above.
  const merged = gh("-X", "PUT", `${repo}/pulls/${number}/merge`, "-f", "merge_method=squash", "-f", `sha=${pr.head.sha}`);
  process.stdout.write(`merge-pr: #${number} merged as ${merged.sha}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const why = await main(process.argv[2], process.argv.includes("--check"));
  if (why) {
    process.stderr.write(`merge-pr: #${process.argv[2]} not merged: ${why}.\n`);
    process.exitCode = 1;
  }
}
