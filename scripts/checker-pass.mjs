// A PR merges only when an AI that took no part in it (the `checker` agent) passed this very content. The team's plugin (vam-dcs in vam-ai-team)
// writes the verdict down when that agent ends; scripts/merge.py there reads the same file for the other repositories. It stops a check that was
// forgotten, not a file somebody made up.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The release channel is switched by the release process, which has its own checks.
const DOCS = /^(docs\/.*\.md|(README|CHANGELOG|INSTALL)[^/]*\.md|release-channel\.json)$/;

/** verdicts: { <commit>: "過" | "不過" }; same(commit): whether that commit changes the same as the head. Only a merge of main keeps it the same.
 * Of several verdicts on the same content the last counts: evidence that was missing can be added. */
export function checkerRefusal(number, head, files, verdicts, same) {
  if (files.every(file => DOCS.test(file))) return "";
  const ask = `Give the checker agent the spec, this PR and the standards used; its last line has to be: 合併 visual-agent-map#${number} ${head} 檢查者：過`;
  if (verdicts === null) return "the checkers' verdicts (/mnt/project-files) cannot be read here. Merge from a cloud thread of the project";
  const said = head in verdicts ? [verdicts[head]] : Object.keys(verdicts).filter(same).slice(-1).map(commit => verdicts[commit]);
  if (said.includes("不過")) return "the checker did not pass this content. Repair it, push, and have it checked again";
  if (said.includes("過")) return "";
  return `${Object.keys(verdicts).length ? "the checker saw other content than this" : "no checker has passed it"}. ${ask}`;
}

/** Whether the head is, file for file, one of the last 50 states of main: a plain way back, which has to be quick when a release is stopped. */
export function wayBack(repo, head) {
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  const tree = git("rev-parse", `${head}^{tree}`), states = git("log", "-50", "--first-parent", "--format=%T", "origin/main");
  return !tree.status && !states.status && states.stdout.split("\n").includes(tree.stdout.trim());
}

/** null: the shared folder is not there. */
export function readVerdicts(number, mount = process.env.VAM_DCS_MOUNT ?? "/mnt/project-files") {
  try { readFileSync(join(mount, "dcs", "since.json")); } catch { return null; }
  try { return JSON.parse(readFileSync(join(mount, "dcs", "merges", `visual-agent-map-${number}.json`), "utf8")); } catch { return {}; }
}

export function sameChange(repo, a, b) {
  const git = (args, input) => spawnSync("git", args, { cwd: repo, input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const print = commit => {
    if (git(["cat-file", "-e", commit]).status && git(["fetch", "-q", "origin", commit]).status) return "";
    const diff = git(["diff", `origin/main...${commit}`]);
    return diff.status ? "" : git(["patch-id", "--verbatim"], diff.stdout).stdout.split(" ")[0];
  };
  const one = print(a);
  return one !== "" && one === print(b);
}
