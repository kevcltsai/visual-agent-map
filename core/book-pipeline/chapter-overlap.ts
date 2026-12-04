/**
 * How much a chapter page says what its own sections say (measures only; never a gate). Pure.
 */
import { titleKey } from "./prose-checks";

const bigrams = (text: string): Map<string, number> => {
  const chars = Array.from(text);
  const out = new Map<string, number>();
  for (let at = 0; at + 1 < chars.length; at++) {
    const gram = chars[at] + chars[at + 1];
    out.set(gram, (out.get(gram) ?? 0) + 1);
  }
  return out;
};

/** Sørensen–Dice coefficient of the character bigrams of two keys (letters and digits only): 0 to 1; two equal keys are 1, a key too short for a bigram is 0 unless equal. */
export function bigramDice(a: string, b: string): number {
  const x = titleKey(a);
  const y = titleKey(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const left = bigrams(x);
  const right = bigrams(y);
  let shared = 0;
  let total = 0;
  for (const n of left.values()) total += n;
  for (const n of right.values()) total += n;
  for (const [gram, n] of left) shared += Math.min(n, right.get(gram) ?? 0);
  return total ? (2 * shared) / total : 0;
}

/** The page paragraphs at or above this Dice against some section paragraph count as traced from that section. */
export const OVERLAP_TRACE_DICE = 0.35;
const GRAM = 8;
/** Paragraphs of a text: blank-line separated, headings and lines with fewer than 8 letters or digits left out. */
const paragraphsOf = (text: string): string[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(part => !/^#{1,6}\s/.test(part) && titleKey(part).length >= GRAM);
const gramsOf = (text: string): Set<string> => {
  const chars = Array.from(titleKey(text));
  const out = new Set<string>();
  for (let at = 0; at + GRAM <= chars.length; at++) out.add(chars.slice(at, at + GRAM).join(""));
  return out;
};

export interface ChapterOverlap {
  /** The page's paragraphs measured. */
  paragraphs: number;
  /** Those whose nearest section paragraph has a bigram Dice of at least {@link OVERLAP_TRACE_DICE}. */
  traced: number;
  /** traced / paragraphs (0 when the page has no measurable paragraph). */
  traceRate: number;
  /** The share of the page's 8-character runs (letters and digits) that also occur in some section (0 to 1). */
  gramRate: number;
}

/**
 * How much a chapter page says again what its own sections say: for each page paragraph the nearest paragraph of any section by
 * character-bigram Dice, and the share of the page's 8-grams found in the sections. A measure for the log and for tests, never a gate:
 * a page that retells a section in new words reads low on bigrams (see the decision record), so it must not decide whether to call.
 */
export function chapterOverlap(page: string, sections: readonly string[]): ChapterOverlap {
  const pageParts = paragraphsOf(page);
  const sectionParts = sections.flatMap(paragraphsOf);
  let traced = 0;
  for (const part of pageParts) {
    let best = 0;
    for (const other of sectionParts) best = Math.max(best, bigramDice(part, other));
    if (best >= OVERLAP_TRACE_DICE) traced++;
  }
  const pageGrams = gramsOf(page);
  const sectionGrams = new Set<string>();
  for (const section of sections) for (const gram of gramsOf(section)) sectionGrams.add(gram);
  let shared = 0;
  for (const gram of pageGrams) if (sectionGrams.has(gram)) shared++;
  return {
    paragraphs: pageParts.length,
    traced,
    traceRate: pageParts.length ? traced / pageParts.length : 0,
    gramRate: pageGrams.size ? shared / pageGrams.size : 0
  };
}
