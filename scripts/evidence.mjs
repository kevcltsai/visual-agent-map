// What merge-pr.mjs asks before "done" can reach main: not lines that say it was tried, but a record on main of the team repository
// with a screenshot for every question of an exam somebody else wrote beforehand. The owner, 2026-12-30: 「完成 = 做好 + 驗證好 (要有證據)」.
// It catches what was left out, stale or skipped. It cannot tell what a picture shows, or who really wrote the exam and the answers.
import { NOT_PRODUCT } from "./fixed.mjs";

const PICTURE = /\.(png|jpe?g|webp)$/i;
const NONE = /^(沒有|none)[。.]?$/i;
const FIELDS = ["commit", "原話", "入口", "資料", "碰到的檔案", "出題者", "檢查者", "沒驗"];
/** A release changes these by itself; nothing a user does is different for it. */
const VERSION_ONLY = /^(manifest\.json|NOTICE)$/;
const WORDS = /^i18n\/[\w-]+\.ts$/;

export const HOW =
  "A record is a file on main of vam-ai-team with one \"欄名：值\" per line (commit, 原話, 入口, 資料, 碰到的檔案, 出題者, 檢查者, 沒驗), then \"考題：\" and one \"- 題目 → 過｜what was seen｜screenshot path\" per question. " +
  "出題者 and 檢查者 are \"<model>, <path of the file with all they were sent and said>\"; the exam file is committed once, before the first commit of the PR. " +
  "Name it in the PR text: \"Evidence: <path of the record>\"";

const lines = text => text.replace(/\r/g, "").split("\n");
const listOf = value => value.split(/[,，、]/).map(part => part.trim()).filter(Boolean);
const fileOf = value => listOf(value).at(-1) ?? "";
const bodyLines = (body, name) => [...(body ?? "").replace(/\r/g, "").matchAll(new RegExp(`^${name}:[ \\t]*(.+)$`, "gm"))].map(([, line]) => line.trim());
const same = text => text.replace(/\s+/g, " ").trim();

