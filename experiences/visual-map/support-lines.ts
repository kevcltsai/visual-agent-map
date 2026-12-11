// Support lines a research batch earns (program only, no AI call): card A reported a figure, card B needed it, and B's saved note really holds the value.
import type { TopicRelation } from "../../map-model";

/** One figure of a plan that card `from` owns and card `to` needs, with the value `from` reported. */
export interface FigureUse {
  from: string;
  to: string;
  name: string;
  value: string;
}

const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
/** Whether the text holds the value itself, not as a part of a longer number (42 is not in 142, 1.42 or 420). */
const holds = (text: string, value: string): boolean => {
  if (!value) return false;
  const startsWithDigit = /^\d/.test(value);
  const endsWithDigit = /\d$/.test(value);
  // Inspect neighbours in the original text: split(value) removes adjacent
  // occurrences, making 4242 (or a backup timestamp 104242) look like 42.
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    if (startsWithDigit && /\d[.,]?$/.test(text.slice(Math.max(0, at - 2), at))) continue;
    if (endsWithDigit && /^[.,]?\d/.test(text.slice(at + value.length, at + value.length + 2))) continue;
    return true;
  }
  return false;
};

/**
 * The `supports` lines (A -> B) a finished batch adds. A line is added when B needs a figure A owns, both were written, B's saved
 * note contains the value, they are not above or below each other, and the pair has no line yet (any kind, either direction).
 * One line per pair, the first figure that qualifies names it.
 */
export function supportLinesFor(input: {
  uses: readonly FigureUse[];
  /** The saved text of a card, or undefined when it is gone or was not written. */
  savedText: (id: string) => string | undefined;
  parentOf: (id: string) => string | null;
  relations: readonly TopicRelation[];
  describe: (figureName: string) => string;
}): TopicRelation[] {
  const above = (id: string, other: string): boolean => {
    for (let at = input.parentOf(id), guard = 0; at !== null && guard < 1000; at = input.parentOf(at), guard++)
      if (at === other) return true;
    return false;
  };
  const out: TopicRelation[] = [];
  const linked = (a: string, b: string): boolean =>
    [...input.relations, ...out].some(r => (r.from === a && r.to === b) || (r.from === b && r.to === a));
  for (const use of input.uses) {
    const value = flat(use.value);
    if (!value || use.from === use.to || linked(use.from, use.to) || above(use.from, use.to) || above(use.to, use.from))
      continue;
    const text = input.savedText(use.to);
    if (text === undefined || !holds(flat(text), value)) continue;
    out.push({ kind: "supports", from: use.from, to: use.to, description: input.describe(use.name) });
  }
  return out;
}
