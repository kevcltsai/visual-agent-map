/**
 * The figures the look-up wrote down while it read a page: the number, what it belongs to, and the page's own words around it (a table's
 * title, column and row, or the passage) with the words that give the year. Never trusted as sent: {@link figureProof} compares each part
 * with the page the program fetched itself, and only what stands there together may back a sentence of the note. The year must
 * stand in the same passage, or for a table in its row, column or title, or in the page's headline; one that stands elsewhere is left out, so a
 * sentence that names the year is then not confirmed.
 */
import { namesPeriod } from "./figure-traits";
import { monthsNamed, QUOTE_MAX } from "./sentence-proof";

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
export const flat = (text: string): string =>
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
const PERIOD =
  /(?<![\d.]|\d,)(?:19|20)\d\d(?:\s*[/–~-]\s*(?:(?:19|20)\d\d|\d\d)(?![\d/-])|\s*年?\s*(?:至|到|to|and)\s*(?:19|20)\d\d(?!\d))?(?![\d.,]*\d)/gi;
/** The years and seasons a text names, each once: 2025, 2025/26 (also written 2025-2026), 2019-2025 (also "2019 to 2025", 2019至2025年). */
export const periodsIn = (text: string): string[] => [
  ...new Set(
    [...text.normalize("NFKC").matchAll(PERIOD)].map(([period]) => {
      const worded = /年|至|到|to|and/i.test(period);
      const [from, to] = period.replace(/[\s年]/g, "").split(/[/–~-]|至|到|to|and/i);
      if (!to) return from;
      if (!worded && Number(to.slice(-2)) === (Number(from) + 1) % 100) return `${from}/${to.slice(-2)}`;
      return to.length === 4 ? `${from}-${to}` : from;
    })
  )
];
/** "較2031年", "compared with 2031", and what follows up to the next stop. */
const COMPARED =
  /((?:相較於|相较于|相較|相较|較|较|比|\bcompared (?:with|to))\s*(?:19|20)\d\d(?!\d)\s*年?度?)(?!\s*(?:\d|的))([^，。；;、\n]*)/gi;
const MOVES =
  /[增減减升降跌漲涨長长滑退縮缩多少高低]|\b(?:up|down|rose|fell|grew|gr[eo]w\w*|increas\w*|decreas\w*|declin\w*|drop\w*|higher|lower)\b/i;
/**
 * The years a text is about, without one it only compares with (較2031年減少2.4%): that is no year of its number, also when the text names no
 * other. 相較2031年市占僅3.1% gives a number of that year, so it stays.
 */
export const datesIn = (text: string): string[] =>
  periodsIn(
    text.replace(COMPARED, (all, _year: string, rest: string) =>
      /\d/.test(rest) && !MOVES.test(rest) ? all : ` ${rest}`
    )
  );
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
  // The headline of a quarter says nothing of the year.
  if (namesPeriod(record.pageTitle) && !namesPeriod(`${record.table} ${record.column}`)) return undefined;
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
  /** Of a table: the head of its column, and the heads of the others. */
  column?: string;
  others?: string[];
  /** The passage, when it is one (a table cell has none to show). */
  words?: string;
}

/** A column of changes: "Change (%)", 上月比, 年增率. */
export const CHANGE = /chang|growth|yoy|y\/y|增減|增减|成長率|增长率|[年月季]增|[年月季期]比|同比|環比|环比|漲跌|涨跌/i;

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
        .replace(/(?<![QH])\d[\d/.,–-]*/gi, " ")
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
      const share = /%|percent/i.test(head);
      // "毛利（億元）": a report by quarter has the unit beside the name of the row.
      const named = /[(（]([^()（）]*)[)）]/.exec(lines[row])?.[1] ?? "";
      const scale = share ? undefined : recordScale([called, ...notes, head, named].join(" "));
      const cell = share && !/%$/.test(own[column]) ? `${own[column]}%` : own[column];
      // "(days)", "(l)": the unit of a column that no cell repeats.
      const unit =
        scale || share
          ? ""
          : (/[(（]([\p{L}²]{1,12})[)）]/u.exec(`${head} ${record.table}`)?.[1] ?? "").replace(/^l$/i, "litres");
      const months = summed ? [] : monthsNamed(record.table).map(month => `${month}月`);
      const headText = summed ? head.normalize("NFKC").replace(/\d+\s*月?\s*[~–-]\s*\d+\s*月/g, "") : head;
      return {
        text: [
          called,
          ...periods,
          ...months,
          ...notes,
          // In one piece: what the head says is said of the number.
          `${headText}: ${lines[row]}: ${`${cell} ${scale ?? unit}`.trim()}`,
          // Which way a cell of changes went stands in its sign only.
          ...(CHANGE.test(head) ? [/^[-−]/.test(cell) ? "decrease" : "increase"] : [])
        ].join("; "),
        value: cell,
        subject: record.subject,
        periods,
        column: head,
        others: values.filter((_head, at) => at !== column),
        ...(scale ? { scale } : {})
      };
    }
  }
  return undefined;
}

