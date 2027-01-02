import { guardEditedRange, summaryAsText } from "../../../ai/markdown-neutralize";
import { oldWordsKept, summaryRegion, type AiWords } from "../../../core/repository-note-body";
import { applyChanges as withChanges, codeChanges, inertCode } from "../../../core/inert-code";
import { cleanSearchTerms } from "../../../core/book-pipeline/image-slots";
import { extractJsonObject } from "../../../core/steps/task/parse";

/**
 * Selection annotations, the pure part: where an annotation sits in a note, the markdown table around it, the one batch
 * request the run sends, and the edits its answer turns into. Nothing here touches Obsidian or the DOM.
 */

/** Why an annotation was not applied by the last run (it stays highlighted and its card says why). */
export type AnnotationFailure = "changed" | "unsupported" | "no_result" | "locked" | "closed" | "picture";

export interface Annotation {
  id: string;
  /** Character offsets in the note, kept current while an editor shows the note. */
  from: number;
  to: number;
  /** The annotated text as it stands; re-locates the annotation when the offsets no longer fit. */
  text: string;
  /** A little of the text just before and after, to choose between repeated occurrences of `text`. */
  prefix: string;
  suffix: string;
  instruction: string;
  /** Set by a run that left the annotation unapplied; cleared when the instruction is edited. */
  failure?: AnnotationFailure;
  /** The AI's own short reason for an unsupported item, shown in the card. */
  failureNote?: string;
}

export const CONTEXT_EDGE = 32;
/** Notes longer than this go to the AI as excerpts: each annotation (or table) with 600 characters on each side. */
export const FULL_NOTE_LIMIT = 24_000;
export const EXCERPT_RADIUS = 600;

export function makeAnnotation(
  doc: string,
  from: number,
  to: number,
  instruction: string,
  id: string
): Annotation | null {
  const start = Math.max(0, Math.min(from, to));
  const end = Math.min(doc.length, Math.max(from, to));
  // Trim surrounding whitespace so the highlight sits on the words only.
  const raw = doc.slice(start, end);
  const lead = raw.length - raw.trimStart().length;
  const trail = raw.length - raw.trimEnd().length;
  const a = start + lead;
  const b = end - trail;
  if (b <= a || !instruction.trim()) return null;
  return {
    id,
    from: a,
    to: b,
    text: doc.slice(a, b),
    prefix: doc.slice(Math.max(0, a - CONTEXT_EDGE), a),
    suffix: doc.slice(b, b + CONTEXT_EDGE),
    instruction: instruction.trim()
  };
}

/** The annotation's range in `doc`: its stored offsets when they still hold its text, else the best occurrence of the text. */
export function locate(doc: string, annotation: Annotation): { from: number; to: number } | null {
  const { text } = annotation;
  if (!text) return null;
  if (doc.slice(annotation.from, annotation.to) === text) return { from: annotation.from, to: annotation.to };
  let best: { from: number; score: number } | null = null;
  for (let at = doc.indexOf(text); at >= 0; at = doc.indexOf(text, at + 1)) {
    let score = 0;
    if (annotation.prefix && doc.slice(Math.max(0, at - annotation.prefix.length), at) === annotation.prefix)
      score += 2;
    if (
      annotation.suffix &&
      doc.slice(at + text.length, at + text.length + annotation.suffix.length) === annotation.suffix
    )
      score += 2;
    // Closer to where it was breaks ties.
    score -= Math.abs(at - annotation.from) / Math.max(1, doc.length) / 2;
    if (!best || score > best.score) best = { from: at, score };
  }
  return best ? { from: best.from, to: best.from + text.length } : null;
}

/**
 * The annotation's range in `doc` only when it is unambiguous, for writing into a file nobody is editing in view: the
 * stored offsets still hold the text with its stored surroundings, or the text with its surroundings occurs exactly once.
 * Anything else (moved next to an identical copy, context edited) is null, so the target is reported as changed.
 */
