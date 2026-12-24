// scripts/check-html-parity.mjs: whatever the map gains must be in the exported HTML, or on the list with its reason.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addedLater, checkParity, findGaps, readList, storedFields, viewerSource } from "../scripts/check-html-parity.mjs";
import { extractViewerRules } from "../scripts/viewer-css.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = file => readFileSync(`${root}${file}`, "utf8");
const css = read("styles.css");
const own = read("experiences/sharing/viewer/viewer.css");
const format = read("experiences/sharing/share-format.ts");
const source = await viewerSource();
const list = readList();
const fields = storedFields(list.types);
/** The repository as it is, with one thing changed. */
const gaps = change => findGaps({ css, own, source, list, fields, format, ...change });
const changed = edit => {
  const copy = structuredClone(list);
  edit(copy);
  return copy;
};

test("the repository passes: everything on the map is in the page or has its reason", async () => {
  assert.deepEqual(await checkParity(), []);
});

test("a new class, state, data attribute or attribute value on the map is caught", () => {
  for (const [selector, name] of [
    [".vam-view .vam-mood-ring", "vam-mood-ring"],
    [".vam-node.is-sparkling", "is-sparkling"],
    [".vam-node[data-mood]", "data-mood"],
    ['.vam-node[data-trust="moody"]', "data-trust=moody"],
    ["@media (max-width: 700px) { .vam-node.is-sparkling", "is-sparkling"]
  ]) {
    const rule = `${selector} { color: red; }${selector.startsWith("@") ? " }" : ""}`;
    const found = gaps({ css: `${css}\n${rule}` });
    assert.equal(found.length, 1, rule);
    assert.ok(found[0].startsWith(`${name} is on the map and not in the exported page`), found[0]);
  }
});

test("a new thing drawn on a card is caught although its name is of a family that is left out", () => {
  for (const name of ["vam-next-badge", "vam-progress-ring", "vam-ai-ring", "vam-review-badge", "vam-field-tag"])
    assert.match(gaps({ css: `${css}\n.vam-node > .${name} { color: red; }` })[0], new RegExp(`^${name} is drawn on the map`), name);
  assert.match(gaps({ css: `${css}\n.vam-next-badge { color: red; }`, source: `${source}\nvam-next-badge` })[0], /^vam-next-badge is drawn by the page, but/);
  assert.deepEqual(gaps({ css: `${css}\n.vam-modal-new .vam-next-badge { color: red; }` }), []);
  assert.match(gaps({ list: changed(copy => copy.notYet.push({ what: "The mood ring", who: "somebody", growing: "being drawn", names: ["vam-mood-ring"] })), css: `${css}\n.vam-mood-ring { color: red; }` }).join("\n"), /vam-mood-ring does not belong to the group/);
});

test("a new thing of the map under the name of a part of the page is caught", () => {
  assert.match(gaps({ css: `${css}\n.vam-read-bar { position: fixed; }` })[0], /^vam-read-bar has rules in styles\.css and in the page's own/);
  assert.match(gaps({ list: changed(copy => copy.sameThing.push("vam-gone")) })[0], /^vam-gone is in "sameThing" but no longer/);
});

test("a new relation or tree kind is caught although the page builds such names from two parts", () => {
  assert.match(gaps({ css: `${css}\n.vam-relation-title-of { stroke: red; }` })[0], /^vam-relation-title-of is on the map/);
  assert.match(gaps({ css: `${css}\n.vam-tree-zone.is-current rect { stroke: red; }`, list: changed(copy => copy.built["is-"].pop()) }).join("\n"), /^is-book is on the map/m);
  assert.match(gaps({ list: changed(copy => (copy.built["vam-gone-"] = ["x"])) })[0], /no longer builds names that start with "vam-gone-"/);
});

test("a new stored field is caught, and so is one the file has and the page never reads", () => {
  assert.match(gaps({ fields: [...fields, "MapNode.mood"] })[0], /^MapNode\.mood is stored and not in the exported file/);
  const unread = changed(copy => (copy.fields["MapNode.mood"] = "mood"));
  assert.match(gaps({ fields: [...fields, "MapNode.mood"], list: unread })[0], /share-format\.ts does not have/);
  assert.match(gaps({ fields: [...fields, "MapNode.mood"], list: unread, format: `${format}\n  mood?: string;` })[0], /which the page never reads/);
});

test("the view that reads layer by layer is in the page: without it there its names would be caught", () => {
  const found = gaps({ source: source.replace(/vam-(?:level-card|read-card)\b/g, "vam-gone") });
  for (const name of ["vam-level-card", "vam-read-card"]) assert.ok(found.some(each => each.startsWith(`${name} is on the map`)), name);
});

test("leaving something out needs a known reason, a note and its full name", () => {
  const group = extra => changed(copy => copy.notInPage.push({ why: "edit", note: "Handles that move a mood ring.", names: ["vam-node-mood"], ...extra }));
  const more = `${css}\n.vam-node-mood { color: red; }`;
  assert.deepEqual(gaps({ css: more, list: group({}) }), []);
  assert.match(gaps({ css: more, list: group({ why: "later" }) })[0], /"later" is not a reason/);
  assert.match(gaps({ css: more, list: group({ note: "" }) })[0], /needs a note/);
  assert.match(gaps({ css: more, list: group({ names: ["vam-node-*"] }) }).join("\n"), /listed one by one/);
  assert.match(gaps({ list: group({}) })[0], /no longer in styles\.css/);
});

test("the list of what is still to come only gets shorter, save for a feature that is under way", () => {
  const before = { notYet: [{ what: "tabs", names: ["a"] }, { what: "levels", growing: "being redesigned", names: ["b"] }] };
  const now = { notYet: [{ what: "tabs", names: ["a", "c"] }, { what: "levels", growing: "being redesigned", names: ["b", "d"] }, { what: "new", growing: "says so itself", names: ["e"] }] };
  assert.deepEqual(addedLater(now, before), ["c", "e"]);
  assert.deepEqual(addedLater(before, now), []);
  assert.deepEqual(addedLater(now, null), []);
});

test("the page's stylesheet follows the same list: a new rule goes in by itself, a listed one stays out", () => {
  const text = extractViewerRules(`${css}\n.vam-mood-ring { color: red; }\n.vam-view .vam-mood-ring, .vam-map-chat .vam-mood-ring { color: blue; }`).flatMap(item => item.rules).join("\n");
  assert.ok(text.includes(".vam-mood-ring { color: red; }"));
  assert.ok(text.includes(".vam-view .vam-mood-ring { color: blue; }"), "only the selector of the thing that is not in the page goes");
  assert.ok(!text.includes("vam-map-chat"));
});
