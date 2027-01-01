import { isOpenQuestionsHeading } from "../ai/section-aliases";
import { fencedLines } from "./book-pipeline/note-sections";

const HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(.+(?<![ \t])(?=[ \t]+#+[ \t]*$)|.*(?<![ \t])|)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^[ \t]{0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+((?![ \t]).+(?<![ \t])|[ \t](?![ \t]))[ \t]*$/;
/** Filler a note writes under the heading when it has nothing to list. */
const NOTHING = /^(?:本次無新增內容|本次无新增内容|無|无|none|n\/a|no new content this time)[。.]?$/i;

/** The text of one list item as a card shows it: no checkbox, footnote marks, emphasis, link brackets. */
function plain(item: string): string {
  return item
    .replace(/^\[[ xX]\][ \t]+/, "")
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/(?<!\[)\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/(?<!\[)\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every line of a Detail that belongs to an open-questions section: its heading, its list items, and anything else. */
function sectionLines(lines: readonly string[]): Map<number, { heading: boolean; item?: string }> {
  const fenced = fencedLines([...lines]);
  const found = new Map<number, { heading: boolean; item?: string }>();
  let level = 0;
  lines.forEach((raw, at) => {
    const line = raw.replace(/\r$/, "");
    const heading = fenced[at] ? null : HEADING.exec(line);
    if (heading) {
      const depth = heading[1].length;
      if (level && depth <= level) level = 0;
      if (level) found.set(at, { heading: false });
      else if (isOpenQuestionsHeading(heading[2].replace(/[：:]\s*$/, "").trim())) {
        level = depth;
        found.set(at, { heading: true });
      }
    } else if (level) found.set(at, { heading: false, item: fenced[at] ? undefined : ITEM.exec(line)?.[1] });
  });
  return found;
}

/** What an item asks, as a card shows it; "" for a checked item (`[x]`, settled) and for the filler "本次無新增內容". */
function questionOf(item: string | undefined): string {
  if (!item || /^\[[xX]\][ \t]/.test(item)) return "";
  const text = plain(item);
  return NOTHING.test(text) ? "" : text;
}

/**
 * The questions a researched card's Detail already lists under its open-questions heading (可以接著研究 / 待確認問題 / Open questions),
 * in the note's order, each as the note wrote it. Read only: nothing is guessed and no AI is called. An empty section gives none.
 */
export function openQuestionsOf(detail: string | undefined): string[] {
  if (!detail) return [];
  return [...sectionLines(detail.split("\n")).values()].map(line => questionOf(line.item)).filter(Boolean);
}

/** `detail` without the questions `drop` names, and without the section's heading when nothing else is left under it. */
export function withoutQuestions(detail: string, drop: (question: string) => boolean): string {
  const lines = detail.split("\n");
  const section = sectionLines(lines);
  const gone = new Set<number>();
  let own: number[] = [];
  let kept = true;
  const close = (): void => {
    if (!kept) for (const at of own) gone.add(at);
  };
  for (const [at, { heading, item }] of section) {
    if (heading) {
      close();
      own = [];
      kept = false;
    }
    own.push(at);
    const question = questionOf(item);
    if (question && drop(question)) gone.add(at);
    else if (!heading && lines[at].trim()) kept = true;
  }
  close();
  return gone.size ? lines.filter((_, at) => !gone.has(at)).join("\n") : detail;
}

const memo = new Map<string, { detail: string; questions: string[] }>();
/** `openQuestionsOf` for a card, kept until its Detail changes (every selection and paint asks again). */
export function openQuestionsFor(id: string, detail: string | undefined): string[] {
  const hit = memo.get(id);
  if (hit && hit.detail === (detail ?? "")) return hit.questions;
  const questions = openQuestionsOf(detail);
  memo.set(id, { detail: detail ?? "", questions });
  return questions;
}
