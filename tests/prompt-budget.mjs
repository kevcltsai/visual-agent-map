// scripts/check-prompt-budget.mjs: a longer prompt or a bigger call count is flagged; shrinking and small growth are not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareBudget, estimateTokens } from "../scripts/check-prompt-budget.mjs";

const base = { prompts: { "a.en.txt": 1000, "b.en.txt": 1000 }, calls: { researchCardCallsFull: 6, bookChapterCalls: { write: 2 } } };

test("token estimate: Latin text about 4 characters a token, CJK one per character", () => {
  assert.equal(estimateTokens("abcdefgh"), 2);
  assert.equal(estimateTokens("研究卡片"), 4);
});

test("same numbers, shrinking, small growth and a new prompt pass", () => {
  assert.deepEqual(compareBudget(base, base), []);
  assert.deepEqual(compareBudget(base, { ...base, prompts: { "a.en.txt": 600, "b.en.txt": 1000 } }), []);
  assert.deepEqual(compareBudget(base, { ...base, prompts: { "a.en.txt": 1050, "b.en.txt": 1000 } }), []);
  assert.deepEqual(compareBudget(base, { ...base, prompts: { ...base.prompts, "c.en.txt": 5000 } }), []);
});

test("a prompt that grows more than 10% and 150 tokens is flagged with its name", () => {
  const problems = compareBudget(base, { ...base, prompts: { "a.en.txt": 1300, "b.en.txt": 1000 } });
  assert.equal(problems.length, 2); // the prompt itself and the total (+300 of 2000 = 15%)
  assert.match(problems[0], /a\.en\.txt.*1000 -> 1300/);
});

test("a big relative growth of a tiny prompt is not flagged (under 150 tokens)", () => {
  assert.deepEqual(compareBudget({ prompts: { "t.txt": 40, "big.txt": 9000 }, calls: {} }, { prompts: { "t.txt": 120, "big.txt": 9000 }, calls: {} }), []);
});

test("many small growths are caught by the total", () => {
  const prompts = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}.txt`, 1000]));
  const grown = Object.fromEntries(Object.keys(prompts).map((k) => [k, 1080]));
  const problems = compareBudget({ prompts, calls: {} }, { prompts: grown, calls: {} });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /all prompts together/);
});

test("one more AI call is flagged, fewer calls and an unknown new number as stated", () => {
  const more = compareBudget(base, { ...base, calls: { researchCardCallsFull: 7, bookChapterCalls: { write: 2 } } });
  assert.match(more[0], /researchCardCallsFull: 6 -> 7/);
  assert.match(compareBudget(base, { ...base, calls: { bookChapterCalls: { write: 3 } } })[0], /bookChapterCalls\.write: 2 -> 3/);
  assert.deepEqual(compareBudget(base, { ...base, calls: { researchCardCallsFull: 4, bookChapterCalls: { write: 2 } } }), []);
  assert.match(compareBudget(base, { ...base, calls: { ...base.calls, newFlow: 3 } })[0], /newFlow/);
});
