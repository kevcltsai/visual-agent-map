// Every mark VAM puts on the screen by itself says how it goes away (the owner, 2026-12-24: 16 things to look at, and no way to clear them).
// The program finds the text; nobody has to remember to list it. A text of a file that draws on the map, its cards or its bars must be in
// scripts/screen-marks.json: as a name or a fact, or as a mark with the way it ends. A mark that only tells something (`tell`) must name the
// control that clears all of them at once, and tests/steps-screen-marks.cjs then puts 1, 16 and 100 of them there and tries it.
// Part of `npm run lint` and of the check before a merge. A mark can not be added to the known red ones since origin/main (or --base=<ref>).
// `--list` prints what is not listed yet, by file.
// Why not one function every mark must go through: 236 files write on the screen, and moving them all would rewrite the product to get a check.
// Not seen here: a mark that is only an icon or a colour, a text written in the code itself, a known text shown in a new place, a new text in a
// file of "elsewhere", a mark listed as a name, a fact or a run (a reviewer sees that line), and whether a mark should be there at all.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIST = "scripts/screen-marks.json";
export const SCENES = "tests/steps-screen-marks.cjs";
/** Why the texts of a file are not looked at one by one. Nothing else counts as a reason. */
export const REASONS = {
  opened: "in a window, menu, panel or page the user opened, and gone when it is closed",
  chat: "part of the AI chat: a reply, or something the user put in the message",
  running: "only there while a run is going on, or in the notice that ends it",
  book: "the book bar, the book's pages and the book's run; looked at as one step of the book, not as marks on cards",
  own: "about something the user made or is doing by hand on the map: a line, a bracket, an anchor, a text, a selection"
};
const KINDS = ["tell", "act", "run"];

const say = file => file.replace("experiences/visual-map/", "");

const trees = new Map();
/** The syntax tree of a file; its test reads the same files many times. */
function treeOf(code) {
  if (!trees.has(code)) trees.set(code, ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true));
  return trees.get(code);
}

