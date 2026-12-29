// node scripts/merge-pr.mjs <PR number> [--check]: squash-merges a PR only when its head has a green full CI run and, if main moved
// since, the two merged together pass the push check. Two PRs that are each green can break main together (#721 and #722 each grew one
// file; the sum passed its line limit), and CI tests a branch as it is, not as it will be after the merge. A full CI run of every
// combination would never end while main moves every few minutes; the full run on main after the merge covers the rest. It also refuses
// while a test file that failed on this branch and on another one within 14 days is unknown to the push check (scripts/test-push.mjs),
// so a repeated failure becomes a check before the work lands, while real AI was run without a complete sheet ("Real AI:" line), while a text is taken off the screen without the owner's own words ("Removed:" line), while a new text on the screen has no answer to the three questions ("Text:" line), while a repair names no test that fails without it ("Fixed:" lines, fixed.mjs), while a product change has no agreed list of tests that all passed, each with a screenshot ("Acceptance:" line), and while a new version has a sentence of release notes with no such test behind it ("Release acceptance:" line; evidence.mjs). Exit 1 with the next step when the PR is not ready.
// --check only says whether it would merge. Run it in the background: the check of the merged result took 4 to 6 minutes, and 18 with
// 14 Fixed: lines to replay and break-tests (2026-12-27); one cut off after 10 merges nothing and says nothing.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { failuresOfRun } from "./ci-repeat-failures.mjs";
import { changelogSection } from "./changelog-section.mjs";
import { evidenceRefusal, inProduct, releaseRefusal } from "./evidence.mjs";
import { NOT_PRODUCT, fixedLines, unprovenBy } from "./fixed.mjs";
import { INVENTORY, beforeRefusal, goneRefusal } from "./screens.mjs";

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