export function locateExact(doc: string, annotation: Annotation): { from: number; to: number } | null {
  const { text, prefix, suffix, from } = annotation;
  if (!text) return null;
  const fits = (at: number): boolean =>
    doc.slice(at, at + text.length) === text &&
    doc.slice(Math.max(0, at - prefix.length), at) === prefix &&
    doc.slice(at + text.length, at + text.length + suffix.length) === suffix;
  if (fits(from)) return { from, to: from + text.length };
  const whole = prefix + text + suffix;
  const first = doc.indexOf(whole);
  if (first < 0 || doc.indexOf(whole, first + 1) >= 0) return null;
  const at = first + prefix.length;
  return { from: at, to: at + text.length };
}

/**
 * Re-anchors every annotation to `doc`. An annotation whose text is gone (or would overlap one placed before it) is kept
 * as an orphan: it is not shown in the note, counts as not applied ("changed"), and leaves by "clear all" or by its own card.
 */
export function relocateAll(
  doc: string,
  annotations: readonly Annotation[]
): { located: Annotation[]; orphans: Annotation[] } {
  const located: Annotation[] = [];
  const orphans: Annotation[] = [];
  for (const annotation of annotations) {
    const at = locate(doc, annotation);
    if (!at || located.some(other => at.from < other.to && other.from < at.to)) {
      orphans.push({ ...annotation, failure: "changed" });
      continue;
    }
    // A reason from a run ("changed" included) stays until the instruction is edited.
    located.push(withRange(doc, annotation, at.from, at.to));
  }
  return { located: located.sort((a, b) => a.from - b.from), orphans };
}

/** The annotation at a new range of `doc`, with its text and surroundings read again. */
export function withRange(doc: string, annotation: Annotation, from: number, to: number): Annotation {
  return {
    ...annotation,
    from,
    to,
    text: doc.slice(from, to),
    prefix: doc.slice(Math.max(0, from - CONTEXT_EDGE), from),
    suffix: doc.slice(to, to + CONTEXT_EDGE)
  };
}

/** The annotation that overlaps `[from, to)` (or holds the caret when the range is empty). */
export function annotationAt(annotations: readonly Annotation[], from: number, to: number): Annotation | undefined {
  return annotations.find(item =>
    from === to ? item.from <= from && from <= item.to : from < item.to && item.from < to
  );
}

/** The markdown table (header, delimiter row and body rows) whose lines hold `offset`, as a range of whole lines. */
export function tableAt(doc: string, offset: number): { from: number; to: number } | null {
  const lineStart = (at: number): number => doc.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = (at: number): number => {
    const end = doc.indexOf("\n", at);
    return end < 0 ? doc.length : end;
  };
  const isRow = (start: number): boolean => /^\s{0,3}\|/.test(doc.slice(start, lineEnd(start)));
  let start = lineStart(Math.min(offset, doc.length));
  if (!isRow(start)) return null;
  while (start > 0 && isRow(lineStart(start - 1))) start = lineStart(start - 1);
  let end = lineEnd(start);
  while (end < doc.length && isRow(end + 1)) end = lineEnd(end + 1);
  // A table has a delimiter row as its second line.
  const lines = doc.slice(start, end).split("\n");
  if (lines.length < 2 || !/^\s{0,3}\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*(?:\|\s*)?$/.test(lines[1])) return null;
  return { from: start, to: end };
}

/** The row and column (0-based, the delimiter row not counted) of `offset` inside the table at `table`. */
export function tableCell(
  doc: string,
  table: { from: number; to: number },
  offset: number
): { row: number; col: number } {
  const before = doc.slice(table.from, offset);
  const lines = before.split("\n");
  const line = lines.length - 1;
  const row = line === 0 ? 0 : line - 1;
  const current = lines[line].replace(/\\\|/g, "  ");
  const pipes = (current.match(/\|/g) ?? []).length;
  const leading = /^\s*\|/.test(current) ? 1 : 0;
  return { row, col: Math.max(0, pipes - leading) };
}

