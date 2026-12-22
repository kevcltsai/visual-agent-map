import { isOpenQuestionsHeading } from "../ai/section-aliases";
import { fencedLines } from "./book-pipeline/note-sections";

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^[ \t]{0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+(.+?)[ \t]*$/;
/** Filler a note writes under the heading when it has nothing to list. */
const NOTHING = /^(?:本次無新增內容|本次无新增内容|無|无|none|n\/a|no new content this time)[。.]?$/i;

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

/** The list items under an open-questions heading that are not ticked: the line each is on and its text as written. */
function openItems(lines: string[]): { at: number; text: string }[] {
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
    if (!item || /^\[[xX]\][ \t]/.test(item[1])) return;
    found.push({ at, text: item[1] });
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

const memo = new Map<string, { detail: string; question: string | null }>();
/**
 * The question a card asks its user, without its mark: the first marked item that is not ticked, never more than one a card. The other
 * items of the section (follow-ups worth researching later, and everything notes listed before the mark existed) ask nothing of the user.
 * Kept until the Detail changes (the header recounts on every refresh while research streams).
 */
export function questionForUser(id: string, detail: string | undefined): string | null {
  const hit = memo.get(id);
  if (hit && hit.detail === (detail ?? "")) return hit.question;
  const marked = openQuestionsOf(detail).find(item => FOR_USER.test(item));
  const question = marked?.replace(FOR_USER, "") || null;
  memo.set(id, { detail: detail ?? "", question });
  return question;
}
