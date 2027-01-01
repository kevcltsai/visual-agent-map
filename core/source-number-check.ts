/**
 * The number check of a full research: every number of a note's sentence that cites a web page is looked for in the page the program
 * fetched. A number that is on none of the pages that sentence cites is named in a line under the source nearest to it ("核對：正文的
 * 8,000 在這個來源的網頁上找不到"); nothing in the note's text is changed. It is about the page, not about the one sentence quoted from it:
 * a number the page has but the quoted sentence lacks is not named (the reader can do nothing about it).
 *
 * The comparison is by plain program code, never by a model, and it names only what is surely missing: both sides are read as amounts
 * (`amountsIn`: 28萬 = 280,000 = 28 萬; the note's 三成 and a page's 30% are both 30%; a page's 八公尺 and 十二 are 8 and 12; 9.141 and
 * 9.14 are one), and what is no quantity of a source is left out: years, dates, months and quarters (the page says 今年, the note 2026),
 * a number the sentence says it worked out (推算, 反推, estimated; only the number of that clause) and a number that is the sum,
 * difference, product, quotient or percent of two others of its sentence. A source whose page was not read is not checked.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { type ContentLanguage } from "../i18n";
import { withCommas } from "./plain-trim";
import { amountsIn, amountsWithStep, headerUnit } from "./evidence-tokens";
import { DEFINITION } from "./steps/research-proof/citations";
import { webUrlKey, webUrlsIn } from "./web-sources";
import {
  ESTIMATED,
  attachSourceQuotes,
  footnoteSources,
  isNumberGapLine,
  sourceNumberGapLine,
  splitSourceQuotes
} from "./source-quotes";

/**
 * The number check is built and tested but switched off: four live checks gave 75-100% false flags (the note's own sums, rounded and
 * converted figures, units in a table note) and the rate did not fall. A reader who sees mostly wrong flags stops trusting the right
 * quotes too. Turning it back on needs each number tagged with its source (or "estimate") when the note is written, so the check only
 * looks at tagged numbers. The pipeline calls {@link markNumberGaps} only while this is true.
 */
export const NUMBER_CHECK_ENABLED = false;

/** At most this many numbers are named in one line; the rest are counted by the line's wording ("…"). */
export const NUMBER_GAP_MAX = 10;

const DIGITS: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_DIGITS: Record<string, number> = { 零: 0, 〇: 0, ...DIGITS };
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

const CN_DIGIT = "零〇一二兩两三四五六七八九";
const CN_RUN = new RegExp(`[${CN_DIGIT}十百千萬万億亿\\d.,]+`, "g");
const CN_NUMBER = `(?:[${CN_DIGIT}十百千]+(?:點[${CN_DIGIT}]+)?|\\d+(?:\\.\\d+)?)`;

/** The value of a Chinese number with a decimal part: 五點四二 = 5.42. */
function chineseDecimal(text: string): number {
  const [whole, fraction] = text.split("點");
  const head = /^\d/.test(whole) ? Number(whole) : chineseValue(whole);
  return fraction ? Number(`${head}.${[...fraction].map(char => CN_DIGITS[char]).join("")}`) : head;
}