/** One spot the AI rewrites: a selected span, or a whole table that holds one or more annotations. */
export interface BatchTarget {
  id: string;
  kind: "text" | "table";
  from: number;
  to: number;
  original: string;
  annotations: { id: string; quote: string; instruction: string }[];
}

/** Groups annotations into targets: annotations inside one table share that table; other annotations are their own span. */
export function batchTargets(doc: string, annotations: readonly Annotation[]): BatchTarget[] {
  const targets: BatchTarget[] = [];
  const tables = new Map<number, BatchTarget>();
  for (const annotation of [...annotations].sort((a, b) => a.from - b.from)) {
    const item = { id: annotation.id, quote: annotation.text, instruction: annotation.instruction };
    const table = tableAt(doc, annotation.from);
    if (table && annotation.to <= table.to) {
      const known = tables.get(table.from);
      if (known) known.annotations.push(item);
      else {
        const target: BatchTarget = {
          id: `t${targets.length + 1}`,
          kind: "table",
          from: table.from,
          to: table.to,
          original: doc.slice(table.from, table.to),
          annotations: [item]
        };
        tables.set(table.from, target);
        targets.push(target);
      }
      continue;
    }
    targets.push({
      id: `t${targets.length + 1}`,
      kind: "text",
      from: annotation.from,
      to: annotation.to,
      original: annotation.text,
      annotations: [item]
    });
  }
  return targets;
}

/** What the AI sees of the note: the whole note, or for a long one each target with 600 characters on each side. */
export function batchContext(
  doc: string,
  targets: readonly BatchTarget[]
): { mode: "full" | "excerpts"; text: string } {
  if (doc.length <= FULL_NOTE_LIMIT) return { mode: "full", text: doc };
  const windows: { from: number; to: number }[] = [];
  for (const target of targets) {
    const from = Math.max(0, target.from - EXCERPT_RADIUS);
    const to = Math.min(doc.length, target.to + EXCERPT_RADIUS);
    const last = windows[windows.length - 1];
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else windows.push({ from, to });
  }
  return { mode: "excerpts", text: windows.map(window => doc.slice(window.from, window.to)).join("\n\n[…]\n\n") };
}

export type BatchResult =
  | { target: string; status: "ok"; replacement: string }
  | { target: string; status: "skipped"; reason: string }
  /** The instruction asks to replace or find a picture: not a text edit; the controller runs the book's re-find for it. */
  | { target: string; status: "picture"; explains: string; search: string[] };

/** Reads the AI's JSON answer: one result per target id it knows; unknown ids and malformed entries are dropped. */
export function parseBatchResults(raw: string, targetIds: readonly string[]): BatchResult[] {
  const body = raw
    .trim()
    .replace(/^```(?:json)?\s*/, "")
    .replace(/(?<!\s)\s*```$/, "");
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    // Some models write a sentence before the JSON ("Keep empty rows unchanged. {...}"): read the JSON object itself.
    value = JSON.parse(extractJsonObject(raw));
  }
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { results?: unknown }).results)
      ? (value as { results: unknown[] }).results
      : null;
  if (!list) throw new Error("Invalid AI annotation results");
  const known = new Set(targetIds);
  const seen = new Set<string>();
  const out: BatchResult[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const { target, status, replacement, reason, explains, search } = entry as Record<string, unknown>;
    if (typeof target !== "string" || !known.has(target) || seen.has(target)) continue;
    if (status === "ok" && typeof replacement === "string") {
      seen.add(target);
      out.push({ target, status: "ok", replacement });
    } else if (status === "skipped") {
      seen.add(target);
      out.push({ target, status: "skipped", reason: typeof reason === "string" ? reason.slice(0, 200) : "" });
    } else if (status === "picture") {
      // A picture result needs what the picture must show and English search terms; without both it is dropped (no_result).
      const what = typeof explains === "string" ? explains.trim().slice(0, 200) : "";
      const terms = cleanSearchTerms(Array.isArray(search) ? search : []);
      if (!what || !terms.length) continue;
      seen.add(target);
      out.push({ target, status: "picture", explains: what, search: terms });
    }
  }
  return out;
}

