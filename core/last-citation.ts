/** The links, `<a>` links and footnotes at the end of a sentence: where they start, and the mark that closes the sentence after them. */
export interface LastCitation {
  index: number;
  mark: string;
}

const MARKS = "。.！!？?；;";
const BLANK = /\s/;
const LINE_END = /[\n\r\u2028\u2029]/;
/** The address of a link, from behind its `(`. */
const ADDRESS = /(?:[^()\n]|\([^()\n]*\))*\)/y;

/**
 * Reads `(blanks, citation)+ mark? blanks` at the end of the text, as early as it can start. `<a>…</a>` may hold other links, so a row
 * of them can be read in a great many ways: walking back from the end, each place is looked at once.
 */
export function lastCitation(text: string): LastCitation | null {
  let end = text.trimEnd().length;
  const mark = end && MARKS.includes(text[end - 1]) ? text[--end] : "";
  if (mark && BLANK.test(text[end - 1] ?? "")) return null;
  /** From here on there are only citations up to the end. */
  const good = new Set<number>([end]);
  // The nearest of each to the right of the place the walk is at.
  let word = end,
    bracket = -1,
    angle = -1,
    newline = Infinity,
    lineEnd = end,
    close = -1,
    later = -1,
    first = -1;
  const ends = new Map<number, boolean>();
  const addressEnds = (at: number): boolean => {
    if (text[at + 1] !== "(") return false;
    const known = ends.get(at);
    if (known !== undefined) return known;
    ADDRESS.lastIndex = at + 2;
    const fits = ADDRESS.test(text) && ADDRESS.lastIndex <= end && follows(ADDRESS.lastIndex);
    ends.set(at, fits);
    return fits;
  };
  const words: number[] = [];
  words[end] = end;
  const follows = (at: number): boolean => at === end || good.has(words[at]);
  const breaks: number[] = [];
  breaks[end] = lineEnd;
  for (let at = end - 1; at >= 0; at--) {
    const letter = text[at];
    if (!BLANK.test(letter)) word = at;
    words[at] = word;
    if (LINE_END.test(letter)) lineEnd = at;
    breaks[at] = lineEnd;
    let starts = false;
    if (letter === "[" && bracket >= 0 && bracket < newline) {
      const note = text[at + 1] === "^" && bracket > at + 2 && follows(bracket + 1);
      starts = note || addressEnds(bracket);
    } else if (letter === "<" && text[at + 1] === "a") {
      const opened = /\W/.test(text[at + 2] ?? "") && angle >= 0 && angle < newline;
      // The end of this tag may be the `>` of an `</a>`; then a later one closes it.
      const closes = close > angle ? close : later;
      starts = opened && closes > angle && breaks[angle + 1] >= closes;
    } else if (letter === "<" && text.startsWith("</a>", at) && at + 4 <= end && follows(at + 4)) {
      later = close;
      close = at;
    }
    if (starts) {
      good.add(at);
      first = at;
    }
    if (letter === "]") bracket = at;
    if (letter === ">") angle = at;
    if (letter === "\n") newline = at;
  }
  return first < 0 ? null : { index: text.slice(0, first).trimEnd().length, mark };
}
