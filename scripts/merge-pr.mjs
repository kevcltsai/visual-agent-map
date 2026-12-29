// node scripts/merge-pr.mjs <PR number> [--check]: squash-merges a PR only when its head has a green full CI run and, if main moved
// since, the two merged together pass the push check. Two PRs that are each green can break main together (#721 and #722 each grew one
// file; the sum passed its line limit), and CI tests a branch as it is, not as it will be after the merge. A full CI run of every
// combination would never end while main moves every few minutes; the full run on main after the merge covers the rest. It also refuses
// while a test file that failed on this branch and on another one within 14 days is unknown to the push check (scripts/test-push.mjs),
// so a repeated failure becomes a check before the work lands, while real AI was run without a complete sheet ("Real AI:" line), while a text is taken off the screen without the owner's own words ("Removed:" line), while a new text on the screen has no answer to the three questions ("Text:" line), while nobody says what they saw when they opened it and tried to break it ("Tested:" lines), while a repair names no test that fails without it ("Fixed:" lines, fixed.mjs), while a product change has no record with a screenshot for every question of an exam written before it ("Evidence:" line), and while a new version has a sentence of release notes without such a record ("Release evidence:" line, evidence.mjs). Exit 1 with the next step when the PR is not ready.
// --check only says whether it would merge. Run it in the background: the check of the merged result took 4 to 6 minutes, and 18 with
// 14 Fixed: lines to replay and break-tests (2026-12-27); one cut off after 10 merges nothing and says nothing.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { failuresOfRun } from "./ci-repeat-failures.mjs";
import { changelogSection } from "./changelog-section.mjs";
import { evidenceRefusal, releaseRefusal } from "./evidence.mjs";
import { NOT_PRODUCT, fixedLines, unprovenBy } from "./fixed.mjs";
import { INVENTORY, beforeRefusal, goneRefusal } from "./screens.mjs";
import { listedMarks } from "./wander/old-marks.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

export const TOO_FAINT = "tests/fixtures/color/too-faint.json";
/** What was too faint to read when the check of light and dark was made may only leave the list. `was` and `now`: its text before and after. */
export function faintRefusal(was, now) {
  if (was === null) return "";
  if (now === null) return `it removes ${TOO_FAINT}, the list of what is still too faint to read`;
  const before = JSON.parse(was), worse = Object.entries(JSON.parse(now)).filter(([line, now]) => !(now?.[0] >= before[line]?.[0] && now[1] <= before[line][1])).map(([line, now]) => `${line}: ${now}`);
  return worse.length ? `${worse.length} line(s) of ${TOO_FAINT} are new or fainter than before. Give them a colour that can be read in light and dark instead:\n${worse.join("\n")}` : "";
}

// pr: GitHub's pull object; runs: the ci.yml runs of the head commit.
export function refusal(pr, runs) {
  if (pr.state !== "open") return "the PR is not open";
  if (pr.draft) return "the PR is a draft";
  if (pr.base.ref !== "main") return "the PR does not go into main";
  if (!runs.some(run => run.head_sha === pr.head.sha && run.conclusion === "success" && run.display_title.startsWith("CI full"))) return `no green full CI run for ${pr.head.sha}`;
  return "";
}

// The owner chose on 2026-12-26 (cmsg_019FpzVaC7q4FXLaoAXCBhwV5c8yMXKgefAGHFmWj1SYQ1): only a change that spent his usage on real AI needs a
// decision sheet, and one that takes text off the screen needs his own words. Any other decision is not stopped here; the checker looks at it.
// The sheets and the program that checks them are in the owner's private team repository: one master, nothing copied here.
const TEAM = "repos/kevcltsai/vam-ai-team/contents";

// The log, and the parts of the dictionary that only the AI reads.
const NOT_ON_SCREEN = /^(log|research|schema)\./;

// The words of the interface that a change to its dictionary takes away or empties. A text whose key stays while the code stops using it is not seen. patch: the diff of i18n/zh-TW.ts.
export function goneKeys(patch) {
  const keys = sign => new Set([...patch.matchAll(new RegExp(`^\\${sign}\\s*"([\\w.-]+)":(?!\\s*"\\s*",?\\s*$)`, "gm"))].map(found => found[1]));
  const added = keys("+");
  return [...keys("-")].filter(key => !added.has(key) && !NOT_ON_SCREEN.test(key));
}

