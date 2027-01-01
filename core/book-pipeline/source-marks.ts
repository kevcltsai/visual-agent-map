/**
 * What a chapter's sources did not settle, handled by the program. Pure. A sentence whose page could not be opened stays and says so right
 * after it (「（這個來源沒讀到）」, the same words a full research uses); the mark goes when a later check could read the page. A claim that
 * a card the reader already had researched states is never taken out for not being on a web page.
 */
import { readTags, writeTags } from "../note-tags";
import { translateNote, type ContentLanguage } from "../../i18n";
import type { AiCheck } from "./ai-proof";
import { findNotes } from "./book-notes";

const LANGUAGES: readonly ContentLanguage[] = ["zh-TW", "zh-CN", "en"];
const markIn = (language: ContentLanguage): string => translateNote(language, "note.sentence_source_unread");
/** The mark in every language: a book may have been written before its language was changed. */
const everyMark = (): string[] => [...new Set(LANGUAGES.map(markIn))];
/** The writing step's own note beside a link nobody opened (「（來源未驗證）」): the sentence says it already. */
const saidBefore = (): string[] => LANGUAGES.map(language => translateNote(language, "note.source_unverified"));
const numbersOf = (text: string): string[] =>
  (text.normalize("NFKC").match(/\d(?:[\d,.]*\d)?/g) ?? []).map(number => number.replace(/,/g, ""));

const isUnread = (check: AiCheck): boolean => check.verdict === "unverifiable" && check.why === "source_unreachable";

/** Whether the researched cards state every number of `quote` (at least one): then a page that lacks it is no reason to doubt it. */
export function heldByCards(quote: string, cards: readonly string[]): boolean {
  const wanted = numbersOf(quote.replace(/(?<!\]\()\]\([^)]*\)|(?<!\[)\[\^?[^\]\s]+\](?!\()/g, "]"));
  if (!wanted.length || !cards.length) return false;
  return cards.some(card => {
    const has = new Set(numbersOf(card));
    return wanted.every(number => has.has(number));
  });
}

/** `text` without a mark at the start (after a sentence that is taken out). */
export function withoutLeadingMark(text: string): string {
  const mark = everyMark().find(item => text.startsWith(item));
  return mark ? text.slice(mark.length) : text;
}

/**
 * The chapter (`detail`, as stored) with the mark after every sentence in `checks` whose page could not be opened, and without it after
 * one that is now right. `missed` are the sentences it could not mark: not there exactly once, or the reader's own note sits on them.
 */
export function markUnreadChecks(
  detail: string,
  checks: readonly AiCheck[],
  language: ContentLanguage
): { text: string; missed: AiCheck[] } {
  const marks = everyMark();
  let text = detail;
  const missed: AiCheck[] = [];
  for (const check of checks) {
    const unread = isUnread(check);
    if (!unread && check.verdict !== "ok") continue;
    const quote = marks.reduce((rest, mark) => (rest.endsWith(mark) ? rest.slice(0, -mark.length) : rest), check.quote);
    const at = text.indexOf(quote);
    const once = !!quote && at >= 0 && text.indexOf(quote, at + 1) < 0;
    const end = at + quote.length;
    if (!once || findNotes(text).some(note => at < note.to && end > note.from)) {
      if (unread) missed.push(check);
      continue;
    }
    // The references and the closing mark of the sentence belong to it.
    const rest = text.slice(end);
    const tail = end + (/^(?:\[\^[^\]\s]+\]|[。．.!?！？」』）)*])*/.exec(rest)?.[0].length ?? 0);
    const found = marks
      .map(mark => [end, tail].find(from => text.startsWith(mark, from)))
      .findIndex(from => from !== undefined);
    const said = saidBefore().some(mark => quote.includes(mark) || rest.trimStart().startsWith(mark));
    if (unread && found < 0 && !said) text = text.slice(0, tail) + markIn(language) + text.slice(tail);
    else if (!unread && found >= 0) {
      const from = [end, tail].find(start => text.startsWith(marks[found], start)) ?? tail;
      text = text.slice(0, from) + text.slice(from + marks[found].length);
    }
  }
  return { text, missed };
}

/**
 * What becomes of the sentences whose page could not be opened: `text` is the chapter with its notes, when that changes it, and `open`
 * lists the ones that could not take a note (`mayWrite` false: the chapter is the reader's own text). A chapter that lists no source
 * (`listed` false) has no page that could have been opened: nothing is marked.
 */
export function settleUnread(
  detail: string,
  checks: readonly AiCheck[],
  chapter: { listed: boolean; mayWrite: boolean; language: ContentLanguage }
): { text?: string; open: { id: string; quote: string; problem: string; reason: string }[] } {
  if (!chapter.listed) return { open: [] };
  const marked = chapter.mayWrite
    ? markUnreadChecks(readTags(detail), checks, chapter.language) // the quotes are of the text as it was shown
    : { text: detail, missed: checks.filter(isUnread) };
  return {
    ...(marked.text === detail || marked.text === readTags(detail)
      ? {}
      : { text: writeTags(marked.text, "ai", detail) }),
    open: marked.missed.map(({ id, quote, problem }) => ({ id, quote, problem, reason: "source_unreachable" }))
  };
}
