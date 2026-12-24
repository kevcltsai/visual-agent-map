// What you see on the map is what you get in the exported HTML (the owner, 2026-12-24). This check fails when the map gained something the
// exported page does not have: a class, a state, a data attribute of styles.css, or a stored field of a map, a card or a note.
// Each of them is either in the page (the viewer names it, or the file carries it) or in scripts/html-parity.json with the reason why not.
// The same list decides which rules of styles.css the page gets (viewer-css.mjs), so a rule cannot be left out in silence either.
// Part of `npm run lint` and of the check before a merge. It also refuses an entry added to "notYet" since origin/main (or --base=<ref>).
// Not seen here: something new that styles.css has no rule for, a rule on a name that is neither the plugin's nor a state (`mod-…`), a thing of a
// listed family whose rule does not name the canvas, something the shared reading code names but does not draw in a page (`readOnly` in level-view.ts,
// the empty entries of viewer/levels.ts: only editing, AI and what needs other notes may go there), and a change of behaviour with no new name in code the page does not share. Sharing the
// map's own code covers all of these.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import ts from "typescript";
import { cssRules, extractViewerRules, neededNames, nameMatcher } from "./viewer-css.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIST = "scripts/html-parity.json";
/** Why something of the map is not in the page. Nothing else counts as a reason. */
export const REASONS = {
  edit: "changes the map; the page is read-only",
  ai: "starts or steers an AI; a page has none",
  running: "shows work that is going on; a page has none",
  window: "a window, side panel or settings page beside the map, not the map",
  notes: "needs the notes, other maps or the settings of the owner's vault",
  book: "the picture book, which has a file of its own",
  old: "only in maps of a feature that was removed",
  viewer: "the page shows the same thing under another name (say which)"
};
/** Names on the canvas itself: each is listed by its full name, so that a new one is noticed. */
export const ON_THE_MAP = /^(?:is-|has-|data-|vam-(?:annotated|anchor|boundar|branch|canvas|card|depth|edge|hypothesis-tag|image|kind|knowledge-refs?$|legend|level|map-legend|node|plain-(?!template)|read-|ref|relation|stage|status|summar|text|tree-|trust|view|zoom))/;

/** The canvas, a card and the layers between: what a rule draws in one of them is on the map, whatever family its name is of. */
const CANVAS = /^vam-(?:viewport|stage|edges|node|text-node|annotated-image|image-node|boundary|summary|knowledge-ref)$/;

