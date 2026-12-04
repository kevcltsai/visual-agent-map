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