/** A run like 6千5百, 三萬五千 or 十二 as one plain number; a run that only looks like one (十分, 萬一, 統一) is left as written. */
function plainRun(run: string, next: string | undefined): string {
  const lead = run.match(/^[.,]*/)?.[0] ?? "";
  const body = run.slice(lead.length).replace(/(?<![.,])[.,]+$/, "");
  const tail = run.slice(lead.length + body.length);
  const chinese =
    new RegExp(`^[${CN_DIGIT}十]`).test(body) &&
    new RegExp(`[${CN_DIGIT}]`).test(body) &&
    /[十百千萬万億亿]/.test(body);
  if (!(chinese || /^\d[\d,.]*\s*[十百千]\s*\d/.test(body)) || (next && !tail && "分貨货姓里".includes(next)))
    return run;
  let total = 0;
  let section = 0;
  let pending: number | undefined;
  for (const [token] of body.matchAll(new RegExp(`\\d[\\d,]*(?:\\.\\d+)?|[${CN_DIGIT}]+|[十百千萬万億亿]`, "g"))) {
    if (/^\d/.test(token)) pending = Number(token.replace(/,/g, ""));
    else if (token in CN_UNITS) {
      section += (pending ?? 1) * CN_UNITS[token];
      pending = undefined;
    } else if (/[萬万億亿]/.test(token)) {
      total += (section + (pending ?? 0) || 1) * (/[億亿]/.test(token) ? 1e8 : 1e4);
      section = 0;
      pending = undefined;
    } else pending = Number([...token].map(char => CN_DIGITS[char]).join(""));
  }
  const sum = total + section + (pending ?? 0);
  return Number.isFinite(sum) ? `${lead} ${Number(sum.toPrecision(12))} ${tail}` : run;
}

/**
 * A number written on after its big unit, with spaces: 7 萬 8,930, 1 億 2,000 萬, 3 萬 5 千. "3 萬 500 人", "1,280 萬 320 坪" and
 * "80 萬 120 萬" may be two numbers and are not joined.
 */
const SPACED_UNIT =
  /(?<![\d.,])(?:(\d[\d,]*\s*[萬万])[ \t]+(?=\d,\d{3}(?!\d|[.,]\d|\s*[年%千百萬万億亿])|\d\s*千)|(\d[\d,]*\s*[億亿])[ \t]+(?=(?:\d,\d{3}|\d{1,4})\s*[萬万]))/g;

/** `text` with each such number written as one. */
export const joinedUnits = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(SPACED_UNIT, (_all, tens: string | undefined, hundreds: string | undefined) => (tens ?? hundreds)!);

/**
 * Text with its other ways of writing a number made plain, so that the note's and a page's are one: 三成 and 30% (三成五 is 35%),
 * 百分之五點四二 and 5.42%, 一半 and 50%, 6千5百 and 三萬五千 as 6500 and 35000, 十二 as 12.
 */
export function spelled(text: string): string {
  return (
    text
      .normalize("NFKC")
      // 148.7十億 (how a writer puts a page's 148.7 billion) is 1487億.
      .replace(
        /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)\s*十\s*([億亿萬万])/g,
        (_all, n: string, unit: string) => `${Number((Number(n.replace(/,/g, "")) * 10).toPrecision(12))}${unit}`
      )
      // 一五0 (a page's 一五０) is 150: a run of digits written partly in Chinese, with a zero or an ASCII digit, is read place by place.
      .replace(/[零〇一二三四五六七八九0-9]{2,}/g, run =>
        /[零〇一二三四五六七八九]/.test(run) && /[零〇0-9]/.test(run) && !/^\d+$/.test(run)
          ? [...run].map(char => (char in CN_DIGITS ? CN_DIGITS[char] : char)).join("")
          : run
      )
      .replace(new RegExp(`百分之\\s*(${CN_NUMBER})`, "g"), (_all, n: string) => `${chineseDecimal(n)}%`)
      .replace(
        /([一二兩两三四五六七八九]|(?<!\d)\d+(?:\.\d+)?)\s*成(?:\s*([一二三四五六七八九]))?/g,
        (_all, n: string, m: string | undefined) => `${(DIGITS[n] ?? Number(n)) * 10 + (m ? DIGITS[m] : 0)}%`
      )
      .replace(/一半/g, "50%")
      .replace(CN_RUN, (run, at: number, whole: string) => plainRun(run, whole[at + run.length]))
  );
}

/** The value of a run of Chinese numerals: 十二 = 12, 三千 = 3000, 二〇二六 = 2026. */
function chineseValue(run: string): number {
  if (![...run].some(char => char in CN_UNITS)) return Number([...run].map(char => CN_DIGITS[char]).join(""));
  let total = 0;
  let digit = 0;
  for (const char of run) {
    if (char in CN_UNITS) {
      total += (digit || 1) * CN_UNITS[char];
      digit = 0;
    } else digit = CN_DIGITS[char];
  }
  return total + digit;
}

