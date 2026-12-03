// The program's own callouts in a note's Detail (the hidden `[!vam-book]` work log, a trial or review box with its owner
// marker): not the author's text. Moved from the retired core/book/chapter-file.ts when picture books went back to the old engine.
import { fencedLines } from "../../book-pipeline/note-sections";

const HIDDEN_HEAD = /^[ \t]{0,3}>[ \t]?\[!vam-book\][+-]?(?:[ \t].*)?$/i;
const QUOTE_LINE = /^[ \t]{0,3}>/;
const PROGRAM_HEAD = /^[ \t]{0,3}>[ \t]?\[!(vam-trial|vam-review)(?:\|[^\]]*)?\]([+-])?(?:[ \t].*)?$/i;
const OWNER_LINE =
  /^[ \t]{0,3}>[ \t]?%%vam-(trial|review):([\w.-]+):([\w.-]+)(?::([\w.-]+))?(?::([\w.-]+):([\w.-]+)(?::(q))?)?%%[ \t]*$/;
const bare = (line: string): string => line.replace(/\r$/, "");

/** The run of `>` lines that starts at `from`: end (exclusive). */
const quoteEnd = (lines: string[], fenced: boolean[], from: number): number => {
  let end = from;
  while (end < lines.length && !fenced[end] && QUOTE_LINE.test(lines[end])) end++;
  return end;
};

/** Line ranges of the hidden `[!vam-book]` callouts and of the program's own trial/review callouts (head + its owner marker line). */
function callouts(lines: string[], fenced: boolean[]): { start: number; end: number; hidden: boolean }[] {
  const found: { start: number; end: number; hidden: boolean }[] = [];
  for (let i = 0; i < lines.length;) {
    const hidden = !fenced[i] && HIDDEN_HEAD.test(bare(lines[i]));
    const head = !hidden && !fenced[i] ? PROGRAM_HEAD.exec(bare(lines[i])) : null;
    if (!hidden && !head) {
      i++;
      continue;
    }
    const end = quoteEnd(lines, fenced, i + 1);
    const own =
      head && lines.slice(i + 1, end).some(l => OWNER_LINE.exec(bare(l))?.[1] === head[1].toLowerCase().slice(4));
    if (hidden || own) found.push({ start: i, end, hidden });
    i = end;
  }
  return found;
}

/** Without the hidden callouts and the program's callouts (each with the one blank line it brought). */
export function withoutHiddenCallouts(lines: string[]): string[] {
  const fenced = fencedLines(lines);
  const ranges = callouts(lines, fenced).map(c => ({
    ...c,
    end: !c.hidden && c.end < lines.length && !lines[c.end].trim() ? c.end + 1 : c.end
  }));
  return ranges.length ? lines.filter((_, i) => !ranges.some(r => i >= r.start && i < r.end)) : lines;
}