// The words of the interface that a change to its dictionary adds or writes differently (a long text stands on the line after its key).
export function newKeys(patch) {
  const keys = new Set();
  let key = "";
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) key = "";
    if (line.startsWith("-")) continue;
    key = /^.\s*"([a-z]+\.\w+)":/.exec(line)?.[1] ?? key;
    if (/^\+\s*"/.test(line) && key && !NOT_ON_SCREEN.test(key)) keys.add(key);
  }
  return [...keys];
}

const linesOf = (body, name) => [...(body ?? "").replace(/\r/g, "").matchAll(new RegExp(`^${name}:[ \\t]*(.+)$`, "gm"))].map(([, line]) => line.trim());

// names: "ui.a, ui.b_*" as a PR line lists them. Returns whether a key is one of them.
const naming = names => {
  const named = names.split(/[,、\s]+/).filter(Boolean);
  return key => named.some(name => (name.endsWith("*") && name.length > 6 ? key.startsWith(name.slice(0, -1)) : key === name));
};

// The owner's three questions for every text on the screen (vam-ai-team shared/onscreen-info.md), one line in the PR text for each answer.
// It catches an answer that was left out, not one that is wrong.
const HARM = /^(做錯|卡住|白等|失去|看錯)[：:]\s*\S.{3,}/;
const KINDS = ["要你處理", "進行中", "做完了", "給你參考", "現在的狀態"];
export function textRefusal(body, added) {
  if (!added.length) return "";
  const how =
    'Put a line for them in the PR text: "Text: <keys, * at the end for a group> | <做錯/卡住/白等/失去/看錯>：<what goes wrong without it> | <要你處理/進行中/做完了/給你參考/現在的狀態> | 下一步：<...>；消失：<...>". ' +
    'The name of a button, field or menu item: "Text: <keys> | 名稱". The questions: shared/onscreen-info.md in vam-ai-team';
  const answered = new Set();
  for (const line of linesOf(body, "Text")) {
    const [names, harm = "", kind = "", complete = ""] = line.split(/[|｜]/).map(part => part.trim());
    const keys = added.filter(naming(names));
    if (!keys.length) continue;
    const lacks =
      harm === "名稱"
        ? ""
        : !HARM.test(harm)
          ? "does not say what goes wrong without it, so it is not needed"
          : !KINDS.includes(kind)
            ? `is none of ${KINDS.join("、")}`
            : !/下一步[：:]\s*\S/.test(complete)
              ? "does not say the next step"
              : !/消失[：:]\s*\S/.test(complete)
                ? "does not say how it goes away"
                : kind === "給你參考" && /消失[：:]\s*(不會|不能|沒有|無)/.test(complete)
                  ? "is only for reference, so the user must be able to close it for good"
                  : "";
    if (lacks) return `the text ${keys.slice(0, 5).join(", ")} ${lacks}. ${how}`;
    for (const key of keys) answered.add(key);
  }
  const open = added.filter(key => !answered.has(key));
  return open.length ? `it adds or rewrites ${open.length} text(s) on the screen (${open.slice(0, 5).join(", ")}) and does not say why they are needed. ${how}` : "";
}

// What the product sends to the AI: whoever changes it is the likeliest to have tried it with real AI.
const PROMPT = /^(core|ai|experiences)\/.*\.md$|^scripts\/prompt-budget\.json$/;
const REAL_AI = /\b(real|live)[ -](AI|Claude|Codex)\b|真的? ?(AI|Claude|Codex)/i;

// Real AI spends the owner's usage. body: the PR text; files: its changed paths; check(id): "" when that sheet is complete, or what it lacks.
// No file shows that real AI was run, so a change that touches a prompt or speaks of real AI has to say it. It cannot catch a false "none", nor a run
// that nobody mentions in these words, nor a sheet of another run.
export function usageRefusal(body, files, check) {
  const how =
    'Put "Real AI: none" in the PR text, or "Real AI: <sheet name>" when it was run for this change; the sheet is decisions/<sheet name>.md on main of vam-ai-team, made before the run with python3 scripts/sheet.py new <name> --quote "<his words>" --flags 花用量 there';
  const said = linesOf(body, "Real AI");
  if (!said.length) {
    if (files.some(file => PROMPT.test(file))) return `it changes what the AI is sent and does not say whether real AI was run. ${how}`;
    return REAL_AI.test(body ?? "") ? `its text speaks of real AI and does not say whether it was run. ${how}` : "";
  }
  for (const line of said) {
    if (/^none\b/i.test(line)) continue;
    for (const id of line.split(/[,\s]+/).filter(Boolean)) {
      const lacks = /^[\p{L}\p{N}_-]+$/u.test(id) ? check(id) : "no such sheet";
      if (lacks) return `the decision sheet ${id} is not ready: ${lacks}. ${how}`;
    }
  }
  return "";
}