export interface BatchOutcome {
  /** Edits on the current text, in document order, none overlapping. */
  changes: { from: number; to: number; insert: string }[];
  applied: string[];
  failed: { id: string; failure: AnnotationFailure; note?: string }[];
  /** Text targets whose instruction asks for another picture: neither applied nor failed; the picture re-find decides. */
  pictures: { id: string; explains: string; search: string[] }[];
}

/**
 * Turns the AI's results into edits on the note as it is now. Each target is found again at `current(target)` (its range
 * after the edits made while the AI ran); a target whose text is no longer what the AI saw is not applied ("changed").
 */
export function planBatch(
  doc: string,
  targets: readonly BatchTarget[],
  results: readonly BatchResult[],
  current: (target: BatchTarget) => { from: number; to: number } | null,
  clean: (target: BatchTarget, replacement: string) => string = (_target, replacement) => replacement,
  /** The picture addresses the note and the annotations gave (see `mediaGiven`); empty: no web picture can be added. */
  given: ReadonlySet<string> = new Set(),
  /** The note's summary and preview as the AI wrote them (see `aiWordsIn`): empty, every tag there counts as the user's. */
  aiWords: AiWords = {}
): BatchOutcome {
  const byTarget = new Map(results.map(result => [result.target, result]));
  const outcome: BatchOutcome = { changes: [], applied: [], failed: [], pictures: [] };
  const owners: BatchTarget[] = [];
  const fail = (target: BatchTarget, failure: AnnotationFailure, note?: string): void => {
    for (const item of target.annotations) outcome.failed.push({ id: item.id, failure, ...(note ? { note } : {}) });
  };
  for (const target of targets) {
    const result = byTarget.get(target.id);
    if (!result) {
      fail(target, "no_result");
      continue;
    }
    if (result.status === "skipped") {
      fail(target, "unsupported", result.reason || undefined);
      continue;
    }
    if (result.status === "picture") {
      if (target.kind === "table") fail(target, "unsupported");
      else outcome.pictures.push({ id: target.annotations[0].id, explains: result.explains, search: result.search });
      continue;
    }
    const at = current(target);
    if (!at || doc.slice(at.from, at.to) !== target.original) {
      fail(target, "changed");
      continue;
    }
    let insert = clean(target, result.replacement);
    // A text span keeps the whitespace around it; a table keeps its line breaks around it.
    insert = target.kind === "table" ? insert.replace(/^\s*\n|(?<!\n)\n\s*$/g, "").trimEnd() : insert.trim();
    if (!insert && target.kind === "table") {
      fail(target, "no_result");
      continue;
    }
    if (outcome.changes.some(change => at.from < change.to && change.from < at.to)) {
      fail(target, "changed");
      continue;
    }
    outcome.changes.push({ from: at.from, to: at.to, insert });
    owners.push(target);
    for (const item of target.annotations) outcome.applied.push(item.id);
  }
  guardPictures(doc, outcome, owners, fail, given, aiWords);
  return outcome;
}

/**
 * The characters a guard added to `text` (it only inserts: `\` before a character, a zero-width space after one), each as the index of
 * the character of `text` it belongs to; null when `guarded` is not `text` with such insertions.
 */
function insertionsOf(text: string, guarded: string): { at: number; char: string }[] | null {
  const found: { at: number; char: string }[] = [];
  let i = 0;
  for (let k = 0; k < guarded.length; k++) {
    if (i < text.length && guarded[k] === text[i]) i++;
    else if (guarded[k] === "\\" || guarded[k] === "\u200b")
      found.push({ at: guarded[k] === "\\" ? i : i - 1, char: guarded[k] });
    else return null;
  }
  return i === text.length ? found : null;
}

/** `doc` after all edits (in order), and where each of them stands in it. */
function written(
  doc: string,
  changes: readonly BatchOutcome["changes"][number][]
): { next: string; spans: { from: number; to: number }[] } {
  let offset = 0;
  const spans = changes.map(change => {
    const from = change.from + offset;
    offset += change.insert.length - (change.to - change.from);
    return { from, to: from + change.insert.length };
  });
  return { next: applyChanges(doc, changes), spans };
}

