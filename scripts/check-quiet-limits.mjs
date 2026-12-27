// A limit in the program may not cut in silence (the owner, 2026-12-27: a fault that was found must not come back in another place). Things
// were left out without a word again and again: 60 cards of a paste, 500 notes of a vault, pages of a PDF, sources of a card. This check stops a
// new limit until a comment on the line above it says which it is:
//   // Cut: says ui.key_of_the_text     the user is told, with that text of i18n/en.ts
//   // Cut: inside, <why nothing of the user's is missing afterwards>
// A limit: a number constant named MAX, LIMIT, CAP, MOST, KEEP, KEPT or TOP, `slice(0, n)` with a number or a constant of another name,
// and `if (x.length >= 60) break`. One made smaller counts as new.
// Part of `npm run lint`. Only what is new since origin/main (or --base=<ref>) needs the line; how many older ones have none is printed.
// Not seen: a limit written another way (a loop that stops, a prompt that asks for five, a setting `max: 300`, `slice(0, n)` with a variable), and whether the text
// really shows at the moment something is cut: that is for the test of the change.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRODUCT = name => /\.ts$/.test(name) && !/^(?:tests|i18n|scripts|docs)\/|\.d\.ts$|generated/.test(name);
/** Sizes on the screen, times and degrees leave nothing out. */
const NOT_A_COUNT = /WIDTH|HEIGHT|ZOOM|SCALE|_PX|_MS$|SECONDS|MINUTES|RATIO|SCORE|TIMEOUT|RADIUS|GAP|SIZE_PX/;
const COMMENT = /\/\/ Cut: (?:says (ui\.[\w.]+)|inside, (.+))\s*$/;

const COUNTED = name => /(?:^|_)(?:MAX|MAXIMUM|LIMIT|LIMITS|CAP|MOST|KEEP|KEPT|TOP)(?:_|$)/.test(name) && !NOT_A_COUNT.test(name);
/** The first letters of a made-up name or of a date. */
const NO_CONTENT = /(?:toISOString\(\)|randomUUID\(\)|digest\([^)]*\))$/;

/** The limits of one file: what identifies one (not its place, so that moved code is no new limit), its line and what is said about it. */
export function limitsOf(code) {
  const lines = code.split("\n"), found = [];
  lines.forEach((line, at) => {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
    const bare = line.replace(/\s\/\/ .*$/, ""), ids = [];
    for (const [, name, much] of bare.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=\s*([0-9][\d_.]*)/g))
      if (COUNTED(name)) ids.push({ id: name, much: Number(much.replaceAll("_", "")) });
    // One that uses such a constant is spoken for where the constant stands.
    for (const [all, before, much] of bare.matchAll(/(.{0,40})\.slice\(\s*0\s*,\s*(\d[\d_]*|[A-Z][A-Z0-9_.]*)\s*\)/g))
      if (much !== "0" && much !== "1" && !NO_CONTENT.test(before) && !(/^[A-Z]/.test(much) && COUNTED(much.split(".").at(-1)))) ids.push({ id: all.trim().replace(/\s+/g, " ") });
    for (const [all] of bare.matchAll(/[\w.]+\.length\s*>=?\s*\d[\d_]+\)\s*(?:break|continue|return)\b/g)) ids.push({ id: all.replace(/\s+/g, " ") });
    if (!ids.length) return;
    const said = COMMENT.exec(lines[at - 1] ?? "");
    for (const one of ids) found.push({ ...one, line: at + 1, key: said?.[1], inside: said?.[2] });
  });
  return found;
}

/** `files` and `before`: name -> text; `before` is missing when nothing can be compared. */
export function findQuietLimits({ files, before, english }) {
  const problems = [], old = new Map();
  for (const code of before?.values() ?? []) for (const { id, much = 0 } of limitsOf(code)) old.set(id, [...(old.get(id) ?? []), much]);
  let silent = 0;
  const all = [...files].flatMap(([file, code]) => limitsOf(code).map(limit => ({ ...limit, file })));
  const used = key => [...files.values()].some(code => code.replace(/^\s*\/\/.*$|\/\/ Cut: .*$/gm, "").includes(`"${key}"`));
  // Those with a line first: of two alike the one that says nothing is the old one only when there was an old one.
  for (const { file, line, id, much = 0, key, inside } of all.sort((a, b) => Number(!!(b.key || b.inside)) - Number(!!(a.key || a.inside)))) {
    const where = `${file}:${line} ${id}`;
    if (key && (!english.includes(`"${key}"`) || !used(key))) problems.push(`${where}: ${key} ${english.includes(`"${key}"`) ? "is not shown anywhere" : "is no text of i18n/en.ts"}.`);
    else if (inside && inside.trim().length < 12) problems.push(`${where}: say why nothing of the user's is missing afterwards.`);
    if (key || inside) continue;
    // The same limit may move or let more through; one that lets less through is a new one.
    const was = old.get(id) ?? [], same = was.findIndex(value => value <= much);
    if (!before) silent++;
    else if (same >= 0) { was.splice(same, 1); silent++; }
    else problems.push(`${where} is a new limit. What it leaves out, the user must be told: write "// Cut: says ui.<key>" above it, with the text that tells it, or "// Cut: inside, <why nothing of the user's is missing afterwards>".`);
  }
  return { problems, silent, all: all.length };
}

const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
/** The product's files now and at the point where this branch left `ref`; `before` is missing in a clone without it. */
export function productFiles(ref = "origin/main") {
  const names = git(["ls-files", "-co", "--exclude-standard", "*.ts"]).split("\n").filter(PRODUCT);
  const files = new Map(names.flatMap(name => { try { return [[name, readFileSync(path.join(root, name), "utf8")]]; } catch { return []; } }));
  let before;
  try {
    const from = git(["merge-base", ref, "HEAD"]).trim();
    const there = git(["ls-tree", "-r", "--name-only", from]).split("\n").filter(PRODUCT);
    const changed = new Set(git(["diff", "--name-only", from]).split("\n"));
    before = new Map(there.map(name => [name, changed.has(name) ? git(["show", `${from}:${name}`]) : files.get(name) ?? ""]));
  } catch { /* no such ref here: a clone without origin/main */ }
  return { files, before };
}
export function checkQuietLimits(ref) {
  const { files, before } = productFiles(ref);
  return { ...findQuietLimits({ files, before, english: readFileSync(path.join(root, "i18n/en.ts"), "utf8") }), compared: !!before };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { problems, silent, all, compared } = checkQuietLimits(process.argv.find(arg => arg.startsWith("--base="))?.slice("--base=".length));
  if (problems.length) {
    console.error(problems.map(problem => `quiet-limits: ${problem}`).join("\n"));
    process.exitCode = 1;
  } else process.stdout.write(`quiet-limits: ${all} limits, ${silent} older ones do not say what they leave out${compared ? "" : " (origin/main is missing: new ones were not looked for)"}.\n`);
}
