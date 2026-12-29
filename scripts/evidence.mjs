// What merge-pr.mjs asks before "done" can reach main: a list of tests, in JSON, on main of the team repository. The one who builds
// proposes it and the one who checks agrees it before the work starts, with every test failing; only the checker turns one to passing,
// with a screenshot and the commit it tried. After Anthropic's harness for long-running agents (feature list, "passes": false; a
// separate, doubting evaluator). The owner, 2026-12-30: 「完成 = 做好 + 驗證好 (要有證據)」.
// It catches what was left out, changed or stale. It cannot tell what a picture shows, or who really wrote a line.
import { NOT_PRODUCT } from "./fixed.mjs";

const PICTURE = /\.(png|jpe?g|webp)$/i;
/** A release changes these by itself; nothing a user does is different for it. */
const VERSION_ONLY = /^(manifest\.json|NOTICE)$/;
const WORDS = /^i18n\/(en|zh-TW|zh-CN)\.ts$/;
/** Files no user meets that fixed.mjs still counts as the product. */
const SETTINGS = /^(\.gitignore|\.prettier(rc\.json|ignore)|\.worktreeinclude|LICENSE|LICENSES\/.*)$/;
/** A PR begun before this gate existed cannot have a list older than itself. */
const GATE_SINCE = "2026-12-29T23:00:00Z";
/** A list has to hold these besides what the change is for: someone looked at the screens, and someone tried to break it. */
const KINDS = ["look", "break"];
/** Not under NOT_PRODUCT's eye, yet they make what is shipped. */
const SHIPS = /^(esbuild\.config\.mjs|scripts\/(packed-text|build-product|build-bundle|build-viewer|viewer-css)\.mjs)$/;
export const inProduct = name => SHIPS.test(name) || (!NOT_PRODUCT.test(name) && !SETTINGS.test(name));
/** What the checker may fill in; everything else of a test stays as it was agreed. */
const RESULT = ["passes", "commit", "screenshot", "note", "withdrawn"];

export const HOW =
  'The list is a JSON file on main of vam-ai-team: {"quote": "<the owner\'s words>", "message": "<cmsg_… of them>", "checker": "<model>, <path of all the checker was sent and said>", "untried": [], ' +
  '"tests": [{"id", "category", "description", "steps": [], "passes": false}]}, with at least one test of category "look" and one "break". It is committed before the first commit of the PR; the checker then only adds "passes": true, ' +
  '"commit", "screenshot" (a picture in that repository) and "note". A list that can no longer pass is written anew with "replaces": "<its path>" and all its tests. Name it in the PR text: "Acceptance: <path>"';

const bodyLines = (body, name) => [...(body ?? "").replace(/\r/g, "").matchAll(new RegExp(`^${name}:[ \\t]*(.+)$`, "gm"))].map(([, line]) => line.trim());
const same = text => `${text}`.replace(/\s+/g, " ").trim();
/** A test the owner himself took back, in his words: it no longer has to pass, and stays in the list. */
const withdrawn = test => /「[^」<>]{2,}」.*cmsg_\w{20,}/.test(test.withdrawn ?? "");
const agreed = test => JSON.stringify(Object.keys(test).filter(key => !RESULT.includes(key)).sort().map(key => [key, test[key]]));

function parse(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list?.tests) && list.tests.every(test => test && typeof test === "object") ? list : null;
  } catch { return null; }
}