// gone: the texts a change takes off the screen. Each needs the owner's own words and the id of the message that holds them, or the text
// that replaced it. This program cannot open the message: made-up words or a wrong id pass, and the checker has to compare the two.
export function removalRefusal(body, gone) {
  const how =
    'Put a line for them in the PR text: "Removed: <keys, * at the end for a group> | 「<his words, copied>」 | <cmsg_… of that message, or a link with it>". He has not said it? Ask him first. ' +
    'Only written differently: "Reworded: <the old keys> | <what replaced them>"';
  const answered = new Set();
  for (const line of linesOf(body, "Reworded")) {
    const [names, by = ""] = line.split(/[|｜]/).map(part => part.trim());
    if (by.length >= 10 && !/^<.*>$/.test(by)) for (const key of gone.filter(naming(names))) answered.add(key);
  }
  for (const line of linesOf(body, "Removed")) {
    const keys = gone.filter(naming(line.split(/[|｜]/)[0]));
    if (!keys.length) continue;
    const words = /「([^」]+)」/.exec(line)?.[1].replace(/[^\p{L}\p{N}]/gu, "") ?? "";
    const lacks = words.length < 2 || /「\s*<.*>\s*」/.test(line) ? "without the owner's own words in 「」" : /cmsg_\w{20,}/.test(line) ? "" : "without the id of the owner's message (cmsg_…)";
    if (lacks) return `it takes ${keys.slice(0, 5).join(", ")} off the screen ${lacks}. ${how}`;
    for (const key of keys) answered.add(key);
  }
  const open = gone.filter(key => !answered.has(key));
  return open.length ? `it takes ${open.length} text(s) off the screen (${open.slice(0, 5).join(", ")}) and does not show that the owner agreed. ${how}` : "";
}

// The owner's four gates (.claude/skills/verify): a product change is handed in with what was seen when it was opened and when someone
// tried to break it. body: the PR text; files: its changed paths. It catches a gate that was left out, not one that is made up.
// Added lines that handle keys, the mouse or the trackpad: those behave differently on a Mac.
const HANDS = /^\+.*\b(keydown|keyup|metaKey|ctrlKey|wheel|pointer(down|move|up)|mouse(down|move|up)|dblclick|contextmenu|dragstart|scrollTop)\b/m;
export const forMac = files => files.some(file => /\.(ts|css)$/.test(file.filename) && !NOT_PRODUCT.test(file.filename) && HANDS.test(file.patch ?? ""));

// The one time the owner let a change in although its last round of testing found something. He picked 「開一次例外，先合併」 on
// 2026-12-24, on a card that said this program refuses it and that only this version of PR 835 gets through. The last round found no
// jump and no stop; it listed five other things, each played again on main (the table is in the text of PR 835): the switch under the
// legend, three times, and a template pressed twice came back there; the switch under the zoom controls did not. PR 802 repairs the switch.
// Only the "rounds" line is excused, and only while nothing outside these two files changed after `commit`.
export const EXCEPTION = { pr: 835, commit: "e7ad4c91c78fc589aa1171ff0742a8204428c98e", files: ["scripts/merge-pr.mjs", "tests/suites/ci-shard.cjs"] };

// since: GitHub's comparison of EXCEPTION.commit with the head of the PR.
export function excused(pr, since) {
  if (pr.number !== EXCEPTION.pr) return false;
  if (pr.head.sha === EXCEPTION.commit) return true;
  const { status, merge_base_commit: from, files = [] } = since ?? {};
  return status === "ahead" && from?.sha === EXCEPTION.commit && files.length > 0 && files.every(file => EXCEPTION.files.includes(file.filename) && file.status === "modified");
}

const testedLines = body => [...(body ?? "").replace(/\r/g, "").matchAll(/^Tested:[ \t]*(.+)$/gm)].map(([, line]) => line.split(/[|｜]/).map(part => part.trim()));

/** `onMain`: whether a commit is one of main's. */
export function marksRefusal(body, onMain) {
  const foreign = listedMarks(testedLines(body)).commits.find(commit => !onMain(commit));
  return foreign === undefined ? "" : `an old fault was played on ${foreign}, which is not a commit of main`;
}

