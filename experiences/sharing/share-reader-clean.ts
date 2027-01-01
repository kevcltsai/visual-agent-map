/**
 * What an illustrated book's note text loses on its way to a reader (pure; the note itself is never written): the Open
 * questions section and a question put to the author ("要你回答：…") (a to-do list for the author) and the production note a diagram caption carries ("drawn from this
 * chapter's text, not a source image"). Only the fixed section and the fixed caption suffix go: a sentence in the
 * chapter text that merely uses those words stays. Fenced code is left alone. The program's source quotes under footnotes go too: an
 * illustrated book does not carry them (yet).
 */
import { isOpenQuestionsHeading } from "../../ai/section-aliases";
import { fencedLines } from "../../core/book-pipeline/note-sections";
import { asksUser } from "../../core/note-labels";
import { withoutSourceQuotes } from "../../core/source-quotes";

const HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(.+(?<![ \t])(?=[ \t]+#+[ \t]*$)|.*(?<![ \t])|)(?:[ \t]+#+)?[ \t]*$/;
const DIAGRAM_LEAD = /(?:示意圖｜|示意图｜|Diagram \| )/;
const PRODUCTION_NOTE =
  /(?<![ \t])[ \t]*(?:（依本章[內内]文整理，非史料原[圖图]）|\(drawn from this chapter's text, not a source image\))/;

export function cleanBookForReader(markdown: string): string {
  const lines = withoutSourceQuotes(markdown).split("\n");
  const fenced = fencedLines(lines);
  const out: string[] = [];
  let skipLevel = 0;
  lines.forEach((line, at) => {
    const heading = fenced[at] ? null : HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (skipLevel && level <= skipLevel) skipLevel = 0;
      if (!skipLevel && isOpenQuestionsHeading(heading[2].replace(/[：:]\s*$/, "").trim())) skipLevel = level;
    }
    // A question to the author stands in the text itself since the section holds only topics to research.
    if (skipLevel || (!fenced[at] && asksUser(line))) return;
    out.push(!fenced[at] && DIAGRAM_LEAD.test(line) ? line.replace(PRODUCTION_NOTE, "") : line);
  });
  return out.join("\n");
}
