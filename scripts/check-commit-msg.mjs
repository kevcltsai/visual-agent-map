// Reproduce-first gate at commit time (.githooks/commit-msg). The same rule `land.py merge` (agents-spec agent-ops/scripts/land.py,
// FIX_SUBJECT / TEST_PATH / NO_TEST) enforces at merge time: a `fix:` / `fix(scope):` / `fix!:` commit must change a test file
// (under tests/ or *.test.* / *.spec.*) or carry a body line `No-test: <the live/UI repro that was red before the fix>` of 3+ words.
// Before this hook the rule was found only at land time and a landing branch had to be rebuilt (11-26, 11-27, 11-30, 12-05).
// Usage: node scripts/check-commit-msg.mjs <message file> [--amend | --maybe-amend]
//   --amend: the commit replaces HEAD, so compare with HEAD^; --maybe-amend (amend unknown): a test changed against either counts.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIX_SUBJECT = /^fix(?:\([^)]*\))?!?:/;
export const TEST_PATH = /(?:^|\/)tests?\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const NO_TEST = /^No-test:[ \t]*(.*)$/gm;

// Git runs commit-msg before it strips comment lines and everything below the scissors line.
export function cleanMessage(text) {
  const lines = [];
  for (const line of text.split("\n")) {
    if (/^# -+ >8 -+$/.test(line)) break;
    if (!line.startsWith("#")) lines.push(line);
  }
  return lines.join("\n").trim();
}

// null when the commit passes, else the refusal text.
export function refusal(message, files) {
  const body = cleanMessage(message);
  const subject = body.split("\n")[0] ?? "";
  if (!FIX_SUBJECT.test(subject) || files.some((f) => TEST_PATH.test(f))) return null;
  if ([...body.matchAll(NO_TEST)].some((m) => m[1].trim().split(/\s+/).filter(Boolean).length >= 3)) return null;
  return `commit-msg: REFUSED "${subject}": a fix commit must change a test that fails without the fix, or carry a body line\n` +
    "  No-test: <the live/UI repro that was red before the fix>   (3+ words; land.py merge refuses the same commit later)";
}

function stagedFiles(amend) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const against = (rev) => {
    let base = rev;
    try { git("rev-parse", "--verify", "-q", `${base}^{commit}`); } catch { base = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"; } // first commit: empty tree
    return git("diff", "--cached", "--name-only", base).split("\n").filter(Boolean);
  };
  return [...new Set(amend === "maybe" ? [...against("HEAD"), ...against("HEAD^")] : against(amend ? "HEAD^" : "HEAD"))];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, flag] = process.argv.slice(2);
  const gitDir = execFileSync("git", ["rev-parse", "--git-dir"], { encoding: "utf8" }).trim();
  if (existsSync(path.join(gitDir, "MERGE_HEAD"))) process.exit(0); // merge commits are not fix commits (land.py uses --no-merges)
  const reason = refusal(readFileSync(file, "utf8"), stagedFiles(flag === "--amend" ? true : flag === "--maybe-amend" ? "maybe" : false));
  if (reason) {
    process.stderr.write(`${reason}\n`);
    process.exit(1);
  }
}