/** The amounts a page spells in Chinese ("八公尺", "十二", "九萬"): the page's other way of writing a number, added to its digits. */
function chineseAmounts(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/([零〇一二兩两三四五六七八九十百千]+)\s*([萬万億亿])?/g)) {
    const value = chineseValue(match[1]) * (match[2] ? (/[億亿]/.test(match[2]) ? 1e8 : 1e4) : 1);
    if (Number.isFinite(value)) out.push(String(Number(value.toPrecision(12))));
  }
  return out;
}

/** The amounts a page holds, however it writes them. "7 萬 8,930" is read both ways: as one number and, as it may be two, apart. */
export const pageAmountsOf = (page: string): Set<string> => {
  const joined = joinedUnits(page);
  const readings = (joined === page.normalize("NFKC") ? [page] : [page, joined]).map(spelled);
  return new Set(readings.flatMap(plain => [...amountsIn(plain), ...chineseAmounts(plain)]));
};

const decimals = (amount: string): number => amount.split(".")[1]?.length ?? 0;

/** A number of the note and how finely it is written (see `amountsWithStep`). */
export interface Written {
  amount: string;
  step: number;
  /** A number of a table cell whose column header names the unit: the number as the cell writes it, tried too when the unit finds nothing. */
  alt?: Written;
}

/**
 * Whether the page's amounts hold `note`: the same number, or a more exact one that rounds to it at the note's own step (page 168,496 is
 * the note's 16.8萬; page 9.141 is the note's 9.14). A decimal of the note is never found in a page number
 * that is less exact than it (page 10 is not the note's 10.46).
 */
export function holds(amounts: ReadonlySet<string>, note: Written): boolean {
  if (note.alt && holds(amounts, note.alt)) return true;
  if (amounts.has(note.amount)) return true;
  const target = Number(note.amount);
  if (!Number.isFinite(target)) return false;
  for (const other of amounts) {
    const value = Number(other);
    if (!Number.isFinite(value) || value === target) continue;
    if (Math.abs(Math.round(value / note.step) * note.step - target) < note.step * 1e-6) return true;
  }
  return false;
}

/**
 * What is no quantity of a source: a year (2026, 2026年, 民國 109年, 116年至119年), a date (2026-08, 6月, 8日), a span of months (11 個月), a time of day (6 時), a quarter (第2季).
 * A page says 今年 or 上半年 where the note spells the year out, and such a number is not looked for in a page.
 */
const WHEN: RegExp[] = [
  /(?<![\d.,])\d{4}\s*[-/]\s*\d{1,2}(?:\s*[-/]\s*\d{1,2})?(?![\d.,%])/g,
  /民[國国]\s*\d+(?:\s*年)?/g,
  /(?<!\d)\d+\s*年(?![薪租費费收均])/g,
  /\d{1,2}\s*月(?![租薪費费收均])/g,
  /(?<![\d.,])\d{1,2}\s*[日號号](?![均租圓圆元円幣币])/g,
  /(?<!\d)\d+\s*(?:個|个)\s*月/g,
  /\d{1,2}\s*(?:小時|小时|時|时)(?!間|间)/g,
  /第\s*\d+\s*[季期]/g,
  /(?<![\d,.])(?:19|20)\d{2}(?![\d,]|\.\d|\s*(?:元|坪|輛|辆|人|件|%|萬|万|億|亿|筆|笔|戶|户|間|间|家|台|公尺|平方|點|点))/g
];
export const withoutWhen = (text: string): string => WHEN.reduce((rest, pattern) => rest.replace(pattern, " "), text);

/** A sentence's own word that a number in its clause is worked out (not read from the page). */
const WORKED_OUT = new RegExp(`${ESTIMATED.source}|反推|推論|推论|推斷|推断|相減|相减|相加|加總|加总|折合`, "i");

