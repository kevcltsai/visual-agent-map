// Work that can be stopped says what becomes of it (the owner, 2026-12-27: a fault that was found must not come back in another place).
// Closing a tab, stopping, or going to another map in the middle of work lost what was written or paid for, again and again, because
// each new kind of work was made without asking that. So a new `new AbortController()` needs a comment on the line above it:
//   // Stop: told by <name>, keeps <what>    it ends with the map's tab; <name> is what closed-with-work.ts asks (`outlineAi.task`), which tells the user
//   // Stop: goes on, <why>                  it does not need the view: closing or changing the map does not end it
//   // Stop: nothing lost, <why>             it holds nothing the user wrote, paid for or waits for
// Part of `npm run lint`. Only what is new since origin/main (or --base=<ref>) needs the line; how many older ones have none is printed.
// Not seen: whether the line is true (that is for the test of the change), work without an AbortController, and `new AbortController().signal`
// that is only handed on, which nobody can stop.
import { pathToFileURL } from "node:url";
import { productFiles } from "./check-quiet-limits.mjs";

const TOLD = "experiences/visual-map/closed-with-work.ts";
const COMMENT = /\/\/ Stop: (?:told by ([\w.]+), keeps (.+)|(goes on|nothing lost), (.+))$/;

/** The stoppable work one file starts: what identifies it (not its place, so that moved code is not new), its line and what is said. */
export function stopsOf(code) {
  const lines = code.split("\n");
  return lines.flatMap((line, at) => {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line) || !/new AbortController\(\)(?!\.signal)/.test(line)) return [];
    const said = COMMENT.exec((lines[at - 1] ?? "").trimEnd());
    return [{ id: line.trim().replace(/\s+/g, " "), line: at + 1, said: !!said, by: said?.[1], why: said?.[2] ?? said?.[4] }];
  });
}

/** `files` and `before`: name -> text; `before` is missing when nothing can be compared. */
export function findQuietStops({ files, before }) {
  const problems = [], told = (files.get(TOLD) ?? "").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
  const old = new Map([...(before ?? [])].map(([file, code]) => [file, stopsOf(code).map(stop => stop.id)])), open = [];
  let silent = 0, all = 0;
  for (const [file, code] of files) for (const { id, line, said, by, why } of stopsOf(code)) {
    all++;
    const where = `${file}:${line} ${id}`;
    if (by && !new RegExp(`\\.${by.replaceAll(".", "\\.")}(?![\\w.])`).test(told)) problems.push(`${where}: ${by} does not stand in ${TOLD}, so closing the map tells the user nothing.`);
    if (said && why.trim().length < 12) problems.push(`${where}: say in a few words what is kept, or why nothing is lost.`);
    if (said) continue;
    const was = old.get(file)?.indexOf(id) ?? -1;
    if (was >= 0) old.get(file).splice(was, 1);
    else open.push({ where, id });
    if (was >= 0 || !before) silent++;
  }
  // What is left of the older ones may have moved to another file.
  const moved = [...old.values()].flat();
  if (before) for (const { where, id } of open) {
    const from = moved.indexOf(id);
    if (from >= 0) { moved.splice(from, 1); silent++; continue; }
    problems.push(`${where} is new work that can be stopped. What if the user closes the map, goes to another one, or stops it halfway? Write above it "// Stop: told by <name in closed-with-work.ts>, keeps <what>", "// Stop: goes on, <why it does not need the view>" or "// Stop: nothing lost, <why>".`);
  }
  return { problems, silent, all };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const given = productFiles(process.argv.find(arg => arg.startsWith("--base="))?.slice("--base=".length)), { problems, silent, all } = findQuietStops(given);
  if (problems.length) {
    console.error(problems.map(problem => `quiet-stops: ${problem}`).join("\n"));
    process.exitCode = 1;
  } else process.stdout.write(`quiet-stops: ${all} kinds of work can be stopped, ${silent} older ones do not say what becomes of them${given.before ? "" : " (origin/main is missing: new ones were not looked for)"}.\n`);
}
