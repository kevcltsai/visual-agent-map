/**
 * The stored research plan: one collapsed callout per note between two comment markers. Every reader of a note body takes it out
 * first and every writer puts it back unchanged, so no rewrite loses or alters it and no reader takes it for knowledge.
 *
 * What counts as a region (a damaged block is kept as it is, never dropped):
 * - a start marker line and the next end marker line, with every line between them;
 * - a start marker with no end: the marker and the quote (`>`) lines right after it; an end marker with no start: the quote
 *   lines right before it and the marker. So with two blocks, a lost marker or both, every line stays.
 * - Marker lines inside a fenced code block or the frontmatter do not count.
 * A region also carries the one blank line before it, so removing it leaves the text as if it had never been there.
 */
export const PLAN_START = "<!-- visual-agent-map:plan:start -->";
export const PLAN_END = "<!-- visual-agent-map:plan:end -->";
const REFERENCES_START = "<!-- visual-agent-map:references:start -->";

export interface PlanRegion {
  /** The exact bytes, line endings included. */
  text: string;
  /** Both markers are present. */
  complete: boolean;
}

export type PlanBlockRead = { kind: "none" } | { kind: "one"; lines: string[] } | { kind: "ambiguous" };

interface Span {
  from: number;
  /** Where the first marker or quote line starts (after the blank line the region carries). */
  bodyFrom: number;
  to: number;
  complete: boolean;
}

interface Line {
  from: number;
  to: number;
  body: string;
}

/** A plan marker typed inside AI or user text: it must not make a block, so it is cut out of the text. */
export function withoutPlanMarkers(value: string): string {
  // Repeated until stable: a marker typed inside another marker would otherwise be left whole by one pass.
  let text = value;
  for (let next = strip(text); next !== text; next = strip(text)) text = next;
  return text;
}

const strip = (value: string): string => value.replace(/<!--\s*visual-agent-map:plan:(?:start|end)\s*-->/g, "");

function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let from = frontmatterEnd(text);
  while (from < text.length) {
    const newline = text.indexOf("\n", from);
    const to = newline < 0 ? text.length : newline + 1;
    out.push({ from, to, body: text.slice(from, newline < 0 ? text.length : newline).replace(/\r$/, "") });
    from = to;
  }
  return out;
}

function frontmatterEnd(text: string): number {
  return /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0].length ?? 0;
}

function spansOf(text: string): Span[] {
  if (!text.includes("visual-agent-map:plan:")) return [];
  const lines = linesOf(text);
  const isQuote = (line: Line | undefined): boolean => !!line && line.body.startsWith(">");
  const spans: Span[] = [];
  let fence: { character: string; length: number } | null = null;
  let open = -1;
  let last = -1;
  const close = (first: number, end: number, complete: boolean): void => {
    // The one blank line before the region goes with it.
    const lead = first - 1 > last && lines[first - 1].body.trim() === "" ? first - 1 : first;
    spans.push({ from: lines[lead].from, bodyFrom: lines[first].from, to: lines[end].to, complete });
    last = end;
  };
  const quotesFrom = (index: number): number => {
    let end = index;
    while (isQuote(lines[end + 1])) end++;
    return end;
  };
  lines.forEach((line, index) => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.body);
    // A backtick fence whose info text holds a backtick is a code span on one line, not a fence.
    if (delimiter && !(delimiter[1][0] === "`" && delimiter[2].includes("`"))) {
      if (!fence) fence = { character: delimiter[1][0], length: delimiter[1].length };
      else if (delimiter[1][0] === fence.character && delimiter[1].length >= fence.length && !delimiter[2].trim())
        fence = null;
      return;
    }
    // The note's own frame markers end any code block that was never closed.
    if (/^<!-- visual-agent-map:(?:detail:end|references:start) -->\s*$/.test(line.body)) fence = null;
    if (fence) return;
    const marker = line.body.trimEnd();
    if (marker === PLAN_START) {
      if (open >= 0) close(open, quotesFrom(open), false);
      open = index;
    } else if (marker === PLAN_END) {
      if (open >= 0) {
        close(open, index, true);
        open = -1;
      } else {
        let first = index;
        while (first - 1 > last && isQuote(lines[first - 1])) first--;
        close(first, index, false);
      }
    }
  });
  if (open >= 0) close(open, quotesFrom(open), false);
  return spans;
}