export function testedRefusal(body, files, mac = false, roundsExcused = false) {
  if (files.every(file => NOT_PRODUCT.test(file))) return "";
  const how =
    'Go through .claude/skills/verify and put what you saw in the PR text: "Tested: opened | <did> | <saw> | Linux or Mac", "Tested: looked | <how many pictures, who looked at them> | <found, and what became of it>", "Tested: broke | <tried> | <happened>", "Tested: big | <cards, how many at once> | <happened>", ' +
    '"Tested: rounds | <number> | nothing". When main shows the same faults with the same steps: "Tested: rounds | <number> | <how many> old", and for each one the line node scripts/wander.mjs --old=<found.json> --main=<found.json> prints, with an owner. looked, broke and big may be "not needed: <why>"; a change nobody can see in a running Obsidian: "Tested: none - <why>"';
  const lines = testedLines(body);
  const none = lines.length === 1 && /^none\b[\s:-]*(.*)$/i.exec(lines[0][0]);
  if (none) return none[1].length >= 10 ? "" : `"Tested: none" needs a reason. ${how}`;
  const line = gate => lines.find(([name]) => name.toLowerCase() === gate)?.slice(1) ?? [];
  // Two Chinese characters can say it; the pattern's own <...> does not.
  const said = (text = "") => !/^<.*>$/.test(text) && text.replace(/\p{Script=Han}/gu, "xxx").length >= 6;
  const [did, saw, where = ""] = line("opened");
  if (!said(did) || !said(saw)) return `it does not say what was done and seen in a real Obsidian. ${how}`;
  if (!/\b(linux|mac)\b/i.test(where)) return `it does not say where it was opened, Linux or Mac. ${how}`;
  for (const [gate, lacks] of [["looked", "who looked at the pictures and what they found"], ["broke", "what was tried to break it"], ["big", "what a big map with many at once did"]]) {
    const [tried = "", happened] = line(gate), skipped = /^not needed\b[\s:-]*(.*)$/i.exec(tried);
    if (skipped ? !said(skipped[1]) : !said(tried) || !said(happened)) return `it does not say ${lacks}, or why that is not needed. ${how}`;
  }
  if (mac && !/\bmac\b/i.test(where) && !said(/^not seen\b[\s:-]*(.*)$/i.exec(line("mac")[0] ?? "")?.[1])) return "it changes keys, mouse or scrolling, and those count only when seen on a Mac: open it there too, or write \"Tested: mac | not seen: <why>\"";
  const [rounds = "", last = ""] = line("rounds");
  const empty = /^(nothing( broken)?|沒有(問題|壞掉?)?)[.。]?$/i.test(last);
  // The owner chose on 2026-12-24: a fault main has too does not stop a merge when each one is listed. checkMarks() asks GitHub whether the commits are main's.
  const old = /^([1-9]\d*) old$/i.exec(last);
  if (old && /^[1-9]\d*\b/.test(rounds)) {
    const { count, bad } = listedMarks(lines);
    if (bad !== null) return `the line of an old fault ("${bad}") lacks its play, the commit of main or an owner. ${how}`;
    if (count !== Number(old[1])) return `it says ${old[1]} old, and lists ${count}. ${how}`;
    return "";
  }
  if (!/^[1-9]\d*\b/.test(rounds) || !(empty || (roundsExcused && said(last)))) return `the last round of testing has to find nothing: repair, then go through it again. ${how}`;
  return "";
}