// io.read(path, ref?): the text of a file of the team repository (on main without ref), or null. io.size(path): its bytes, or null.
// io.history(path): {sha, date} of each commit of that repository that touched it, the oldest first. io.date(commit): when that
// commit of the product was made, or null when there is none. pictures: the screenshots already spent on another list of this check.
// Returns why the list does not hold, or "". passing: whether every test has to have passed.
export function listRefusal(path, io, passing = true, pictures = new Set()) {
  const text = io.read(path);
  if (text === null) return `there is no list ${path} on main of vam-ai-team`;
  const list = parse(text);
  if (!list) return `${path} is not a JSON list of tests`;
  if (!list.tests.length) return `${path} has no test`;
  if (!same(list.quote ?? "") || !/^cmsg_\w{20,}$/.test(list.message ?? "")) return `${path} does not quote the owner, with the id of his message`;
  const [model, seen, more] = `${list.checker ?? ""}`.split(",").map(part => part.trim());
  if (!model || !seen || more !== undefined || seen === path || !io.read(seen)?.trim()) return `${path}: "checker" is "<model>, <path>", the path a file on main of vam-ai-team with all the checker was sent and said`;

  if (!io.read(seen).includes(path)) return `${path}: ${seen}, what the checker was sent and said, does not mention this list`;

  // Every version of the list, the oldest first: a test starts failing and untried, and is then never taken out or rewritten.
  const history = io.history(path), known = new Map();
  for (const [index, version] of history.entries()) {
    // A version nobody can read (a slip of the pen) is passed over; the ones around it still have to agree.
    const then = parse(io.read(path, version.sha));
    if (!then) continue;
    if (same(then.quote) !== same(list.quote)) return `the owner's words in ${path} were changed`;
    const there = new Map(then.tests.map(test => [test.id, test]));
    for (const [id, first] of known) {
      if (!there.has(id)) return `${path}: test ${id} was taken out. A test is never removed`;
      if (agreed(there.get(id)) !== agreed(first)) return `${path}: test ${id} was rewritten after it was agreed. Only ${RESULT.join(", ")} may change`;
    }
    for (const test of then.tests) {
      if (known.has(test.id)) continue;
      if (test.passes !== false || test.commit || test.screenshot) return `${path}: test ${test.id} did not start failing and untried${index ? ", though it was added later" : ""}`;
      known.set(test.id, test);
    }
  }
  if (!history.length) return `${path} has no history on main of vam-ai-team`;
  const now = new Map(list.tests.map(test => [test.id, test]));
  if (now.size !== list.tests.length || list.tests.some(test => !test.id)) return `${path}: every test needs an id of its own`;
  for (const id of known.keys()) if (!now.has(id)) return `${path}: test ${id} was taken out. A test is never removed`;
  for (const test of list.tests) if (!known.has(test.id) || agreed(test) !== agreed(known.get(test.id))) return `${path}: test ${test.id} is not as it was agreed`;

  // A list that says it replaces another holds every test any version of that one held, as first agreed (bar "replaces" itself).
  if (list.replaces) {
    const old = new Map();
    for (const version of io.history(list.replaces)) for (const test of parse(io.read(list.replaces, version.sha))?.tests ?? []) if (!old.has(test.id)) old.set(test.id, test);
    if (!old.size) return `${path} replaces ${list.replaces}, which is not there`;
    const lost = [...old.values()].find(item => !list.tests.some(test => test.id === item.id && agreed(test) === agreed(item)));
    if (lost) return `${path} replaces ${list.replaces} and leaves out or rewrites its test ${lost.id}`;
  }

  for (const test of list.tests) {
    if (!same(test.description ?? "") || !test.steps?.length) return `${path}: test ${test.id} needs a description and steps`;
    if (!passing || withdrawn(test)) continue;
    if (test.passes !== true) return `${path}: test ${test.id} has not passed ("${same(test.description)}"). Repair it and have the checker try it`;
    if (!/^[0-9a-f]{40}$/.test(test.commit ?? "")) return `${path}: test ${test.id} does not name the full commit that was tried`;
    const shot = test.screenshot ?? "";
    if (!PICTURE.test(shot) || !(io.size(shot) >= 1000)) return `${path}: test ${test.id} has no screenshot on main of vam-ai-team (${shot || "none named"})`;
    const taken = io.history(shot)[0]?.date;
    if (!(Date.parse(taken) >= Date.parse(history[0].date))) return `${path}: ${shot} is older than the list, so it is not of this try`;
    const made = io.date(test.commit);
    if (made === null) return `${path}: test ${test.id} names a commit, and there is no such commit`;
    if (!(Date.parse(io.history(shot).at(-1).date) >= Date.parse(made))) return `${path}: ${shot} was taken before the commit test ${test.id} is said to have passed on`;
    const picture = io.sha(shot) ?? shot;
    if (pictures.has(picture)) return `${path}: ${shot} stands for two tests. Each needs its own`;
    pictures.add(picture);
  }
  return "";
}

