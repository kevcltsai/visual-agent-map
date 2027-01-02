/**
 * What an AI wrote never runs in a note: an inline Dataview query or script (`= …`, `$= …`, also in a `<code>` tag), a
 * `dataviewjs` block and a Templater tag (`<% … %>`) are written as text. The only reading of these three in VAM: every place
 * that writes an AI's words uses it, by way of {@link inertCode} or the change list of `ai/markdown-neutralize.ts`. What the
 * user already had there stays as it is, as often as it stood there. An ordinary `dataview` list runs no script and is not
 * looked at here. No obsidian import.
 */

/** One change: `text` replaces [start, end); what it makes text of spans [from, to). */
export interface TextChange {
  start: number;
  end: number;
  text: string;
  from: number;
  to: number;
}

/** A piece that would run. A zero-width space anywhere from `low` to `high` breaks it; `sure`: Markdown reads it as the start of code. */
interface Piece extends TextChange {
  low: number;
  high: number;
  sure: boolean;
}

const SPACE = "\u200b";
/** A backtick run, or a `<code>` tag, followed (after any spaces, line breaks or `>` marks) by `=` or `$=`. */
const QUERY = /(?:(?<!`)(`+)|<code\b[^<>]*>)[\s>]*(?=\$?=)/gi;
/** The opening line of a `dataviewjs` block, also inside a quote, callout or list item. The space between two marks is read in one place only. */
const SCRIPT_BLOCK =
  /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*)(`{3,}|~{3,})([^\S\n]*\{?[^\S\n]*)dataviewjs(?![\w-])/gim;
const TEMPLATE = /<%/g;
/** Nothing of the three is possible without one of these. */
const MAY_RUN = /(?:`|(?<![`>])>)[\s>]*\$?=|dataviewjs|<%/i;

const lineEndAt = (text: string, at: number): number => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};

function slashesBefore(text: string, at: number): number {
  let count = 0;
  while (text[at - 1 - count] === "\\") count++;
  return count;
}

/** The first place a pattern or text is found from `at` on; a search that found nothing once is not made again further down. */
function finder(text: string, pattern: RegExp): (at: number) => { at: number; end: number } | undefined {
  let none = false;
  let last: { from: number; at: number; end: number } | undefined;
  return at => {
    if (none) return undefined;
    if (last && at >= last.from && at <= last.at) return last;
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    none = !found;
    last = found ? { from: at, at: found.index, end: found.index + found[0].length } : undefined;
    return last;
  };
}

/**
 * The backtick runs of `text` that open code as Markdown reads it: the run behind `x` in "`x` = 5" closes some. Only to tell
 * whether an edit has to be refused; what is made text does not depend on it, so a reading that differs here lets nothing run.
 */
function openRuns(text: string): Set<number> {
  const open = new Set<number>();
  let fence = "";
  let runs: { at: number; size: number; escaped: boolean }[] = [];
  const settle = (): void => {
    // For every length the places of its runs, and how many of them are passed.
    const places = new Map<number, { at: number[]; passed: number }>();
    runs.forEach((run, index) => {
      const same = places.get(run.size);
      if (same) same.at.push(index);
      else places.set(run.size, { at: [index], passed: 0 });
    });
    for (let index = 0; index < runs.length; index++) {
      const run = runs[index];
      // An escaped run is one sign shorter where it opens, as long as it is where it closes.
      const size = run.escaped ? run.size - 1 : run.size;
      if (!size) continue;
      const same = places.get(size);
      while (same && same.at[same.passed] <= index) same.passed++;
      open.add(run.at + (run.escaped ? 1 : 0));
      index = same?.at[same.passed] ?? index;
    }
    runs = [];
  };
  let at = 0;
  for (const line of text.split("\n")) {
    const mark = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(`{3,}|~{3,})([^`]*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = "";
    } else if (mark) {
      settle();
      fence = mark[1];
    } else if (!line.replace(/>/g, "").trim()) settle();
    else
      for (const run of line.matchAll(/(?<!`)`+/g))
        runs.push({ at: at + run.index, size: run[0].length, escaped: slashesBefore(line, run.index) % 2 > 0 });
    at += line.length + 1;
  }
  settle();
  return open;
}

/** Everything in `text` that would run, each with the change that makes it text. */
function running(text: string): Piece[] {
  if (!MAY_RUN.test(text)) return [];
  const found: Piece[] = [];
  let opening: Set<number> | undefined;
  const gap = finder(text, /\n[ \t>]*\n/g);
  const codeTag = finder(text, /<\/code>/gi);
  const templateEnd = finder(text, /%>/g);
  // One for each walk through the text: a finder only goes down.
  const queryLine = finder(text, /\n/g);
  const templateLine = finder(text, /\n/g);
  const fences = new Map<string, ReturnType<typeof finder>>();
  /** Code that opens with `run` closes behind the next run of that length in its paragraph, else with its line. */
  const spanEnd = (at: number, run: string): number => {
    const limit = gap(at)?.at ?? text.length;
    for (let from = text.indexOf(run, at); from >= 0 && from < limit;) {
      let to = from;
      while (text[to] === "`") to++;
      if (to - from === run.length) return to;
      from = text.indexOf(run, to);
    }
    return Math.min(limit, queryLine(at)?.at ?? text.length);
  };
  /** A block ends behind its closing line, else with the text. */
  const blockEnd = (at: number, fence: string): number => {
    const sign = fence[0];
    const close =
      fences.get(fence) ??
      finder(text, new RegExp(`^[ \\t>]*(?:[-*+][ \\t]+)?${sign}{${fence.length},}[ \\t]*$`, "gm"));
    fences.set(fence, close);
    return close(at)?.end ?? text.length;
  };
  for (const match of text.matchAll(QUERY)) {
    let from = match.index;
    let run = match[1] ?? "";
    // `\`` is only a sign: the first of the run opens nothing.
    if (run && slashesBefore(text, from) % 2) {
      run = run.slice(1);
      from++;
      if (!run) continue;
    }
    const at = match.index + match[0].length;
    const to = run ? spanEnd(at, run) : (codeTag(at)?.end ?? queryLine(at)?.at ?? text.length);
    const low = match.index + match[0].trimEnd().replace(/(?<![\s>])[\s>]+$/, match[1] ? "" : ">").length;
    const sure = !run || (opening ??= openRuns(text)).has(from);
    found.push({ start: at, end: at, text: SPACE, from, to, low, high: text.indexOf("=", at), sure });
  }
  for (const match of text.matchAll(SCRIPT_BLOCK)) {
    const end = match.index + match[0].length;
    const to = blockEnd(Math.min(lineEndAt(text, end) + 1, text.length), match[2]);
    const from = match.index + match[1].length;
    const low = from + match[2].length;
    found.push({ start: end - "dataviewjs".length, end, text: "text", from, to, low, high: end, sure: true });
  }
  for (const match of text.matchAll(TEMPLATE)) {
    const from = match.index;
    const to = templateEnd(from)?.end ?? templateLine(from)?.at ?? text.length;
    found.push({ start: from + 1, end: from + 1, text: SPACE, from, to, low: from + 1, high: from + 1, sure: true });
  }
  return found.sort((left, right) => left.start - right.start);
}