export function parseRecord(text) {
  const fields = {}, questions = [];
  let asking = false;
  for (const line of lines(text)) {
    if (/^考題[：:]/.test(line)) { asking = true; continue; }
    if (asking && /^- /.test(line)) {
      const [question, answer = ""] = line.slice(2).split("→");
      const [verdict = "", saw = "", shot = ""] = answer.split(/[|｜]/).map(part => part.trim());
      questions.push({ question: same(question), verdict, saw, shot: shot.replace(/`/g, "") });
    }
    const field = /^([^：:\-#|]+)[：:][ \t]*(.*)$/.exec(line);
    if (field && !asking) fields[field[1].trim()] = field[2].trim();
  }
  return { fields, questions };
}

// io.read(path): the text of a file on main of the team repository, or null. io.size(path): its bytes, or null.
// Returns why the record does not hold, or "". passing: whether every question has to have passed.
export function recordRefusal(path, io, passing = true) {
  const text = io.read(path);
  if (text === null) return `there is no record ${path} on main of vam-ai-team`;
  const { fields, questions } = parseRecord(text);
  const lacking = FIELDS.filter(name => !fields[name]);
  if (lacking.length) return `${path} does not fill in ${lacking.join("、")}`;
  if (!/^[0-9a-f]{40}$/.test(fields.commit)) return `${path} does not name the full commit that was tried`;
  const exam = fileOf(fields["出題者"]), checker = fileOf(fields["檢查者"]);
  if (exam === checker) return `${path}: who wrote the exam and who answered it have to be two, each with a file of their own`;
  for (const file of [exam, checker]) if (io.read(file) === null) return `${path} names ${file}, which is not on main of vam-ai-team`;
  if (!questions.length) return `${path} has no question under 「考題」`;
  const asked = lines(io.read(exam)).filter(line => line.startsWith("- ")).map(line => same(line.slice(2)));
  const dropped = asked.filter(question => !questions.some(item => item.question === question));
  if (!asked.length) return `the exam ${exam} has no question`;
  if (dropped.length) return `${path} leaves out ${dropped.length} question(s) of the exam, such as "${dropped[0]}"`;
  const pictures = new Set();
  for (const { question, verdict, saw, shot } of questions) {
    if (passing && verdict !== "過") return `${path}: "${question}" did not pass (${verdict || "no verdict"}). Repair it and have it tried again`;
    if (!saw) return `${path}: "${question}" does not say what was seen`;
    if (!PICTURE.test(shot) || !(io.size(shot) >= 1000)) return `${path}: "${question}" has no screenshot on main of vam-ai-team (${shot || "none named"})`;
    if (pictures.has(shot)) return `${path}: ${shot} stands for two questions. Each needs its own`;
    pictures.add(shot);
  }
  return "";
}

// files: the PR's changed files as GitHub lists them. io also: history(path): when each commit of the team repository that touched it
// was made; started: when the PR's first commit was made; changedSince(commit): the files changed from it to the PR's head, or null
// when it is not one the head is built on.
export function evidenceRefusal(body, files, io, release = false) {
  const product = files.filter(file => !NOT_PRODUCT.test(file.filename) && !(release && VERSION_ONLY.test(file.filename)));
  if (!product.length) return "";
  const named = bodyLines(body, "Evidence");
  if (!named.length) return `it changes the product and names no record of what was tried. ${HOW}`;
  const none = /^none\b[\s:-]*(.*)$/i.exec(named[0]);
  if (none) {
    const changed = product.reduce((sum, file) => sum + (file.changes ?? Infinity), 0);
    if (!product.every(file => WORDS.test(file.filename)) || changed > 12 || none[1].length < 10)
      return `"Evidence: none - <why>" is only for a few words of i18n/*.ts put right. ${HOW}`;
    return "";
  }
  const touched = product.map(file => file.filename);
  for (const path of named) {
    const why = recordRefusal(path, io);
    if (why) return `${why}. ${HOW}`;
    const { fields } = parseRecord(io.read(path));
    const exam = fileOf(fields["出題者"]), times = io.history(exam);
    if (times.length !== 1) return `the exam ${exam} was changed after it was written (${times.length} commits). Have a new one written by somebody else`;
    if (!(Date.parse(times[0]) < Date.parse(io.started))) return `the exam ${exam} was written after the work began. It has to come first`;
    const missing = touched.filter(file => !listOf(fields["碰到的檔案"]).includes(file));
    if (missing.length) return `${path}: 碰到的檔案 leaves out ${missing.slice(0, 5).join(", ")}`;
    const changed = io.changedSince(fields.commit);
    if (changed === null) return `${path} was tried on ${fields.commit.slice(0, 9)}, which this PR's head is not built on. Try the head again`;
    const stale = changed.filter(file => touched.includes(file));
    if (stale.length) return `${stale.slice(0, 5).join(", ")} changed after ${path} was tried. Try the questions they touch again`;
  }
  return "";
}

/** The sentences of one version's release notes; headings are not sentences. */
export function sentences(section) {
  return lines(section)
    .filter(line => line.trim() && !line.startsWith("#"))
    .flatMap(line => line.replace(/^\s*[-*]\s+/, "").split(/(?<=[.!?])\s+|(?<=[。！？])/))
    .map(same)
    .filter(Boolean);
}

// section: the release notes of the version the PR sets. onMain(commit): whether main holds it.
export function releaseRefusal(body, section, io, onMain) {
  const how =
    'Put "Release evidence: <path>" in the PR text. That file, on main of vam-ai-team, has "commit：", "考官測試：<the fault put in> | 抓到 | <record>", "主流程走查：<record>" and one line "- 「<a sentence of the release notes, word for word>」 → <record>" for each sentence';
  const [path] = bodyLines(body, "Release evidence");
  if (!path) return `it sets a new version and names no table of evidence for the release notes. ${how}`;
  const text = io.read(path);
  if (text === null) return `there is no ${path} on main of vam-ai-team. ${how}`;
  const field = name => new RegExp(`^${name}[：:][ \\t]*(.+)$`, "m").exec(text.replace(/\r/g, ""))?.[1].trim() ?? "";

  const [fault = "", caught = "", trap = ""] = field("考官測試").split(/[|｜]/).map(part => part.trim());
  if (!fault || caught !== "抓到" || !trap) return `${path} does not show that the checker caught a fault put in on purpose. ${how}`;
  let why = recordRefusal(trap, io, false);
  if (why) return `${why}. ${how}`;
  const planted = parseRecord(io.read(trap));
  if (!planted.questions.some(item => item.verdict === "不過")) return `${trap}: no question failed, so the fault "${fault}" was not caught. Everything that checker passed is void`;
  if (onMain(planted.fields.commit)) return `${trap} was tried on a commit of main. The fault put in must never be there`;

  const walk = field("主流程走查");
  why = walk ? recordRefusal(walk, io) : `${path} has no 主流程走查`;
  if (why) return `${why}. ${how}`;
  const changed = io.changedSince(parseRecord(io.read(walk)).fields.commit);
  const after = changed?.filter(file => !NOT_PRODUCT.test(file) && !VERSION_ONLY.test(file));
  if (!after || after.length) return `the product changed after the walk through the main flows (${walk}). Walk through them on the last commit`;

  const rows = new Map([...text.matchAll(/^- 「(.+)」\s*→\s*(\S+)/gm)].map(([, sentence, record]) => [same(sentence), record]));
  const open = sentences(section).filter(sentence => !rows.has(sentence));
  if (open.length) return `${open.length} sentence(s) of the release notes have no evidence, such as "${open[0]}". ${how}`;
  for (const sentence of sentences(section)) {
    const record = rows.get(sentence);
    why = recordRefusal(record, io);
    if (why) return `"${sentence}": ${why}`;
    const { fields } = parseRecord(io.read(record));
    if (NONE.test(fields["沒驗"])) continue;
    const said = same(fields["公開說法"] ?? "");
    if (!said || !same(section).includes(said)) return `"${sentence}": ${record} says something was not tried (${fields["沒驗"]}), so the release notes have to say it: fill in 「公開說法：」 there with the words the notes use`;
  }
  return "";
}
