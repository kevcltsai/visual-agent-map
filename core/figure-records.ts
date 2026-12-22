/**
 * The figures the look-up wrote down while it read a page: the number, what it belongs to, and the page's own words around it (a table's
 * title, column and row, or the passage) with the words that give the year. Never trusted as sent: {@link figureProof} compares each part
 * with the page the program fetched itself, and only what stands there together may back a sentence of the note. The year must
 * stand in the same passage, or for a table in its row, column or title, or in the page's headline; one that stands elsewhere is left out, so a
 * sentence that names the year is then not confirmed.
 */
import { sourceNumbers } from "./number-coverage";
import { holds, pageAmountsOf } from "./source-number-check";
import { carriesFigures, CITE, monthsNamed, QUOTE_MAX } from "./sentence-proof";

export interface FigureRecord {
  url: string;
  /** The page's title, as the look-up copied it. */
  pageTitle: string;
  value: string;
  /** What the number belongs to, in the page's words: the row's name, or words of the passage. */
  subject: string;
  /** The passage from the subject to the number; empty for a table. */
  words: string;
  /** A table's title and the head of the number's column; empty for a passage. */
  table: string;
  column: string;
  /** The page's words that give the year; empty when it gives none. */
  when: string;
}

/** At most this many records of one look-up are kept. */
export const FIGURE_RECORDS_MAX = 60;

/** Letters and digits as they are read: one kind of quote mark and dash, no spaces, no bold marks. */
const flat = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s|\*\*/g, "");
/** A title or a head as a name: a colon at its end is none of it. */
const name = (text: string): string => flat(text).replace(/:$/, "");
const numeric = (text: string): boolean => /^[-+−]?[$€£¥]?\d[\d.,]*[%％]?$/.test(flat(text));
const PERIOD = /(?<![\d.,])(?:19|20)\d\d(?:\s*[/–~-]\s*(?:(?:19|20)\d\d|\d\d)(?![\d/-]))?(?![\d.,]*\d)/g;
/** The years and seasons a text names, each once: 2025, 2025/26 (also written 2025-2026), 2019-2025. */
export const periodsIn = (text: string): string[] => [
  ...new Set(
    [...text.normalize("NFKC").matchAll(PERIOD)].map(([period]) => {
      const [from, to] = period.replace(/\s/g, "").split(/[/–~-]/);
      if (!to) return from;
      if (Number(to.slice(-2)) === (Number(from) + 1) % 100) return `${from}/${to.slice(-2)}`;
      return to.length === 4 ? `${from}-${to}` : from;
    })
  )
];
/** Words that move a column or title to another time than the page's own. */
const RELATIVE =
  /去年|前年|上年|上月|上個月|上个月|同期|明年|預測|预测|累計至|\b(?:last|prior|previous|next|earlier|forecast|ago|year-ago)\b/i;
/** A column head such as 2025, 2025/26 or 2026F. */
const isPeriodHead = (text: string): boolean => /^(?:19|20)\d\d(?:[/–-](?:20)?\d\d)?[ef]?$/.test(flat(text));
const isNote = (line: string): boolean => /^[(（].*[)）]$/.test(line);

/** Whether `text` has `value` as a number of its own (7,550 is not in 17,550). */
function hasValue(text: string, value: string): boolean {
  const [whole, wanted] = [flat(text), flat(value)];
  if (!/\d/.test(wanted)) return false;
  for (let at = whole.indexOf(wanted); at >= 0; at = whole.indexOf(wanted, at + 1))
    if (!/\d[.,]?$/.test(whole.slice(0, at)) && !/^[.,]?\d/.test(whole.slice(at + wanted.length))) return true;
  return false;
}

/** The one year of the page's headline (the look-up's title of the page, where the page has it as a line above `before`), when the record's year words stand in it. */
function headlineYear(page: Page, record: FigureRecord, before: number): string | undefined {
  const [title, when] = [flat(record.pageTitle), flat(record.when)];
  const years = periodsIn(record.pageTitle);
  if (title.length < 8 || !when || !title.includes(when) || years.length !== 1) return undefined;
  return periodsIn(record.when)[0] === years[0] && page.flats.slice(0, before).some(line => line.startsWith(title))
    ? years[0]
    : undefined;
}

