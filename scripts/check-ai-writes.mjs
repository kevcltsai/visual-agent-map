#!/usr/bin/env node
/**
 * Every place where the program puts words into a note, a file or an editor is listed in scripts/ai-writes.json: `entries` has one line
 * for each thing an AI writes (tests/support-ai-writes.cjs drives each of them), `files` says for every file with such a call how many
 * it has and, when no AI words go through it, whose words they are. A new one stops here until somebody has said whose words it writes.
 *
 * What an AI wrote goes through one door: a card through the repository with `aiDetail`, `rejectAiCard`, `byAi` or `words: "ai"`, any
 * other file through `guardGivenMedia`, `guardEditedRange` or `inertChange`, a title through `sanitizeModelTitle`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const LIST = "scripts/ai-writes.json";
const TOPS = ["ai", "core", "experiences", "i18n"];
/** A call that writes: of a note, of a new note, of a file, of an open editor. Names a comment or an interface holds are no calls. */
const WRITES =
  /(?<!(?:function|async|private|protected|public)\s+)(?:\.(?:updateNote|updateNoteGuarded|updateNoteRawGuarded|updatePlanBlock|createNote)|\b(?:vault|cardVault\([^()]*(?:\([^()]*\))?[^()]*\))\s*(?:\.adapter\s*)?[!?]?\.(?:create|process|modify|append|write)|\.(?:replaceSelection|replaceRange)|\.dispatch(?=\(\{\s*changes))\s*(?:<[^()]*>)?\(/g;
const withoutComments = text =>
  text.replace(/\/\*[\s\S]*?\*\/|(?<=^|[\s;{}(,])\/\/[^\n]*/g, part => part.replace(/[^\n]/g, " "));

/** The writes in a source text. */
export const writesIn = text => [...withoutComments(text).matchAll(WRITES)].length;

function sources(root) {
  const found = readdirSync(root)
    .filter(name => name.endsWith(".ts") && !name.endsWith(".d.ts"))
    .map(name => join(root, name));
  const walk = folder => {
    for (const item of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, item.name);
      if (item.isDirectory()) walk(path);
      else if (item.name.endsWith(".ts") && !/\.(?:d|generated|test)\.ts$/.test(item.name)) found.push(path);
    }
  };
  for (const top of TOPS) walk(join(root, top));
  return found.map(path => relative(root, path).split(sep).join("/"));
}

/** What is wrong, a line each; `read` gives the text of a file. */
export function problemsOf(list, files, read) {
  const problems = [];
  const said = new Map(Object.entries(list.files ?? {}));
  const entries = list.entries ?? [];
  const ids = new Set();
  for (const { id, name, file, what } of entries) {
    if (!id || !name || !file || !["text", "long", "title"].includes(what)) problems.push(`entry ${id ?? "?"}: needs id, name, file and what (text, long or title)`);
    if (ids.has(id)) problems.push(`entry ${id}: twice`);
    ids.add(id);
    if (file && !files.includes(file)) problems.push(`entry ${id}: there is no ${file}`);
  }
  for (const file of files) {
    const writes = writesIn(read(file));
    const row = said.get(file);
    said.delete(file);
    if (!writes && !row) continue;
    if (!row) problems.push(`${file}: writes ${writes === 1 ? "once" : `${writes} times`} and is not listed`);
    else if (row.writes !== writes) problems.push(`${file}: writes ${writes} times, the list says ${row.writes}`);
    else if (!row.ai && !row.whose?.trim()) problems.push(`${file}: say with "ai" or "whose" whose words it writes`);
  }
  for (const file of said.keys()) problems.push(`${file}: is listed and does not exist`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const read = file => readFileSync(join(root, file), "utf8");
  const files = sources(root);
  if (process.argv.includes("--count")) {
    for (const file of files) if (writesIn(read(file))) console.log(writesIn(read(file)), file);
    process.exit(0);
  }
  const problems = problemsOf(JSON.parse(read(LIST)), files, read);
  if (!problems.length) process.exit(0);
  console.error(`check-ai-writes: ${LIST} does not say whose words these write:\n${problems.map(line => `  ${line}`).join("\n")}`);
  console.error(`Words of an AI: make them text first (the top of this script says how), add a line to "entries" and its driver to tests/support-ai-writes.cjs.`);
  console.error(`Anything else: say in "files" whose words they are.`);
  process.exit(1);
}
