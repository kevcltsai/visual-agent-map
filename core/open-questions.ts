import { isNewSourcesHeading, isOpenQuestionsHeading } from "../ai/section-aliases";
import { fencedLines } from "./book-pipeline/note-sections";

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^[ \t]{0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+(.+?)[ \t]*$/;
/** Filler a note writes under the heading when it has nothing to list. */
const NOTHING = /^(?:本次無新增內容|本次无新增内容|無|无|none|n\/a|no new content this time)[。.]?$/i;

const TICKED = /^\[[xX]\][ \t]/;

/** The text of one list item as a card shows it: no checkbox, footnote marks, emphasis, link brackets. */
function plain(item: string): string {
  return item
    .replace(/^\[[ xX]\][ \t]+/, "")
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The questions a researched card's Detail already lists under its open-questions heading (待確認問題 / 待確認事項 / Open questions),
 * in the note's order, each as the note wrote it. Read only: nothing is guessed and no AI is called. A checked item (`[x]`) is settled
 * and not counted; an empty section or the filler "本次無新增內容" gives none. A note without the section gives none, which says
 * nothing about whether the card is settled.
 */
export function openQuestionsOf(detail: string | undefined): string[] {
  const found: string[] = [];
  for (const { text } of openItems(detail?.split("\n") ?? [])) {
    const item = plain(text);
    if (item && !NOTHING.test(item)) found.push(item);
  }
  return found;
}

/** The items under an open-questions heading that are not ticked. */
const openItems = (lines: string[]): { at: number; text: string }[] =>
  sectionItems(lines).filter(item => !TICKED.test(item.text));

/** The list items under an open-questions heading: the line each is on and its text as written. */
function sectionItems(lines: string[]): { at: number; text: string }[] {
  const fenced = fencedLines(lines);
  const found: { at: number; text: string }[] = [];
  let level = 0;
  lines.forEach((raw, at) => {
    if (fenced[at]) return;
    const line = raw.replace(/\r$/, "");
    const heading = HEADING.exec(line);
    if (heading) {
      const depth = heading[1].length;
      if (level && depth <= level) level = 0;
      if (!level && isOpenQuestionsHeading(heading[2].replace(/[：:]\s*$/, "").trim())) level = depth;
      return;
    }
    if (!level) return;
    const item = ITEM.exec(line);
    if (item) found.push({ at, text: item[1] });
  });
  return found;
}

/** How a note marks the one question only the user can answer; the note prompts ask for these words. */
const FOR_USER = /^(?:要你回答|Your answer needed)[ \t]*[：:][ \t]*/i;

/**
 * Gives each question for the user its checkbox, which skips the question when ticked. The prompts do not ask for the box: a note style may rule
 * task lists out, and this one is a control the program reads.
 */
export function withAnswerBoxes(detail: string): string {
  const lines = detail.split("\n");
  for (const { at, text } of openItems(lines))
    if (!/^\[ \]/.test(text) && FOR_USER.test(plain(text))) lines[at] = lines[at].replace(text, () => `[ ] ${text}`);
  return lines.join("\n");
}

/** The answer the user typed, written behind the question on its own line. */
const ANSWER = /[ \t]*[（(](?:我的回答|My answer)[：:].*[）)]$/;
const questionIn = (item: string): string => plain(item).replace(FOR_USER, "").replace(ANSWER, "");

/** The Detail with this question ticked, and the user's answer behind it when there is one (`null`: skipped). Unchanged when the note no longer asks it. */
export function settleQuestion(detail: string, question: string, answer: string | null): string {
  const lines = detail.split("\n");
  const said = answer?.replace(/\s+/g, " ").trim();
  for (const { at, text } of openItems(lines)) {
    if (!FOR_USER.test(plain(text)) || questionIn(text) !== question) continue;
    const own = text.replace(/^\[ \][ \t]+/, "");
    const reply = said ? (/要你回答/.test(own) ? `（我的回答：${said}）` : ` (My answer: ${said})`) : "";
    lines[at] = lines[at].replace(text, () => `[x] ${own}${reply}`);
  }
  return lines.join("\n");
}

/**
 * The Detail as if its question for the user still stood open. Ticking or answering it adds nothing the cards built on this one could
 * have used: the conclusion takes an answer in only when this card is researched again.
 */
export function withoutAnswers(detail: string): string {
  if (!/要你回答|Your answer needed/i.test(detail)) return detail;
  const lines = detail.split("\n");
  for (const { at, text } of sectionItems(lines))
    if (FOR_USER.test(plain(text)))
      lines[at] = lines[at].replace(text, () => text.replace(/^\[[ xX]\][ \t]+/, "").replace(ANSWER, ""));
  return lines.join("\n");
}

/**
 * A rewritten Detail with the questions the user answered or skipped in the earlier one, as they stood: the AI may neither drop an answer nor
 * ask again. They go back under the open-questions heading, or in a section of that name before the sources.
 */
export function keepSettledQuestions(detail: string, earlier: string | undefined): string {
  const old = (earlier ?? "").split("\n");
  const kept = sectionItems(old).filter(({ text }) => TICKED.test(text) && FOR_USER.test(plain(text)));
  if (!kept.length) return detail;
  const settled = new Set(kept.map(({ text }) => questionIn(text)));
  const lines = detail.split("\n");
  const again = new Set(
    sectionItems(lines)
      .filter(({ text }) => FOR_USER.test(plain(text)) && settled.has(questionIn(text)))
      .map(item => item.at)
  );
  const next = lines.filter((_, at) => !again.has(at));
  const items = kept.map(item => old[item.at]);
  const find = (is: (name: string) => boolean, from: string[]): number => {
    const fenced = fencedLines(from);
    return from.findIndex((line, at) => {
      const name = fenced[at] ? null : HEADING.exec(line);
      return !!name && is(name[2].replace(/[：:]\s*$/, "").trim());
    });
  };
  const section = find(isOpenQuestionsHeading, next);
  if (section >= 0) {
    const first = next[section + 1]?.trim() === "" ? section + 2 : section + 1;
    next.splice(first, 0, ...items);
  } else {
    const sources = find(isNewSourcesHeading, next);
    const block = [old[find(isOpenQuestionsHeading, old)], "", ...items, ""];
    if (sources >= 0) next.splice(sources, 0, ...block);
    else next.push("", ...block.slice(0, -1));
  }
  return next.join("\n");
}

/** How a note marks a follow-up worth researching later: it is an offer, not something left unsettled. */
const FOLLOW_UP = /^(?:可以接著研究|可以接着研究|Could research next)[ \t]*[：:]/i;

/** What a card's note leaves open: the one question for its user, or else the unmarked questions of a note written before the mark existed. */
interface OpenState {
  forUser: string | null;
  questions: string[];
}
const memo = new Map<string, { detail: string; state: OpenState }>();
/** Kept until the Detail changes (the header recounts on every refresh while research streams). */
function openState(id: string, detail: string | undefined): OpenState {
  const hit = memo.get(id);
  if (hit && hit.detail === (detail ?? "")) return hit.state;
  const items = openQuestionsOf(detail);
  const forUser = items.find(item => FOR_USER.test(item))?.replace(FOR_USER, "") || null;
  const state = { forUser, questions: forUser ? [forUser] : items.filter(item => !FOLLOW_UP.test(item)) };
  memo.set(id, { detail: detail ?? "", state });
  return state;
}

/** The question a card asks its user, without its mark: the first marked item that is not ticked, never more than one a card. */
export function questionForUser(id: string, detail: string | undefined): string | null {
  return openState(id, detail).forUser;
}

/**
 * The questions a card counts and shows: only the one for its user when the note marks one; else every unmarked question, so the ones older
 * notes list keep their place. Follow-ups are never counted.
 */
export function openQuestionsFor(id: string, detail: string | undefined): string[] {
  return openState(id, detail).questions;
}
