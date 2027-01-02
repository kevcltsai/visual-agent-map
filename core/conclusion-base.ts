import type { SummaryChange } from "../ai/types";
import { translateNote, type NoteLanguage } from "../i18n";
import { isPlaceholder } from "./note-placeholder";
import { SUMMARY_LIMIT, summaryWidth, truncateSummary } from "../ai/result-utils";
import { sentenceWithList } from "./deep-summary";
import { changedExample, conclusionParts, examplesIn, sameWords, withoutExamples } from "./summary-examples";

/**
 * A research starts from the conclusion a card has: what holds is copied, what the findings contradict is changed or removed, what is
 * new is added. The reply lists only what it did not copy, by number and with a reason; the program compares the new text with the old
 * one itself, so a sentence that is gone without a word is in the update log too. Pure.
 */
export interface ConclusionBase {
  /** The old summary as it stands on the card. */
  summary: string;
  /** The same without the examples behind it: `statements` are its sentences, word for word and in order. */
  conclusion: string;
  /** Every sentence of the old summary, as the request numbers them from 1. */
  statements: string[];
  /** How many of them, at the end, are examples that the program puts behind the new conclusion. */
  examples: number;
  /** The Detail the run updates, when it has examples: the reply may give one of them up too, by quoting it. */
  detail?: string;
}

/** The words that stand in the request for the placeholder (see summaryForPrompt). */
const saysNone = (summary: string): boolean =>
  (["en", "zh-TW"] as const).some(language => summary === translateNote(language, "note.no_conclusion_yet"));

