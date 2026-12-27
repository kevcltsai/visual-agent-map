// Breaks the program on purpose, one place at a time, and runs the test that should notice: a test that does not is no test (the owner, 2026-12-24).
// `node scripts/break-tests.mjs` (about a minute; `--only=<words of a name>` for some). Works on copies in the temp folder, never on this checkout.
// For the marks on the screen (the checks of 2026-12-24) and the words the user wrote on a map (2026-12-27, the faults of PRs 950 and 951 put back). `npm run test:push` runs it when one of WATCHED changes, so an ordinary push and
// a merge do not wait for it. Add a line here when a check gets a new duty.
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP = "experiences/visual-map/", SCENES = "tests/steps-screen-marks.cjs", CHECK = "tests/screen-marks.mjs", CHECKER = "scripts/check-screen-marks.mjs", DRIVER = "tests/support-screen-marks.cjs";
const WAYS = "tests/steps-map-write-paths.cjs", WORDS = "tests/support-map-words.cjs";
export const WATCHED = ["scripts/break-tests.mjs", "scripts/screen-marks.json", CHECKER, SCENES, CHECK, DRIVER, WAYS, WORDS];
/** What is broken, where, and the test that must fail then (the last word: only its tests with that name). `from` stands in the file once. */
export const BREAKS = [
  ["clearing the other yellow dots clears one", MAP + "guide/guide.ts", "this.see(others.map(each => each.id));", "this.see([others[0].id]);", SCENES, "feature-dots"],
  ["the ✕ of the first tasks is forgotten on closing", MAP + "guide/guide.ts", "void this.store.saveSettings();\n    this.everywhere();", "this.everywhere();", SCENES, "first-tasks"],
  ["the ✕ of the just written cards does nothing", MAP + "research-paint.ts", '"click", () => store.seeAll(mapId)', '"click", () => {}', SCENES, "just-done"],
  ["it takes a card with it", MAP + "research-paint.ts", '"click", () => store.seeAll(mapId)', '"click", () => { store.seeAll(mapId); this.notes.delete("c1"); }', SCENES, "just-done"],
  ["it clears one card", MAP + "just-done.ts", "this.state(mapId).done.clear();\n    this.steps.delete(mapId);", "this.state(mapId).done.delete([...this.state(mapId).done][0]);\n    this.steps.delete(mapId);", SCENES, "just-done"],
  ["a second line of the same mark stays behind", MAP + "research-paint.ts", "if (!length) return;\n    parent.addClass(\"has-run\");\n    const label = t(\"ui.just_done_0\"", "parent.createSpan({ text: t(\"ui.just_done_0\", 3) });\n    if (!length) return;\n    parent.addClass(\"has-run\");\n    const label = t(\"ui.just_done_0\"", SCENES, "just-done"],
  ["the ✕ of the saved card does nothing", MAP + "research-paint.ts", 'const clear = (): void => store.tellSaved(mapId, null);', "const clear = (): void => {};", "tests/steps-saved-card-notice.cjs", "the ✕ takes it away"],
  ["the ✕ of the rest is forgotten on closing", MAP + "just-done.ts", "state.rest = null;\n    this.changed(mapId);", "state.rest = null;", SCENES, "research-rest"],
  ["the ✕ of the replaced texts clears one", MAP + "just-done.ts", 'dropReplaced(mapId: string, only?: ReadonlySet<LeftKind>): void {\n    const state = this.state(mapId);\n    state.left = state.left.filter(item => !isEarlier(item) || (!!only && !only.has(item.kind)));', 'dropReplaced(mapId: string, only?: ReadonlySet<LeftKind>): void {\n    const state = this.state(mapId);\n    void only;\n    state.left = state.left.slice(1);', SCENES, "run-left"],
  ["failed cards come back after they were cleared", MAP + "just-done.ts", "for (const id of failed) state.quiet.add(id);", "void failed;", SCENES, "run-left"],
  ["closing the list leaves all of it", MAP + "just-done.ts", 'sawList(mapId: string, id?: string, only?: ReadonlySet<LeftKind>): void {\n    const state = this.state(mapId);\n    state.left = state.left.filter(\n      item => isEarlier(item) || (id !== undefined && item.id !== id) || (!!only && !only.has(item.kind))\n    );', "sawList(mapId: string, id?: string, only?: ReadonlySet<LeftKind>): void {\n    const state = this.state(mapId);\n    void state; void id; void only;", SCENES, "run-left"],
  ["the × of the title bar closes the first card's only", MAP + "title-suggest.ts", "closeHints(this.plugin, waitingKeys);", "closeHints(this.plugin, waitingKeys.slice(0, 1));", SCENES, "title-bar"],
  ["the × of the tree bar does nothing", MAP + "structure-review-control.ts", "closeHints(this.plugin, this.treeProposalKeys());\n    this.host.render();", "this.host.render();", SCENES, "tree-bar"],
  ["closed hints are not saved", "core/closed-hints.ts", "withClosedHints(store.settings.closedHints, keys);\n  void store.saveSettings();", "withClosedHints(store.settings.closedHints, keys);", SCENES, "title-bar"],
  ["the × of the outline bar does nothing", MAP + "outline-ai-draft.ts", "this.task = null;\n        draft.notice?.hide();", "draft.notice?.hide();", SCENES, "outline-bar"],
  ["putting all tags away puts one away", MAP + "card-marks.ts", '"list-x", all)', '"list-x", all.slice(0, 1))', SCENES, "tag-"],
  ["of more than 500 closed in one press the first are forgotten", "core/closed-hints.ts", "Math.max(KEPT, added.size)", "500", SCENES, "bars-over-500"],
  ["the ✕ of the changed numbers is forgotten on closing", MAP + "number-changes.ts", "this.save(mapId, state.told);\n  }\n}", "}\n}", SCENES, "numbers-behind"],
  ["the ✕ of the changed numbers puts one away", MAP + "number-changes.ts", "state.kept.clear();", "state.kept.delete([...state.kept.keys()][0]);", SCENES, "numbers-behind"],
  ["skip all skips one", MAP + "book-must-list.ts", "left.map(item => item.ref),", "left.slice(0, 1).map(item => item.ref),", SCENES, "book-must"],
  ["skip all leaves a count to close", MAP + "book-bar.ts", "if (on && (advisory === own || hints.closed))", "if (false)", SCENES, "book-must"],
  ["all chapters checked removes one tag", MAP + "card-book-face.ts", "run: done(all)", "run: done(all.slice(0, 1))", SCENES, "book-seam"],
  ["the × of the notices of a book does nothing", MAP + "book-bar.ts", "        closeHints(this.plugin, keys);\n        this.host.render();", "        this.host.render();", SCENES, "book-left"],
  ["one notice for each card in another language", "ui/other-language-notice.ts", "shown?.notice.containerEl?.isConnected ?", "shown?.notice.containerEl?.isConnected === null ?", SCENES, "other-language"],
  ["the driver does not open Obsidian again", DRIVER, "left = Math.max(now, later)", "left = now", SCENES, "the driver itself"],
  ["the driver does not look at the notes", DRIVER, "if (!done?.same) continue;", "if (!done) continue;", SCENES, "the driver itself"],
  ["a text no scene shows is hung under a mark", "scripts/screen-marks.json", '"ui.just_done_0"', '"ui.just_done_0", "ui.cancel"', SCENES, "just-done"],
  ["the check lets a red one call itself something else", CHECKER, 'was.get(mark.id)?.red && !mark.red && mark.kind !== "tell"', "false", CHECK],
  ["the check lets a new mark say it can not be tried", CHECKER, "base && (mark.notTried || mark.red?.notTried)", "false && (mark.notTried || mark.red?.notTried)", CHECK],
  ["the check lets a new text say no scene shows it", CHECKER, "base && !was.get(mark.id)?.notShown?.[key]", "false", CHECK],
  ["the check lets a red one change its name", CHECKER, "mark.red && !ids.has(mark.id) &&", "false &&", CHECK],
  ["the check takes something to act on untried", CHECKER, 'mark.kind === "act" && !scenes.has(mark.id) && (mark.notTried ?? "").length < 8', "false", CHECK],
  ["the check lets an unlisted text through", CHECKER, "if (marks.has(key) || facts.has(key)) continue;", "if (key) continue;", CHECK],
  ["the check takes a number for a name", CHECKER, "if (/\\{\\d\\}/.test(english[key])) problems.push(", "if (false) problems.push(", CHECK],
  ["the check overlooks a label with a number", CHECKER, "return !label || counts(node.text);", "return !label;", CHECK],
  ["the check asks for no control", CHECKER, "if (!mark.clear) problems.push(", "if (false) problems.push(", CHECK],
  ["the check asks for no scene", CHECKER, "if (!scenes.has(mark.id)) problems.push(", "if (false) problems.push(", CHECK],
  ["the check lets a new red one in", CHECKER, "if (base && !was.get(mark.id)?.red) problems.push(", "if (false) problems.push(", CHECK],
  ["the check overlooks a notice that stays", CHECKER, "if (now[part] > known) problems.push(", "if (false) problems.push(", CHECK],
  ["a cut branch leaves its words behind (PR 950)", MAP + "cross-map-paste.ts", "placeMarks(carried?.marks ?? [],", "placeMarks([],", WAYS, "cut into another map"],
  ["cards that part lose the words over them (PR 951)", MAP + "map-write.ts", "left = this.carryBrackets(map, before);", "map.canvasItems = map.canvasItems?.filter(item => item.kind !== \"summary\");", WAYS, "cards part"],
  ["merged cards lose the words over them (PR 951)", MAP + "merge-flow.ts", "left = this.host.write.marks().carryMarks(map, was, new Map([...ids].map(id => [id, merged.id])));", "map.canvasItems = map.canvasItems?.filter(item => item.kind !== \"summary\");", WAYS, "merge into a new card"],
  ["a new write of a map is not listed", MAP + "book-v2.ts", "await ports.updateMap(", "await ports.updateMap(mapPath, () => {});\n    await ports.updateMap(", WAYS, "every place that writes a map"]
].map(([name, file, from, to, test, named]) => ({ name, file, from, to, test, named }));

