/**
 * The number check of a full research: every number of a note's sentence that cites a web page must stand in the sentences the program
 * copied from the cited pages (`core/source-quotes.ts`), which it has already found word for word in the pages. A number that stands in
 * none of them is named in a line under the source ("核對：正文的 8,000 沒有出現在這個來源的原句裡"); nothing in the note's text is changed.
 *
 * The comparison is by plain program code, never by a model: both sides are read as amounts (`amountsIn`: 28萬 = 280,000 = 28 萬; 3.2千 =
 * 3,200; the note's 三成 and a page's 30% are both 30%), so only a number that is truly not there is named. It is deliberately only
 * ever a "not found there", never a "wrong": a page may write it another way (a spelled-out number, a table's unit), and a number the
 * sentence says it worked out (推算, estimated) is not asked to stand in a page. A source that has no page sentence is not checked here
 * (its own line already says so), and a sentence none of whose sources has one is left alone.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { type ContentLanguage } from "../i18n";
import { amountsIn } from "./evidence-tokens";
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

/** At most this many numbers are named in one line; the rest are counted by the line's wording ("…"). */
export const NUMBER_GAP_MAX = 5;

const DIGITS: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** Text with its 成 (tenths) written as a percent, so "三成" and "30%" are one number. */
function spelled(text: string): string {
  return text
    .normalize("NFKC")
    .replace(
      /([一二兩两三四五六七八九]|\d+(?:\.\d+)?)\s*成/g,
      (_all, n: string) => `${(DIGITS[n] ?? Number(n)) * 10}%`
    );
}

/** The quote lines of a source as the plain text they say: no label link target, program mark or dollar escape. */
function quoteText(lines: readonly string[]): string {
  return lines
    .map(line =>
      line
        .replace(/[ \t]*%%vam-q:[0-9a-f]{8}%%[ \t]*$/, "")
        .replace(/\]\([^)]*\)/g, "]")
        .replace(/\\\$/g, "$")
    )
    .join("\n");
}

const label = (text: string): string => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const MARKS = String.raw`(?:\s*\[\^[^\]\n]+\])*`;
const CLOSERS = String.raw`[」』”’"'）)\]】》]*`;
/** A sentence, with the footnote marks that follow its full stop (they cite it). */
const SENTENCE = new RegExp(
  String.raw`(?:[^。！？!?；]*?(?:[。！？!?；]+|(?<!\d)\.(?=\s|$|${CLOSERS}\s*\[\^))${CLOSERS}${MARKS}|[^。！？!?；]+$)`,
  "g"
);

/** The sentences of a line of the note: a table row is one. */
function sentencesOf(line: string): string[] {
  if (/^[\s>]*\|/.test(line)) return [line];
  return [...line.matchAll(SENTENCE)].map(match => match[0]).filter(item => item.trim());
}

/** The numbers (as plain amounts, in the order written) of each sentence of the note body that cites a page, with the pages it cites. */
function citingSentences(
  bare: string,
  byLabel: ReadonlyMap<string, string[]>
): { amounts: string[]; keys: string[] }[] {
  const lines = bare.split("\n");
  const code = fencedLines([...lines]);
  const out: { amounts: string[]; keys: string[] }[] = [];
  lines.forEach((line, at) => {
    if (code[at] || DEFINITION.test(line)) return;
    // A heading, a list or quote mark and an ordered list's number are no quantity of the note.
    const body = line.replace(/^[\s>]*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, "");
    for (const sentence of sentencesOf(body)) {
      if (ESTIMATED.test(sentence)) continue;
      const keys: string[] = [];
      const add = (key: string): void => {
        if (!keys.includes(key)) keys.push(key);
      };
      for (const mark of sentence.matchAll(/\[\^([^\]\n]+)\]/g))
        for (const key of byLabel.get(label(mark[1])) ?? []) add(key);
      for (const url of webUrlsIn(sentence)) add(webUrlKey(url));
      if (!keys.length) continue;
      const plain = sentence
        .replace(/\]\([^)]*\)/g, "]")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/\[\^[^\]\n]*\]/g, "");
      const amounts = amountsIn(spelled(plain));
      if (amounts.length) out.push({ amounts, keys });
    }
  });
  return out;
}

/** A number as the reader writes it: 8000 as 8,000. */
const shown = (amount: string): string => {
  const [whole, fraction] = amount.split(".");
  return /^\d{4,}$/.test(whole) ? `${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${fraction ? `.${fraction}` : ""}` : amount;
};

/**
 * `text` with the number check lines of this note: under each source that has page sentences, a line naming the numbers of the
 * note's sentences that cite it and are in none of the page sentences of the sources that sentence cites. Lines of an earlier check
 * are replaced; a note with nothing to name has none. The note's own text and the page sentences are not touched.
 */
export function markNumberGaps(text: string, language: ContentLanguage): string {
  if (!text.includes("%%vam-q:") && !text.includes("[^")) return text;
  const { text: bare, quotes } = splitSourceQuotes(text);
  const old = [...quotes.values()].some(lines => lines.some(isNumberGapLine));
  const sentenceLines = new Map<string, string[]>();
  for (const [key, lines] of quotes) {
    const own = lines.filter(line => !isNumberGapLine(line));
    // Only a source that has page sentences (a link in the first), not one whose only line says there is none.
    if (own.some(line => /\]\(https?:\/\//.test(line))) sentenceLines.set(key, own);
  }
  if (!sentenceLines.size) return text;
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
  const pageAmounts = new Map<string, Set<string>>();
  for (const [key, lines] of sentenceLines) pageAmounts.set(key, new Set(amountsIn(spelled(quoteText(lines)))));
  const gaps = new Map<string, string[]>();
  for (const { amounts, keys } of citingSentences(bare, byLabel)) {
    const checked = keys.filter(key => pageAmounts.has(key));
    if (!checked.length) continue;
    const absent = amounts.filter(amount => !checked.some(key => pageAmounts.get(key)!.has(amount)));
    for (const key of checked)
      for (const amount of absent) {
        const list = gaps.get(key) ?? [];
        if (!list.includes(amount)) list.push(amount);
        gaps.set(key, list);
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
