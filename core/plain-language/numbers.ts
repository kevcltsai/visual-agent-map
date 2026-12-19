import { amountsIn } from "../evidence-tokens";

/**
 * The numbers a plain text says that the original does not. A plain text may say fewer numbers but never a new one: the facts and
 * figures of a rewritten version are those of the original. Empty = the check passes.
 */
export function newNumbers(original: string, plain: string): string[] {
  const known = new Set(amountsIn(original));
  return [...new Set(amountsIn(plain))].filter(number => !known.has(number));
}
