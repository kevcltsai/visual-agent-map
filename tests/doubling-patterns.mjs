// scripts/check-doubling-patterns.mjs: a text pattern that takes twice as long for every character more freezes Obsidian on a short line.
import assert from "node:assert/strict";
import { test } from "node:test";
import { check, doublingText } from "../scripts/check-doubling-patterns.mjs";

const named = (code) => check(["a.ts"], () => code).problems.map(({ line, pattern }) => `${line} ${pattern}`);

test("a pattern that can read a row of the same text in two ways is found", () => {
  for (const pattern of [/^(?:[ \t]*>|[ \t]*[-*+][ \t]+)*[ \t]*done$/, /(?:\s*(?:ok|thanks)\s*)+$/i, /^(?:\s|<!--[\s\S]*?-->)*done$/, /^(?:[a-z]+)+$/,
    /^(?:a|a)*b/, /^(?:a{1,3})*b/, /^(?:\d{1,20})+x/, /^(?:x?\s*y?)*z/, /x(?=(?:\w+\s?)*$)/, /^(?:我想|想|我)*好/u])
    assert.notEqual(doublingText(pattern.source, pattern.flags), null, String(pattern));
});

test("one that reads each text in one way, or only gets slow, is left alone", () => {
  for (const pattern of [/^(?:[ \t]*(?:>|[-*+](?=[ \t])))*[ \t]*done$/, /^\d{4}-\d{2}-\d{2}(?:[ \t]+\S.*)?$/, /\s+$/, /^(?:a{5})+b/, /^(?:a+(?!a))+b/,
    /^(?:(?<!\s)\s+|x)*y/, /(?:[^"\\]|\\.)*"/, /^(\w+) \1$/, /[\p{L}--[a-z]]+!/v])
    assert.equal(doublingText(pattern.source, pattern.flags), null, String(pattern));
});

test("it also reads what new RegExp makes from fixed texts and constants of the file, and says where", () => {
  assert.deepEqual(named('const PART = "[ \\\\t]*(?:,|;)?[ \\\\t]*";\nconst A = new RegExp(`^(?:x${PART})*$`);\nconst B = RegExp("^(?:" + PART + ")+" + String.raw`\\d$`, "i");'),
    ["2 /^(?:x[ \\t]*(?:,|;)?[ \\t]*)*$/", "3 /^(?:[ \\t]*(?:,|;)?[ \\t]*)+\\d$/i"]);
  assert.deepEqual(named("const WORD = /(?:a+)+/;\nexport const line = new RegExp(`^${WORD.source}$`);").length, 1);
  assert.deepEqual(named("export const from = (given: string) => new RegExp(`^(?:${given})+$`);"), []);
});
