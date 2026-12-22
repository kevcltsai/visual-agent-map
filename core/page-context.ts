/**
 * What a page says around a copied sentence. A page names the year once ("in market year 2026/27") and goes on without it, and a table has
 * its year and its unit in the title, so the sentence alone looks as if it said less than the page does.
 */

const SEASON = /(?<![\d/])(?:19|20)\d\d\s*[/–-]\s*(?:(?:19|20)\d\d|\d\d)(?![\d/–-])/g;
const YEAR = /(?<![\d/.,–-])(?:19|20)\d\d(?![\d/–-]|[.,]\d)/g;
/** The sentence is about another year than the text before it ("the year before", 去年). */
const OTHER_YEAR =
  /\b(?:last|previous|prior|preceding|earlier|next|following|coming|later|decade|century)\b|\byear[- ](?:ago|earlier|before)\b|\bthe year\b|去年|前年|今年|明年|隔年|次年|前一[年季]|上一?[年季]|翌年|年後|年后|同期|當時|当时/i;
const UNIT =
  /\b(?:in|x)\s*(?:1,?000|thousands?|millions?|billions?|USD|US\$|kg|tons?|tonnes?|bags?)|1,?000s\b|單位|单位|[(（][^)）]*(?:千|萬|万|億|亿|元|噸|吨|公斤|kg|USD|%|％)[^)）]*[)）]/i;
/** The longest line of a table that a page's text holds one cell to a line; a longer one is prose. */
const CELL_MAX = 100;

const bare = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/\s/g, "");

/** The row of a table that `quote` copies, as the first and last line of it: a name on one line, its numbers on the next. */
function rowAt(lines: readonly string[], quote: string): number | undefined {
  const wanted = bare(quote);
  if (!wanted) return undefined;
  for (let at = 0; at < lines.length; at++) {
    const first = bare(lines[at]);
    // A name first, then numbers alone: "41,870 / 2 / United States" is the end of one row and the start of another.
    if (!first || !/\p{L}{2}/u.test(first) || !wanted.startsWith(first)) continue;
    let made = first;
    for (let to = at + 1; to < lines.length && made.length < wanted.length && wanted.startsWith(made); to++) {
      const cell = bare(lines[to]);
      if (!cell) continue;
      if (/\p{L}{3}/u.test(cell) || !/\d/.test(cell)) break;
      made += cell;
    }
    if (made === wanted && made !== first) return at;
  }
  return undefined;
}

/** Whether `quote` is one row of a table of `page`: its name and the numbers behind it, each on a line of its own. */
export const isRow = (page: string, quote: string): boolean => rowAt(page.split(/\r?\n/), quote) !== undefined;

const lastOf = (text: string, pattern: RegExp): string | undefined => [...text.matchAll(pattern)].at(-1)?.[0];

/**
 * What the page says of `quote` before it: the year it last named (each way of writing one: 2026/27, 2026), and for a table row the year
 * and the unit of its title. Nothing when the sentence names a year itself or points at another one.
 */
export function pageAround(page: string, quote: string): string[] {
  const lines = page.split(/\r?\n/);
  const wanted = bare(quote);
  const row = rowAt(lines, quote);
  const at = row ?? lines.findIndex(line => bare(line).includes(wanted));
  if (!wanted || at < 0) return [];
  if (row !== undefined) {
    const titles: string[] = [];
    let year = false;
    let unit = false;
    for (let up = at - 1; up >= 0 && lines[up].length <= CELL_MAX && !(year && unit); up--) {
      const line = lines[up];
      // The title of the table, not a cell of the rows between.
      if (!/\p{L}{2}/u.test(line)) continue;
      const dated: boolean = !year && new RegExp(`${SEASON.source}|${YEAR.source}`).test(line);
      const scaled: boolean = !unit && UNIT.test(line);
      if (dated || scaled) titles.push(line);
      year ||= dated;
      unit ||= scaled;
      // Above the title of this table stands another one.
      if (year) break;
    }
    return titles;
  }
  if (new RegExp(`${SEASON.source}|${YEAR.source}`).test(quote) || OTHER_YEAR.test(quote)) return [];
  const line = lines[at];
  // The sentences of its own paragraph first, then the paragraphs above.
  const head = quote.trim().split(/\s+/)[0] ?? "";
  const inside = line.indexOf(quote.trim());
  const before = [...lines.slice(0, at), line.slice(0, inside >= 0 ? inside : Math.max(line.indexOf(head), 0))].join(
    "\n"
  );
  return [lastOf(before, SEASON), lastOf(before.replace(SEASON, " "), YEAR)].filter((year): year is string => !!year);
}
