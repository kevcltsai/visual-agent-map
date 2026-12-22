/**
 * The passages the look-up copied while it read a page: for each number the page's own words around it (a table's title, column and row, or a
 * passage), and the words that give its year. Never trusted as sent: {@link figureProof} finds each part on the page the program fetched itself.
 * The year may stand elsewhere on that page; the proof then carries those words, so the reader is shown where the year comes from.
 * The program never works out a year itself.
 */
import { yearsIn } from "./years-named";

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
/** Words that move a column or title to another time than the page's own. */
const RELATIVE =
  /去年|前年|上年|上月|上個月|上个月|同期|明年|預測|预测|累計至|\b(?:last|prior|previous|next|earlier|forecast|ago|year-ago)\b/i;
const RELATIVE_YEAR =
  /去年|前年|上年|明年|隔年|\b(?:last|prior|previous|next|following|earlier) (?:year|season)|year(?:s)? (?:ago|earlier|later)/i;
/** A column head such as 2025, 2025/26 or 2026F. */
const isYearHead = (text: string): boolean => /^(?:19|20)\d\d(?:[/–-](?:20)?\d\d)?[ef]?$/.test(flat(text));
const isNote = (line: string): boolean => /^[(（].*[)）]$/.test(line);

/** Whether `text` has `value` as a number of its own (7,550 is not in 17,550). */
function hasValue(text: string, value: string): boolean {
  const [whole, wanted] = [flat(text), flat(value)];
  if (!/\d/.test(wanted)) return false;
  for (let at = whole.indexOf(wanted); at >= 0; at = whole.indexOf(wanted, at + 1))
    if (!/\d[.,]?$/.test(whole.slice(0, at)) && !/^[.,]?\d/.test(whole.slice(at + wanted.length))) return true;
  return false;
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
export interface Page {
  lines: string[];
  flats: string[];
  /** The lines without spaces, one after the other. */
  whole: string;
}
export function pageOfText(text: string): Page {
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const flats = lines.map(flat);
  return { lines, flats, whole: flats.join("") };
}

/** The longest passage taken as a proof, and the longest words for a year. */
export const PASSAGE_MAX = 600;
const WHEN_MAX = 200;
/** A passage shorter than this (spaces aside) says too little. */
const PASSAGE_MIN = 6;
/** Whether the page has `words` as they are, in one piece: a sentence, or the lines of a table row one after the other. */
export function onPage(page: Page, words: string): boolean {
  const wanted = flat(words);
  return wanted.length >= PASSAGE_MIN && words.length <= PASSAGE_MAX && page.whole.includes(wanted);
}

/** A record that is right on its page, as what may back a sentence. */
export interface FigureProof {
  /** The page's words around the number, a table's amount written out ("7,550 thousand"). */
  text: string;
  value: string;
  subject: string;
  /** The years written with the number; none: the source writes none there. */
  years: string[];
  /** The page's own words that give the year, when they stand elsewhere on the page. */
  yearFrom?: string;
  /** The scale its table gives it; the cell alone ("7,550") is another amount. */
  scale?: string;
  /** What a reader is shown: the words of the passage, or the table's title, column, row and number. */
  shown: string;
  /** Where a browser finds it: the passage, or the row's name and the number. */
  find: [string, string?];
}

/** A column of changes: "Change (%)", 上月比, 年增率. */
const CHANGE = /chang|growth|yoy|y\/y|增減|增减|成長率|增长率|[年月季]增|[年月季期]比|同比|環比|环比|漲跌|涨跌/i;

/** The cell of a table that the page's text has one cell a line: under `record.table`, in the row `record.subject`, below `record.column`. */
function tableProof(page: Page, record: FigureRecord): FigureProof | undefined {
  const { lines, flats } = page;
  const wanted = name(record.table);
  let seen = 0;
  for (let title = 0; title < lines.length; title++) {
    if (!flats[title].startsWith(wanted.slice(0, 8)) || name(lines[title]) !== wanted) continue;
    // A page that repeats a line without end has no table there.
    if (++seen > 50) break;
    let first = title + 1;
    while (first < lines.length && first < title + 40 && (!numeric(lines[first]) || isYearHead(lines[first]))) first++;
    const above = lines.slice(title + 1, first);
    const notes = above.filter(isNote);
    let texts = above.filter(line => !isNote(line));
    const ranked = lines[first] === "1" && !numeric(lines[first + 1] ?? "1");
    // A year that starts the first row is its name, not a head.
    const firstRow = !ranked && isYearHead(texts.at(-1) ?? "") && !texts.slice(0, -1).some(isYearHead);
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
      const numbers = lines.slice(row + 1, row + 1 + cells);
      if (numbers.length < cells || !numbers.every(isCell) || flat(numbers[column]) !== flat(record.value))
        return undefined;
      const head = values[column];
      const called = record.table.trim();
      // The row's own year, or the column's, is the number's; then the title's.
      const own = [lines[row], head, record.table].map(text => [...yearsIn(text)]).find(years => years.length);
      const year = own
        ? { years: own }
        : RELATIVE.test(`${lines[row]} ${head} ${record.table}`)
          ? { years: [] }
          : elsewhere(page, record);
      // "(%, 2023/24 season)" in the title or a note is the unit of every column that names no other.
      const share =
        /%|percent/i.test(head) ||
        (!/[(（]/.test(head) && /[(（][^)）]*(?:%|percent)/i.test([called, ...notes].join(" ")));
      // "毛利（億元）": a report by quarter has the unit beside the name of the row.
      const named = /[(（]([^()（）]*)[)）]/.exec(lines[row])?.[1] ?? "";
      const scale = share ? undefined : recordScale([called, ...notes, head, named].join(" "));
      const cell = share && !/%$/.test(numbers[column]) ? `${numbers[column]}%` : numbers[column];
      // "(days)", "(l)": the unit of a column that no cell repeats.
      const unit =
        scale || share
          ? ""
          : (/[(（]([\p{L}²]{1,12})[)）]/u.exec(`${head} ${record.table}`)?.[1] ?? "").replace(/^l$/i, "litres");
      return {
        text: [
          called,
          ...notes,
          // In one piece: what the head says is said of the number.
          `${head}: ${lines[row]}: ${`${cell} ${scale ?? unit}`.trim()}`,
          // Which way a cell of changes went stands in its sign only.
          ...(CHANGE.test(head) ? [/^[-−]/.test(cell) ? "decrease" : "increase"] : [])
        ].join("; "),
        value: cell,
        subject: record.subject,
        ...year,
        ...(scale ? { scale } : {}),
        shown: [called, head, lines[row]].filter(Boolean).join(" → ") + `: ${lines[row + 1 + column]}`,
        find: [lines[row], lines[row + 1 + column]]
      };
    }
  }
  return undefined;
}

/** The page's words for the year, when the record's own place names none: they must stand on the page as copied. */
function elsewhere(page: Page, record: FigureRecord): { years: string[]; yearFrom?: string } {
  const words = record.when.trim();
  const years = [...yearsIn(words)];
  return years.length && words.length <= WHEN_MAX && page.whole.includes(flat(words))
    ? { years, yearFrom: words }
    : { years: [] };
}

/** The passage as the page has it, from the subject to the number. */
function passageProof(page: Page, record: FigureRecord): FigureProof | undefined {
  const words = record.words.trim();
  if (!flat(words).includes(flat(record.subject)) || !hasValue(words, record.value) || !onPage(page, words))
    return undefined;
  const years = [...yearsIn(words)];
  return {
    text: words,
    value: record.value,
    subject: record.subject,
    ...(years.length ? { years } : RELATIVE_YEAR.test(words) ? { years: [] } : elsewhere(page, record)),
    shown: words,
    find: [words]
  };
}

/** What a record says, when the page has all of it together; undefined when the record is not right. */
export function figureProof(page: Page, record: FigureRecord): FigureProof | undefined {
  if (flat(record.subject).length < 2 || !/\d/.test(record.value)) return undefined;
  return record.table.trim() ? tableProof(page, record) : passageProof(page, record);
}
