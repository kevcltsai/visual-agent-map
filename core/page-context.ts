/**
 * What a page says around a copied sentence. A page names the year once ("in market year 2026/27") and goes on without it, and a table has
 * its year and its unit in the title, so the sentence alone looks as if it said less than the page does.
 */

/** 2026/27, 2026-27, 2026/2027. */
const SEASON = /(?<![\d/–-])((?:19|20)\d\d)\s*[/–-]\s*(?:(?:19|20)(\d\d)|(\d\d))(?![\d/–-])/g;
const YEAR = /(?<![\d/.,–-])(?:19|20)\d\d(?![\d/–-]|[.,]\d)/g;
/** The sentence is about another time than the text before it ("the year before", 去年, "now"). */
const OTHER_YEAR =
  /\b(?:last|previous|prior|preceding|earlier|next|following|coming|later|decade|century|now|currently|today|since)\b|\byear[- ](?:ago|earlier|before)\b|\bthe year\b|去年|前年|今年|明年|隔年|次年|前一[年季]|上一?[年季]|翌年|年後|年后|同期|當時|当时|目前|現在|现在|如今/i;
/** A year that dates the page, a company or a plan, not the figures. */
const DATES_ELSE =
  /\b(?:publish\w*|updated|posted|copyright|founded|established|launched|introduced|began|started|opened|born|since|by)\b|©|發布|发布|更新|成立|創立|创立|創辦|创办|推出|開業|开业|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+(?:19|20)\d\d|\d{1,2}\s*月\s*\d{1,2}\s*日/i;
const SCALE = /\b1,?000s?\b|\bthousands?\b|千/i;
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

/** What a page says of a sentence before it: its one year, and for a table row the line that gives the unit. */
export interface PageAround {
  /** "2026/27" or "2026". */
  year?: string;
  unit?: string;
}

const seasonsIn = (text: string): string[] => [
  ...new Set([...text.matchAll(SEASON)].map(match => `${match[1]}/${match[2] ?? match[3]}`))
];
const yearsIn = (text: string): string[] => [
  ...new Set([...text.replace(SEASON, " ").matchAll(YEAR)].map(match => match[0]))
];
/** The one year of a text: a market year when it names one, else a calendar year. Two of a kind: none, the program cannot tell which. */
function onlyYear(text: string): string | undefined {
  const seasons = seasonsIn(text);
  const years = seasons.length ? seasons : yearsIn(text);
  return years.length === 1 ? years[0] : undefined;
}

/**
 * What the page says of `quote` before it. For a table row, the title of its own table (the lines without a number cell above the first
 * row); for a sentence, the only year the page has named so far. Nothing when the sentence names a year itself or points at another time.
 */
export function pageAround(page: string, quote: string): PageAround {
  const lines = page.split(/\r?\n/);
  const wanted = bare(quote);
  const row = rowAt(lines, quote);
  const at = row ?? lines.findIndex(line => bare(line).includes(wanted));
  if (!wanted || at < 0) return {};
  if (row !== undefined) {
    const isNumber = (line: string): boolean => /\d/.test(line) && !/\p{L}{2}/u.test(line);
    let to = at;
    // Up over the rows (a name, its numbers) to the head of the table: two lines or more without a number between them.
    while (to > 0 && lines[to].length <= CELL_MAX && !(!isNumber(lines[to]) && !isNumber(lines[to - 1]))) to--;
    let from = to;
    while (from > 0 && lines[from - 1].length <= CELL_MAX && lines[from - 1].trim() && !isNumber(lines[from - 1]))
      from--;
    const title = lines.slice(from, to + 1).filter(line => !DATES_ELSE.test(line));
    const year = onlyYear(title.join("\n"));
    const unit = title.find(line => UNIT.test(line));
    return { ...(year ? { year } : {}), ...(unit ? { unit } : {}) };
  }
  if (seasonsIn(quote).length || yearsIn(quote).length || OTHER_YEAR.test(quote)) return {};
  const line = lines[at];
  const start = line.indexOf(quote.trim());
  const before = [...lines.slice(0, at), start > 0 ? line.slice(0, start) : ""].join("\n");
  const seasons = seasonsIn(before);
  if (seasons.length) return seasons.length === 1 ? { year: seasons[0] } : {};
  const years = yearsIn(before);
  if (years.length !== 1) return {};
  const named = before.split("\n").filter(text => text.includes(years[0]));
  return named.some(text => DATES_ELSE.test(text)) ? {} : { year: years[0] };
}

/**
 * The sentence without what its page says around the quote: that very year, and the weight of a unit ("60公斤/袋" by "60kg bags"). The rest
 * must stand in the quote, so a digit of a title never vouches for a number of the sentence. Undefined when the table counts in
 * thousands and `whole` (the line the sentence stands in) does not say so.
 */
export function withoutAround(text: string, around: PageAround, whole = text): string | undefined {
  if (around.unit && SCALE.test(around.unit) && !SCALE.test(whole)) return undefined;
  let out = text;
  if (around.year?.includes("/"))
    out = out.replace(SEASON, (all, from: string, long?: string, short?: string) =>
      `${from}/${long ?? short}` === around.year ? " " : all
    );
  else if (around.year) out = out.replace(YEAR, all => (all === around.year ? " " : all));
  // What is left of "2026/27 年".
  if (out !== text) out = out.replace(/ \s*年(?!代)/g, " ");
  for (const [, weight] of (around.unit ?? "").matchAll(/(\d+)[\s-]*(?:kg|kilograms?|公斤)/gi))
    out = out.replace(new RegExp(`(?<!\\d)${weight}[\\s-]*(?:公斤|kg|kilograms?)`, "gi"), " ");
  return out;
}