/** "全年度掛牌…": a sentence that speaks of one year without naming it. */
const WHOLE_YEAR =
  /全年|年度|同年|當年|当年|該年|该年|\b(?:annual(?:ly)?|full[ -]year|that year|(?:for|in) the year)\b/i;
/** The page's sentence that copied words stand in and the one before it in the same paragraph; undefined when they stand in none or in several. */
function placeOf(lines: readonly string[], copied: string): { sentence: string; before: string } | undefined {
  const wanted = flat(copied);
  const places = lines.flatMap(line => {
    if (!wanted || !flat(line).includes(wanted)) return [];
    const sentences = line
      .split(/(?<=[。！？!?])|(?<=[a-z\d%)]\.)\s+(?=[A-Z])/)
      .map(sentence => sentence.trim())
      .filter(Boolean);
    return sentences.flatMap((sentence, at) =>
      flat(sentence).includes(wanted) ? [{ sentence, before: sentences[at - 1] ?? "" }] : []
    );
  });
  return places.length === 1 ? places[0] : undefined;
}
/** The year of the sentence before, for one that speaks of a whole year and names none. */
function lentYear({ sentence, before }: { sentence: string; before: string }): string | undefined {
  const years = datesIn(before);
  return !datesIn(sentence).length && WHOLE_YEAR.test(sentence) && years.length === 1 && /^\d{4}$/.test(years[0])
    ? years[0]
    : undefined;
}
/** The page's whole sentence around copied words, which may leave out the year or the name at its start, with the year lent to it. */
export function sentenceAround(page: string, copied: string): string[] | undefined {
  const place = placeOf(page.split(/\r?\n/), copied);
  const year = place && lentYear(place);
  return place && [place.sentence, ...(year ? [`${year}年`] : [])];
}
/** The time a passage without a year is of: the one year its sentence names before it, with the months named there. */
function timeBefore(page: Page, words: string): { year: string; months: number[] } | undefined {
  const place = placeOf(page.lines, words);
  if (!place) return undefined;
  const [sentence, wanted] = [flat(place.sentence), flat(words)];
  const context = sentence.slice(0, sentence.indexOf(wanted));
  // "去年賣出…", "第三季…": of a time these words name, not of the year.
  const other = `${context} ${wanted}`.replace(/(?:較|较|比)[去前上]年/g, " ");
  if (namesPeriod(other) || RELATIVE.test(other)) return undefined;
  const lent = lentYear(place);
  if (lent) return { year: lent, months: monthsNamed(context) };
  const years = datesIn(place.sentence);
  return years.length === 1 && datesIn(context).includes(years[0])
    ? { year: years[0], months: monthsNamed(context) }
    : undefined;
}

/** The passage as the page has it, from the subject to the number. The year must stand in it or before it in its sentence ({@link timeBefore}): one from elsewhere may be another figure's. */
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
  // Another amount of the same kind between the two: the number may be its neighbour's.
  const from = wanted.lastIndexOf(flat(record.subject), number);
  const kind = (rest: string): string =>
    /^(?:million|billion|thousand|[%％]|[萬万億亿千]?[^\d\s]?)/.exec(rest)?.[0] ?? "";
  if (from >= 0) {
    const between = wanted.slice(from + flat(record.subject).length, number);
    const end = number + flat(record.value).length;
    // The unit may stand after the passage.
    const own = kind(wanted.slice(end)) || kind(page.whole.slice(Math.max(0, page.whole.indexOf(wanted)) + end));
    for (const other of between.matchAll(/(?<![\d.,])\d[\d,]*(?:\.\d+)?/g))
      if (own && kind(between.slice(other.index + other[0].length)) === own) return undefined;
  }
  for (let at = page.whole.indexOf(wanted); at >= 0; at = page.whole.indexOf(wanted, at + 1))
    // A number that is a line by itself is a table's cell: its unit stands in the table, which this record leaves out.
    if (lineAt(at + wanted.length - 1) - lineAt(at) < 4 && !numeric(page.lines[lineAt(at + number)]))
      return dated(page, record, words);
  return undefined;
}

function dated(page: Page, { value, subject }: FigureRecord, words: string): FigureProof {
  const periods = datesIn(words);
  const time = periods.length ? undefined : timeBefore(page, words);
  if (!time) return { text: words, value, subject, periods, words };
  const months = monthsNamed(words).length ? [] : time.months.map(month => `${month}月`);
  return { text: [`${time.year}年`, ...months, words].join("; "), value, subject, periods: [time.year], words };
}

/** What a record says, when the page has all of it together; undefined when the record is not right. */
export function figureProof(page: Page, record: FigureRecord): FigureProof | undefined {
  if (flat(record.subject).length < 2 || !/\d/.test(record.value)) return undefined;
  return record.table.trim() ? tableProof(page, record) : passageProof(page, record);
}

/** The words a line starts with before a colon ("2025/26 USDA 預測（千袋）："): they speak for all of it. */
export const LEAD = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?([^：:。！？!?|]{2,60}[：:])(?!\/\/)/;
export const leadOf = (line: string): string => LEAD.exec(line)?.[1] ?? "";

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
