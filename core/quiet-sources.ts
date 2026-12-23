/**
 * What a reader sees of a note's sources (Kevin, 2026-12-24: an article-like note needs no page sentence under every source). The
 * proofread goes on comparing every sentence with its page; this only decides what of it is left in the note, as the last step:
 *
 * - one line per source; under it at most one page sentence, and only one that holds what the text takes from that source and a reader
 *   may want to look up: a number, a year or words quoted as they are;
 * - in a paragraph, a source cited again and again without another one between is numbered once, after the last of its sentences.
 *
 * It reads nothing but the note, so a note written before it can be put right the same way. A line the user changed is theirs and stays.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { translateNote, type ContentLanguage } from "../i18n";
import { DEFINITION } from "./steps/research-proof/citations";
import { bare, isSourceLine, sentencesOf, TABLE } from "./source-check";
import { holds, pageAmountsOf } from "./source-number-check";
import { chosenSourceQuotes } from "./source-quotes";
import { measuresOf } from "./unfound-numbers";

const CITE = /\[\^([^\]\s]+)\]/g;
const CITES = /(?:[ \t]*\[\^[^\]\s]+\])+/g;
const YEAR = /(?<![\d.,])(?:1[0-9]|20)\d{2}(?![\d,]|\.\d)/g;
const QUOTED = /[「『“"]([^「」『』“”"\n]{8,})[」』”"]/g;
/** Letters and digits only: a quotation is the page's whatever its spaces and punctuation. */
const letters = (text: string): string =>
  text
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\d]/gu, "");
const labelsIn = (text: string): string[] => [...text.matchAll(CITE)].map(match => match[1]);

/** Per footnote label, what the text says on its authority: the sentences of a line that cite it, or cite nothing beside one that does. */
function saidOn(lines: readonly string[], code: readonly boolean[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (label: string, text: string): void => {
    out.set(label, [...(out.get(label) ?? []), bare(text.replace(CITE, ""))]);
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
    const pieces = TABLE.test(line) ? [line] : sentencesOf(line);
    for (const label of new Set(labelsIn(line)))
      for (const piece of pieces) {
        const cited = labelsIn(piece);
        if (!cited.length || cited.includes(label)) add(label, piece);
      }
  });
  return out;
}

/** How much of what a reader may look up `passage` holds: words quoted as they are first, then numbers, then years; 0: nothing. */
function worth(passage: string, said: readonly string[]): number {
  const words = letters(passage);
  const amounts = pageAmountsOf(passage);
  const years = new Set(passage.match(YEAR));
  const quoted = said.some(text =>
    [...text.matchAll(QUOTED)].some(([, quote]) => letters(quote).length >= 8 && words.includes(letters(quote)))
  );
  const numbers = new Set(
    said
      .flatMap(measuresOf)
      .filter(number => holds(amounts, number))
      .map(item => item.amount)
  );
  const dates = new Set(said.flatMap(text => text.match(YEAR) ?? []).filter(year => years.has(year)));
  return (quoted ? 10_000 : 0) + numbers.size * 100 + dates.size;
}

const TERMINAL = /[。！？!?；;]|\.(?=\s|$)/;
const EDGE = /^[\s。！？!?；;.」』”"）)]+|[\s。！？!?；;.」』”"）)]+$/g;

/** `line` with the number of a source once where its sentences follow each other. `marks`: what the program says of one sentence. */
function numberedOnce(line: string, marks: readonly string[]): string {
  const runs = [...line.matchAll(CITES)].map(match => ({
    from: match.index,
    to: match.index + match[0].length,
    labels: [...new Set(labelsIn(match[0]))].sort().join(" ")
  }));
  let out = line;
  for (let at = runs.length - 2; at >= 0; at--) {
    const [here, next] = [runs[at], runs[at + 1]];
    const between = line.slice(here.to, next.from);
    // A sentence without a number between them may be the writer's own: then each keeps its number.
    if (here.labels !== next.labels || marks.some(mark => between.includes(mark))) continue;
    if (TERMINAL.test(between.replace(EDGE, ""))) continue;
    out = out.slice(0, here.from) + out.slice(here.to);
  }
  return out;
}

/** The note with its sources as a reader needs them. Doing it again changes nothing. */
export function quietSources(text: string, language: ContentLanguage): string {
  const marks = (
    [
      "note.sentence_source_unread",
      "note.sentence_source_too_long",
      "note.sentence_unsourced",
      "note.sentence_compare",
      "note.year_not_given"
    ] as const
  ).map(key => translateNote(language, key));
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const said = saidOn(lines, code);
  const once = lines.map((line, at) =>
    code[at] || DEFINITION.test(line) || TABLE.test(line) || /`/.test(line) ? line : numberedOnce(line, marks)
  );
  return chosenSourceQuotes(once.join("\n"), language, (labels, passages) => {
    const texts = labels.flatMap(label => said.get(label) ?? []);
    const best = passages.map(passage => worth(passage, texts));
    const top = Math.max(0, ...best);
    return top ? best.indexOf(top) : -1;
  });
}
