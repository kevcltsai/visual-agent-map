/**
 * Where each sentence the proofread left open has its source in the note: a link of its own, one its series, table or lead-in shares, or
 * none. "Has a source, not confirmed" and "has no source" are different things to a reader and need another next step, so the two are told
 * apart by what stands in the note, not by how the check went.
 */
import { citedBy, footnoteUrls, linkSafeSentences, sourceNumbers } from "./number-coverage";
import { asRead, squeezed } from "./steps/research-proof/outcome";
import { LEAD } from "./figure-records";
import { CITE } from "./sentence-proof";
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
/** "資料來源：…", "*Source: …*", "註：數字引自 …", or a line of links only. */
const SOURCE_LINE =
  /^[\s>*_(（-]*(?:(?:註|注|note)\s*[：:]\s*)?(?:(?:資料|资料|數據|数据|數字|数字|圖表|图表)?(?:來源|来源|出處|出处|引自|取自)|sources?\b|(?:figures |data )?from\b|同上|(?:\[[^\]\n]*\](?:\([^)\n]*\))?[\s、,，;；。.*_)）]*)+$)/i;
const ABOVE = /同上|\bibid\b|\bsame source\b|\bas above\b/i;

/** The link of the last table line's source line: the first text under the table, when it says that it is one. */
function under(lines: readonly string[], at: number, cites: (text: string) => string[]): string | undefined {
  let next = at;
  while (next < lines.length && TABLE.test(lines[next])) next++;
  while (next < lines.length && !lines[next].trim()) next++;
  const line = lines[next] ?? "";
  return SOURCE_LINE.test(line) ? cites(line)[0] : undefined;
}

function placeOf(
  text: string,
  lines: readonly string[],
  cites: (text: string) => string[]
): { at: number; url?: string; lead?: string } | undefined {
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
    return { at: row, ...(url ? { url } : {}) };
  }
  const line = lines[at];
  if (TABLE.test(line)) {
    const url = cites(line)[0] ?? under(lines, at, cites);
    return { at, ...(url ? { url } : {}) };
  }
  const pieces = linkSafeSentences(line);
  let first = pieces.findIndex(
    piece => squeezed(piece).includes(wanted) || (squeezed(piece) && wanted.startsWith(squeezed(piece)))
  );
  if (first < 0) first = 0;
  // Its own link, or the next one of its series, which is cited at its end; what follows a full stop is another sentence's.
  let after: string | undefined;
  for (let next = first; next < pieces.length && !after; next++) {
    const ended = next > first && /[。.!！?？]\s*$/.test(pieces[next - 1]) && !/\b[A-Z]\.\s*$/.test(pieces[next - 1]);
    if (ended && /[\p{L}\d]/u.test(pieces[next].replace(CITE, ""))) break;
    after = cites(pieces[next])[0];
  }
  const above = ABOVE.test(line) ? lines.slice(0, at).reverse().flatMap(cites)[0] : undefined;
  const url = after ?? above;
  const lead = LEAD.exec(line)?.[1];
  return {
    at,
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
  // Where else its numbers may stand: the lines with a link, and the tables.
  const cited = body.map(line => (cites(line).length || TABLE.test(line) ? line : ""));
  const every = pageAmountsOf(cited.join("\n"));
  return open.map(text => {
    const { at, ...place } = placeOf(text, body, cites) ?? { at: -1, url: undefined };
    if (place.url) return { text, ...place, read: !!pageOf(place.url) };
    const numbers = sourceNumbers(text);
    const amounts =
      at >= 0 && cited[at] ? pageAmountsOf(cited.filter((_line, other) => other !== at).join("\n")) : every;
    const said = numbers.length > 0 && numbers.every(number => holds(amounts, number));
    return { text, ...place, ...(said ? { repeats: true as const } : {}) };
  });
}
