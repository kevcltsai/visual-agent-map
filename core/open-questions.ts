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
  if (!detail) return [];
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  const found: string[] = [];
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
    const text = plain(item[1]);
    if (text && !NOTHING.test(text)) found.push(text);
  });
  return found;
}

const memo = new Map<string, { detail: string; questions: string[] }>();
/** `openQuestionsOf` for a card, kept until its Detail changes (the header recounts on every refresh while research streams). */
export function openQuestionsFor(id: string, detail: string | undefined): string[] {
  const hit = memo.get(id);
  if (hit && hit.detail === (detail ?? "")) return hit.questions;
  const questions = openQuestionsOf(detail);
  memo.set(id, { detail: detail ?? "", questions });
  return questions;
}