const BLOCK = 64;

/**
 * Short names for pieces, the same for two pieces exactly when they are the same words. A mark that nothing closes runs to the
 * end of its line or text, so thousands of pieces can share one long end: it is read once, in blocks counted from the end.
 */
function pieceNames(): (text: string) => (item: Piece) => string {
  const numbers = new Map<string, number>();
  return text => {
    // For every place where pieces end, the number of their last block, of their last two, and so on.
    const ends = new Map<number, number[]>();
    return ({ from, to }) => {
      const blocks = ends.get(to) ?? [0];
      ends.set(to, blocks);
      const whole = Math.floor((to - from) / BLOCK);
      for (let count = blocks.length; count <= whole; count++) {
        const start = to - count * BLOCK;
        const block = `${blocks[count - 1]}:${text.slice(start, start + BLOCK)}`;
        const number = numbers.get(block) ?? numbers.size + 1;
        numbers.set(block, number);
        blocks.push(number);
      }
      return `${blocks[whole]}:${text.slice(from, to - whole * BLOCK)}`;
    };
  };
}

/** How often each running piece stands in a text, by its name. */
function piecesIn(all: readonly Piece[], nameOf: (item: Piece) => string): Map<string, number> {
  const count = new Map<string, number>();
  for (const item of all) {
    const piece = nameOf(item);
    count.set(piece, (count.get(piece) ?? 0) + 1);
  }
  return count;
}

