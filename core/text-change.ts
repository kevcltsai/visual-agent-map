import { amountsIn } from "./evidence-tokens";
import { wordsUnits, type WordsUnit } from "./user-words";

/** The two parts of a card a proofread holds against the pages. */
export interface CardText {
  summary: string;
  detail: string;
}
/**
 * What somebody did to a checked text, told by the program:
 *  wording   nothing that is stated changed: spaces, marks, order, a sentence taken out, or other words in one that states no number
 *  sentence  other words in a sentence that keeps its numbers, or that changes a name: whether it still says the same, no program can tell
 *  content   a number or a web address changed, a sentence was added or is another one, or a "not" came or went
 */
export type TextChange = "wording" | "sentence" | "content";

const NOT = /不|沒|没|無|无|未|非|\b(?:no|not|never|none|without|cannot)\b|n't/gi;
/** Names a program can see: words in Latin letters with a capital, and what stands in title marks. */
const NAME = /\b[A-Z][\w-]*|[「『《“][^」』》”]+[」』》”]/g;
const ADDRESS = /https?:\/\/[^\s<>）)\]]+/g;
/** A longer change makes it another sentence. */
const CHANGED_SHARE = 0.4;

/** Words that only hold one of these signs. */
const NO_NOT = /不過|不过|不僅|不仅|不但|不只|非常|無論|无论|未來|未来|沒錯|没错/g;

const listed = (text: string, pattern: RegExp): string => (text.match(pattern) ?? []).sort().join("\n");
const nots = (unit: WordsUnit): string => listed(unit.raw.replace(NO_NOT, ""), NOT);
const amounts = (unit: WordsUnit): string => amountsIn(unit.raw).sort().join(" ");

/** How many letters have to change to make `b` of `a`; `most` + 1 when it is more than that. */
function lettersChanged(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    if (Math.min(...next) > most) return most + 1;
    row = next;
  }
  return row[b.length];
}

/** What is in `a` and not in `b`, one for one. */
function without(a: readonly WordsUnit[], b: readonly WordsUnit[]): WordsUnit[] {
  const left = new Map<string, number>();
  for (const { code } of b) left.set(code, (left.get(code) ?? 0) + 1);
  return a.filter(({ code }) => {
    const count = left.get(code) ?? 0;
    left.set(code, count - 1);
    return count <= 0;
  });
}

function sentenceChange(was: WordsUnit, now: WordsUnit): TextChange {
  if (was.kind !== now.kind || was.kind === "block") return "content";
  if (amounts(was) !== amounts(now) || nots(was) !== nots(now)) return "content";
  return amounts(now) || listed(was.raw, NAME) !== listed(now.raw, NAME) ? "sentence" : "wording";
}

/** What was done to `was`; both texts as the card reads them. */
export function textChange(was: CardText, now: CardText): TextChange {
  const [before, after] = [was, now].map(text => [...wordsUnits(text.summary), ...wordsUnits(text.detail)]);
  const known = new Set(`${was.summary}\n${was.detail}`.match(ADDRESS) ?? []);
  if ((`${now.summary}\n${now.detail}`.match(ADDRESS) ?? []).some(address => !known.has(address))) return "content";
  const gone = without(before, after);
  let change: TextChange = "wording";
  for (const unit of without(after, before)) {
    let nearest: { at: number; letters: number } | undefined;
    gone.forEach((old, at) => {
      const most = Math.floor(Math.max(old.words.length, unit.words.length) * CHANGED_SHARE);
      const letters = lettersChanged(old.words, unit.words, Math.min(most, (nearest?.letters ?? Infinity) - 1));
      if (letters <= most && letters < (nearest?.letters ?? Infinity)) nearest = { at, letters };
    });
    if (!nearest) return "content";
    const one = sentenceChange(gone[nearest.at], unit);
    gone.splice(nearest.at, 1);
    if (one === "content") return one;
    if (one === "sentence") change = one;
  }
  return change;
}
