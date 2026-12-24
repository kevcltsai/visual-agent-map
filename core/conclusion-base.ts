import type { SummaryChange } from "../ai/types";
import { translateNote, type NoteLanguage } from "../i18n";
import { isPlaceholder } from "./note-placeholder";
import { changedExample, conclusionParts, sameWords } from "./summary-examples";

/**
 * A research starts from the conclusion a card has: what holds is copied, what the findings contradict is changed or removed, what is
 * new is added. The reply lists only what it did not copy, by number and with a reason; the program compares the new text with the old
 * one itself, so a sentence that is gone without a word is in the update log too. Pure.
 */
export interface ConclusionBase {
  /** Every sentence of the old summary, as the request numbers them from 1. */
  statements: string[];
  /** How many of them, at the end, are examples that the program puts behind the new conclusion. */
  examples: number;
}

/** The words that stand in the request for the placeholder (see summaryForPrompt). */
const saysNone = (summary: string): boolean =>
  (["en", "zh-TW"] as const).some(language => summary === translateNote(language, "note.no_conclusion_yet"));

export function conclusionBase(summary: string): ConclusionBase | undefined {
  if (!summary.trim() || isPlaceholder(summary) || saysNone(summary)) return undefined;
  const parts = conclusionParts(summary);
  const lines = (text: string): string[] =>
    text
      .split(/(?<=[。！？!?])|(?<=\.)(?=\s)|\n/)
      .map(line => line.replace(/^\s*[-*]\s+/, "").trim())
      .filter(line => sameWords(line));
  const statements = [...lines(parts?.conclusion ?? summary), ...(parts?.examples ?? [])];
  return statements.length ? { statements, examples: parts?.examples.length ?? 0 } : undefined;
}

interface ReplyRow {
  what: "changed" | "removed" | "unfound";
  text: string;
  why: string;
}
/** What the reply says of the statements, by index. A change or a removal without a reason, or a change to nothing, is no answer. */
export type ReplyRows = ReadonlyMap<number, ReplyRow>;
const LINE_MAX = 160;
/** How much of a sentence the log quotes: enough to know it by, like the summary at the start of the line. */
const QUOTE_MAX = 60;
/** Text a log line can quote and two texts can be compared by: no picture, link, source marker, tag or code is left to act in the note. */
const plain = (text: string): string =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]|\[S\d+\]|<\/?[a-z!][^>]*>/gi, "")
    .replace(
      /\[\[(?:[^\]|]*\|)?([^\]]*)\]\]|\[([^\]]*)\]\([^)]*\)/g,
      (_all, wiki?: string, link?: string) => wiki ?? link ?? ""
    )
    .replace(/[`[\]]|%%/g, "")
    .replace(/</g, "＜");
const words = (text: string): string => sameWords(plain(text));
const oneLine = (value: unknown, max = LINE_MAX): string => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  const characters = Array.from(text);
  return characters.length > max ? `${characters.slice(0, max - 1).join("")}…` : text;
};
export function replyRows(reply: unknown, base: ConclusionBase): ReplyRows {
  const rows = new Map<number, ReplyRow>();
  for (const item of (Array.isArray(reply) ? reply : []) as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const { n, what, text, why } = item as Record<string, unknown>;
    if (typeof n !== "number" || !base.statements[n - 1] || rows.has(n - 1)) continue;
    const row = { text: oneLine(text), why: oneLine(why) };
    if (what === "unfound" || (row.why && (what === "removed" || (what === "changed" && row.text))))
      rows.set(n - 1, { what, ...row });
  }
  return rows;
}

/** The examples that go behind the new conclusion: each as it was, but one the reply changed or removed with a reason. */
export const keptExamples = (base: ConclusionBase, rows: ReplyRows): string[] =>
  base.statements.flatMap((old, index) => {
    if (index < base.statements.length - base.examples) return [];
    const row = rows.get(index);
    if (row?.what === "removed") return [];
    return [(row?.what === "changed" && changedExample(old, row.text)) || old];
  });

/** The old text without what the reply removed or changed with a reason: the examples in the rest may not get lost. */
export const heldText = (base: ConclusionBase, rows: ReplyRows): string =>
  base.statements
    .map((old, index) => {
      const row = rows.get(index);
      return !row || row.what === "unfound" ? old : row.what === "changed" ? row.text : "";
    })
    .join("\n");

/** What became of the old summary in `now`, the text that is stored. The program looks itself; the reply only gives the reasons. */
export function summaryChanges(base: ConclusionBase, rows: ReplyRows, now: string): SummaryChange[] {
  const text = words(now);
  return base.statements.flatMap((was, index): SummaryChange[] => {
    const row = rows.get(index);
    if (text.includes(words(was))) return row?.what === "unfound" ? [{ kind: "unfound", was }] : [];
    if (!row || row.what === "unfound") return [{ kind: "unexplained", was }];
    // Said to have become a sentence that does not stand there: all that is true is that the old one is gone, and why.
    return row.what === "changed" && text.includes(words(row.text))
      ? [{ kind: "changed", was, now: row.text, why: row.why }]
      : [{ kind: "removed", was, why: row.why }];
  });
}

/** Those changes as the end of the run's line in the update log; "" when the old text is still there word for word. */
export function changeLog(changes: readonly SummaryChange[] | undefined, language: NoteLanguage): string {
  const bare = (text = ""): string => oneLine(plain(text), QUOTE_MAX).replace(/[。.；;]+$/, "");
  return (changes ?? [])
    .map(({ kind, was, now, why }) =>
      kind === "changed"
        ? translateNote(language, "note.conclusion_changed_0_1_2", bare(was), bare(now), bare(why))
        : kind === "removed"
          ? translateNote(language, "note.conclusion_removed_0_1", bare(was), bare(why))
          : kind === "unfound"
            ? translateNote(language, "note.conclusion_unfound_0", bare(was))
            : translateNote(language, "note.conclusion_unexplained_0", bare(was))
    )
    .reduce((line, part) => (line ? translateNote(language, "note.log_joined_0_1", line, part) : part), "");
}
