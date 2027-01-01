/**
 * What a reader sees of a note's sources (Kevin, 2026-12-24: an article-like note needs no page sentence under every source). The
 * proofread goes on comparing every sentence with its page; this only decides what of it is left in the note, as the last step: one line
 * per source, and under it at most one page sentence, one that holds what the text takes from that source and a reader may want to look
 * up: a number, a date or words quoted as they are.
 *
 * The numbers in the text stay as they are, also when one source is cited sentence after sentence: the next research reads from them
 * which page a sentence is compared with, and whose page was not read.
 *
 * A note written before it can be put right the same way, from its text alone. A line the user changed is theirs and stays.
 */
import { fencedLines } from "../ai/markdown-blocks";
import type { ContentLanguage } from "../i18n";
import { DEFINITION } from "./steps/research-proof/citations";
import { bare, isSourceLine, sentencesOf, TABLE } from "./source-check";
import { holds, pageAmountsOf } from "./source-number-check";
import { chosenSourceQuotes } from "./source-quotes";
import { measuresOf } from "./unfound-numbers";

const CITE = /\[\^([^\]\s]+)\]/g;
const YEAR = /(?<![\d.,])(?:1[0-9]|20)\d{2}(?![\d,]|\.\d)/g;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const QUOTED = /[「『“"]([^「」『』“”"\n]{8,})[」』”"]/g;
/** Letters and digits only: a quotation is the page's whatever its spaces and punctuation. */
const letters = (text: string): string =>
  text
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\d]/gu, "");
const labelsIn = (text: string): string[] => [...text.matchAll(CITE)].map(match => match[1]);

/** Per footnote label, what the text says on its authority: in a sentence or table row, the words up to the citation. */
function saidOn(lines: readonly string[], code: readonly boolean[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (label: string, text: string): void => {
    out.set(label, [...(out.get(label) ?? []), bare(text)]);
  };
  lines.forEach((line, at) => {
    if (code[at] || DEFINITION.test(line) || !line.includes("[^")) return;
    if (isSourceLine(line)) {
      // The source line under a table speaks for its rows.
      let to = at - 1;
      while (to > 0 && !lines[to].trim()) to--;
      for (; to >= 0 && TABLE.test(lines[to]); to--) for (const label of labelsIn(line)) add(label, lines[to]);
      return;
    }
    for (const piece of TABLE.test(line) ? [line] : sentencesOf(line)) {
      let from = 0;
      let cited: string[] = [];
      for (const run of piece.matchAll(/(?:(?:(?<!\s)\s+)?\[\^[^\]\s]+\])+/g)) {
        cited = labelsIn(run[0]);
        for (const label of cited) add(label, piece.slice(from, run.index));
        from = run.index + run[0].length;
      }
      for (const label of cited) add(label, piece.slice(from));
    }
  });
  return out;
}

/** The years and the days of a year a text names: "1974", "7-22" for 7 月 22 日, July 22, 22 July and 2026-07-22. */
function datesIn(text: string): Set<string> {
  const said = text.normalize("NFKC");
  const out = new Set(said.match(YEAR));
  const add = (month: number, day: string): void => {
    if (month >= 1 && month <= 12) out.add(`${month}-${Number(day)}`);
  };
  const monthOf = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  for (const [, month, day] of said.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日號号]/g)) add(Number(month), day);
  for (const [, month, day] of said.matchAll(/(?<!\d)\d{4}[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g))
    add(Number(month), day);
  for (const [, name, day] of said.matchAll(new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2})(?!\\d)`, "gi")))
    add(monthOf(name), day);
  for (const [, day, name] of said.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH})\\b`, "gi")))
    add(monthOf(name), day);
  return out;
}

/** How much of what a reader may look up `passage` holds: words quoted as they are first, then numbers, then dates; 0: nothing. */
function worth(passage: string, said: readonly string[]): number {
  const words = letters(passage);
  const amounts = pageAmountsOf(passage);
  const days = datesIn(passage);
  const quoted = said.some(text =>
    [...text.matchAll(QUOTED)].some(([, quote]) => letters(quote).length >= 8 && words.includes(letters(quote)))
  );
  const numbers = new Set(
    said
      .flatMap(measuresOf)
      .filter(number => holds(amounts, number))
      .map(item => item.amount)
  );
  const dates = new Set(said.flatMap(text => [...datesIn(text)]).filter(date => days.has(date)));
  return (quoted ? 10_000 : 0) + numbers.size * 100 + dates.size;
}

/**
 * The note with its sources as a reader needs them; doing it again changes nothing. `compared`: the note's sentences each passage was
 * compared with in this run, by its shown words; for any other passage the text beside the citation is read. `untouched`: the
 * note before a run that only adds to it; the lines it has under a source stay as they are.
 */
export function quietSources(
  text: string,
  language: ContentLanguage,
  { compared, untouched = "" }: { compared?: ReadonlyMap<string, readonly string[]>; untouched?: string } = {}
): string {
  const lines = text.split("\n");
  const said = saidOn(lines, fencedLines([...lines]));
  const kept = new Set(untouched.split("\n"));
  return chosenSourceQuotes(
    text,
    language,
    (labels, passages) => {
      const texts = labels.flatMap(label => said.get(label) ?? []);
      const best = passages.map(passage => worth(passage, compared?.get(passage) ?? texts));
      const top = Math.max(0, ...best);
      return top ? best.indexOf(top) : -1;
    },
    line => kept.has(line)
  );
}
