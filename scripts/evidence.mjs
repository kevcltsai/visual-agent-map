// What merge-pr.mjs asks before "done" can reach main: a list of tests, in JSON, on main of the team repository. The one who builds
// proposes it and the one who checks agrees it before the work starts, with every test failing; only the checker turns one to passing,
// with a screenshot and the commit it tried. After Anthropic's harness for long-running agents (feature list, "passes": false; a
// separate, doubting evaluator). The owner, 2026-12-30: 「完成 = 做好 + 驗證好 (要有證據)」.
// It catches what was left out, changed or stale. It cannot tell what a picture shows, or who really wrote a line.
import { NOT_PRODUCT } from "./fixed.mjs";

const PICTURE = /\.(png|jpe?g|webp)$/i;
/** A release changes these by itself; nothing a user does is different for it. */
const VERSION_ONLY = /^(manifest\.json|NOTICE)$/;
const WORDS = /^i18n\/[\w-]+\.ts$/;
/** What the checker may fill in; everything else of a test stays as it was agreed. */
const RESULT = ["passes", "commit", "screenshot", "note"];

export const HOW =
  'The list is a JSON file on main of vam-ai-team: {"quote": "<the owner\'s words>", "checker": "<model>, <path of all the checker was sent and said>", "untried": [], ' +
  '"tests": [{"id", "category", "description", "steps": [], "passes": false}]}. It is committed before the first commit of the PR; the checker then only adds "passes": true, ' +
  '"commit", "screenshot" (a picture in that repository) and "note". Name it in the PR text: "Acceptance: <path>"';

const bodyLines = (body, name) => [...(body ?? "").replace(/\r/g, "").matchAll(new RegExp(`^${name}:[ \\t]*(.+)$`, "gm"))].map(([, line]) => line.trim());
const same = text => `${text}`.replace(/\s+/g, " ").trim();
const agreed = test => JSON.stringify(Object.keys(test).filter(key => !RESULT.includes(key)).sort().map(key => [key, test[key]]));

function parse(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list?.tests) && list.tests.every(test => test && typeof test === "object") ? list : null;
  } catch { return null; }
}

// io.read(path, ref?): the text of a file of the team repository (on main without ref), or null. io.size(path): its bytes, or null.
// io.history(path): {sha, date} of each commit of that repository that touched it, the oldest first.
// Returns why the list does not hold, or "". passing: whether every test has to have passed.
export function listRefusal(path, io, passing = true) {
  const text = io.read(path);
  if (text === null) return `there is no list ${path} on main of vam-ai-team`;
  const list = parse(text);
  if (!list) return `${path} is not a JSON list of tests`;
  if (!list.tests.length) return `${path} has no test`;
  if (!same(list.quote ?? "")) return `${path} does not quote the owner`;
  const seen = `${list.checker ?? ""}`.split(",").at(-1).trim();
  if (!seen || io.read(seen) === null) return `${path} does not name a file, on main of vam-ai-team, with all the checker was sent and said`;

  const [first] = io.history(path), start = first && parse(io.read(path, first.sha));
  if (!start) return `the first version of ${path} is not a list of tests`;
  if (start.tests.some(test => test.passes !== false)) return `${path} did not start with every test failing`;
  if (same(start.quote) !== same(list.quote)) return `the owner's words in ${path} were changed`;
  const now = new Map(list.tests.map(test => [test.id, test]));
  if (now.size !== list.tests.length || list.tests.some(test => !test.id)) return `${path}: every test needs an id of its own`;
  for (const test of start.tests) {
    if (!now.has(test.id)) return `${path}: test ${test.id} was taken out. A test is never removed`;
    if (agreed(now.get(test.id)) !== agreed(test)) return `${path}: test ${test.id} was rewritten after it was agreed. Only ${RESULT.join(", ")} may change`;
  }

  const pictures = new Set();
  for (const test of list.tests) {
    if (!same(test.description ?? "") || !test.steps?.length) return `${path}: test ${test.id} needs a description and steps`;
    if (!passing) continue;
    if (test.passes !== true) return `${path}: test ${test.id} has not passed ("${same(test.description)}"). Repair it and have the checker try it`;
    if (!/^[0-9a-f]{40}$/.test(test.commit ?? "")) return `${path}: test ${test.id} does not name the full commit that was tried`;
    const shot = test.screenshot ?? "";
    if (!PICTURE.test(shot) || !(io.size(shot) >= 1000)) return `${path}: test ${test.id} has no screenshot on main of vam-ai-team (${shot || "none named"})`;
    if (pictures.has(shot)) return `${path}: ${shot} stands for two tests. Each needs its own`;
    pictures.add(shot);
  }
  return "";
}

