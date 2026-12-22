/**
 * Whether page sentences the proofread copied carry every figure of a note's sentence. The program cannot judge the words, so it is strict
 * with what it can compare: each amount, percent, year, date and small count of the sentence must stand in the copied sentences
 * themselves, not somewhere else on the page. A figure it cannot place counts as not carried: the sentence is then named open, which is
 * the cheaper mistake.
 */
import { holds, pageAmountsOf, spelled, type Written } from "./source-number-check";
import { sourceNumbers } from "./number-coverage";

const CITE = /\[\^[^\]\n]+\]|\[[^\]\n]*\]\([^)\n]*\)|<a\b[^>\n]*>|https?:\/\/[^\s<>)\]"']+/g;
const NUMBER = String.raw`(?<![\d.,])\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\d.,])\d+(?:\.\d+)?`;
const PERCENT = new RegExp(
  String.raw`(${NUMBER})(?:\s*(?:%|percent|per cent)?\s*(?:[-–—~～至到]|to|and)\s*(${NUMBER}))?\s*(?:%|percent\b|per cent\b|pct\b)`,
  "gi"
);
/** A whole number that no unit, percent sign or decimals follow. */
const PLAIN =
  /(?<![\d.,])\d+(?![\d%]|[.,]\d|\s*(?:[%萬万億亿兆千百十]|(?:thousand|million|billion|trillion|percent|per cent)\b))/gi;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|tember|t|ober|ember)?\b/gi;
const WORDS = "one two three four five six seven eight nine ten eleven twelve".split(" ");
/** 三層, 五大: a small count in Chinese; one and two are left out, being mostly grammar (一個, 兩者). */
const COUNT = /([三四五六七八九十])(?=\s*[個个家層层大種种項项次倍天週周年月位人座間间款條条])/g;
/** The largest number that can be a day, a month or a count the amounts leave out. */
const SMALL = 31;

const plain = (text: string): string =>
  spelled(text.replace(CITE, " "))
    // "USD 183.2 Billion" is 183.2 billion.
    .replace(/\b(?:thousand|million|billion|trillion)\b/gi, word => word.toLowerCase());
const written = (text: string, scale = 1): Written => {
  const bare = text.replace(/,/g, "");
  return {
    amount: String(Number((Number(bare) * scale).toPrecision(12))),
    step: Number((scale / 10 ** (bare.split(".")[1]?.length ?? 0)).toPrecision(12))
  };
};
const percentsIn = (text: string): string[] =>
  [...text.matchAll(PERCENT)].flatMap(match => [match[1], match[2]].filter(Boolean));

interface Figures {
  amounts: ReadonlySet<string>;
  percents: ReadonlySet<string>;
  plain: ReadonlySet<number>;
}

function figuresOf(quotes: readonly string[]): Figures {
  const text = quotes.map(plain).join("\n");
  const numbers = new Set([...text.matchAll(PLAIN)].map(match => Number(match[0])));
  // 2026/27 and 2026-2027 are the same years.
  for (const year of [...numbers]) if (year >= 1900 && year < 2100) numbers.add(year % 100);
  for (const match of text.matchAll(MONTH)) numbers.add(MONTHS.indexOf(match[1].toLowerCase()) + 1);
  for (const match of text.toLowerCase().matchAll(/[a-z]+/g))
    if (WORDS.includes(match[0])) numbers.add(WORDS.indexOf(match[0]) + 1);
  for (const match of text.matchAll(COUNT)) numbers.add(Number(pageAmountsOf(match[1]).values().next().value));
  return {
    amounts: pageAmountsOf(text.replace(PERCENT, " ")),
    percents: new Set(percentsIn(text).map(number => written(number).amount)),
    plain: numbers
  };
}

function carries(sentence: string, held: Figures): boolean {
  const text = plain(sentence);
  if (!percentsIn(text).every(number => holds(held.percents, written(number)))) return false;
  const rest = text.replace(PERCENT, " ");
  const counts = [
    ...[...rest.matchAll(PLAIN)]
      .filter(match => {
        const value = Number(match[0]);
        return (
          value <= SMALL || (value >= 1000 && value < 2100) || /^\s*年/.test(rest.slice(match.index + match[0].length))
        );
      })
      .map(match => Number(match[0])),
    ...[...rest.matchAll(COUNT)].map(match => Number(pageAmountsOf(match[1]).values().next().value))
  ];
  return (
    counts.every(value => held.plain.has(value)) &&
    sourceNumbers(rest).every(number => held.plain.has(Number(number.amount)) || holds(held.amounts, number))
  );
}

const SCALES: [RegExp, number][] = [
  [/兆|trillion/i, 1e12],
  [/十\s*[億亿]|billion|\bbn\b/i, 1e9],
  [/[億亿]/, 1e8],
  [/百\s*[萬万]|million|\bmn\b/i, 1e6],
  [/[萬万]/, 1e4],
  [/千|thousand/i, 1e3]
];
/** A cell that is one bare number, a currency sign or a word aside. */
const BARE = new RegExp(String.raw`^[^\d%萬万億亿兆千]*(${NUMBER})[^\d%萬万億亿兆千a-z]*$`, "i");
const cellsOf = (row: string): string[] =>
  row
    .trim()
    .replace(/^[>\s]*\||\|\s*$/g, "")
    .split(/(?<!\\)\|/);

/** Whether `quotes` hold every figure of `line`: a sentence, or a table row whose units stand in `header`. */
export function carriesFigures(line: string, quotes: readonly string[], header?: string): boolean {
  const held = figuresOf(quotes);
  if (!line.trimStart().startsWith("|")) return carries(line, held);
  const heads = cellsOf(header ?? "");
  return cellsOf(line).every((cell, column) => {
    const head = heads[column] ?? "";
    const number = BARE.exec(cell.replace(CITE, " ").trim())?.[1];
    if (number && /[%％]|percent/i.test(head)) return holds(held.percents, written(number));
    const scale = number ? SCALES.find(([unit]) => unit.test(head))?.[1] : undefined;
    return number && scale ? holds(held.amounts, written(number, scale)) : carries(cell, held);
  });
}

/** The longest copied piece that still points at a sentence; a whole paragraph holds too many figures to prove one of them. */
const QUOTE_MAX = 600;
/** A copied piece without a figure must be a sentence, not a name that stands on every page of the subject ("The tower"). */
export const tellsSomething = (quote: string): boolean => {
  const text = quote.replace(/\s/g, "");
  if (quote.length > QUOTE_MAX) return false;
  return /\d/.test(text) || text.length >= (/\p{Script=Han}{2}/u.test(text) ? 12 : 24);
};