/** The text without its plan regions, and the regions as they were, in order. */
export function takePlanRegions(text: string): { body: string; regions: PlanRegion[] } {
  const spans = spansOf(text);
  if (!spans.length) return { body: text, regions: [] };
  let body = "";
  let at = 0;
  for (const span of spans) {
    body += text.slice(at, span.from);
    at = span.to;
  }
  return {
    body: body + text.slice(at),
    regions: spans.map(span => ({ text: text.slice(span.from, span.to), complete: span.complete }))
  };
}

export function withoutPlanRegions(text: string): string {
  return spansOf(text).length ? takePlanRegions(text).body : text;
}

/** Where regions go back: before the Reference Links block (and the blank line before it), else at the end. */
function insertionPoint(body: string): number {
  const found = body.startsWith(REFERENCES_START) ? -1 : body.indexOf(`\n${REFERENCES_START}`);
  const at = body.startsWith(REFERENCES_START) ? 0 : found < 0 ? -1 : found + 1;
  if (at < 0) return body.length;
  const blank = /\n[ \t]*\r?\n$/.exec(body.slice(0, at));
  return blank ? at - (blank[0].length - 1) : at;
}

/** The regions put back unchanged: before the Reference Links block, or at the end when there is none. */
export function putPlanRegions(body: string, regions: readonly PlanRegion[]): string {
  if (!regions.length) return body;
  const eol = body.includes("\r\n") || regions.some(region => region.text.includes("\r\n")) ? "\r\n" : "\n";
  const at = insertionPoint(body);
  const parts = regions.map((region, index) =>
    index < regions.length - 1 && !region.text.endsWith("\n") ? region.text + eol : region.text
  );
  // A region without a start marker is found by the quote lines above its end marker: a quote right above would be taken in.
  const above = (
    body
      .slice(0, at)
      .replace(/\r?\n$/, "")
      .split("\n")
      .pop() ?? ""
  ).trimStart();
  if (above.startsWith(">") && regions[0].text.startsWith(">")) parts[0] = eol + parts[0];
  if (at >= body.length) return body + (body && !body.endsWith("\n") ? eol : "") + parts.join("");
  const last = parts.length - 1;
  if (!parts[last].endsWith("\n")) parts[last] += eol;
  return body.slice(0, at) + parts.join("") + body.slice(at);
}

function blockLines(text: string, complete: boolean): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const isMarker = (line: string): boolean => line.trimEnd() === PLAN_START || line.trimEnd() === PLAN_END;
  if (complete)
    return lines.slice(lines.findIndex(isMarker) + 1, lines.length - 1 - [...lines].reverse().findIndex(isMarker));
  return lines.filter(line => line.trim() !== "" && !isMarker(line));
}

/** The raw lines between the markers of the note's only block; a damaged block gives its quote lines. */
export function readPlanLines(text: string): PlanBlockRead {
  const spans = spansOf(text);
  if (!spans.length) return { kind: "none" };
  if (spans.length > 1) return { kind: "ambiguous" };
  const [span] = spans;
  return { kind: "one", lines: blockLines(text.slice(span.from, span.to), span.complete) };
}

/**
 * The text with the block's lines replaced, nothing else changed: the block keeps its place and a damaged one is closed with
 * both markers. No block yet: one is added where regions go. Null when there are two or more blocks (which one is not known).
 */
export function writePlanLines(text: string, lines: readonly string[]): string | null {
  const spans = spansOf(text);
  if (spans.length > 1) return null;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const kept = lines.map(withoutPlanMarkers);
  const [span] = spans;
  if (!span) {
    if (!kept.length) return text;
    const block = [PLAN_START, ...kept, PLAN_END].join(eol) + eol;
    return putPlanRegions(text, [{ text: eol + block, complete: true }]);
  }
  const old = text.slice(span.from, span.to);
  if (span.complete && blockLines(old, true).join("\n") === kept.join("\n")) return text;
  const closing = /\r?\n$/.exec(old)?.[0] ?? "";
  const block = [PLAN_START, ...kept, PLAN_END].join(eol) + closing;
  return text.slice(0, span.bodyFrom) + block + text.slice(span.to);
}
