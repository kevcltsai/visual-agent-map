/**
 * The figures the look-up wrote down while it read a page: the number, what it belongs to, and the page's own words around it (a table's
 * title, column and row, or the passage) with the words that give the year. Never trusted as sent: {@link recordText} compares each part
 * with the page the program fetched itself, and only what stands there together may back a sentence of the note. That the year words speak
 * of this very figure can be seen in the same table, the same passage or the page's headline; anywhere else on the page they are left out,
 * so a sentence that names the year is then not confirmed.
 */
import { QUOTE_MAX } from "./sentence-proof";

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
const PERIOD = /(?<![\d.,])(?:19|20)\d\d(?:\s*[/–-]\s*(?:20)?\d\d(?![\d/-]))?(?![\d.,]*\d)/g;
const periodsIn = (text: string): string[] =>
  [...text.normalize("NFKC").matchAll(PERIOD)].map(([period]) => {
    const [from, to] = period.replace(/\s/g, "").split(/[/–-]/);
    return to && Number(to.slice(-2)) === (Number(from) + 1) % 100 ? `${from}/${to.slice(-2)}` : from;
  });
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

/** The page's headline (the look-up's title of the page, where the page has it as a line) when it stands before line `before` and has the year words. */
function headline(lines: readonly string[], record: FigureRecord, before: number): boolean {
  const title = flat(record.pageTitle);
  return (
    title.length >= 8 &&
    lines.slice(0, before).some(line => flat(line).startsWith(title) && title.includes(flat(record.when)))
  );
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
/** Whether `sentence` gives `value` a unit of its own but no scale: "4,120 bags", not "4,120 thousand bags" or a bare "4,120". */
export function takesUnit(sentence: string, value: string): boolean {
  const [text, number] = [sentence.normalize("NFKC"), value.normalize("NFKC")];
  const at = text.indexOf(number);
  if (at < 0) return false;
  const next = text.slice(at + number.length).trimStart();
  return /^\p{L}/u.test(next) && !/^(?:[千仟萬万億亿兆百十]|thousand|million|billion|and\b|in\b|for\b)/iu.test(next);
}

/** The cell of a table that the page's text has one cell a line: under `record.table`, in the row `record.subject`, below `record.column`. */
function tableText(lines: readonly string[], record: FigureRecord): string | undefined {
  for (let title = 0; title < lines.length; title++) {
    if (name(lines[title]) !== name(record.table)) continue;
    let first = title + 1;
    while (first < lines.length && (!numeric(lines[first]) || isPeriodHead(lines[first]))) first++;
    const above = lines.slice(title + 1, first);
    const notes = above.filter(isNote);
    const texts = above.filter(line => !isNote(line));
    const ranked = lines[first] === "1" && !numeric(lines[first + 1] ?? "1");
    // Without ranks the last text before the first number is the first row's name.
    const heads = ranked ? texts : texts.slice(0, -1);
    const cells = heads.length - (ranked ? 2 : 1);
    if (cells < 1 || cells > 12) continue;
    const values = heads.slice(-cells);
    const named = values.filter(head => name(head) === name(record.column));
    // One column needs no name; a name that stands twice says nothing.
    if (record.column ? named.length !== 1 : cells > 1) continue;
    const column = record.column ? values.indexOf(named[0]) : 0;
    const isCell = (line: string | undefined): boolean => !!line && (numeric(line) || /^[-–—]$/.test(line));
    for (let row = ranked ? first + 1 : first - 1; row < lines.length; row++) {
      // Past the table: a text that no number follows.
      if (!isCell(lines[row]) && !isCell(lines[row + 1])) break;
      if (flat(lines[row]) !== flat(record.subject)) continue;
      const own = lines.slice(row + 1, row + 1 + cells);
      if (own.length < cells || !own.every(isCell) || flat(own[column]) !== flat(record.value)) return undefined;
      // The column's own year is the figure's; the title's then only names the table.
      const head = values[column];
      const years = periodsIn(head).length ? "" : periodsIn(record.table).join(" ");
      const when = record.when && !years && headline(lines, record, title) ? record.when : "";
      const called = record.table.normalize("NFKC").replace(/\d[\d/.,–-]*/g, " ");
      const scale = recordScale([called, ...notes, head].join(" "));
      const cell = /%|percent/i.test(head) && !/%$/.test(own[column]) ? `${own[column]}%` : own[column];
      return [called, years, ...notes, head, `${lines[row]} ${cell}`, scale ? `${cell} ${scale}` : "", when]
        .map(part => part.trim())
        .filter(Boolean)
        .join("; ");
    }
  }
  return undefined;
}

/** The passage as the page has it, from the subject to the number, inside one paragraph. */
function passageText(lines: readonly string[], record: FigureRecord): string | undefined {
  const words = record.words.trim();
  if (!words || words.length > QUOTE_MAX || !flat(words).includes(flat(record.subject))) return undefined;
  if (!hasValue(words, record.value)) return undefined;
  // A link or a bold word breaks a sentence over a few lines of the page's text.
  let paragraph = "";
  let at = -1;
  for (let count = 1; count <= 4 && at < 0; count++)
    at = lines.findIndex((_line, from) => {
      paragraph = lines.slice(from, from + count).join(" ");
      return flat(paragraph).includes(flat(words));
    });
  if (at < 0) return undefined;
  if (!record.when || periodsIn(words).length || !periodsIn(record.when).length) return words;
  const near = flat(paragraph).includes(flat(record.when)) && new Set(periodsIn(paragraph)).size === 1;
  return near || headline(lines, record, at) ? `${words}; ${record.when}` : words;
}

/** What of a record stands on `page` together, as text the note's figures are compared with; undefined when the record is not right. */
export function recordText(page: string, record: FigureRecord): string | undefined {
  if (flat(record.subject).length < 2 || !/\d/.test(record.value)) return undefined;
  const lines = page
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return record.table.trim() ? tableText(lines, record) : passageText(lines, record);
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
