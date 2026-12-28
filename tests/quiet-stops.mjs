// scripts/check-quiet-stops.mjs: new work that can be stopped must say what becomes of it when the map is closed or it is stopped halfway.
import assert from "node:assert/strict";
import { test } from "node:test";
import { productFiles } from "../scripts/check-quiet-limits.mjs";
import { findQuietStops } from "../scripts/check-quiet-stops.mjs";

const TOLD = "experiences/visual-map/closed-with-work.ts", list = "// view.oldThing is gone\nexport const worksOnlyHere = view => view.cardRuns.hasStarting() || !!view.outlineAi.task;";
const problems = (now, was = "", more = []) => findQuietStops({ files: new Map([[TOLD, list], ["ui/a.ts", now], ...more]), before: new Map([[TOLD, list], ["ui/a.ts", was]]) }).problems;
const RUN = "const controller = new AbortController();";

test("the repository passes", () => assert.deepEqual(findQuietStops(productFiles()).problems, []));

test("new work that can be stopped needs a line, also beside an older one", () => {
  for (const line of [RUN, "this.task = { controller: new AbortController() };", "private readonly ended = new AbortController();"]) assert.match(problems(line).join(), /ui\/a\.ts:1 .* is new work that can be stopped/, line);
  assert.equal(problems(`${RUN}\n${RUN}`, RUN).length, 1);
  assert.equal(problems(RUN, RUN, [["ui/b.ts", RUN]]).length, 1, "the same words in another file are new work");
});

test("the line above it lets it pass, when it says something and the list knows it", () => {
  for (const said of ["told by outlineAi.task, keeps the outline as it was", "told by hasStarting, keeps the cards that are done", "goes on, the answer is written into the note", "nothing lost, only looks for a cover picture"]) assert.deepEqual(problems(`// Stop: ${said}\n${RUN}`), [], said);
  assert.match(problems(`// Stop: told by newThing, keeps the words written so far\n${RUN}`)[0], /newThing does not stand in/);
  assert.match(problems(`// Stop: told by oldThing, keeps the words written so far\n${RUN}`)[0], /oldThing does not stand in/, "a comment there tells nobody");
  for (const vague of ["view", "cardRuns"]) assert.match(problems(`// Stop: told by ${vague}, keeps the words written so far\n${RUN}`)[0], /does not stand in/, "it names the work, not what holds it");
  assert.match(problems(`// Stop: nothing lost, ok\n${RUN}`)[0], /few words/);
  assert.match(problems(`// Stop: whatever\n${RUN}`)[0], /new work/);
});

test("older work passes, also when it moved; a signal that is only handed on is no work", () => {
  assert.deepEqual(problems(`const a = 1;\n${RUN}`, RUN), []);
  assert.deepEqual(problems("", RUN, [["ui/b.ts", RUN]]), []);
  assert.deepEqual(problems("read(new AbortController().signal);\n// new AbortController()"), []);
});

test("without origin/main nothing is called new", () => assert.deepEqual(findQuietStops({ files: new Map([["ui/a.ts", RUN]]), before: undefined }).problems, []));