const label = (text: string): string => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const MARKS = String.raw`(?:\s*\[\^[^\]\n]+\])*`;
const CLOSERS = String.raw`[」』”’"'）)\]】》]*`;
/** A sentence, with the footnote marks that follow its full stop (they cite it). */
const SENTENCE = new RegExp(
  String.raw`(?:[^。！？!?；]*?(?:[。！？!?；]+|(?<!\d)\.(?=\s|$|${CLOSERS}\s*\[\^))${CLOSERS}${MARKS}|[^。！？!?；]+$)`,
  "g"
);

/** The sentences of a line of the note: a table row is one. */
export function sentencesOf(line: string): string[] {
  if (/^[\s>]*\|/.test(line)) return [line];
  return [...line.matchAll(SENTENCE)].map(match => match[0]).filter(item => item.trim());
}

const TABLE_ROW = /^[\s>]*\|/;
const TABLE_RULE = /^(?=[^-]*-)[\s>]*(?:[:|-][\s:|-]*)?$/;
const CELL_BAR = /(?<!\\)\|/;

/**
 * A table cell with the unit of its column written after each of its bare numbers (210.2 under 運量（萬人次） is 210.2萬); `alts` keeps,
 * for each number so made, the number as the cell writes it.
 */
function inUnit(cell: string, unit: string, alts: Map<string, Written>): string {
  // A citation (footnote mark, link, address) is no number of the cell.
  return cell
    .split(/((?<!\[)\[[^\]\n]*\]\([^)\n]*\)|\[\^[^\]\n]+\]|https?:\/\/[^\s<>)\]]+)/)
    .map((piece, at) =>
      at % 2
        ? piece
        : piece.replace(
            /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\d.,]|\s*[%％萬万億亿千百年月日號号])/g,
            (_all, whole: string, fraction: string | undefined) => {
              const plain = `${whole}${fraction ?? ""}`;
              const [scaled] = amountsWithStep(`${plain}${unit}`);
              const [asWritten] = amountsWithStep(plain);
              if (scaled && asWritten && !alts.has(scaled.amount)) alts.set(scaled.amount, asWritten);
              return `${plain}${unit}`;
            }
          )
    )
    .join("");
}

/** A citation (footnote mark or link) in a sentence is held as this mark and its number, so its own digits are never read. */
const CITE = /\uE000(\d+)\uE001/g;
const CITE_RUN = /((?:\uE000\d+\uE001\s*)+)/;
const keepCites = (text: string): string =>
  text.replace(/\uE000\d+\uE001|[^]/gu, found => (found.length > 1 ? found : " "));

/** A sentence of the note that cites pages: the numbers it says per group of sources next to them, and all its numbers. */
interface Citing {
  /** The numbers written next to (just before) a group of citations, with that group's pages. */
  parts: { amounts: Written[]; keys: string[] }[];
  /** Every number of the sentence, the worked-out ones too: what a number may have been worked out from. */
  pool: Written[];
  keys: string[];
}

/** Whether `amount` is the sum, difference, product, quotient or percent of two numbers of its sentence that a cited page holds. */
export function workedOut(amount: string, pool: readonly number[]): boolean {
  const target = Number(amount);
  // A small whole number is too often equal to some quotient of two others by chance.
  if (!Number.isFinite(target) || (target < 10 && !decimals(amount))) return false;
  const places = decimals(amount);
  const same = (value: number): boolean => Number.isFinite(value) && Number(value.toFixed(places)) === target;
  for (const x of pool)
    for (const y of pool) {
      if (same(x + y) || same(Math.abs(x - y)) || same(x * y)) return true;
      if (y !== 0 && (same(x / y) || same((x / y) * 100) || same(((x - y) / y) * 100))) return true;
    }
  return false;
}