// files: the PR's changed files as GitHub lists them. io also: started: when the PR's first commit was made; changedSince(commit): the
// files changed from it to the PR's head, or null when the head is not built on it. forMac: it changes what hands do, which counts on a Mac.
export function evidenceRefusal(body, files, io, { release = false, forMac = false } = {}) {
  const product = files.filter(file => !NOT_PRODUCT.test(file.filename) && !(release && VERSION_ONLY.test(file.filename)));
  if (!product.length) return "";
  const named = bodyLines(body, "Acceptance");
  if (!named.length) return `it changes the product and names no list of tests that passed. ${HOW}`;
  const none = /^none\b[\s:-]*(.*)$/i.exec(named[0]);
  if (none) {
    const changed = product.reduce((sum, file) => sum + (file.changes ?? Infinity), 0);
    if (!product.every(file => WORDS.test(file.filename)) || changed > 12 || none[1].length < 10)
      return `"Acceptance: none - <why>" is only for a few words of i18n/*.ts put right. ${HOW}`;
    return "";
  }
  const touched = new Set(product.map(file => file.filename)), tests = [], untried = [];
  for (const path of named) {
    const why = listRefusal(path, io);
    if (why) return `${why}. ${HOW}`;
    const list = parse(io.read(path));
    if (!(Date.parse(io.history(path)[0].date) < Date.parse(io.started))) return `${path} was first written after the work began. What passes is agreed first`;
    for (const commit of new Set(list.tests.map(test => test.commit))) {
      const changed = io.changedSince(commit);
      if (changed === null) return `${path} was tried on ${commit.slice(0, 9)}, which this PR's head is not built on. Try the head again`;
      const stale = changed.filter(file => touched.has(file));
      if (stale.length) return `${stale.slice(0, 5).join(", ")} changed after ${path} was tried. The checker tries it again`;
    }
    tests.push(...list.tests);
    untried.push(...(list.untried ?? []));
  }
  if (forMac && !tests.some(test => test.platform === "mac") && !untried.some(item => /\bmac\b/i.test(item.what ?? "")))
    return 'it changes keys, mouse or scrolling, and those count only when seen on a Mac: a test with "platform": "mac", or "Mac" under "untried" with what the release notes say';
  return "";
}

/** The sentences of one version's release notes; headings are not sentences. */
export function sentences(section) {
  return section.replace(/\r/g, "").split("\n")
    .filter(line => line.trim() && !line.startsWith("#"))
    .flatMap(line => line.replace(/^\s*[-*]\s+/, "").split(/(?<=[.!?])\s+|(?<=[。！？])/))
    .map(same)
    .filter(Boolean);
}

// section: the release notes of the version the PR sets. onMain(commit): whether main holds it.
export function releaseRefusal(body, section, io, onMain) {
  const how =
    'Put "Release acceptance: <path>" in the PR text. That JSON file, on main of vam-ai-team, is {"calibration": {"fault": "<put in on purpose>", "list": "<path>"}, ' +
    '"walk": "<list of the main flows on the last commit>", "notes": [{"sentence": "<of the release notes, word for word>", "list": "<path>", "test": "<id>"}]}';
  const [path] = bodyLines(body, "Release acceptance");
  if (!path) return `it sets a new version and names nothing behind the release notes. ${how}`;
  let table;
  try { table = JSON.parse(io.read(path)); } catch { table = null; }
  if (!table) return `there is no JSON ${path} on main of vam-ai-team. ${how}`;

  // The checker first has to find a fault we know is there.
  const { fault, list: trap } = table.calibration ?? {};
  if (!fault || !trap) return `${path} does not say which fault put in on purpose the checker had to find. ${how}`;
  let why = listRefusal(trap, io, false);
  if (why) return `${why}. ${how}`;
  const failed = parse(io.read(trap)).tests.filter(test => test.passes === false && test.commit);
  if (!failed.length) return `${trap}: no test was turned down, so the fault "${fault}" was not found. What that checker passed does not count`;
  if (failed.some(test => onMain(test.commit))) return `${trap} was tried on a commit of main. The fault put in must never be there`;

  why = table.walk ? listRefusal(table.walk, io) : `${path} has no walk through the main flows`;
  if (why) return `${why}. ${how}`;
  for (const { commit } of parse(io.read(table.walk)).tests) {
    const changed = io.changedSince(commit);
    if (!changed || changed.some(file => !NOT_PRODUCT.test(file) && !VERSION_ONLY.test(file))) return `the product changed after the walk through the main flows (${table.walk}). Walk through them on the last commit`;
  }

  const rows = new Map((table.notes ?? []).map(row => [same(row.sentence), row]));
  const open = sentences(section).filter(sentence => !rows.has(sentence));
  if (open.length) return `${open.length} sentence(s) of the release notes have no test behind them, such as "${open[0]}". ${how}`;
  for (const sentence of sentences(section)) {
    const { list, test } = rows.get(sentence);
    why = listRefusal(list, io);
    if (why) return `"${sentence}": ${why}`;
    const { tests, untried = [] } = parse(io.read(list));
    if (!tests.some(item => item.id === test)) return `"${sentence}": ${list} has no test ${test}`;
    const unsaid = untried.find(item => !same(item.notes ?? "") || !same(section).includes(same(item.notes)));
    if (unsaid) return `"${sentence}": ${list} says "${unsaid.what}" was not tried, so the release notes have to say it, in the words of its "notes"`;
  }
  return "";
}
