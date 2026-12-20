// scripts/check-public-copy.mjs: one tagline everywhere people first meet VAM.
import assert from "node:assert/strict";
import { test } from "node:test";
import { byHandList, checkPublicCopy } from "../scripts/check-public-copy.mjs";

const copy = { tagline: { en: "See the whole question", "zh-TW": "看清整個問題" }, retired: ["AIM", "Coffee Tables"], byHand: [{ where: "Forum post", url: "https://example.com/t/1", uses: "tagline" }] };
const pages = (over = {}) => ({
  "README.md": "# VAM\n\n### See the whole question\n\nBody.\n",
  "README.zh-TW.md": "# VAM\n\n### 看清整個問題\n\n內文。\n",
  "INSTALL.md": "# Install\n",
  "manifest.json": JSON.stringify({ description: "See the whole question. Everything stays as Markdown." }),
  ...over,
});
const run = (over) => checkPublicCopy(copy, (f) => pages(over)[f]);

test("matching pages pass", () => {
  assert.deepEqual(run(), []);
});
test("a README subtitle that drifts is named", () => {
  assert.match(run({ "README.md": "# VAM\n\n### Research a question\n" }).join("\n"), /README\.md: the first ### subtitle/);
  assert.match(run({ "README.zh-TW.md": "# VAM\n\n### 研究一個問題\n" }).join("\n"), /README\.zh-TW\.md/);
});
test("the manifest description follows the tagline and the directory rules", () => {
  const bad = (description) => run({ "manifest.json": JSON.stringify({ description }) }).join("\n");
  assert.match(bad("Research questions with AI."), /must start with the English tagline/);
  assert.match(bad(`See the whole question. ${"x".repeat(260)}.`), /allows 250/);
  assert.match(bad("See the whole question. No period"), /end with a period/);
  assert.match(bad("See the whole question. Maps 🗺️."), /emoji/);
});
test("a removed feature name is flagged with its line; a longer word that contains it is not", () => {
  assert.deepEqual(run({ "INSTALL.md": "# Install\nAIM is great\n" }), ['INSTALL.md:2: names "AIM", which VAM no longer has']);
  assert.deepEqual(run({ "INSTALL.md": "# Install\nWe AIMED high and CLAIM nothing\n" }), []);
});
test("the by-hand list names each outside place and the current copy", () => {
  const text = byHandList(copy, (f) => pages()[f]);
  assert.match(text, /\[Forum post\]\(https:\/\/example\.com\/t\/1\): tagline/);
  assert.match(text, /Manifest description: See the whole question\. Everything stays as Markdown\./);
});