/** The numbers (as plain amounts, in the order written) of each sentence of the note body that cites a page, with the pages it cites. */
function citingSentences(bare: string, byLabel: ReadonlyMap<string, string[]>): Citing[] {
  const lines = bare.split("\n");
  const code = fencedLines([...lines]);
  const out: Citing[] = [];
  let header: string[] | undefined;
  lines.forEach((line, at) => {
    if (code[at] || DEFINITION.test(line)) return;
    const row = TABLE_ROW.test(line);
    const isHeader = row && TABLE_RULE.test(lines[at + 1] ?? "");
    if (isHeader) header = line.split(CELL_BAR);
    else if (!row) header = undefined;
    // A heading, a list or quote mark and an ordered list's number are no quantity of the note.
    const body = line.replace(/^[\s>]*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, "");
    for (const found of sentencesOf(body)) {
      const alts = new Map<string, Written>();
      // A table cell of a column whose header names a unit (萬人次): its bare numbers are in that unit (or as written).
      const sentence =
        row && header && !isHeader
          ? found
              .split(CELL_BAR)
              .map((cell, column) => {
                const unit = column > 0 ? headerUnit(header?.[column] ?? "") : undefined;
                return unit ? inUnit(withoutWhen(spelled(cell)), unit, alts) : cell;
              })
              .join("|")
          : found;
      const cites: string[][] = [];
      const marked = sentence.replace(
        /(?<!\[)\[([^\]\n]*)\]\(([^)\n]*)\)|\[\^([^\]\n]+)\]|https?:\/\/[^\s<>)\]]+/g,
        (all, text: string | undefined, target: string | undefined, mark: string | undefined) => {
          const keys = mark !== undefined ? (byLabel.get(label(mark)) ?? []) : webUrlsIn(target ?? all).map(webUrlKey);
          cites.push(keys);
          return `${text ?? ""}\uE000${cites.length - 1}\uE001`;
        }
      );
      if (!cites.some(keys => keys.length)) continue;
      // A number worked out (a clause that says so; the clause before it when that has no number of its own) is not asked of a page.
      const clauses = marked.split(/(?<=[，；;]|,\s)/).map(clause => withoutWhen(spelled(clause)));
      const hasNumber = (clause: string): boolean => amountsIn(clause.replace(CITE, " ")).length > 0;
      const skip = clauses.map(() => false);
      clauses.forEach((clause, index) => {
        if (!WORKED_OUT.test(clause)) return;
        skip[index] = true;
        if (!hasNumber(clause) && index > 0) skip[index - 1] = true;
      });
      const text = clauses.map((clause, index) => (skip[index] ? keepCites(clause) : clause)).join("");
      const withAlt = (list: Written[]): Written[] =>
        alts.size ? list.map(item => (alts.has(item.amount) ? { ...item, alt: alts.get(item.amount) } : item)) : list;
      const pool = withAlt(amountsWithStep(clauses.join("").replace(CITE, " ")));
      const pieces = text.split(CITE_RUN);
      const parts: Citing["parts"] = [];
      const groupKeys = (run: string): string[] => {
        const keys: string[] = [];
        for (const found of run.matchAll(CITE))
          for (const key of cites[Number(found[1])]) if (!keys.includes(key)) keys.push(key);
        return keys;
      };
      let last: string[] = [];
      for (let piece = 0; piece < pieces.length; piece += 2) {
        const amounts = withAlt(amountsWithStep(pieces[piece]));
        // The numbers written before a group of citations belong to it; those after the last one, to the last.
        const keys = piece + 1 < pieces.length ? groupKeys(pieces[piece + 1]) : last;
        last = keys;
        if (amounts.length) parts.push({ amounts, keys });
      }
      const keys = [...new Set(cites.flat())];
      if (parts.length) out.push({ parts, pool, keys });
    }
  });
  return out;
}

/** A number as the reader writes it: 8000 as 8,000. */
const shown = (amount: string): string => {
  const [whole, fraction] = amount.split(".");
  return /^\d{4,}$/.test(whole) ? `${withCommas(whole)}${fraction ? `.${fraction}` : ""}` : amount;
};

