/**
 * 核對這幾句: which sentences of a note the user has selected. The selection comes as the words on the screen or as the note stores them;
 * both are taken down to letters and digits, so a link, bold words or a line break in between do not matter. Half a sentence is the whole one.
 */
import { withoutMarks } from "./note-check";
import { asRead } from "./steps/research-proof/outcome";

/** What is selected, with the text around it: the same few words may stand in two sentences. */
export interface CheckPick {
  before: string;
  text: string;
  after: string;
}
/** A slip of the mouse into the next sentence does not take that one along. */
const LEAST = 2;

/** The letters and digits of a text, without the marks of a list and without what earlier checks wrote after a sentence. */
export const lettersOf = (text: string): string =>
  asRead(
    withoutMarks(text)
      .replace(/!\[\[[^\]\n]*\]\]/g, "")
      .replace(/(?<!\[)\[\[(?<!\[\[[^\]|\n]*?\[\[)(?:[^\]|\n]*\|)?([^\]|\n]*)\]\]/g, "$1")
      .replace(/^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
  )
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();

/** A selection that begins or ends inside a link takes all of it: half a link leaves letters of its address behind. */
function wholeLinks({ before, text, after }: CheckPick): CheckPick {
  const all = before + text + after;
  let from = before.length;
  let to = from + text.length;
  for (const { 0: link, index } of all.matchAll(
    /(?:(?<!\[)!|(?<![![]))\[[^\]\n]*\]\([^)\n]*\)|(?:(?<!\[\[)!|(?<![![]))\[\[[^\]\n]*\]\]/g
  )) {
    const end = index + link.length;
    if (index < from && from < end) from = index;
    if (index < to && to < end) to = end;
  }
  return { before: all.slice(0, from), text: all.slice(from, to), after: all.slice(to) };
}
/** The keys of the sentences the selection touches, in the order given. */
export function pickedKeys(pick: CheckPick, sentences: readonly { key: string; raw: string }[]): string[] {
  const { before: start, text: middle, after: rest } = wholeLinks(pick);
  const [before, text, after] = [start, middle, rest].map(lettersOf);
  const all = before + text + after;
  const from = before.length;
  const to = from + text.length;
  if (!text) return [];
  const spans = sentences.flatMap(({ key, raw }) => {
    const words = lettersOf(raw);
    const found: { key: string; at: number; end: number }[] = [];
    if (words)
      for (let at = all.indexOf(words); at >= 0 && at < to; at = all.indexOf(words, at + 1))
        found.push({ key, at, end: at + words.length });
    return found;
  });
  // One that stands inside a longer one is a part of that.
  const own = spans.filter(
    span =>
      !spans.some(other => other.at <= span.at && other.end >= span.end && other.end - other.at > span.end - span.at)
  );
  const touched = new Set(
    own
      .filter(({ at, end }) => {
        const shared = Math.min(end, to) - Math.max(at, from);
        return shared > 0 && shared >= Math.min(LEAST, end - at, text.length);
      })
      .map(span => span.key)
  );
  return sentences.flatMap(({ key }) => (touched.delete(key) ? [key] : []));
}