/**
 * Makes code in the edits that a plugin would run text: first what is in one of them alone, then what it makes together with the
 * words beside it. What can only be changed in the user's own text is left to the guard below, which drops that edit.
 */
function plainCode(doc: string, changes: readonly BatchOutcome["changes"][number][], aiWords: AiWords): void {
  const summary = summaryRegion(doc);
  for (const change of changes) {
    change.insert = inertCode(change.insert, doc.slice(change.from, change.to));
    // Rewritten words of a card's summary or preview: a tag in them would hide what follows it.
    if (summary && change.from < summary.to && change.to > summary.from)
      change.insert = summaryAsText(change.insert, oldWordsKept(doc, change.from, change.to, aiWords));
  }
  changes.forEach((change, index) => {
    const { next, spans } = written(doc, changes);
    const { from, to } = spans[index];
    const inside = codeChanges(next, doc, { from, to }).filter(item => item.start >= from && item.end <= to);
    change.insert = withChanges(
      change.insert,
      inside.map(item => ({ ...item, start: item.start - from, end: item.end - from }))
    );
  });
}

/**
 * Judges each planned edit as `guardEditedRange` would on the note after all edits: what the guard changes inside the edit's own
 * range is written into the edit; an edit whose result the guard would change in the user's text outside every edit is dropped
 * ("unsupported"). Repeats until nothing changes.
 */
function guardPictures(
  doc: string,
  outcome: BatchOutcome,
  owners: BatchTarget[],
  fail: (target: BatchTarget, failure: AnnotationFailure) => void,
  given: ReadonlySet<string>,
  aiWords: AiWords
): void {
  const order = outcome.changes.map((change, index) => ({ change, target: owners[index] }));
  order.sort((a, b) => a.change.from - b.change.from);
  plainCode(
    doc,
    order.map(item => item.change),
    aiWords
  );
  for (let round = 0; ; round++) {
    const { next, spans } = written(
      doc,
      order.map(item => item.change)
    );
    const drop = new Set<number>();
    const edits: { index: number; insert: string }[] = [];
    order.forEach(({ change }, index) => {
      const guarded = guardEditedRange(next, spans[index].from, spans[index].to, given, doc);
      if (guarded === null) {
        drop.add(index);
        return;
      }
      if (guarded === next) return;
      const added = insertionsOf(next, guarded);
      // An insertion that belongs to another edit is that edit's own result to judge; one in text no edit wrote is the user's.
      const own = (added ?? []).filter(item => item.at >= spans[index].from && item.at < spans[index].to);
      const foreign = !added || added.some(item => !spans.some(span => item.at >= span.from && item.at < span.to));
      if (foreign || round > order.length + 2) drop.add(index);
      else if (own.length) {
        let insert = change.insert;
        for (const item of [...own].sort((a, b) => b.at - a.at)) {
          const local = item.at - spans[index].from + (item.char === "\\" ? 0 : 1);
          insert = insert.slice(0, local) + item.char + insert.slice(local);
        }
        edits.push({ index, insert });
      }
    });
    if (!drop.size && !edits.length) break;
    for (const edit of edits) order[edit.index].change.insert = edit.insert;
    for (const index of drop) {
      fail(order[index].target, "unsupported");
      for (const item of order[index].target.annotations) outcome.applied.splice(outcome.applied.indexOf(item.id), 1);
    }
    order.splice(0, order.length, ...order.filter((_item, index) => !drop.has(index)));
  }
  outcome.changes = order.map(item => item.change);
}

/** `doc` with the edits made (they are in order and do not overlap). */
export function applyChanges(doc: string, changes: readonly { from: number; to: number; insert: string }[]): string {
  let out = "";
  let at = 0;
  for (const change of changes) {
    out += doc.slice(at, change.from) + change.insert;
    at = change.to;
  }
  return out + doc.slice(at);
}