/**
 * `text` with the number check lines of this note: under each source whose page was read (`pageOf`: its text, from the fetch of this
 * run), a line naming the numbers of the note's sentences that cite it, stand next to its citation and are on none of the pages that
 * sentence cites. Lines of an earlier check are replaced; a note with nothing to name has none. The note's own text and the page
 * sentences are not touched; without `pageOf` nothing is checked and the text stays as it is.
 */
export function markNumberGaps(
  text: string,
  language: ContentLanguage,
  pageOf?: (url: string) => string | undefined
): string {
  if (!pageOf || (!text.includes("%%vam-q:") && !text.includes("[^"))) return text;
  const { text: bare, quotes } = splitSourceQuotes(text);
  const old = [...quotes.values()].some(lines => lines.some(isNumberGapLine));
  const definitions = footnoteSources(bare);
  const byLabel = new Map<string, string[]>();
  const urlOf = new Map<string, string>();
  const shared = new Set<string>();
  for (const definition of definitions) {
    const keys = definition.urls.map(webUrlKey);
    if (!byLabel.has(label(definition.label))) byLabel.set(label(definition.label), keys);
    definition.urls.forEach(url => urlOf.set(webUrlKey(url), url));
    if (keys.length > 1) keys.forEach(key => shared.add(key));
  }
  const cache = new Map<string, Set<string> | undefined>();
  const pageAmounts = (key: string): Set<string> | undefined => {
    if (!cache.has(key)) {
      const url = urlOf.get(key);
      const page = url ? pageOf(url) : undefined;
      cache.set(key, page ? pageAmountsOf(page) : undefined);
    }
    return cache.get(key);
  };
  const heldByQuotes = new Map<string, Set<string> | undefined>();
  const quoteAmounts = (key: string): Set<string> | undefined => {
    if (!heldByQuotes.has(key)) {
      const lines = (quotes.get(key) ?? []).filter(line => !isNumberGapLine(line));
      const text = lines
        .map(line => line.replace(/%%vam-q:[^%]*%%/g, " ").replace(/(?<!\[)\[[^\]\n]*\]\([^)\n]*\)/g, " "))
        .join("\n");
      heldByQuotes.set(key, text.trim() ? pageAmountsOf(text) : undefined);
    }
    return heldByQuotes.get(key);
  };
  const gaps = new Map<string, string[]>();
  for (const { parts, pool, keys } of citingSentences(bare, byLabel)) {
    const pages = keys.map(pageAmounts).filter((amounts): amounts is Set<string> => !!amounts);
    if (!pages.length) continue;
    // What the sentences quoted under any source it cites hold is on a page too, a page that was not read here as well.
    for (const key of keys) {
      const held = quoteAmounts(key);
      if (held) pages.push(held);
    }
    const grounded = pool.filter(item => pages.some(amounts => holds(amounts, item))).map(item => Number(item.amount));
    for (const part of parts) {
      const own = part.keys.filter(key => pageAmounts(key));
      if (!own.length) continue;
      for (const written of part.amounts) {
        const amount = written.alt?.amount ?? written.amount;
        // On any page the sentence cites: not a gap (the number may stand next to another citation). Worked out of two others: not asked.
        if (pages.some(amounts => holds(amounts, written)) || workedOut(written.amount, grounded)) continue;
        for (const key of own) {
          const list = gaps.get(key) ?? [];
          if (!list.includes(amount)) list.push(amount);
          gaps.set(key, list);
        }
      }
    }
  }
  if (!gaps.size && !old) return text;
  const next = new Map<string, string[]>(quotes);
  for (const [key, lines] of quotes)
    next.set(
      key,
      lines.filter(line => !isNumberGapLine(line))
    );
  for (const [key, amounts] of gaps) {
    const url = urlOf.get(key);
    if (!url) continue;
    const named = amounts.slice(0, NUMBER_GAP_MAX).map(shown);
    if (amounts.length > NUMBER_GAP_MAX) named.push("…");
    next.set(key, [...(next.get(key) ?? []), sourceNumberGapLine(language, url, named, shared.has(key))]);
  }
  return attachSourceQuotes(bare, next);
}