/**
 * The changes that keep what an AI wrote in `text` from running. `old` is the text before it wrote: a piece that stood there
 * word for word stays, as often as it stood there.
 *
 * With `range` (an edit of a file: what it wrote lies in [from, to)) nothing outside it is changed: a piece that the edit and
 * the user's text make together is broken where they meet. What cannot be broken there (the edit writes inside code of the
 * user's that runs, or wakes some) comes back with a change outside the range: such an edit is not to be made.
 */
export function codeChanges(text: string, old = "", range?: { from: number; to: number }): TextChange[] {
  const found = running(text);
  if (!found.length) return [];
  const before = running(old);
  const names = pieceNames();
  const nameOf = names(text);
  const nameInOld = names(old);
  const had = piecesIn(before, nameInOld);
  const kept = (item: Piece): boolean => {
    const piece = nameOf(item);
    const left = had.get(piece) ?? 0;
    if (left) had.set(piece, left - 1);
    return left > 0;
  };
  if (!range) return found.filter(item => !kept(item));
  const ran = piecesIn(
    before.filter(item => item.sure),
    nameInOld
  );
  const out: TextChange[] = [];
  const touches = (item: Piece): boolean => item.from <= range.to && item.to >= range.from;
  // The user's own pieces away from the edit are counted first: a copy the edit adds is one more, wherever it stands.
  for (const item of found) if (!touches(item) && !kept(item) && item.sure && !ran.has(nameOf(item))) out.push(item);
  for (const item of found) {
    if (!touches(item) || kept(item)) continue;
    if (item.start >= range.from && item.end <= range.to) {
      out.push(item);
      continue;
    }
    const at = Math.max(range.from, item.low);
    if (at <= Math.min(range.to, item.high)) out.push({ ...item, start: at, end: at, text: SPACE });
    else if (item.sure) out.push(item);
  }
  return out;
}

/** `text` with these changes made. */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  // Put together once, from the end: a copy of the whole text for each change takes seconds when there are thousands.
  let done: string[] = [];
  let at = text.length;
  for (const change of [...changes].sort((a, b) => b.start - a.start)) {
    // A change that reaches into the one behind it takes away what that one put there.
    const behind = change.end > at ? done.reverse().join("") : "";
    if (change.end > at) done = [behind.slice(change.end - at)];
    else done.push(text.slice(change.end, at));
    done.push(change.text);
    at = change.start;
  }
  done.push(text.slice(0, at));
  return done.reverse().join("");
}

/**
 * `after` (the text `before` with an AI's words in it) with nothing in those words that runs, and all of `before` around them as it
 * was. Undefined: they reach into code of the user's that runs, so this change is not to be made.
 */
export function inertChange(before: string, after: string): string | undefined {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  let rest = 0;
  const room = Math.min(before.length, after.length) - from;
  while (rest < room && before[before.length - 1 - rest] === after[after.length - 1 - rest]) rest++;
  const to = after.length - rest;
  const changes = codeChanges(after, before, { from, to });
  return changes.some(change => change.start < from || change.end > to) ? undefined : applyChanges(after, changes);
}

/** What an AI wrote, with nothing in it that runs (see {@link codeChanges}). Idempotent. */
export const inertCode = (text: string, old?: string): string => applyChanges(text, codeChanges(text, old));

/**
 * Fields of a book's record that hold words of the user's, or words looked up in a note: they stay word for word. A proofread keeps
 * its own earlier state under `before` too (it has `open`), and that is the AI's.
 */
const keepsWords = (key: string, value: unknown): boolean =>
  key === "quote" ||
  key === "prompt" ||
  key === "chapters" ||
  (key === "before" && !(value && typeof value === "object" && "open" in value));

/** A book's record with what the AI said in it made text ({@link inertCode}). The record itself when nothing changes. */
export function inertRecord<T>(record: T): T {
  if (typeof record === "string") return inertCode(record) as T;
  if (!record || typeof record !== "object") return record;
  const held = record as Record<string, unknown>;
  const next = Object.entries(held).map(
    ([key, value]) => [key, keepsWords(key, value) ? value : inertRecord(value)] as const
  );
  if (next.every(([key, value]) => value === held[key])) return record;
  return (Array.isArray(record) ? next.map(([, value]) => value) : Object.fromEntries(next)) as T;
}