/** The scale the title, a note or the head of a table gives its numbers. */
const SCALES: [RegExp, string][] = [
  [/1,000,000s\b|\bmillions?\b|百[萬万]/i, "million"],
  [/1,000s\b|\bthousands?\b|(?<![\d兩两二三四五六七八九])千(?!米|克|瓦)|仟/i, "thousand"],
  [/\bbillions?\b|十[億亿]/i, "billion"],
  [/(?<!百|千)[萬万]/, "萬"],
  [/(?<!十)[億亿]/, "億"]
];
export const recordScale = (text: string): string | undefined => SCALES.find(([scale]) => scale.test(text))?.[1];
/** A page's text once cut into lines, for all the records of it. */
interface Page {
  lines: string[];
  flats: string[];
  /** The lines without spaces, one after the other, and where each starts. */
  whole: string;
  starts: number[];
}
export function pageOfText(text: string): Page {
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const flats = lines.map(flat);
  const starts: number[] = [];
  let length = 0;
  for (const line of flats) {
    starts.push(length);
    length += line.length;
  }
  return { lines, flats, whole: flats.join(""), starts };
}

/** A record that is right on its page, as what may back a sentence. */
export interface FigureProof {
  /** The page's words around the number, its amount written out ("7,550 thousand"). */
  text: string;
  value: string;
  subject: string;
  /** The years the number may belong to; only one says which. */
  periods: string[];
  /** The scale its table gives it; the cell alone ("7,550") is another amount. */
  scale?: string;
  /** The passage, when it is one (a table cell has none to show). */
  words?: string;
}

/** The cell of a table that the page's text has one cell a line: under `record.table`, in the row `record.subject`, below `record.column`. */
function tableProof(page: Page, record: FigureRecord): FigureProof | undefined {
  const { lines, flats } = page;
  const wanted = name(record.table);
  for (let title = 0; title < lines.length; title++) {
    if (!flats[title].startsWith(wanted.slice(0, 8)) || name(lines[title]) !== wanted) continue;
    let first = title + 1;
    while (first < lines.length && first < title + 40 && (!numeric(lines[first]) || isPeriodHead(lines[first])))
      first++;
    const above = lines.slice(title + 1, first);
    const notes = above.filter(isNote);
    let texts = above.filter(line => !isNote(line));
    const ranked = lines[first] === "1" && !numeric(lines[first + 1] ?? "1");
    // A year that starts the first row is its name, not a head.
    const firstRow = !ranked && isPeriodHead(texts.at(-1) ?? "") && !texts.slice(0, -1).some(isPeriodHead);
    // Without ranks the last text before the first number is the first row's name.
    if (!ranked) texts = texts.slice(0, -1);
    const cells = texts.length - (ranked ? 2 : 1);
    if (cells < 1 || cells > 12) continue;
    const values = texts.slice(-cells);
    const named = values.filter(head => name(head) === name(record.column));
    // One column needs no name; a name that stands twice says nothing.
    if (record.column ? named.length !== 1 : cells > 1) continue;
    const column = record.column ? values.indexOf(named[0]) : 0;
    const isCell = (line: string | undefined): boolean => !!line && (numeric(line) || /^[-–—]$/.test(line));
    const step = firstRow ? cells + 1 : 1;
    for (let row = ranked ? first + 1 : first - 1; row < lines.length; row += step) {
      // Past the table: a text that no number follows.
      if (!isCell(lines[row]) && !isCell(lines[row + 1])) break;
      if (flats[row] !== flat(record.subject)) continue;
      const own = lines.slice(row + 1, row + 1 + cells);
      if (own.length < cells || !own.every(isCell) || flat(own[column]) !== flat(record.value)) return undefined;
      const head = values[column];
      const called = record.table
        .normalize("NFKC")
        .replace(/\d[\d/.,–-]*/g, " ")
        .trim();
      // What a column adds up from January on is the year's, not that of the title's month.
      const summed = /累計|累计|cumulative|year[ -]to[ -]date|\bytd\b/i.test(head);
      // The row's or the column's own year is the figure's, then the title's; the headline's only when nothing here speaks of another time and it is not a month's.
      const periods =
        [lines[row], head, record.table].map(periodsIn).find(years => years.length) ??
        (RELATIVE.test(`${lines[row]} ${head} ${record.table}`) ||
        (!summed && !monthsNamed(`${record.table} ${head}`).length && monthsNamed(record.pageTitle).length > 0)
          ? []
          : [headlineYear(page, record, title) ?? ""].filter(Boolean));
      const scale = recordScale([called, ...notes, head].join(" "));
      const cell = /%|percent/i.test(head) && !/%$/.test(own[column]) ? `${own[column]}%` : own[column];
      const months = summed ? [] : monthsNamed(record.table).map(month => `${month}月`);
      const headText = summed ? head.normalize("NFKC").replace(/\d+\s*月?\s*[~–-]\s*\d+\s*月/g, "") : head;
      return {
        text: [
          called,
          ...periods,
          ...months,
          ...notes,
          headText,
          `${lines[row]}: ${scale ? `${cell} ${scale}` : cell}`
        ].join("; "),
        value: cell,
        subject: record.subject,
        periods,
        ...(scale ? { scale } : {})
      };
    }
  }
  return undefined;
}