/** The interface texts a file can leave on the screen: not those of a notice that goes by itself, an error, a menu row or a label for hover. */
export function textsOf(code, english) {
  const source = treeOf(code);
  const found = new Set();
  const counts = key => /\{\d\}/.test(english[key]);
  const drawn = node => {
    let label = false;
    for (let at = node.parent; at; at = at.parent) {
      if (ts.isThrowStatement(at)) return false;
      if (ts.isPropertyAssignment(at) && /^["']?(?:title|aria-label|aria-description|placeholder|label)["']?$/.test(at.name.getText(source)) && !isValueOfMark(at, source)) label = true;
      if (ts.isCallExpression(at) || ts.isNewExpression(at)) {
        const name = at.expression.getText(source).split(".").pop();
        if (/notice$/i.test(name) || /Error$/.test(name)) return false;
        if (/^(?:setTitle|setName|setDesc|setButtonText|addItem|addCommand)$/.test(name)) return false;
        if (/^(?:setAttr|setAttribute|setTooltip|setPlaceholder)$/.test(name)) label = true;
      }
      if (ts.isClassDeclaration(at) && at.heritageClauses?.some(clause => /Modal|SettingTab/.test(clause.getText(source)))) return false;
    }
    return !label || counts(node.text);
  };
  const visit = node => {
    if (ts.isStringLiteralLike(node) && english[node.text] !== undefined && node.text.startsWith("ui.") && drawn(node)) found.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
/** `renderBackgroundStatus(parent, { title, value, review: { label } })` draws its title and its button. */
function isValueOfMark(property, source) {
  for (let at = property.parent; at; at = at.parent)
    if (ts.isCallExpression(at)) return /renderBackgroundStatus$/.test(at.expression.getText(source));
  return false;
}

/** Places that keep something on this device, notices that never go by themselves, and texts whose name is put together while it runs (not found by textsOf). */
export function keepersOf(code) {
  const source = treeOf(code);
  const out = { stored: 0, stays: 0, built: 0 };
  const visit = node => {
    if (ts.isTemplateHead(node) && node.text.startsWith("ui.")) out.built++;
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const name = node.expression.getText(source).split(/[?.]+/).pop();
      const args = node.arguments ?? [];
      if (name === "saveLocalStorage") out.stored++;
      if (name === "upgradeNotice" || (name === "Notice" && args[1]?.getText(source) === "0") || (name === "backgroundResultNotice" && args[2]?.getText(source) === "0")) out.stays++;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

export function readList(base = root) {
  return JSON.parse(readFileSync(path.join(base, LIST), "utf8"));
}
/** Every file that can write on the screen, with its code. The exported page has its own check (check-html-parity.mjs). */
export function screenFiles(base = root) {
  const names = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "experiences", "ui", "main.ts"], { cwd: base, encoding: "utf8" });
  return new Map(names.trim().split("\n").filter(name => name.endsWith(".ts") && !name.startsWith("experiences/sharing/"))
    .map(name => { try { return [name, readFileSync(path.join(base, name), "utf8")]; } catch { return [name, ""]; } }));
}
export function englishTexts(base = root) {
  const source = ts.createSourceFile("en.ts", readFileSync(path.join(base, "i18n/en.ts"), "utf8"), ts.ScriptTarget.Latest, true);
  const out = {};
  const visit = node => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.name)) out[node.name.text] = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const HOW = `Add it to ${LIST}: "names" (a button, a title, a state), "facts" (has a number and only describes the map; say why it needs no clearing), or "marks" (says something happened or wants attention; say how it ends).`;

export function findProblems({ files, english, list, scenes, base }) {
  const problems = [], unlisted = [];
  const elsewhere = new Map();
  for (const group of list.elsewhere) {
    if (!REASONS[group.why]) problems.push(`"${group.why}" is not a reason. Use one of: ${Object.keys(REASONS).join(", ")}.`);
    for (const file of group.files) {
      if (elsewhere.has(file)) problems.push(`${file} is listed twice in "elsewhere".`);
      if (!files.has(file)) problems.push(`${file} is in "elsewhere" but does not exist: take it off.`);
      elsewhere.set(file, group.why);
    }
  }
  const names = new Set(list.names), facts = new Set(Object.keys(list.facts)), marks = new Map();
  for (const mark of list.marks) for (const key of mark.keys) marks.set(key, mark);
  const where = new Map();
  for (const [file, code] of files) {
    if (elsewhere.has(file)) continue;
    for (const key of textsOf(code, english)) {
      where.set(key, file);
      if (marks.has(key) || facts.has(key)) continue;
      if (names.has(key)) {
        if (/\{\d\}/.test(english[key])) problems.push(`${key} has a number or a name in it, so it is no plain name: list it in "facts" with the reason why nobody has to clear it, or in "marks".`);
        continue;
      }
      unlisted.push({ file, key });
      problems.push(`${say(file)} shows ${english[key]} (${key}), and nothing says how it goes away. ${HOW}`);
    }
  }
  for (const key of [...names, ...facts, ...marks.keys()]) if (!where.has(key)) problems.push(`${key} is listed but no file that is looked at shows it: take it off the list.`);
  const all = [...names, ...facts, ...marks.keys()];
  for (const key of new Set(all.filter((each, i) => all.indexOf(each) !== i))) problems.push(`${key} is listed twice.`);
  for (const [key, why] of Object.entries(list.facts)) if (String(why).length < 8) problems.push(`${key}: say why nobody has to clear it.`);

  const ids = new Set();
  const was = new Map((base?.marks ?? []).map(mark => [mark.id, mark]));
  for (const mark of list.marks) {
    const name = `The mark "${mark.id}"`;
    if (ids.has(mark.id)) problems.push(`${name} is listed twice.`);
    ids.add(mark.id);
    if (!KINDS.includes(mark.kind)) problems.push(`${name} needs a "kind": tell (only tells something), act (something the user must decide or repair) or run (there while VAM works).`);
    if ((mark.what ?? "").length < 4) problems.push(`${name} needs "what": what it tells the user.`);
    if (was.get(mark.id)?.red && !mark.red && mark.kind !== "tell") problems.push(`${name} was red: calling it "${mark.kind}" does not clear it. Give it a way to clear all at once.`);
    for (const [key, why] of Object.entries(mark.notShown ?? {})) if (!mark.keys.includes(key) || String(why).length < 8) problems.push(`${name}: "notShown" names ${key}; it must be one of its keys and say why no scene shows it.`);
    // "Can not be tried" was accepted once, for what was there when this check was made. A new mark is made so that it can be tried.
    if (base && (mark.notTried || mark.red?.notTried) && !was.get(mark.id)?.notTried && !was.get(mark.id)?.red?.notTried) problems.push(`${name} is new and not tried: write a scene for it in ${SCENES}. "notTried" is only for the marks that were there before.`);
    for (const key of Object.keys(mark.notShown ?? {})) if (base && !was.get(mark.id)?.notShown?.[key]) problems.push(`${name}: ${key} is new, so a scene must show it. "notShown" is only for the texts that were there before.`);
    if (mark.red) {
      if (!mark.red.why || !mark.red.who) problems.push(`${name} is known to be red: say "why" and "who" repairs it.`);
      if (base && !was.get(mark.id)?.red) problems.push(`${name} can not be cleared and is new among the red ones: give it a way to clear all at once instead. Red marks can only become fewer.`);
      const more = mark.keys.filter(key => was.get(mark.id)?.red && !was.get(mark.id).keys.includes(key));
      if (more.length) problems.push(`${name} is red and says more than before (${more.join(", ")}): a new text needs a mark of its own that can be cleared.`);
      if (!scenes.has(mark.id) && !mark.red.notTried) problems.push(`${name} is red but ${SCENES} has no scene that shows it: write one, or say in "notTried" why it can not be tried.`);
      continue;
    }
    if (mark.kind === "tell") {
      if (!mark.clear) problems.push(`${name} only tells something, so one press must clear all of them: say in "clear" which control does.`);
      if (!scenes.has(mark.id)) problems.push(`${name} has no scene in ${SCENES}: put 1, 16 and 100 of them on the screen there and show that all go in one go.`);
    } else if ((mark.ends ?? "").length < 8) problems.push(`${name} needs "ends": what makes it go away.`);
    if (mark.kind === "act" && !scenes.has(mark.id) && (mark.notTried ?? "").length < 8) problems.push(`${name} has no scene in ${SCENES}: show there that a hundred can be dealt with in one go, or say in "notTried" why it can not be tried.`);
    if (mark.kind === "act" && (mark.all ?? "").length < 8) problems.push(`${name} needs "all": how a user deals with a hundred of them at once, or why there is never more than one.`);
  }

  for (const mark of was.values())
    if (mark.red && !ids.has(mark.id) && mark.keys.some(key => where.has(key))) problems.push(`The mark "${mark.id}" was red and is off the list, but its texts are still on the screen: keep it under its name until all of them can be cleared at once.`);

  for (const [file, code] of files) {
    const now = keepersOf(code);
    if (elsewhere.has(file)) now.built = 0;
    for (const [part, what] of [["built", "puts the name of a text together, so it can not be looked up"], ["stored", "keeps something on this device (saveLocalStorage)"], ["stays", "shows a notice that never goes by itself"]]) {
      const known = list[part][file]?.n ?? 0;
      if (now[part] > known) problems.push(`${say(file)} ${what} in ${now[part]} place(s), ${known} listed: say in "${part}" of ${LIST} what it is and how the user gets rid of it.`);
      if (now[part] < known) problems.push(`"${part}" lists ${known} place(s) in ${say(file)}, there are ${now[part]}: correct the number.`);
    }
  }
  for (const part of ["stored", "stays", "built"]) for (const file of Object.keys(list[part])) if (!files.has(file)) problems.push(`${file} is in "${part}" but does not exist: take it off.`);
  return { problems, unlisted };
}

/** The ids of the scenes that put a mark on the screen. */
export const sceneIds = code => new Set([...code.matchAll(/^scene\('([\w-]+)'/gm)].map(match => match[1]));

function listAt(ref) {
  try {
    return JSON.parse(execFileSync("git", ["show", `${ref}:${LIST}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return undefined; // Not there yet, or no such ref in this checkout.
  }
}

export function checkScreenMarks(ref = "origin/main") {
  return findProblems({ files: screenFiles(), english: englishTexts(), list: readList(), scenes: sceneIds(readFileSync(path.join(root, SCENES), "utf8")), base: listAt(ref) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ref = process.argv.find(arg => arg.startsWith("--base="))?.slice("--base=".length);
  const { problems, unlisted } = checkScreenMarks(ref);
  if (process.argv.includes("--list")) process.stdout.write(`${JSON.stringify(unlisted, null, 1)}\n`);
  else if (problems.length) {
    console.error(`check-screen-marks: ${problems.length} problem(s)\n${problems.map(problem => `  ${problem}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    const { marks } = readList();
    process.stdout.write(`check-screen-marks: ${marks.length} marks say how they go away; ${marks.filter(mark => mark.red).length} are known to be red.\n`);
  }
}