// Runs the team's own check on one sheet for real AI. read(path): a file on main of the team repository, or null.
export function checkSheet(id, read) {
  const sheet = read(`decisions/${id}.md`);
  const program = read("scripts/sheet.py");
  const origin = read("scripts/origin.py"); // looks up in this repository's history why each removed thing was made
  if (sheet === null || program === null) return `${sheet === null ? `decisions/${id}.md` : "scripts/sheet.py"} is not on main of vam-ai-team, or this login cannot read it`;
  if (!/^- \*\*這張單[^*]*\*\*[：:].*花用量/m.test(sheet)) return "it is not a sheet for real AI: 「這張單」 does not say 花用量";
  const dir = mkdtempSync(join(tmpdir(), "vam-sheet-"));
  try {
    writeFileSync(join(dir, "sheet.py"), program);
    if (origin !== null) writeFileSync(join(dir, "origin.py"), origin);
    writeFileSync(join(dir, "sheet.md"), sheet);
    const run = spawnSync("python3", [join(dir, "sheet.py"), "check", join(dir, "sheet.md"), "--at", "merge"], { encoding: "utf8", env: { ...process.env, VAM_PRODUCT: root } });
    if (run.status === 0) return "";
    return (run.stdout || run.stderr || String(run.error ?? "the check did not run")).trim().replace(/\n/g, "; ");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// What evidence.mjs reads from the team repository, and from the PR.
function teamIo(gh, read, pr) {
  const path = file => file.split("/").map(encodeURIComponent).join("/");
  const size = file => {
    try { return gh(`${TEAM}/${path(file)}`).size ?? null; } catch { return null; }
  };
  const history = file => gh(`repos/kevcltsai/vam-ai-team/commits?path=${path(file)}&per_page=5`).map(item => item.commit.committer.date);
  return { read, size, history, ...pr };
}

// The files that test-push.mjs, as it is at the PR's head, names neither as a push check nor as CI only.
export const unknownTo = (pushSource, files) => files.filter(file => !pushSource.includes(`"${file}"`));

// The push check leaves the slow tests of the screens to CI, and CI has not seen the two together: #981 opened a window by the place of
// its button and #982 put a button before it. Each was green, main was not.
export const SCREEN_TESTS = ["tests/steps-screens.cjs", "tests/steps-screen-contrast.cjs", "tests/steps-screen-cover.cjs"];
const TOGETHER = ["sh", "-c", `npm run verify:push && node --test --test-reporter=dot ${SCREEN_TESTS.join(" ")}`];

// Checks the result of merging `base` into `head`, in a throwaway worktree. Returns "" or why it must not be merged.
export function checkMerged(repo, head, base, check = TOGETHER) {
  const dir = mkdtempSync(join(tmpdir(), "vam-merge-pr-"));
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  try {
    if (git(repo, "worktree", "add", "-q", "--detach", dir, head).status) return `could not check out ${head}`;
    if (git(dir, "-c", "user.name=merge-pr", "-c", "user.email=merge-pr@localhost", "merge", "-q", "--no-verify", "--no-edit", base).status) return "it conflicts with main. Run: git fetch origin main && git merge origin/main, solve it, push";
    if (git(dir, "diff", "--quiet", git(repo, "rev-parse", "HEAD").stdout.trim(), "--", "package-lock.json").status) return "its packages differ from this checkout. Run it from the PR's branch, up to date with main, after npm ci";
    symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
    return spawnSync(check[0], check.slice(1), { cwd: dir, stdio: "inherit" }).status ? "together with the latest main it fails the push check or the screen tests above. Merge origin/main into the branch, fix it and push" : "";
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
  const files = [];
  for (let page = 1; files.length === (page - 1) * 100; page++) files.push(...gh(`${repo}/pulls/${number}/files?per_page=100&page=${page}`));
  const read = path => {
    try { return Buffer.from(gh(`${TEAM}/${path.split("/").map(encodeURIComponent).join("/")}`).content, "base64").toString("utf8"); } catch { return null; }
  };
  const words = files.find(file => file.filename === "i18n/zh-TW.ts");
  if (words && words.patch === undefined) return "GitHub does not show what it changes in i18n/zh-TW.ts, so what it takes off the screen cannot be checked. Split it";
  const unpaid = usageRefusal(pr.body, files.map(file => file.filename), id => checkSheet(id, read));
  if (unpaid) return unpaid;
  const unagreed = removalRefusal(pr.body, goneKeys(words?.patch ?? ""));
  if (unagreed) return unagreed;
  const at = (ref, file = INVENTORY) => { try { return Buffer.from(gh(`${repo}/contents/${file}?ref=${ref}`).content, "base64").toString("utf8"); } catch (error) { if (/HTTP 404/.test(`${error.stderr}`)) return null; throw error; } };
  if (files.some(file => file.filename === INVENTORY || file.previous_filename === INVENTORY)) {
    const lost = goneRefusal(pr.body, at(gh(`${repo}/compare/main...${pr.head.sha}`).merge_base_commit.sha), at(pr.head.sha));
    if (lost) return lost;
  }
  if (files.some(file => file.filename === TOO_FAINT || file.previous_filename === TOO_FAINT)) {
    const fainter = faintRefusal(at(gh(`${repo}/compare/main...${pr.head.sha}`).merge_base_commit.sha, TOO_FAINT), at(pr.head.sha, TOO_FAINT));
    if (fainter) return fainter;
  }
  const uncounted = beforeRefusal(pr.body, files.some(file => !NOT_PRODUCT.test(file.filename)));
  if (uncounted) return uncounted;
  const exception = pr.number === EXCEPTION.pr && excused(pr, gh(`${repo}/compare/${EXCEPTION.commit}...${pr.head.sha}`));
  const untested = testedRefusal(pr.body, files.map(file => file.filename), forMac(files), exception);
  if (untested) return untested;
  const unproven = marksRefusal(pr.body, commit => ["ahead", "identical"].includes(gh(`${repo}/compare/${commit}...main`).status));
  if (unproven) return unproven;
  const unasked = textRefusal(pr.body, newKeys(words?.patch ?? ""));
  if (unasked) return unasked;
  const fixed = fixedLines(pr.body, files.some(file => !NOT_PRODUCT.test(file.filename)));
  if (fixed.why) return fixed.why;

  const changelog = at(pr.head.sha, "CHANGELOG.md"), manifest = at(pr.head.sha, "manifest.json");
  const version = files.some(file => file.filename === "manifest.json") && JSON.parse(manifest).version;
  const release = Boolean(version) && version !== JSON.parse(at("main", "manifest.json")).version;
  const io = teamIo(gh, read, {
    started: gh(`${repo}/pulls/${number}/commits?per_page=1`)[0].commit.committer.date,
    changedSince: commit => {
      try {
        const { status, files: changed = [] } = gh(`${repo}/compare/${commit}...${pr.head.sha}`);
        // GitHub lists at most 300 files: past that, which ones changed is not known.
        return ["ahead", "identical"].includes(status) && changed.length < 300 ? changed.map(file => file.filename) : null;
      } catch { return null; }
    }
  });
  const unshown = evidenceRefusal(pr.body, files, io, release);
  if (unshown) return unshown;
  if (release) {
    const onMain = commit => ["ahead", "identical"].includes(gh(`${repo}/compare/${commit}...main`).status);
    const unbacked = releaseRefusal(pr.body, changelogSection(changelog, version), io, onMain);
    if (unbacked) return unbacked;
  }

  const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const failed = gh(`${repo}/actions/workflows/ci.yml/runs?status=failure&created=%3E%3D${since}&per_page=100`).workflow_runs;
  const filesOf = async list => [...new Set((await Promise.all(list.map(run => failuresOfRun(run.id)))).flatMap(result => result.files))];
  const source = Buffer.from(gh(`${repo}/contents/scripts/test-push.mjs?ref=${pr.head.sha}`).content, "base64").toString("utf8");
  const own = unknownTo(source, await filesOf(failed.filter(run => run.head_branch === pr.head.ref)));
  // Other branches' logs are only read when this branch has a failure the push check does not know.
  const others = own.length ? await filesOf(failed.filter(run => run.head_branch !== pr.head.ref).slice(0, 60)) : [];
  const missing = own.filter(file => others.includes(file));
  if (missing.length) return `these tests keep failing in CI and the push check does not know them. Run, commit and push: ${missing.map(file => `node scripts/test-push.mjs --add ${file}`).join(" && ")}`;

  if (fixed.plays.length) {
    git("fetch", "-q", "origin", "main", `refs/pull/${number}/head`);
    const unseen = unprovenBy(root, pr.head.sha, "origin/main", fixed.plays);
    if (unseen) return unseen;
  }
  for (const line of fixed.unproven) process.stdout.write(`merge-pr: no test keeps this from coming back: ${line}\n`);

  // main may move while the merged result is checked; then the newer one is checked, once more.
  for (let tested = "", tries = 0; ; tries++) {
    git("fetch", "-q", "origin", "main", `refs/pull/${number}/head`);
    const base = git("rev-parse", "origin/main");
    const behind = Number(git("rev-list", "--count", `${pr.head.sha}..${base}`));
    if (checkOnly) return void process.stdout.write(`merge-pr: #${number} is ready${behind ? `; main has ${behind} newer commit(s), so the merge first checks the two together` : ""}. Not merged (--check).\n`);
    if (!behind || tested === base) break;
    if (tries === 2) return "main moved twice during the check. Try again";
    process.stdout.write(`merge-pr: main has ${behind} newer commit(s); checking #${number} together with ${base.slice(0, 9)}. This can take 20 minutes; until "merged" stands here, nothing is merged\n`);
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