// Added lines that handle keys, the mouse or the trackpad: those behave differently on a Mac.
const HANDS = /^\+.*\b(keydown|keyup|metaKey|ctrlKey|wheel|pointer(down|move|up)|mouse(down|move|up)|dblclick|contextmenu|dragstart|scrollTop)\b/m;
// GitHub leaves out the patch of a very large diff: what it does with hands is then not known, so it counts.
export const forMac = files => files.some(file => /\.(ts|css)$/.test(file.filename) && !NOT_PRODUCT.test(file.filename) && !/^i18n\//.test(file.filename) && (file.patch === undefined ? file.changes > 0 : HANDS.test(file.patch)));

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

// Whether a change to the product has to wait: main holds a version that has no tag yet. The step back to a version that is out does not.
export function holdsForTag(files, before, version, tagged) {
  if (!files.some(file => inProduct(file.filename)) || tagged(before)) return false;
  return !(version !== before && files.some(file => file.filename === "manifest.json") && tagged(version));
}

// What evidence.mjs reads from the team repository, and from the PR. Only "there is no such file" is null; any other failure stops the merge.
export function teamIo(gh, pr) {
  const path = file => file.split("/").map(encodeURIComponent).join("/");
  const found = new Map();
  const file = (name, ref) => {
    const url = `${TEAM}/${path(name)}${ref ? `?ref=${ref}` : ""}`;
    if (!found.has(url)) {
      try { const item = gh(url); found.set(url, Array.isArray(item) ? null : item); } catch (error) { if (!/HTTP 404/.test(`${error.stderr}`)) throw error; found.set(url, null); }
    }
    return found.get(url);
  };
  // Over 1 MB GitHub leaves the content out; the blob still has it.
  const read = (name, ref) => {
    const item = file(name, ref);
    if (!item) return null;
    const { content } = item.content || !item.size ? item : gh(`repos/kevcltsai/vam-ai-team/git/blobs/${item.sha}`);
    return Buffer.from(content ?? "", "base64").toString("utf8");
  };
  const size = name => file(name)?.size ?? null;
  const sha = name => file(name)?.sha ?? null;
  // Newest first from GitHub; a list's history is far shorter than a page.
  const past = new Map();
  const history = name => {
    if (!past.has(name)) past.set(name, gh(`repos/kevcltsai/vam-ai-team/commits?path=${path(name)}&per_page=100`).reverse().map(item => ({ sha: item.sha, date: item.commit.committer.date })));
    return past.get(name);
  };
  return { read, size, sha, history, ...pr };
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
  const unasked = textRefusal(pr.body, newKeys(words?.patch ?? ""));
  if (unasked) return unasked;
  const fixed = fixedLines(pr.body, files.some(file => !NOT_PRODUCT.test(file.filename)));
  if (fixed.why) return fixed.why;

  const changelog = at(pr.head.sha, "CHANGELOG.md"), version = JSON.parse(at(pr.head.sha, "manifest.json")).version;
  const before = JSON.parse(at("main", "manifest.json")).version;
  // A new version, or other release notes for one that has no tag yet.
  const notes = text => { try { return changelogSection(text, version); } catch { return ""; } };
  const tagged = (name = version) => { try { gh(`${repo}/git/ref/tags/${name}`); return true; } catch (error) { if (/HTTP 404/.test(`${error.stderr}`)) return false; throw error; } };
  // Its own change of the version (an old branch is not a release), and not a step back to one that is out already.
  const bumped = version !== before && files.some(file => file.filename === "manifest.json") && !tagged();
  const release = bumped || (files.some(file => file.filename === "CHANGELOG.md") && notes(changelog) !== notes(at("main", "CHANGELOG.md")) && !tagged());
  const compare = (from, to) => {
    try {
      const { status, files: changed = [] } = gh(`${repo}/compare/${from}...${to}`);
      // GitHub lists at most 300 files: past that, which ones changed is not known. A renamed file counts under both names.
      return { status, files: changed.length < 300 ? changed.flatMap(file => file.previous_filename ? [file.filename, file.previous_filename] : [file.filename]) : null };
    } catch (error) { if (/HTTP 404/.test(`${error.stderr}`)) return null; throw error; }
  };
  // A branch from before the gate changed would be judged by the old program. A change to the gate itself runs its own.
  const gate = ["scripts/merge-pr.mjs", "scripts/evidence.mjs", "scripts/fixed.mjs", "scripts/screens.mjs"];
  git("fetch", "-q", "origin", "main");
  const untouched = gate.filter(name => !files.some(file => file.filename === name));
  if (untouched.length && git("diff", "--name-only", "origin/main", "--", ...untouched))
    return "this checkout's merge program differs from the one on main. Run it from a checkout that is up to date with main";
  const commits = [];
  for (let page = 1; commits.length === (page - 1) * 100; page++) commits.push(...gh(`${repo}/pulls/${number}/commits?per_page=100&page=${page}`));
  const dates = new Map();
  const io = teamIo(gh, {
    // The author's date: a rebase or an amend keeps it.
    started: commits.map(item => item.commit.author.date).sort()[0],
    date: commit => {
      if (!dates.has(commit)) try { dates.set(commit, gh(`${repo}/commits/${commit}`).commit.committer.date); } catch (error) { if (!/HTTP (404|422)/.test(`${error.stderr}`)) throw error; dates.set(commit, null); }
      return dates.get(commit);
    },
    changedSince: commit => { const found = compare(commit, pr.head.sha); return found && ["ahead", "identical"].includes(found.status) ? found.files : null; },
    changedAt: commit => compare("main", commit)?.files ?? null
  });
  // A list that is shaped wrong stops the merge with what broke, not with a crash.
  const judged = check => { try { return check(); } catch (error) { if (error.stderr) throw error; return `a list or a table of evidence is not shaped as evidence.mjs says (${error.message})`; } };
  const unshown = judged(() => evidenceRefusal(pr.body, files, io, { release: bumped, forMac: forMac(files) }));
  if (unshown) return unshown;
  if (release) {
    if (gh(`${repo}/compare/${pr.head.sha}...main`).ahead_by) return "a version or its release notes can only go in on top of the latest main: merge origin/main, walk through the main flows again, push";
    const onMain = commit => ["ahead", "identical"].includes(compare(commit, "main")?.status);
    // What the changes of this version did not try, from the lists their texts name.
    const last = gh(`${repo}/releases/latest`).tag_name, merged = [];
    const since = [];
    for (let page = 1; since.length === (page - 1) * 100; page++) since.push(...gh(`${repo}/compare/${last}...main?per_page=100&page=${page}`).commits);
    for (const { commit } of since) {
      const [, change] = /\(#(\d+)\)$/.exec(commit.message.split("\n")[0]) ?? [];
      if (change) merged.push(...[...(gh(`${repo}/pulls/${change}`).body ?? "").replace(/\r/g, "").matchAll(/^Acceptance:[ \t]*(?![Nn]one\b)(\S+)/gm)].map(([, list]) => list));
    }
    const unbacked = judged(() => releaseRefusal(pr.body, changelogSection(changelog, version), io, onMain, merged));
    if (unbacked) return unbacked;
  } else if (holdsForTag(files, before, version, tagged)) {
    return `${before} is on main and has no tag yet: what goes in now would be released without the walk through the main flows. Merge after the tag`;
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
    if (!behind) break;
    if (release) return "main moved during the check, and a version can only go in on top of the latest main: merge origin/main, walk through the main flows again, push";
    if (tested === base) break;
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
