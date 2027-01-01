/**
 * The mermaid charts of a card after 全部校對 changed numbers in its text. The proofread never reads a chart (`proofBody`), so a chart
 * would keep the old numbers. Here a number of a chart's data (`bar [...]`, `line [...]`, a pie slice) takes the new value only when
 * the match is certain; otherwise the chart stays as it is and is reported as possibly out of date. Pure, no AI.
 */
import { amountsIn, noteAmounts } from "../../evidence-tokens";
import { roundsTo } from "../../calc-check";
import { proofBody, type NoteText } from "../research-proof/step";

const FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*mermaid\b/;
/** A data line of an xychart (`bar [1, 2]`, `line [1, 2]`) or a pie slice (`"Rent" : 12`). */
const DATA = /^(\s*(?:bar|line)\b[^[\n]*\[)([^\]\n]*)(\].*)$|^(\s*"[^"\n]*"\s*:\s*)(?!\s)([^\n]*)()$/;
const NUMBER = /-?\d+(?:\.\d+)?/g;
const AXIS = /^\s*y-axis\b.*?(-?(?<!\d)\d+(?:\.\d+)?)\s*-->\s*(-?\d+(?:\.\d+)?)/;

/** Three significant digits or more, zeros at either end left out: a short or round number (2 people, 100, 120,000) may stand for anything in a chart. */
const distinct = (value: number): boolean =>
  String(Math.abs(value))
    .replace(".", "")
    .replace(/^0+/, "")
    .replace(/(?<!0)0+$/, "").length >= 3;

export interface ChartSync {
  note: NoteText;
  /** The chart lines that were changed, as they were and as they are now. */
  lines: Array<{ before: string; after: string }>;
  /** A chart holds a changed number it could not be sure of, so it was left as it is. */
  stale: boolean;
}

/**
 * Old value → new value of the numbers `edits` replaced. Only an edit that changes exactly one number, every other number standing as it
 * was at its place, pairs the two; any other number an edit drops has no known new value (null). A value with two new values, one whose
 * new value is the old value of another change (a chain), or one that still stands in the text after the edits is null too.
 */
function replaced(edits: ReadonlyArray<{ old: string; new: string }>, prose: Set<string>): Map<number, number | null> {
  const out = new Map<number, number | null>();
  const put = (value: number, next: number | null): void =>
    void out.set(value, out.has(value) && out.get(value) !== next ? null : next);
  for (const edit of edits) {
    const before = amountsIn(edit.old).map(Number);
    const after = amountsIn(edit.new).map(Number);
    const differ = before.flatMap((value, at) => (value === after[at] ? [] : [at]));
    const one =
      before.length === after.length &&
      differ.length === 1 &&
      !after.includes(before[differ[0]]) &&
      !before.includes(after[differ[0]]);
    if (one) put(before[differ[0]], after[differ[0]]);
    else for (const value of before) if (!after.includes(value)) put(value, null);
  }
  for (const [value, next] of out)
    if (prose.has(String(value)) || (next !== null && out.has(next))) {
      out.set(value, null);
      if (next !== null) out.set(next, null);
    }
  return out;
}

/** The charts of `text` with `map` applied where certain. */
function syncText(text: string, map: Map<number, number | null>, sync: ChartSync): string {
  const lines = text.split("\n");
  for (let at = 0; at < lines.length; at++) {
    const open = FENCE.exec(lines[at]);
    if (!open) continue;
    const close = new RegExp(`^[ \\t]*${open[1][0] === "`" ? "`" : "~"}{${open[1].length},}[ \\t]*$`);
    let end = at + 1;
    while (end < lines.length && !close.test(lines[end])) end++;
    if (end >= lines.length) break;
    const body = lines.slice(at + 1, end);
    const data = body.map(line => DATA.exec(line));
    const values = data.flatMap(match =>
      match ? [...(match[2] ?? match[5]).matchAll(NUMBER)].map(item => Number(item[0])) : []
    );
    const axis = body.map(line => AXIS.exec(line)).find(Boolean);
    const shapes = /^\s*(?:xychart|pie)/.test(body.find(line => line.trim()) ?? "");
    const fresh = new Map<number, number>();
    for (const [old, next] of map) {
      const count = values.filter(value => value === old).length;
      // Rounded, or in another unit (萬, 億) or sign: not certain, so the chart is named.
      // One digit (1, 20) is near too many numbers to say anything.
      const near = values.some(
        value =>
          value !== old &&
          /[1-9].*[1-9]/.test(String(value)) &&
          [old, old / 1e4, old / 1e8].some(target => roundsTo(value, target) || roundsTo(-value, target))
      );
      // Not a data chart: any number of it may be the old one.
      const elsewhere = !shapes && distinct(old) && amountsIn(body.join("\n")).map(Number).includes(old);
      if (elsewhere || near) sync.stale = true;
      if (!count) continue;
      const inAxis = !axis || next === null || (next >= Number(axis[1]) && next <= Number(axis[2]));
      if (next === null || count > 1 || !distinct(old) || !inAxis) sync.stale = true;
      else fresh.set(old, next);
    }
    // Every number is replaced from the chart as it was, so a new value that is another old one is not replaced again.
    body.forEach((line, index) => {
      const match = data[index];
      if (!match || !fresh.size) return;
      const head = match[1] ?? match[4];
      const tail = match[3] ?? match[6];
      const next = `${head}${(match[2] ?? match[5]).replace(NUMBER, item => String(fresh.get(Number(item)) ?? item))}${tail}`;
      if (next === line) return;
      sync.lines.push({ before: line.trim(), after: next.trim() });
      lines[at + 1 + index] = next;
    });
    at = end;
  }
  return lines.join("\n");
}

/** `note` (the text after the applied `edits`) with its charts following the numbers the edits replaced. */
export function syncCharts(note: NoteText, edits: ReadonlyArray<{ old: string; new: string }>): ChartSync {
  const prose = noteAmounts(`${proofBody(note.summary)}\n${proofBody(note.detail)}`);
  const map = replaced(edits, prose);
  const sync: ChartSync = { note, lines: [], stale: false };
  if (!map.size) return sync;
  sync.note = { summary: syncText(note.summary, map, sync), detail: syncText(note.detail, map, sync) };
  return sync;
}