// files: the PR's changed files as GitHub lists them. io also: started: when the PR's first commit was made; changedSince(commit): the
// files changed from it to the PR's head, or null when the head is not built on it. forMac: it changes what hands do, which counts on a Mac.
export function evidenceRefusal(body, files, io, { release = false, forMac = false } = {}) {
  const product = files.filter(file => (inProduct(file.filename) || inProduct(file.previous_filename ?? file.filename)) && !(release && VERSION_ONLY.test(file.filename)));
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
  const pictures = new Set();
  const touched = new Set(product.flatMap(file => [file.filename, file.previous_filename ?? file.filename])), tests = [], untried = [];
  for (const path of named) {
    const why = listRefusal(path, io, true, pictures);
    if (why) return `${why}. ${HOW}`;
    const list = parse(io.read(path));
    // A list written anew, because the old one can no longer pass, is as old as the one it replaces.
    const since = io.history(list.replaces ?? path)[0].date;
    if (Date.parse(io.started) >= Date.parse(GATE_SINCE) && !(Date.parse(since) < Date.parse(io.started)))
      return `${path} was first written after the work began. What passes is agreed first`;
    for (const kind of KINDS) if (!list.tests.some(test => test.category === kind)) return `${path} has no test of category "${kind}"`;
    for (const commit of new Set(list.tests.filter(test => !withdrawn(test)).map(test => test.commit))) {
      const changed = io.changedSince(commit), then = io.changedAt(commit);
      if (changed === null || then === null) return `which files changed since ${commit.slice(0, 9)}, the commit ${path} was tried on, cannot be told: the head is not built on it, or over 300 files changed. Try the head again, or split a change that large`;
      // Also what the change held when it was tried: a file put back afterwards is a change too.
      const stale = changed.filter(file => touched.has(file) || (then.includes(file) && inProduct(file)));
      if (stale.length) return `${stale.slice(0, 5).join(", ")} changed after ${path} was tried. The checker tries it again`;
    }
    tests.push(...list.tests);
    untried.push(...(list.untried ?? []));
  }
  if (untried.some(item => !same(item.what ?? "") || !same(item.notes ?? ""))) return 'each entry of "untried" needs "what" and the words for the release notes in "notes"';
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
// merged: the lists named by the changes merged since the last release; what they did not try has to be said too.
export function releaseRefusal(body, section, io, onMain, merged = []) {
  const how =
    'Put "Release acceptance: <path>" in the PR text. That JSON file, on main of vam-ai-team, is {"calibration": {"fault": "<put in on purpose>", "list": "<path>", "test": "<id that caught it>"}, ' +
    '"walk": "<list of the main flows on the last commit>", "notes": [{"sentence": "<of the release notes, word for word>", "list": "<path>", "test": "<id>"}]}';
  const [path] = bodyLines(body, "Release acceptance");
  if (!path) return `it sets a new version and names nothing behind the release notes. ${how}`;
  let table;
  try { table = JSON.parse(io.read(path)); } catch { table = null; }
  if (!table) return `there is no JSON ${path} on main of vam-ai-team. ${how}`;

  // The checker first has to find a fault we know is there.
  const { fault, list: trap, test: caughtBy } = table.calibration ?? {};
  if (!fault || !trap || !caughtBy) return `${path} does not say which fault put in on purpose the checker had to find. ${how}`;
  let why = listRefusal(trap, io, false);
  if (why) return `${why}. ${how}`;
  const caught = parse(io.read(trap)).tests.find(test => test.id === caughtBy);
  if (!(caught?.passes === false && /^[0-9a-f]{40}$/.test(caught.commit ?? "") && same(caught.note ?? "") && io.size(caught.screenshot ?? "") >= 1000) || io.history(trap).length < 2)
    return `${trap}: test ${caughtBy} was not turned down with a commit, a screenshot and a note, so the fault "${fault}" was not found. What that checker passed does not count`;
  if (io.date(caught.commit) === null) return `${trap} names a commit, and there is no such commit`;
  if (onMain(caught.commit)) return `${trap} was tried on a commit of main. The fault put in must never be there`;

  why = table.walk ? listRefusal(table.walk, io) : `${path} has no walk through the main flows`;
  if (why) return `${why}. ${how}`;
  const walk = parse(io.read(table.walk)), seenBy = list => `${list.checker}`.split(",")[1].trim();
  if (seenBy(walk) !== seenBy(parse(io.read(trap))) || !(Date.parse(io.history(trap)[0].date) <= Date.parse(io.history(table.walk)[0].date)))
    return `the fault has to be put before the walk and found by the same checker, with one file of what it was sent and said for ${trap} and ${table.walk}. ${how}`;
  const firstVersion = (list, holds) => io.history(list).find(version => parse(io.read(list, version.sha))?.tests.some(holds))?.date;
  if (!(Date.parse(firstVersion(trap, test => test.id === caughtBy && test.commit)) <= Date.parse(firstVersion(table.walk, test => test.passes === true))))
    return `the checker has to find the fault put in before it passes the walk. ${how}`;
  for (const { commit } of walk.tests.filter(test => !withdrawn(test))) {
    const changed = io.changedSince(commit);
    if (!changed || changed.some(file => inProduct(file) && !VERSION_ONLY.test(file))) return `the product changed after the walk through the main flows (${table.walk}). Walk through them on the last commit`;
  }

  const notTried = [table.walk, ...merged];
  for (const list of notTried) if (!parse(io.read(list))) return `${list}, named by a change of this version, cannot be read as a list, so what it did not try is not known`;
  const rows = new Map((table.notes ?? []).map(row => [same(row.sentence), row]));
  // The words that say what was not tried are behind themselves.
  const gaps = new Set(notTried.flatMap(list => (parse(io.read(list)).untried ?? []).flatMap(item => sentences(item.notes ?? ""))));
  const claims = sentences(section).filter(sentence => !gaps.has(sentence));
  const open = claims.filter(sentence => !rows.has(sentence));
  if (open.length) return `${open.length} sentence(s) of the release notes have no test behind them, such as "${open[0]}". ${how}`;
  for (const sentence of claims) {
    const { list, test } = rows.get(sentence);
    if (!notTried.includes(list)) return `"${sentence}": ${list} is neither the walk nor the list of a change in this version`;
    why = listRefusal(list, io);
    if (why) return `"${sentence}": ${why}`;
    if (!parse(io.read(list)).tests.some(item => item.id === test && item.passes === true)) return `"${sentence}": ${list} has no passing test ${test}`;
  }
  for (const list of notTried) {
    const unsaid = (parse(io.read(list)).untried ?? []).find(item => !same(item.notes ?? "") || !same(section).includes(same(item.notes)));
    if (unsaid) return `${list} says "${unsaid.what}" was not tried, so the release notes have to say it, in the words of its "notes"`;
  }
  return "";
}
