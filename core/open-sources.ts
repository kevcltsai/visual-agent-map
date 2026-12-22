/**
 * Where each sentence the proofread left open has its source in the note: a link of its own, one its series, table or lead-in shares, or
 * none. "Has a source, not confirmed" and "has no source" are different things to a reader and need another next step, so the two are told
 * apart by what stands in the note, not by how the check went.
 */
import { citedBy, footnoteUrls, linkSafeSentences, sourceNumbers } from "./number-coverage";
import { asRead, squeezed } from "./steps/research-proof/outcome";
import { pageAmountsOf, holds } from "./source-number-check";

export interface OpenSentence {
  text: string;
  /** The web page its place in the note links to; absent: no link stands there. */
  url?: string;
  /** Whether the program read that page (with `url` only). */
  read?: boolean;
  /** The words its series starts with ("2025/26 USDA 預測（千袋）："), when it is not the first of it: without them it can't be compared. */
  lead?: string;
  /** No link of its own, but a line of the detail that has one, or a table, says all its numbers: it is judged there. */
  repeats?: true;
}

const TABLE = /^\s*(?:>\s*)*\|/;
const ABOVE = /同上|\bibid\b|\bsame source\b|\bas above\b/i;
const LEAD = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?([^：:。！？!?|]{2,60}[：:])(?!\/\/)/;

/** The link of the last table line's source line: the first text under the table, when it cites a page. */
function under(lines: readonly string[], at: number, cites: (text: string) => string[]): string | undefined {
  let next = at;
  while (next < lines.length && TABLE.test(lines[next])) next++;
  while (next < lines.length && !lines[next].trim()) next++;
  const line = lines[next] ?? "";
  return /^\s*#/.test(line) || TABLE.test(line) ? undefined : cites(line)[0];
}

function placeOf(
  text: string,
  lines: readonly string[],
  cites: (text: string) => string[]
): { url?: string; lead?: string } | undefined {
  const wanted = squeezed(text);
  const at = lines.findIndex(line =>
    TABLE.test(line)
      ? squeezed(line.replace(/\|/g, "")).includes(wanted.replace(/[|：:，,]/g, ""))
      : squeezed(line).includes(wanted)
  );
  if (at < 0) {
    // A table row is read as "head: cell"; it is found by its cells.
    const row = lines.findIndex(line => {
      const cells = TABLE.test(line) ? line.split("|").map(squeezed).filter(Boolean) : [];
      return cells.length > 1 && cells.every(cell => wanted.includes(cell));
    });
    if (row < 0) return undefined;
    const url = cites(lines[row])[0] ?? under(lines, row, cites);
    return url ? { url } : {};
  }
  const line = lines[at];
  if (TABLE.test(line)) {
    const url = cites(line)[0] ?? under(lines, at, cites);
    return url ? { url } : {};
  }
  const pieces = linkSafeSentences(line);
  let first = pieces.findIndex(
    piece => squeezed(piece).includes(wanted) || (squeezed(piece) && wanted.startsWith(squeezed(piece)))
  );
  if (first < 0) first = 0;
  // Its own link, or the next one of its line: a series is cited at its end.
  const after = pieces.slice(first).flatMap(cites)[0];
  const above = ABOVE.test(line) ? lines.slice(0, at).reverse().flatMap(cites)[0] : undefined;
  const url = after ?? above;
  const lead = LEAD.exec(line)?.[1];
  return {
    ...(url ? { url } : {}),
    ...(lead && !squeezed(text).startsWith(squeezed(lead)) ? { lead: asRead(lead) } : {})
  };
}

/** The open sentences with their sources, in the same order. `pageOf`: the page the program read for an address; undefined: not read. */
export function openSources(
  open: readonly string[],
  note: { summary: string; detail: string },
  pageOf: (url: string) => string | undefined
): OpenSentence[] {
  const lines = note.detail.split("\n");
  const byLabel = footnoteUrls(lines);
  // The definitions and the source list are no place a sentence stands in.
  const cites = (text: string): string[] => citedBy(text, byLabel);
  const body = lines.map(line => (/^\s*\[\^[^\]]+\]:/.test(line) ? "" : line));
  const amounts = pageAmountsOf(body.filter(line => cites(line).length || TABLE.test(line)).join("\n"));
  return open.map(text => {
    const place = placeOf(text, body, cites);
    if (place?.url) return { text, ...place, read: !!pageOf(place.url) };
    const numbers = sourceNumbers(text);
    const said = numbers.length > 0 && numbers.every(number => holds(amounts, number));
    return { text, ...place, ...(said ? { repeats: true as const } : {}) };
  });
}