/** The checkout without what these tests do not read; node_modules and .git are only linked. */
function copy() {
  const to = mkdtempSync(path.join(tmpdir(), "vam-break-"));
  for (const name of readdirSync(root)) {
    if (name === "node_modules" || name === ".git") symlinkSync(path.join(root, name), path.join(to, name));
    else if (name !== "assets" && name !== "docs") cpSync(path.join(root, name), path.join(to, name), { recursive: true });
  }
  return to;
}
const run = (cwd, test, named) => new Promise(done => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // Inside a test run, a child would report to it instead of failing.
  const child = spawn(process.execPath, ["--test", ...(named ? [`--test-name-pattern=${named}`] : []), test], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { out += data; });
  child.on("close", code => done({ code, out }));
});
/** A test that could not run at all has noticed nothing. */
const noticed = ({ code, out }) => code !== 0 && /^not ok .*|^✖ /m.test(out) && !/SyntaxError|Build failed|ERR_MODULE_NOT_FOUND/.test(out);

export async function breakAll(breaks = BREAKS) {
  const missed = [], queue = [...breaks], checked = [];
  const work = async () => {
    const dir = copy();
    try {
      for (let one = queue.shift(); one; one = queue.shift()) {
        const file = path.join(dir, one.file), whole = readFileSync(file, "utf8");
        if (whole.split(one.from).length !== 2) { missed.push(`${one.name}: the text to break is not once in ${one.file}. Correct it in scripts/break-tests.mjs.`); continue; }
        writeFileSync(file, whole.replace(one.from, () => one.to));
        const result = await run(dir, one.test, one.named);
        writeFileSync(file, whole);
        if (noticed(result)) checked.push(one.name);
        else missed.push(`${one.name} (${one.file}): ${one.test} ${result.code ? "could not run" : "still passes"}.`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, cpus().length - 1), breaks.length) }, work));
  return { missed, noticed: checked };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const only = process.argv.find(arg => arg.startsWith("--only="))?.slice("--only=".length);
  const started = Date.now(), breaks = BREAKS.filter(one => !only || one.name.includes(only));
  // Unbroken they must pass, or every break would look noticed.
  const sound = await Promise.all([...new Set(breaks.map(one => one.test))].map(async test => ({ test, ...(await run(root, test)) })));
  const failing = sound.filter(result => result.code);
  const { missed, noticed: seen } = failing.length ? { missed: failing.map(result => `${result.test} fails before anything is broken.`), noticed: [] } : await breakAll(breaks);
  process.stdout.write(`break-tests: ${seen.length} of ${breaks.length} breaks noticed in ${Math.round((Date.now() - started) / 1000)} s.\n`);
  if (missed.length) {
    console.error(missed.map(line => `  ${line}`).join("\n"));
    process.exitCode = 1;
  }
}
