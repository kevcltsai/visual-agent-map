// scripts/check-screen-marks.mjs: a text on the map must say how it goes away, and a mark that only tells something needs one press for all.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BREAKS } from "../scripts/break-tests.mjs";
import { checkScreenMarks, englishTexts, findProblems, readList, SCENES, sceneIds, screenFiles, textsOf } from "../scripts/check-screen-marks.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const english = englishTexts(), files = screenFiles(), list = readList(), scenes = sceneIds(readFileSync(`${root}${SCENES}`, "utf8"));
const PAINT = "experiences/visual-map/research-paint.ts";
/** The repository as it is, with one thing changed. */
const problems = change => findProblems({ files, english, list, scenes, ...change }).problems;
const added = (file, line) => new Map(files).set(file, `${files.get(file) ?? ""}\n${line}\n`);
const edited = edit => { const copy = structuredClone(list); edit(copy); return copy; };

test("the repository passes", () => assert.deepEqual(checkScreenMarks().problems, []));

/** The list of a day when these could not be cleared; none is red today. */
const red = edited(copy => { for (const mark of copy.marks) if (["tag-answer", "book-must"].includes(mark.id)) mark.red = { why: "card by card", who: "Leon" }; });

test("a new text on the map stops, in an old file and in a new one", () => {
  const more = { ...english, "ui.mood_0": '"{0} moods to look at"', "ui.mood": '"In a mood"' };
  for (const file of [PAINT, "experiences/visual-map/mood.ts"])
    for (const line of ['bar.createSpan({ text: t("ui.mood_0", n) });', 'const label = n > 1 ? "ui.mood_0" : "ui.mood";', 'bar.setAttr("aria-label", t("ui.mood_0", n));', 'renderBackgroundStatus(bar, { title: t("ui.mood"), value: "" });']) {
      const found = problems({ files: added(file, line), english: more });
      assert.ok(found.length, line);
      assert.ok(found.every(problem => /nothing says how it goes away/.test(problem)), found[0]);
    }
});

test("what goes by itself or belongs to a menu is no mark", () => {
  const more = { "ui.a": '"A"' };
  for (const line of ['new Notice(t("ui.a"));', 'throw new Error(t("ui.a"));', 'menu.addItem(item => item.setTitle(t("ui.a")));', 'button.setAttr("title", t("ui.a"));', 'class A extends Modal { onOpen() { this.contentEl.setText(t("ui.a")); } }'])
    assert.equal(textsOf(line, more).size, 0, line);
});

test("a text with a number can not pass as a plain name", () => {
  assert.match(problems({ list: edited(copy => { copy.marks = copy.marks.map(mark => ({ ...mark, keys: mark.keys.filter(key => key !== "ui.run_left_0") })); copy.names.push("ui.run_left_0"); }) }).join("\n"), /run_left_0 has a number/);
});

test("a mark that only tells something needs its control and its scene; the others say how they end", () => {
  const without = (id, edit) => problems({ list: edited(copy => edit(copy.marks.find(mark => mark.id === id))) }).join("\n");
  assert.match(without("just-done", mark => { delete mark.clear; }), /one press must clear all/);
  assert.match(problems({ scenes: new Set([...scenes].filter(id => id !== "just-done")) }).join("\n"), /"just-done" has no scene/);
  assert.match(without("working", mark => { delete mark.ends; }), /what makes it go away/);
  assert.match(without("card-failed", mark => { delete mark.all; }), /a hundred of them at once/);
  assert.match(without("working", mark => { mark.kind = "info"; }), /needs a "kind"/);
});

test("red ones can only become fewer", () => {
  const one = edited(copy => { const mark = copy.marks.find(item => item.id === "just-done"); mark.red = { why: "later", who: "Leon" }; });
  assert.match(problems({ list: one, base: list }).join("\n"), /"just-done" can not be cleared and is new among the red ones/);
  assert.deepEqual(problems({ base: list }), []);
});

test("a red mark can not be renamed away, nor take new texts in", () => {
  const as = edit => problems({ base: red, list: edited(copy => edit(copy.marks.find(mark => mark.id === "tag-answer"))) }).join("\n");
  assert.match(as(mark => { delete mark.red; Object.assign(mark, { kind: "act", ends: "the card is opened", all: "open each card one by one" }); }), /was red: calling it "act" does not clear it/);
  assert.match(as(mark => { mark.red = { why: "card by card", who: "Leon" }; mark.keys.push("ui.cancel"); }), /is red and says more than before/);
});

test("something to act on is tried too, or says why not", () => {
  assert.match(problems({ list: edited(copy => { delete copy.marks.find(mark => mark.id === "integration").notTried; }) }).join("\n"), /"integration" has no scene/);
});

test("a new mark can not say that it can not be tried, and a red one can not come back under another name", () => {
  const as = (edit, base = list) => problems({ base, list: edited(edit) }).join("\n");
  const act = { id: "mood", what: "cards in a mood", kind: "act", keys: [], ends: "the card is opened", all: "open each card one by one", notTried: "needs a whole canvas; read in the code" };
  assert.match(as(copy => copy.marks.push(act)), /"mood" is new and not tried/);
  assert.match(as(copy => { copy.marks.find(mark => mark.id === "just-done").notShown = { "ui.just_done_0": "stands in many places" }; }), /just_done_0 is new, so a scene must show it/);
  assert.match(as(copy => { const mark = copy.marks.find(item => item.id === "book-must"); mark.id = "book-rows"; }, red), /"book-must" was red and is off the list/);
});

test("a text whose name is put together can not slip through", () => {
  assert.match(problems({ files: added(PAINT, "bar.setText(t(`ui.mood_${kind}`));") }).join("\n"), /puts the name of a text together/);
});

test("a new place that keeps something, or a notice that never goes, stops", () => {
  assert.match(problems({ files: added(PAINT, 'this.app.saveLocalStorage("x", 1);') }).join("\n"), /keeps something on this device/);
  assert.match(problems({ files: added(PAINT, 'new Notice(text, 0);') }).join("\n"), /never goes by itself/);
});

test("what is gone from the code is taken off the list", () => {
  assert.match(problems({ list: edited(copy => copy.names.push("ui.cancel")) }).join("\n"), /ui\.cancel is listed but/);
  assert.match(problems({ list: edited(copy => copy.elsewhere[0].files.push("experiences/gone.ts")) }).join("\n"), /does not exist/);
});

test("what scripts/break-tests.mjs breaks is still there", () => {
  for (const { name, file, from } of BREAKS) assert.equal(readFileSync(`${root}${file}`, "utf8").split(from).length, 2, `"${name}": ${file} no longer has this text once. Correct "from" in scripts/break-tests.mjs.`);
});
