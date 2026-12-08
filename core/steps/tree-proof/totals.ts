/** The total row of a table: the exact sum of the rows above it. Pure, no AI. */
import type { NoteText } from "../research-proof/step";

export const cellsOf = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|");
const ROW = /^\|[^\n]*\|$/;
const RULE = /^[\s|:-]+$/;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const isRow = (line: string | undefined): boolean => ROW.test(line?.trim() ?? "");
const isTotal = (cells: readonly string[]): boolean =>
  /合計|合计|總計|总计|\btotal\b/i.test(cells.find(cell => cell.trim()) ?? "");

/** A column that does not add up: a share, a rate, an average or a price of one, by its header or because its total is 100. */
const NO_SUM =
  /[%％率]|[占佔]比|比例|平均|均價|均价|[單单][價价]|\b(?:share|ratio|rate|percent(?:age)?|average|avg|mean|unit price|price per)\b/i;
function addsUp(lines: readonly string[], at: number, column: number, total: string): boolean {
  let line = at;
  while (isRow(lines[line - 1])) line--;
  return !NO_SUM.test(cellsOf(lines[line])[column] ?? "%") && !ends(total)?.includes(100);
}

/** The two ends of a cell that is only a number or a range ("約33,000" is both ends). */
function ends(cell: string): [number, number] | undefined {
  const match = /^(?:約|约|~)?(\d[\d,]*(?:\.\d+)?)(?:[–—~-](\d[\d,]*(?:\.\d+)?))?$/.exec(cell.replace(/[\s*]/g, ""));
  if (!match) return undefined;
  const [low, high] = [match[1], match[2] ?? match[1]].map(text => Number(text.replace(/,/g, "")));
  return [low, high];
}

/** The rows between the header and the row at `at`, or none when that is no last row of a table with two rows or more above it. */
function rowsAbove(lines: readonly string[], at: number): string[][] {
  const rows: string[][] = [];
  let line = at - 1;
  while (isRow(lines[line]) && !RULE.test(lines[line])) rows.push(cellsOf(lines[line--]));
  const width = cellsOf(lines[at]).length;
  const whole = RULE.test(lines[line] ?? "") && isRow(lines[line]) && !isRow(lines[at + 1]);
  return whole && rows.length > 1 && rows.every(cells => cells.length === width) ? rows : [];
}

/** The sum of one column by its ends, when every cell of it is a number. */
function sumOf(rows: readonly string[][], column: number): [number, number] | undefined {
  const parts = rows.map(cells => ends(cells[column]));
  if (!parts.length || parts.some(part => !part)) return undefined;
  const sum = (end: 0 | 1): number => Number(parts.reduce((all, part) => all + part![end], 0).toPrecision(12));
  return [sum(0), sum(1)];
}
const same = (a: [number, number] | undefined, b: [number, number] | undefined): boolean =>
  !!a && !!b && a[0] === b[0] && a[1] === b[1];

/** The numbers an edit puts in a total row, when every cell it changes is the sum of the rows above as they are now; otherwise none. */
export function totalNumbers(before: string, edit: { old: string; new: string }, after: string): number[] {
  if (![edit.old, edit.new].every(isRow) || /^[^\S\n]*\S/.test(after)) return [];
  const [was, is] = [edit.old, edit.new].map(cellsOf);
  if (was.length !== is.length || !isTotal(is)) return [];
  const above = before.split("\n").slice(0, -1);
  const lines = [...above, edit.new, ...after.split("\n").slice(1)];
  const rows = rowsAbove(lines, above.length);
  const changed = is.map((cell, at) => at).filter(at => is[at].trim() !== was[at].trim());
  if (!changed.every(at => addsUp(lines, above.length, at, was[at]) && same(ends(is[at]), sumOf(rows, at)))) return [];
  return changed.flatMap(at => ends(is[at])!);
}

/** `value` written like `like` ("253,060", "30.9"). */
const writtenLike = (value: number, like: string): string => {
  const text = value.toFixed(like.split(".")[1]?.length ?? 0);
  return like.includes(",") || !/^\d{4,}/.test(like) ? text.replace(/\B(?=(?:\d{3})+(?!\d))(?<!\.\d*)/g, ",") : text;
};

/**
 * The total rows that were the sum of their rows before the edits and were left alone, worked out again from the rows as they are now.
 * A row is changed only as a whole: when each of its numbers whose column changed was and is such a sum. A row with a link or footnote stays, and so does a column that does not add up.
 */
export function syncTotals(
  before: NoteText,
  now: NoteText
): { note: NoteText; lines: Array<{ before: string; after: string }> } {
  const was = before.detail.split("\n");
  const is = now.detail.split("\n");
  const lines: Array<{ before: string; after: string }> = [];
  if (was.length !== is.length) return { note: now, lines };
  is.forEach((line, at) => {
    if (line !== was[at] || !isRow(line) || line.includes("[") || !isTotal(cellsOf(line))) return;
    const [oldRows, rows] = [rowsAbove(was, at), rowsAbove(is, at)];
    if (!oldRows.length || oldRows.length !== rows.length) return;
    const moved = cellsOf(line)
      .map((_, column) => column)
      .filter(
        column =>
          ends(cellsOf(line)[column]) &&
          addsUp(is, at, column, cellsOf(line)[column]) &&
          oldRows.some((cells, row) => cells[column] !== rows[row][column])
      );
    const next = cellsOf(line);
    for (const column of moved) {
      const sum = sumOf(rows, column);
      const numbers: string[] = next[column].match(NUMBER) ?? [];
      if (!sum || !same(ends(next[column]), sumOf(oldRows, column)) || (numbers.length < 2 && sum[0] !== sum[1]))
        return;
      let end = 0;
      next[column] = next[column].replace(NUMBER, number => writtenLike(sum[end++], number));
      // It must read as the sum again: a sum with more decimals than the cell shows is not certain.
      if (!same(ends(next[column]), sum)) return;
    }
    const after = line.replace(/\|.*\|/, () => `|${next.join("|")}|`);
    if (after === line) return;
    is[at] = after;
    lines.push({ before: line.trim(), after: after.trim() });
  });
  return { note: { ...now, detail: is.join("\n") }, lines };
}