/** The passage as the page has it, from the subject to the number. The year must stand in it: one from elsewhere may be another figure's. */
function passageProof(page: Page, record: FigureRecord): FigureProof | undefined {
  const words = record.words.trim();
  const wanted = flat(words);
  if (!words || words.length > QUOTE_MAX || !wanted.includes(flat(record.subject))) return undefined;
  if (!hasValue(words, record.value)) return undefined;
  // A link or a bold word breaks a sentence over a few lines of the page's text.
  const lineAt = (place: number): number => {
    let [low, high] = [0, page.starts.length - 1];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (page.starts[middle] <= place) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const number = Math.max(0, wanted.lastIndexOf(flat(record.value)));
  for (let at = page.whole.indexOf(wanted); at >= 0; at = page.whole.indexOf(wanted, at + 1))
    // A number that is a line by itself is a table's cell: its unit stands in the table, which this record leaves out.
    if (lineAt(at + wanted.length - 1) - lineAt(at) < 4 && !numeric(page.lines[lineAt(at + number)]))
      return { text: words, value: record.value, subject: record.subject, periods: periodsIn(words), words };
  return undefined;
}

/** What a record says, when the page has all of it together; undefined when the record is not right. */
export function figureProof(page: Page, record: FigureRecord): FigureProof | undefined {
  if (flat(record.subject).length < 2 || !/\d/.test(record.value)) return undefined;
  return record.table.trim() ? tableProof(page, record) : passageProof(page, record);
}

/** A name for a sum, which a note says in other words. */
const TOTAL = /^(?:總|总|合計|合计|全部|整體|整体)/;
/**
 * Whether a sentence names what a record belongs to, where the two can be compared: a Chinese sentence and a Chinese name, by the start of
 * the name or a Latin name in it. A name in another language is left to the proofread.
 */
function namesSubject(sentence: string, subject: string): boolean {
  const [said, wanted] = [flat(sentence), subject.normalize("NFKC")];
  const runs = wanted.match(/\p{Script=Han}{2,}/gu);
  if (!runs || !/\p{Script=Han}{2}/u.test(said) || TOTAL.test(wanted)) return true;
  return [...runs.map(run => run.slice(0, 2)), ...(wanted.match(/[a-z]{2,}/gi) ?? [])].some(part =>
    said.includes(flat(part))
  );
}

/** How heavy one piece is ("60kg bags"): no unit of the count, unless the sentence says the same. */
const SIZE = /(\d+)\s*-?\s*(?:kg|kilograms?|公斤|千克)(?=\s*(?:bags?|sacks?|[袋包])|\s*\/\s*[袋包]|$)[a-z]*/gi;
const digits = (text: string): Set<string> => new Set(text.normalize("NFKC").match(/\d+/g) ?? []);

/** The words a line starts with before a colon ("2025/26 USDA 預測（千袋）："): they speak for all of it. */
export const LEAD = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?([^：:。！？!?|]{2,60}[：:])(?!\/\/)/;
export const leadOf = (line: string): string => LEAD.exec(line)?.[1] ?? "";

/** `text` with the number `value` taken out wherever it stands by itself. */
const without = (text: string, value: string): string =>
  text.normalize("NFKC").replace(
    new RegExp(
      `(?<![\\d.,])${value
        .normalize("NFKC")
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\d]|[.,]\\d)`,
      "g"
    ),
    " "
  );

/** Whether `sentence` has the number of a record: the ones of a page to compare it with. */
export function says(sentence: string, record: FigureProof): boolean {
  const at = record.words?.indexOf(record.value) ?? -1;
  const amounts = pageAmountsOf(
    at >= 0
      ? record.words!.slice(at, at + record.value.length + 24)
      : `${record.value} ${record.scale ?? ""}; ${record.value}`
  );
  return sourceNumbers(sentence).some(number => holds(amounts, number));
}

/** Where a sentence stands: what gives its numbers a unit or year from outside. */
export interface Around {
  /** The header of its table. */
  header?: string;
  /** The words its line starts with. */
  lead?: string;
}

/** Whether the years and months of a sentence are the ones, and the only ones, of what backs it. */
function sameTime(
  sentence: string,
  held: readonly { periods: readonly string[]; months: readonly number[] }[],
  header = ""
): boolean {
  const text = sentence.replace(CITE, " ");
  const own = periodsIn(`${header}\n${text}`);
  const periods = new Set(held.flatMap(proof => proof.periods));
  if (own.length && (own.length > 1 || periods.size !== 1 || !periods.has(own[0]))) return false;
  const months = new Set(monthsNamed(text));
  const heldMonths = new Set(held.flatMap(proof => proof.months));
  // December's number is not the year's.
  return months.size ? heldMonths.size <= months.size : !own.length || !heldMonths.size;
}

/**
 * Whether page sentences and records together back every figure of `sentence`. A year or month it names must be the only one they have:
 * with two of them the program cannot see which number is whose, so the sentence stays open, unless each of its clauses has its own year
 * and one proof that has all of that clause. Each record must be needed for a number of the sentence.
 */
export function backs(
  sentence: string,
  quotes: readonly string[],
  records: readonly FigureProof[] = [],
  around: Around = {}
): boolean {
  const said = digits(sentence);
  const scaleAround = recordScale(`${around.lead ?? ""} ${around.header ?? ""}`);
  const texts = records.map(record => {
    const text = record.text.replace(SIZE, (all, size: string) => (said.has(size) ? all : " "));
    // A bare number under a lead-in or header in thousands is the cell of a table in thousands.
    return record.scale && record.scale === scaleAround ? `${text}; ${record.value}` : text;
  });
  const all = [...quotes, ...texts];
  if (!carriesFigures(sentence, all, around.header)) return false;
  if (
    !records.every(
      record =>
        namesSubject(sentence, record.subject) &&
        !carriesFigures(
          sentence,
          all.map(text => without(text, record.value)),
          around.header
        )
    )
  )
    return false;
  const held = all.map((text, at) => ({
    text,
    periods: records[at - quotes.length]?.periods ?? periodsIn(text),
    months: monthsNamed(text)
  }));
  // A record without a year says nothing about the year of its number.
  const undated =
    records.some(record => !record.periods.length) &&
    periodsIn(`${around.header ?? ""}\n${sentence.replace(CITE, " ")}`).length > 0;
  if (undated) return false;
  if (sameTime(sentence, held, around.header)) return true;
  const clauses = sentence
    .replace(CITE, " ")
    .split(/[，；;]|,(?!\d)/)
    .filter(clause => /\d/.test(clause));
  return (
    !sentence.trimStart().startsWith("|") &&
    clauses.length > 1 &&
    clauses.every(
      clause =>
        periodsIn(clause).length === 1 &&
        held.some(proof => carriesFigures(clause, [proof.text]) && sameTime(clause, [proof]))
    )
  );
}

const words = (term: string): string[] =>
  term
    .normalize("NFKC")
    .toLowerCase()
    .split(/\s+/)
    .filter(word => word.length > 1);
const isHan = (text: string): boolean => /\p{Script=Han}/u.test(text);

/** What of a page can answer something: its longer lines, and each table row with the lines above its table. A menu entry answers nothing. */
function passagesOf(page: string): string[] {
  const lines = page
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const out: string[] = [];
  let head: string | undefined;
  lines.forEach((line, at) => {
    if (line.length >= 20) out.push(line);
    if (numeric(line)) head ??= lines.slice(Math.max(0, at - 6), at).join(" ");
    // Three texts in a row: past the table.
    else if (!numeric(lines[at + 1] ?? "") && !numeric(lines[at + 2] ?? "")) head = undefined;
    // The last head stands before the first rank.
    else if (numeric(lines[at + 1] ?? "") && !(lines[at + 1] === "1" && !numeric(lines[at + 2] ?? "1")))
      out.push(`${head ?? lines.slice(Math.max(0, at - 6), at).join(" ")} | ${line} ${lines[at + 1]}`);
  });
  return out;
}

/** What {@link gapPassage} gives when nothing could have been found: no passage of a page, so the sentence stays open the same way. */
export const UNSEARCHED = "unsearched";

/**
 * Where the pages may have what the note says was not found: the first paragraph that has every word of one of `terms`. {@link UNSEARCHED} when
 * the terms could not have found anything: fewer than two, or none in the language of one of the pages.
 */
export function gapPassage(pages: readonly string[], terms: readonly string[]): string | undefined {
  const asked = terms.map(words).filter(term => term.length);
  if (asked.length < 2) return UNSEARCHED;
  for (const page of pages) {
    const han = (page.match(/\p{Script=Han}/gu)?.length ?? 0) * 5 > page.length;
    if (!asked.some(term => isHan(term.join("")) === han)) return UNSEARCHED;
  }
  for (const page of pages)
    for (const passage of passagesOf(page)) {
      const text = passage.normalize("NFKC").toLowerCase();
      if (asked.some(term => term.every(word => text.includes(word)))) return passage;
    }
  return undefined;
}