/** The program of the page, comments left out: a name in a comment is not drawn. */
export async function viewerSource(base = root) {
  const result = await build({ absWorkingDir: base, entryPoints: ["experiences/sharing/viewer/index.ts"], bundle: true, write: false, metafile: true, platform: "browser", logLevel: "silent" });
  return Object.keys(result.metafile.inputs).map(file => stripComments(readFileSync(path.join(base, file), "utf8"))).join("\n");
}
function stripComments(code) {
  const source = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, false);
  const out = [];
  const visit = node => {
    if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "dataset") out.push(`dataset.${node.name.text}`);
    if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) out.push(`${node.text}\${`);
    else if (ts.isStringLiteralLike(node) || ts.isIdentifier(node) || ts.isTemplateTail(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out.join("\n");
}

const camel = name => name.replace(/^data-/, "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
/** Whether the page's program names a class, a state or a data attribute (`data-x`, or `data-x=value`). */
export function namedBy(source) {
  const words = new Set(source.split(/[^\w.-]+/));
  // `is-sheet-${n}` names is-sheet-1. A word after it does not count (any word of the program would do): "built" in the list spells such names out.
  const starts = [...source.matchAll(/((?:vam|is|has)-(?:[\w-]*-)?)\$\{/g)].map(match => match[1]);
  const has = name => words.has(name) || starts.some(start => name.startsWith(start) && /^\d+$/.test(name.slice(start.length)));
  return name => {
    if (!name.startsWith("data-")) return has(name);
    const [attribute, value] = name.split("=");
    return (words.has(attribute) || words.has(`dataset.${camel(attribute)}`)) && (!value || /^\d+$/.test(value) || has(value));
  };
}

export function readList(base = root) {
  return JSON.parse(readFileSync(path.join(base, LIST), "utf8"));
}

/** The fields of the stored types, as "MapNode.collapsed". */
export function storedFields(types, base = root) {
  const out = [];
  for (const [name, file] of Object.entries(types)) {
    const source = ts.createSourceFile(file, readFileSync(path.join(base, file), "utf8"), ts.ScriptTarget.Latest, true);
    const found = source.statements.find(node => ts.isInterfaceDeclaration(node) && node.name.text === name);
    if (!found) throw new Error(`${file} has no interface ${name}: correct "types" in ${LIST}.`);
    for (const member of found.members) if (member.name) out.push(`${name}.${member.name.getText(source)}`);
  }
  return out;
}

/** The plugin's classes a style sheet has rules for. */
const styledBy = css => new Set(cssRules(css).flatMap(rule => rule.prelude.match(/\.vam-[\w-]+/g) ?? []).map(name => name.slice(1)));

export function findGaps({ css, own, source, list, fields, format }) {
  const problems = [];
  // Names the page's program puts together from two parts (`vam-relation-${kind}`), given by hand: the start must be in the program.
  const built = new Set();
  for (const [start, ends] of Object.entries(list.built ?? {})) {
    if (!source.includes(`${start}\${`)) problems.push(`The page no longer builds names that start with "${start}": take it off "built".`);
    else for (const end of ends) built.add(start + end);
  }
  const named = namedBy(source);
  const inPage = name => built.has(name) || named(name);
  const groups = [...list.notInPage, ...list.notYet];
  for (const group of list.notInPage) {
    if (!REASONS[group.why]) problems.push(`"${group.why}" is not a reason. Use one of: ${Object.keys(REASONS).join(", ")}.`);
    if ((group.note ?? "").length < 10) problems.push(`A group of "${group.why}" (${group.names[0]}) needs a note that says what these are.`);
  }
  for (const group of list.notYet)
    for (const name of group.growing ? group.names : [])
      if (!(group.family ?? []).some(start => name.startsWith(start))) problems.push(`${name} does not belong to the group "${group.what}" (its "family" says what does).`);
  for (const group of list.notYet) if (!group.what || !group.who) problems.push(`A "notYet" group needs "what" and "who" (${group.names[0]}).`);
  const names = groups.flatMap(group => group.names);
  for (const name of new Set(names.filter((each, index) => names.indexOf(each) !== index))) problems.push(`${name} is listed twice.`);
  for (const name of list.notInPage.flatMap(group => group.names))
    if (name.endsWith("*") && ON_THE_MAP.test(name)) problems.push(`${name}: things on the map are listed one by one, so that a new one is noticed.`);
  const left = nameMatcher(names);
  // A whole family ("vam-next-*") says nothing about a thing of that family that is drawn on a card: that one needs its own name.
  const spelled = nameMatcher(names.filter(name => !name.endsWith("*")));
  const onCanvas = new Map();
  // Classes that come with the text of a note, which the page draws as it is.
  const inNotes = new Set(list.inNotes ?? []);
  const missing = new Map();
  const seen = new Set();
  for (const rule of cssRules(css))
    for (const needed of neededNames(rule.prelude)) {
      for (const name of needed) seen.add(name);
      if (!needed.length || needed.some(spelled)) continue;
      if (needed.some(left)) {
        if (needed.some(name => CANVAS.test(name))) for (const name of needed.filter(left)) if (!onCanvas.has(name)) onCanvas.set(name, rule.prelude.slice(0, 120));
        continue;
      }
      // A state of something the page does not have is no gap of its own.
      const gaps = needed.filter(name => !inPage(name) && !inNotes.has(name));
      const classes = gaps.filter(name => name.startsWith("vam-"));
      for (const name of classes.length ? classes : gaps) if (!missing.has(name)) missing.set(name, rule.prelude.slice(0, 120));
    }
  for (const [name, where] of missing) problems.push(`${name} is on the map and not in the exported page (styles.css: ${where})`);
  for (const [name, where] of onCanvas) problems.push(`${name} is drawn on the map (styles.css: ${where}): draw it in the page too, or list it by its full name with its reason.`);
  // The page's own program draws it, yet its rules would be left out with the family.
  for (const name of seen)
    if (name.startsWith("vam-") && left(name) && !spelled(name) && named(name)) problems.push(`${name} is drawn by the page, but the list leaves out its whole family, and so its rules: name the members of the family instead.`);
  for (const name of names) {
    const own = nameMatcher([name]);
    if (![...seen].some(own)) problems.push(`${name} is listed but no longer in styles.css: take it off the list.`);
  }
  // The page's own part (its contents list, its bar) under the name of a new thing of the map would take that thing's rules (#802).
  const fromMap = styledBy(extractViewerRules(css, { list }).map(item => item.text).join("\n")), ofPage = styledBy(own), shared = new Set(list.sameThing);
  for (const name of ofPage)
    if (fromMap.has(name) && !shared.has(name)) problems.push(`${name} has rules in styles.css and in the page's own viewer.css: name one of them differently, or add it to "sameThing" when both draw the same thing.`);
  for (const name of shared) if (!fromMap.has(name) || !ofPage.has(name)) problems.push(`${name} is in "sameThing" but no longer in both style sheets: take it off.`);
  for (const field of fields) {
    const entry = list.fields[field];
    if (entry === undefined) problems.push(`${field} is stored and not in the exported file: carry it (share-format.ts) and draw it, or say why not.`);
    else if (typeof entry === "string") {
      if (!new RegExp(`^\\s+${entry}\\??:`, "m").test(format)) problems.push(`${field} should travel as "${entry}", which share-format.ts does not have.`);
      else if (!namedBy(source)(entry)) problems.push(`${field} travels as "${entry}", which the page never reads.`);
    } else if (entry.notYet) {
      if (!list.notYet.some(group => group.what.startsWith(entry.notYet))) problems.push(`${field} waits for "${entry.notYet}", which "notYet" does not have.`);
    } else if (!REASONS[entry.why]) problems.push(`${field}: "${entry.why}" is not a reason.`);
  }
  for (const field of Object.keys(list.fields)) if (!fields.includes(field)) problems.push(`${field} is listed but no longer stored: take it off the list.`);
  return problems;
}

/** What "notYet" names now and did not before: that list only gets shorter, save for a group that was "growing" already (a feature under way). */
export function addedLater(list, before) {
  if (!before) return [];
  const old = new Set(before.notYet.flatMap(group => group.names));
  const growing = new Set(before.notYet.filter(group => group.growing).map(group => group.what));
  return list.notYet.filter(group => !growing.has(group.what)).flatMap(group => group.names).filter(name => !old.has(name));
}

export async function checkParity(base = root) {
  const read = file => readFileSync(path.join(base, file), "utf8");
  const list = readList(base);
  return findGaps({ css: read("styles.css"), own: read("experiences/sharing/viewer/viewer.css"), source: await viewerSource(base), list, fields: storedFields(list.types, base), format: read("experiences/sharing/share-format.ts") });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = await checkParity();
  const base = process.argv.find(arg => arg.startsWith("--base="))?.slice(7) ?? "origin/main";
  let before = null;
  try {
    before = JSON.parse(execFileSync("git", ["show", `${base}:${LIST}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    /* no such ref here, or it has no list yet */
  }
  for (const name of addedLater(readList(), before)) problems.push(`${name} was added to "notYet": build it into the page with this change instead.`);
  if (problems.length) {
    console.error(`The exported HTML must look like the map. ${problems.length} thing(s) to settle:\n${problems.map(each => `  - ${each}`).join("\n")}\nNext: draw it in experiences/sharing/viewer too (best: share the map's own code), or, when it is for editing, for AI or not on the map, add it to ${LIST} with its reason.`);
    process.exit(1);
  }
  process.stdout.write("check-html-parity: everything on the map is in the exported page or has its reason.\n");
}
