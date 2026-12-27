// A repair is only done when the fault can not come back unseen (the owner, 2026-12-27). merge-pr.mjs asks each change of the product for
//   Fixed: <kind 1-6> | <where else the same could happen, and what was found there> | <test file> | <name of its test>
// or "Fixed: none - <why>" when it repairs nothing, and then plays that test on the program as it was before: a test that passes there does
// not see the fault. Look before you push: node scripts/fixed.mjs <test file> "<name of its test>" [--base=origin/main]
// It cannot tell whether the kind is right, nor whether the other places were really looked at; the reader of the PR can.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Only the .md files at the root are documents: those in core/, ai/ and experiences/ are prompts the product sends.
export const NOT_PRODUCT = /^(tests|docs|scripts|tools|\.github|\.githooks|\.claude)\/|^[^/]+\.md$|^(package(-lock)?|tsconfig|versions|release-channel)\.json$|^(esbuild|eslint)\.config\.mjs$/;

/** The causes of 78 open faults and of the repairs in 290 merged changes, 2026-12-21 to 27. */
export const KINDS = {
  1: "one thing can be done in several ways and only one of them was repaired",
  2: "something was left out, skipped or thrown away and nobody was told",
  3: "the screen says something else than what is so",
  4: "things cover each other, or the screen moves by itself",
  5: "stopped, switched, closed or undone half-way",
  6: "something that was there got lost when it was simplified or moved"
};
const HOW =
  'Put a line for each repaired fault in the PR text: "Fixed: <kind> | <where else the same could happen, and what was found there> | <test file> | <name of its test>". ' +
  `Kinds: ${Object.entries(KINDS).map(([kind, text]) => `${kind} ${text}`).join("; ")}. ` +
  'What no test can see: "Fixed: <kind> | <where else> | not provable: <why>". A change that repairs nothing: "Fixed: none - <why>"';

const long = (text = "") => !/^<.*>$/.test(text) && text.replace(/\p{Script=Han}/gu, "xxx").length >= 12;

/** `product`: whether the change touches what a user meets. Returns why it may not be merged ("" when it may), the tests to play and what stays unproven. */
export function fixedLines(body, product) {
  const lines = [...(body ?? "").replace(/\r/g, "").matchAll(/^Fixed:[ \t]*(.+)$/gm)].map(([, line]) => line.trim());
  const no = why => ({ why: `${why}. ${HOW}`, plays: [], unproven: [] });
  if (!lines.length) return product ? no("it does not say whether it repairs a fault, and what keeps that fault from coming back") : { why: "", plays: [], unproven: [] };
  const plays = [], unproven = [];
  for (const line of lines) {
    const none = /^none\b[\s:-]*(.*)$/i.exec(line);
    if (none) {
      if (lines.length > 1) return no('"Fixed: none" stands beside a repair');
      if (!long(none[1])) return no('"Fixed: none" needs a reason');
      continue;
    }
    const [kind, elsewhere, test = "", ...name] = line.split(/[|｜]/).map(part => part.trim());
    if (!KINDS[kind]) return no(`"${kind}" is no kind of fault`);
    if (!long(elsewhere)) return no("it does not say where else the same could happen");
    const reason = /^not provable\b[\s:-]*(.*)$/i.exec(test);
    if (reason) {
      if (!long(reason[1])) return no("it does not say why no test can see the fault");
      unproven.push(line);
    } else if (!/^tests\/[\w./-]+\.(cjs|mjs)$/.test(test) || test.includes("..") || !name.join("|")) return no("it names no test file with the name of its test");
    else plays.push({ test, name: name.join(" | ") });
  }
  return { why: "", plays, unproven };
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }).trim();
const quoted = name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Plays the tests at `head`, where each must pass, and on the product of `base` with the tests of `head`, where each must fail. Returns "" or why not. */
export function unprovenBy(repo, head, base, plays, build = ["node", "scripts/build-bundle.mjs"]) {
  if (!plays.length) return "";
  const dir = mkdtempSync(path.join(tmpdir(), "vam-fixed-"));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // Inside a test run, a child would report to it instead of failing.
  const play = ({ test, name }) => {
    // Without the forced end a clock the program left running (kept notes: 10 minutes) holds the merge that long.
    const run = spawnSync(process.execPath, ["--test", "--test-force-exit", "--test-reporter=tap", `--test-name-pattern=${quoted(name)}`, test], { cwd: dir, env, encoding: "utf8", maxBuffer: 1 << 28 });
    const out = `${run.stdout}${run.stderr}`;
    // Without a test of that name node reports the file itself as one that passed.
    const named = out.replace(/\\([\\#])/g, "$1").split("\n").filter(line => /^\s*(?:not )?ok \d+ - /.test(line) && line.includes(name) && !/# (?:SKIP|TODO)/.test(line));
    return { ran: named.length > 0, failed: run.status !== 0, broken: /SyntaxError|Build failed|MODULE_NOT_FOUND|No matching export|is not a (?:function|constructor)/.test(out) };
  };
  const built = () => !build || spawnSync(build[0], build.slice(1), { cwd: dir, env, stdio: "ignore" }).status === 0;
  try {
    git(repo, "worktree", "add", "-q", "--detach", dir, head);
    if (existsSync(path.join(repo, "node_modules"))) symlinkSync(path.join(repo, "node_modules"), path.join(dir, "node_modules"));
    if (!built()) return "the program of the change could not be built to play its tests";
    for (const one of plays) {
      const now = existsSync(path.join(dir, one.test)) && play(one);
      if (!now || !now.ran || now.failed) return `the test "${one.name}" of ${one.test} ${!now ? "does not exist" : now.failed ? "fails on the change itself" : "does not run: is that its name?"}`;
    }
    const from = git(repo, "merge-base", base, head);
    const changes = git(repo, "diff", "--no-renames", "--name-status", from, head).split("\n").filter(Boolean).map(line => line.split("\t")).filter(([, file]) => !NOT_PRODUCT.test(file));
    const old = changes.filter(([state]) => state !== "A").map(([, file]) => file), added = changes.filter(([state]) => state === "A").map(([, file]) => file);
    if (old.length) git(dir, "checkout", "-q", from, "--", ...old);
    for (const file of added) rmSync(path.join(dir, file), { force: true });
    if (!built()) return "the program as it was before could not be built";
    for (const one of plays) {
      const before = play(one);
      if (before.broken) return `the test "${one.name}" of ${one.test} cannot run on the program as it was before, so it does not show that it sees the fault. Name one that goes the way of the user, through code that was there already`;
      if (!before.failed) return `the test "${one.name}" of ${one.test} passes on the program as it was before, so it does not see the fault it is for`;
    }
    return "";
  } finally {
    try { git(repo, "worktree", "remove", "--force", dir); } catch { /* never made */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [test, name] = process.argv.slice(2).filter(arg => !arg.startsWith("--"));
  const base = process.argv.find(arg => arg.startsWith("--base="))?.slice(7) ?? "origin/main";
  if (!test || !name) { process.stderr.write('usage: node scripts/fixed.mjs <test file> "<name of its test>" [--base=origin/main]\n'); process.exit(1); }
  const why = unprovenBy(root, "HEAD", base, [{ test, name }]);
  process.stdout.write(why ? `fixed: ${why}.\n` : `fixed: the test fails on ${base} and passes here (what is committed).\n`);
  process.exitCode = why ? 1 : 0;
}
