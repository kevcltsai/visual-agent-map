// The same function does the same whichever entry starts it (the owner, 2026-12-30: 「所有的功能, 不管入口是什麼 功能應該都要一樣」).
// Ten of 46 functions did not: the AI menu, the AI chat, the import window and the retry buttons each had a way of their own.
// So every action of a card (CARD_ACTIONS), of the AI chat and every command stands in scripts/entries.json, under the function it
// starts; the method they share is called only from the files listed there; and a difference says which kind it is and why.
// Part of `npm run lint`. Not seen: a button that is none of these three, and whether a reason is true: the review looks at those.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { productFiles } from "./check-quiet-limits.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const LIST = "scripts/entries.json";
const KINDS = {
  scope: "one card, or the picked ones or all",
  asks: "it asks before it starts, or starts at once",
  owner: "the owner wanted it so: his words or his rule in `said`"
};

const strings = text => [...text.matchAll(/"([\w-]+)"/g)].map(match => match[1]);
const between = (code, from, to) => {
  const at = code.indexOf(from);
  if (at < 0) throw new Error(`check-entries: "${from.trim()}" is gone; say in scripts/check-entries.mjs where the list stands now.`);
  return code.slice(at + from.length, code.indexOf(to, at + from.length));
};
/** Every entry the program itself lists. `files`: name -> text. */
export function programEntries(files) {
  const all = new Set();
  const add = (kind, ids) => ids.forEach(id => all.add(`${kind}:${id}`));
  add("card", strings(between(files.get("experiences/visual-map/card-actions.ts"), "export type CardActionId =", ";")));
  const chat = files.get("core/steps/map-chat/step.ts");
  add("chat", strings(between(chat, "export const MAP_CHAT_ACTION_KINDS = [", "]")).filter(id => id !== "run_map_action"));
  add("chat", strings(between(chat, "export const MAP_RUN_ACTIONS = [", "]")));
  for (const code of files.values()) {
    for (const [, ids] of code.matchAll(/\baddCommand\(\{\s*id: ([^,\n]+),/g)) add("command", strings(ids));
    add("command", [...code.matchAll(/\baddLocalizedCommand\(\s*"([\w-]+)"/g)].map(match => match[1]));
    add("command", [...code.matchAll(/\bcommandId: "([\w-]+)"/g)].map(match => match[1]));
  }
  return all;
}

/** `list`: entries.json; `files`: name -> text; `before`: entries.json where the branch left main, if it was there; `version`: the plugin's. */
export function findEntryProblems({ list, files, before, version = "0.0.0", exists = () => true }) {
  const problems = [], known = programEntries(files), listed = new Set(list.alone), names = new Set(), shared = new Set();
  for (const item of list.functions) {
    const at = `${LIST} "${item.name}"`;
    if (names.has(item.name)) problems.push(`${at} stands there twice.`);
    names.add(item.name);
    if (item.entries.length < 2) problems.push(`${at} has one entry: it belongs in "alone".`);
    for (const entry of item.entries) { listed.add(entry); shared.add(entry); }
    for (const { entry, kind, why = "", said = "" } of item.differs ?? []) {
      if (!item.entries.includes(entry)) problems.push(`${at}: "${entry}" differs but is none of its entries.`);
      if (!Object.hasOwn(KINDS, kind)) problems.push(`${at}: "${entry}" may differ only as ${Object.entries(KINDS).map(([name, text]) => `"${name}" (${text})`).join(", ")}. Anything else is made the same.`);
      if (why.trim().length < 12) problems.push(`${at}: say in a few words why "${entry}" differs.`);
      if (kind === "owner" && !(/「.+」/.test(said) && /cmsg_\w{20}/.test(said))) problems.push(`${at}: "${entry}" needs his words 「…」 and the cmsg_… id of the message in "said".`);
    }
    for (const file of item.test ?? []) if (!exists(file)) problems.push(`${at}: ${file} is not there.`);
    for (const [start, allowed] of Object.entries(item.start ?? {})) {
      const callers = [...files].filter(([, code]) => new RegExp(`\\.${start}\\(`).test(code.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, ""))).map(([file]) => path.basename(file));
      if (!callers.length) problems.push(`${at}: nothing calls ${start}() any more; name what they all go through now.`);
      for (const file of callers) if (!allowed.includes(file)) problems.push(`${file} calls ${start}() itself. ${item.name} has its entries in ${LIST}: start it the way they do, or add the file there with its entry when it does exactly the same.`);
      for (const file of allowed) if (!callers.includes(file)) problems.push(`${at}: ${file} does not call ${start}(); take it off.`);
    }
  }
  for (const entry of list.alone) if (shared.has(entry)) problems.push(`${LIST}: "${entry}" is in "alone" and under a function.`);
  for (const entry of known) if (!listed.has(entry)) problems.push(`"${entry}" is new. Does another entry do this already? Then start that one's function and list it there in ${LIST}; if nothing else does it, put it in "alone".`);
  for (const entry of listed) if (/^(?:card|chat|command):/.test(entry) && !known.has(entry)) problems.push(`${LIST}: "${entry}" is not in the program any more.`);
  for (const { function: name, what = "", until } of list.old) {
    if (!names.has(name)) problems.push(`${LIST} "old": no function is called "${name}".`);
    if (until && !(version.localeCompare(until, "en", { numeric: true }) < 0)) problems.push(`${LIST} "old": "${what}" was to be made the same by ${until}, and this is ${version}. Do it now, or ask the owner.`);
    if (before && !before.old.some(item => item.what === what)) problems.push(`${LIST} "old" takes nothing new: make "${what}" the same instead.`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files } = productFiles();
  const list = JSON.parse(readFileSync(path.join(root, LIST), "utf8"));
  let before;
  try {
    before = JSON.parse(execFileSync("git", ["show", `origin/main:${LIST}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch { /* not on main yet, or a clone without it */ }
  const { version } = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
  const problems = findEntryProblems({ list, files, before, version, exists: file => existsSync(path.join(root, file)) });
  if (problems.length) {
    console.error(problems.map(problem => `entries: ${problem}`).join("\n"));
    process.exitCode = 1;
  } else process.stdout.write(`entries: ${list.functions.length} functions with more than one entry, ${list.old.length} differences from before not explained yet.\n`);
}