/** The sentences of a text, each line of a list one of its own. */
const lines = (text: string): string[] =>
  text
    .split(/(?<=[。！？!?])|(?<=\.)(?=\s)|\n/)
    .map(line => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter(line => sameWords(line));

export function conclusionBase(summary: string, detail = ""): ConclusionBase | undefined {
  if (!summary.trim() || isPlaceholder(summary) || saysNone(summary)) return undefined;
  const parts = conclusionParts(summary);
  const statements = [...lines(parts?.conclusion ?? summary), ...(parts?.examples ?? [])];
  if (!statements.length) return undefined;
  return {
    summary,
    conclusion: parts?.conclusion ?? summary,
    statements,
    examples: parts?.examples.length ?? 0,
    ...(examplesIn(detail).length ? { detail } : {})
  };
}

interface ReplyRow {
  what: "changed" | "removed" | "unfound";
  text: string;
  why: string;
}
/** What the reply says of the statements, by index. A change or a removal without a reason, or a change to nothing, is no answer. */
export interface ReplyRows {
  statements: ReadonlyMap<number, ReplyRow>;
  /** Examples of the old Detail the reply gave up with a reason. */
  detail: readonly { was: string; why: string }[];
}
/** How much of a sentence or a reason the log quotes: a whole one, as long as a one-sentence summary may be. */
const QUOTE_MAX = SUMMARY_LIMIT;
/** Text a log line can quote and two texts can be compared by: no picture, link, source marker, tag or code is left to act in the note. */
const plain = (text: string): string =>
  text
    // The zero-width space a saved tag has behind its `<` is no difference: the reply names the same tag without it.
    .replace(/<\u200b/g, "<")
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]|\[S\d+\]|\[\^[^\]]+\]|<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, "")
    .replace(
      /(?<!\[)(?:\[\[(?:[^\]|]*\|)?([^\]]*)\]\]|\[([^\]]*)\]\([^)]*\))/g,
      (_all, wiki?: string, link?: string) => wiki ?? link ?? ""
    )
    .replace(/[`[\]]|%%/g, "")
    .replace(/</g, "＜");
/** The words of a text without its links and source marks. */
export const words = (text: string): string => sameWords(plain(text));
/**
 * Whether an example is one of these texts, or an example in one of them, word for word: two examples that differ in a place or a
 * figure are two, and giving up one says nothing of the other.
 */
export function isOneOf(texts: readonly string[]): (example: string) => boolean {
  const known = new Set(texts.flatMap(text => [text, ...examplesIn(text)]).map(words));
  return example => known.has(words(example));
}
const oneLine = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
export function replyRows(reply: unknown, base: ConclusionBase): ReplyRows {
  const statements = new Map<number, ReplyRow>();
  const detail: { was: string; why: string }[] = [];
  for (const item of (Array.isArray(reply) ? reply : []) as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const { n, what, text, why } = item as Record<string, unknown>;
    const row = { text: oneLine(text), why: oneLine(why) };
    if (n === 0 && (what === "removed" || what === "changed") && row.text && row.why) {
      // Quoted from the Detail; only an example that stands there can be given up.
      const quoted = isOneOf([row.text]);
      const was = examplesIn(base.detail ?? "").find(quoted);
      if (was && !detail.some(it => it.was === was)) detail.push({ was, why: row.why });
    }
    if (typeof n !== "number" || !base.statements[n - 1] || statements.has(n - 1)) continue;
    if (what === "unfound" || (row.why && (what === "removed" || (what === "changed" && row.text))))
      statements.set(n - 1, { what, ...row });
  }
  return { statements, detail };
}

/** The examples that go behind the new conclusion, by index: each as it was, but one the reply changed or removed with a reason. */
export function keptExamples(base: ConclusionBase, rows: ReplyRows): Map<number, string> {
  const first = base.statements.length - base.examples;
  const old = base.statements.slice(first);
  const changed = old.filter((_, index) => rows.statements.get(first + index)?.what === "changed").length;
  // Changed ones may use up what is left of a summary's length, so that they do not grow with every run.
  const spare = Math.max(0, SUMMARY_LIMIT - summaryWidth(old.join(""))) / Math.max(1, changed);
  const kept = new Map<number, string>();
  old.forEach((was, index) => {
    const row = rows.statements.get(first + index);
    if (row?.what === "removed") return;
    const now = row?.what === "changed" ? changedExample(was, row.text, summaryWidth(was) + spare) : undefined;
    kept.set(first + index, now ?? was);
  });
  return kept;
}

/** The old text without what the reply removed or changed with a reason: the examples in the rest may not get lost. */
export const heldText = (base: ConclusionBase, rows: ReplyRows): string =>
  base.statements
    .map((old, index) => {
      const row = rows.statements.get(index);
      return !row || row.what === "unfound" ? old : row.what === "changed" ? row.text : "";
    })
    .join("\n");

/** From this many letters on, a text that holds the answer to a check is taken for it; a shorter one ("None.") may stand in any sentence. */
const ANSWER_MIN = 8;
/** Rows that together say this share of the answer say it. */
const MOST = 0.8;
/** Whether a text is the answer to a check, or holds it: that is no conclusion of a topic, wherever the reply put it. */
export function saysAnswer(text: string, answer: string): boolean {
  const [said, whole] = [words(text), words(answer)];
  return !!whole && (whole.length < ANSWER_MIN ? said === whole : said.includes(whole));
}
/** Whether a summary is only a part of the answer. A correction may well be: the answer can quote the right sentence. */
export const partOfAnswer = (text: string, answer: string, min = ANSWER_MIN): boolean =>
  words(text).length >= min && words(answer).includes(words(text));

/** What stands before a point in its line. */
const LIST_MARK = /^\s*(?:[-*]|\d+[.)、])\s*$/;
/**
 * The old conclusion (without its examples) with only what the reply changed or removed with a reason: what a run writes that was asked
 * to check the cards. Its own new summary may tell of the check, and nothing in it says which of its sentences do. A row that cannot be
 * used is not in `rows` but in `unused`, for the update log: it is the answer itself, there is no room for it, or nothing would be left.
 */
export function correctedConclusion(
  base: ConclusionBase,
  reply: ReplyRows,
  answer: string,
  /** The width of the whole conclusion; of one line for a sentence with a list. */
  limit: number
): { text: string; rows: ReplyRows; unused: SummaryChange[] } {
  const listed = !base.examples && !!sentenceWithList(base.conclusion);
  const statements = new Map(reply.statements);
  const unused = new Map<number, SummaryChange>();
  const drop = (index: number): void => {
    unused.set(index, { kind: "kept", was: base.statements[index], why: statements.get(index)!.why });
    statements.delete(index);
  };
  const changed = (): [number, ReplyRow][] => [...statements].filter(([, row]) => row.what === "changed");
  for (const [index, row] of changed()) if (saysAnswer(row.text, answer)) drop(index);
  // The answer in parts, a row for each. One part alone may be a correction that the answer quotes.
  const parts = changed().filter(([, row]) => partOfAnswer(row.text, answer, 1));
  if (parts.length > 1 && parts.map(([, row]) => words(row.text)).join("").length >= words(answer).length * MOST)
    for (const [index] of parts) drop(index);
  let text = base.conclusion;
  // Each sentence in its own place, after the one before it: the same words may stand inside an earlier one.
  let from = 0;
  const own = base.statements.length - base.examples;
  base.statements.slice(0, own).forEach((was, index) => {
    const at = text.indexOf(was, from);
    const end = at + was.length;
    const row = statements.get(index);
    const line = text.lastIndexOf("\n", at - 1) + 1;
    const marked = LIST_MARK.test(text.slice(line, at));
    from = end;
    if (row?.what === "changed") {
      const now = marked ? row.text.replace(/^(?:[-*]|\d+[.)、])\s+/, "") : row.text;
      const next = text.slice(0, at) + now + text.slice(end);
      const [before, after] = listed ? [was, now] : [text, next];
      if (summaryWidth(after) > Math.max(limit, summaryWidth(before))) return drop(index);
      text = next;
      from = at + now.length;
    } else if (row?.what === "removed") {
      const next = text.indexOf("\n", end);
      // The only sentence of its line goes with the line, so that no bare list mark stays.
      const alone = (marked || !text.slice(line, at).trim()) && !text.slice(end, next < 0 ? undefined : next).trim();
      from = alone ? line : at;
      text =
        text.slice(0, from) + (alone ? (next < 0 ? "" : text.slice(next + 1)) : text.slice(end).replace(/^[ \t]+/, ""));
    }
  });
  // A card without a conclusion says less than one that a check doubts.
  if (!sameWords(text)) {
    text = base.conclusion;
    for (let index = 0; index < own; index++) if (statements.get(index)?.why) drop(index);
  }
  return {
    text: text.trim(),
    rows: { statements, detail: reply.detail },
    unused: [...unused].sort(([a], [b]) => a - b).map(([, change]) => change)
  };
}

/** Whether `was` stands in the text as a sentence (or several) of its own: inside a longer one it may mean the opposite. */
function stands(text: string, was: string): boolean {
  const parts = lines(plain(text)).map(sameWords);
  const wanted = words(was);
  return parts.some((_, from) => {
    let run = "";
    for (let at = from; at < parts.length && run.length < wanted.length; at++) run += parts[at];
    return run === wanted;
  });
}

/**
 * What became of the old summary. The program looks itself; the reply only gives the reasons. `now` is the text that is stored,
 * `reply` the one the AI wrote (the program may have cut it) and `detail` the AI's new Detail.
 */
export function summaryChanges(
  base: ConclusionBase,
  rows: ReplyRows,
  text: { now: string; reply: string; detail: string }
): SummaryChange[] {
  const stored = keptExamples(base, rows);
  const changes = base.statements.flatMap((was, index): SummaryChange[] => {
    const row = rows.statements.get(index);
    if (stands(text.now, was)) return row?.what === "unfound" ? [{ kind: "unfound", was }] : [];
    if (!row || row.what === "unfound") return [{ kind: stands(text.reply, was) ? "cut" : "unexplained", was }];
    const now = (row.what === "changed" && stored.get(index)) || row.text;
    // Said to have become a sentence that does not stand there: all that is true is that the old one is gone, and why.
    return row.what === "changed" && stands(text.now, now)
      ? [{ kind: "changed", was, now, why: row.why }]
      : [{ kind: "removed", was, why: row.why }];
  });
  return [...changes, ...detailChanges(rows, text.detail)];
}
/** The examples of the old Detail that the reply gave up with a reason and that are gone. */
const detailChanges = (rows: ReplyRows, detail: string): SummaryChange[] =>
  rows.detail
    .filter(({ was }) => !stands(detail, was) && !examplesIn(detail).some(isOneOf([was])))
    .map(({ was, why }): SummaryChange => ({ kind: "detail", was, why }));

/**
 * What became of a conclusion that stays but for the named corrections: just those, used or not. Nothing else of it can be gone, so the
 * texts are not compared (the parts an example is split into stand in no text word for word).
 */
export function namedChanges(
  base: ConclusionBase,
  { rows, unused }: { rows: ReplyRows; unused: readonly SummaryChange[] },
  detail: string
): SummaryChange[] {
  const stored = keptExamples(base, rows);
  return [
    ...base.statements.flatMap((was, index): SummaryChange[] => {
      const row = rows.statements.get(index);
      if (!row) return [];
      if (row.what === "unfound") return [{ kind: "unfound", was }];
      if (row.what === "removed") return [{ kind: "removed", was, why: row.why }];
      const now = stored.get(index) ?? row.text;
      // "Changed" to the same words: nothing became of it.
      return words(now) === words(was) ? [] : [{ kind: "changed", was, now, why: row.why }];
    }),
    ...unused,
    ...detailChanges(rows, detail)
  ];
}

/** `own`: the conclusion is the user's and stayed, so only what became of the Detail counts, and what a check says of it. */
const counted = (changes: readonly SummaryChange[] | undefined, own: boolean): readonly SummaryChange[] =>
  (changes ?? []).filter(change => !own || change.kind === "detail" || change.kind === "kept");

/** The old sentences the reply gave up with a reason. */
export const settledTexts = (changes: readonly SummaryChange[] | undefined, own: boolean): string[] =>
  counted(changes, own).flatMap(({ kind, was, why }) => (why && kind !== "kept" ? [was] : []));
/** The old Detail without the examples among them: they are not put back into the new one. */
export function withoutSettled(detail: string, changes: readonly SummaryChange[] | undefined, own: boolean): string {
  const settled = settledTexts(changes, own);
  return settled.length ? withoutExamples(detail, isOneOf(settled)) : detail;
}

/** As much of a text as a log line quotes. */
const bare = (text = ""): string =>
  truncateSummary(oneLine(plain(text)), QUOTE_MAX).replace(/(?<![。.；;])[。.；;]+$/, "");

/** The end of the run's line in the update log: what became of the conclusion, and what a check the user asked for came to. */
export function runLog(
  result: { summaryChanges?: readonly SummaryChange[]; checkAnswer?: string; summaryAside?: string },
  language: NoteLanguage,
  own = false
): string {
  // The user's own conclusion stays whatever was found; the note then says which sentence differs, what was found instead, and why.
  const changes = own
    ? result.summaryChanges?.map(change =>
        change.kind === "changed" || change.kind === "removed" ? { ...change, kind: "kept" as const } : change
      )
    : result.summaryChanges;
  return [
    result.checkAnswer ? translateNote(language, "note.check_answer_0", bare(result.checkAnswer)) : "",
    result.summaryAside && !own ? translateNote(language, "note.summary_aside_0", bare(result.summaryAside)) : "",
    changeLog(changes, language, own)
  ]
    .filter(Boolean)
    .reduce((all, part) => (all ? translateNote(language, "note.log_joined_0_1", all, part) : part), "");
}

/** Those changes as the end of the run's line in the update log; "" when the old text is still there word for word. */
export function changeLog(changes: readonly SummaryChange[] | undefined, language: NoteLanguage, own = false): string {
  const line = ({ kind, was, now, why }: SummaryChange): string => {
    if (kind === "changed")
      return translateNote(language, "note.conclusion_changed_0_1_2", bare(was), bare(now), bare(why));
    if (kind === "removed") return translateNote(language, "note.conclusion_removed_0_1", bare(was), bare(why));
    if (kind === "detail") return translateNote(language, "note.detail_example_removed_0_1", bare(was), bare(why));
    if (kind === "unfound") return translateNote(language, "note.conclusion_unfound_0", bare(was));
    // The user's own sentence: what was found instead stands beside it, for them to take over.
    if (kind === "kept" && own && now)
      return translateNote(language, "note.conclusion_own_kept_0_1_2", bare(was), bare(now), bare(why));
    if (kind === "kept") return translateNote(language, "note.conclusion_kept_0_1", bare(was), bare(why));
    if (kind === "cut") return translateNote(language, "note.conclusion_cut_0", bare(was));
    return translateNote(language, "note.conclusion_unexplained_0", bare(was));
  };
  return counted(changes, own)
    .map(line)
    .reduce((all, part) => (all ? translateNote(language, "note.log_joined_0_1", all, part) : part), "");
}
