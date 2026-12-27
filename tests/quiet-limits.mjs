// scripts/check-quiet-limits.mjs: a new limit must say which text tells the user what it leaves out, or why nothing is missing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkQuietLimits, findQuietLimits, limitsOf } from "../scripts/check-quiet-limits.mjs";

const english = '  "ui.read_first_0": "Read the first {0} notes.",\n  "ui.unused": "x",\n';
const TELLS = 'new Notice(t("ui.read_first_0", 500));';
const problems = (now, was = "") => findQuietLimits({ files: new Map([["core/a.ts", now], ["ui/b.ts", TELLS]]), before: new Map([["core/a.ts", was]]), english }).problems;

test("the repository passes", () => assert.deepEqual(checkQuietLimits().problems, []));

test("the limits that once cut in silence are seen", () => {
  // The first 60 cards of a paste, the first 500 notes of a vault, 24000 characters of a page, eight sources.
  for (const line of ["export const MAX_CARDS = 60;", "const NOTE_LIMIT: number = 500;", "return text.slice(0, 24_000);", "const shown = sources.slice(0, 8);", "const near = cards.slice(0, NEAR);", "if (out.length >= 60) break;"])
    assert.match(problems(line).join(), /core\/a\.ts:1 .* is a new limit/, line);
});

test("a line above it that says how the user learns of it lets it pass", () => {
  assert.deepEqual(problems("// Cut: says ui.read_first_0\nconst NOTE_LIMIT = 500;"), []);
  assert.deepEqual(problems("// Cut: inside, the log line only; the note keeps all of it\nconst name = line.slice(0, 80);"), []);
  assert.match(problems("// Cut: says ui.nowhere\nconst NOTE_LIMIT = 500;")[0], /no text of i18n/);
  assert.match(problems("// Cut: says ui.unused\nconst NOTE_LIMIT = 500;")[0], /not shown anywhere/);
  assert.match(problems("// Cut: inside, ok\nconst NOTE_LIMIT = 500;")[0], /say why/);
  assert.match(problems("// Cut: inside, the log line only; the note keeps all of it\nconst a = 1;\nconst NOTE_LIMIT = 500;")[0], /new limit/);
});

test("an older limit passes, also when it moved; a second one of the same name does not", () => {
  assert.deepEqual(problems("const a = 1;\n\nconst NOTE_LIMIT = 500;", "const NOTE_LIMIT = 500;"), []);
  assert.deepEqual(problems("const NOTE_LIMIT = 900;", "const NOTE_LIMIT = 500;"), []);
  assert.equal(problems("const NOTE_LIMIT = 20;", "const NOTE_LIMIT = 500;").length, 1, "one made smaller cuts more");
  assert.equal(problems("const NOTE_LIMIT = 500;\nfunction f() {\n  const NOTE_LIMIT = 20;\n}", "const NOTE_LIMIT = 500;").length, 1);
});

test("what leaves nothing out is no limit", () => {
  for (const line of ["const MAX_WIDTH = 60;", "const TIMEOUT_LIMIT = 5;", "date.toISOString().slice(0, 10);", "crypto.randomUUID().slice(0, 8);", "text.slice(0, -1);", "list.slice(0, 1);", "// const MAX = 5;", "list.slice(0, NOTE_LIMIT);"])
    assert.deepEqual(limitsOf(line), [], line);
});

test("without origin/main nothing is called new", () => assert.deepEqual(findQuietLimits({ files: new Map([["core/a.ts", "const NOTE_LIMIT = 5;"]]), before: undefined, english }).problems, []));
