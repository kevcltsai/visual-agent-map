/**
 * Handwriting protection for a planned research write (decision D5): the program, not the prompt, keeps what the user wrote.
 *
 * - Ledger: whenever the app writes a Detail (an AI result, or a chart the program adds), the short hashes of the lines of
 *   that Detail which the app wrote are stored in the note's frontmatter (`detail-ai-blocks`). A line that was already in
 *   the old Detail and is not in the old ledger is the user's, and never enters the ledger, however often it survives.
 * - Kept part: on a planned merge write, an old block with a line that is neither in the ledger nor in the new Detail goes
 *   unchanged, under its nearest heading, to one section at the end of the Detail. Every later app write carries that section
 *   as it is, and the AI does not see it. A note with no ledger (written before this) counts every old line as the user's:
 *   when in doubt, keep.
 *
 * Pure functions, no obsidian import.
 */
import { contentHash } from "../core/content-hash";
import { isPlaceholder } from "../core/note-placeholder";
import { splitOpenItems } from "../core/repository-note-body";
import { NOTE_LANGUAGES, translate } from "../i18n";
import { fencedLines } from "./markdown-blocks";

export const DETAIL_LEDGER_KEY = "detail-ai-blocks";
const LEDGER_PREFIX = "v1:";

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const FOOTNOTE_DEFINITION = /^\[\^[^\]\s]+\]:/;
// Records and markers the app keeps as one-line comments; any other comment may be the user's.
const APP_COMMENT = /^\s*<!--\s*(?:book-|vam-|visual-agent-map:|aim-)(?:(?!-->).)*-->\s*$/;

/** True for the text of the kept part's heading, in any note language. */
export const isKeptTitle = (heading: string): boolean =>
  NOTE_LANGUAGES.some(language => translate(language, "note.kept_section_title") === heading.trim());

const toLines = (text: string): string[] => text.split("\n").map(line => line.replace(/\r$/, ""));
const headingText = (line: string): string | undefined => HEADING.exec(line)?.[2];

/** The fence that is still open at the end of the text: its line index and the line that closes it. */
function openFence(lines: string[]): { line: number; close: string } | undefined {
  let open: { line: number; close: string } | undefined;
  lines.forEach((line, index) => {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!mark) return;
    if (!open) open = { line: index, close: mark[1] };
    else if (mark[1].startsWith(open.close) && !mark[2].trim()) open = undefined;
  });
  return open;
}

/**
 * Offsets of the kept part of a Detail, its heading included: from a heading of any level with its title to the next `#` to
 * `###` heading (a section the user adds below is normal text) or the end. A title in fenced code does not count, unless the
 * fence was never closed: then it would hide the kept part.
 */
export function keptRange(detail: string): { start: number; end: number } | undefined {
  const lines = toLines(detail);
  if (!lines.some(line => isKeptTitle(headingText(line) ?? ""))) return undefined;
  const code = fencedLines(lines);
  const title = (from: number, inCode: boolean): number =>
    lines.findIndex((line, index) => index >= from && code[index] === inCode && isKeptTitle(headingText(line) ?? ""));
  let first = title(0, false);
  if (first < 0) {
    const open = openFence(lines);
    first = open ? title(open.line, true) : -1;
  }
  if (first < 0) return undefined;
  const inside = fencedLines(lines.slice(first));
  const next = lines.findIndex((line, index) => index > first && !inside[index - first] && /^#{1,3}[ \t]/.test(line));
  const offset = (line: number): number =>
    detail
      .split("\n")
      .slice(0, line)
      .reduce((sum, text) => sum + text.length + 1, 0);
  return { start: offset(first), end: next < 0 ? detail.length : offset(next) };
}

/** The parts before and after the kept part; without one, all text is `before`. */
function splitKept(detail: string): { before: string; kept: string; after: string } {
  const range = keptRange(detail);
  return range
    ? {
        before: detail.slice(0, range.start),
        kept: detail.slice(range.start, range.end),
        after: detail.slice(range.end)
      }
    : { before: detail, kept: "", after: "" };
}

const trimBlankLines = (text: string): string => text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
const joinParts = (...parts: string[]): string => parts.map(trimBlankLines).filter(Boolean).join("\n\n");

/** A Detail without its kept part: what an AI reads. The open-items marker `readNote` adds at the end stays. */
export function detailWithoutKept(detail: string): string {
  const { text, marker } = splitOpenItems(detail);
  const { before, kept, after } = splitKept(text);
  return kept ? joinParts(before, after, marker) : detail;
}

/** Changes the text in front of the kept part only. */
export function mapDetailMain(detail: string, change: (main: string) => string): string {
  const { before, kept, after } = splitKept(detail);
  return kept ? joinParts(change(before.trimEnd()), kept + after) : change(detail);
}

interface DetailBlock {
  /** The lines as written; a heading is a block of its own. */
  text: string;
  /** The line of its nearest heading; empty before the first one, and under the kept part's title. */
  heading: string;
  isHeading: boolean;
  keys: string[];
}

const isEmptyNote = (text: string): boolean =>
  isPlaceholder(text) || NOTE_LANGUAGES.some(language => translate(language, "note.no_new_information") === text);
const hash = (text: string): string => contentHash(text.normalize("NFC")).slice(-10);

/** 40-bit key of a line, 10 hex characters; empty for a line that is no content. A heading keeps its key when its level changes. */
export function lineKey(line: string, code = false): string {
  if (code) return hash(line);
  const heading = headingText(line);
  if (heading !== undefined) return heading && !isKeptTitle(heading) ? hash(`# ${heading}`) : "";
  return !line.trim() || isEmptyNote(line.trim()) || APP_COMMENT.test(line) ? "" : hash(line.replace(/[ \t]+$/, ""));
}

/** Blocks of a Detail: a heading, a footnote definition, a fenced block, else a run of non-blank lines. */
export function detailBlocks(detail: string): DetailBlock[] {
  const lines = toLines(detail);
  const code = fencedLines(lines);
  const blocks: DetailBlock[] = [];
  let heading = "";
  let current: DetailBlock | undefined;
  lines.forEach((line, index) => {
    const title = code[index] ? undefined : headingText(line);
    if (title !== undefined) heading = isKeptTitle(title) ? "" : line;
    if (!code[index] && !line.trim()) {
      current = undefined;
      return;
    }
    const starts =
      !current ||
      title !== undefined ||
      current.isHeading ||
      code[index] !== !!code[index - 1] ||
      (!code[index] && FOOTNOTE_DEFINITION.test(line));
    if (starts || !current) {
      current = { text: line, heading, isHeading: title !== undefined, keys: [] };
      blocks.push(current);
    } else current.text += `\n${line}`;
    const key = line.trim() ? lineKey(line, code[index]) : "";
    if (key) current.keys.push(key);
  });
  return blocks;
}

const keysOf = (...parts: string[]): string[] => parts.flatMap(part => detailBlocks(part).flatMap(block => block.keys));

/**
 * Keys of the quoted lines, each with the key the line has without its `> `: the folded update log quotes the lines the user
 * typed below it, and such a line is still the user's.
 */
const quotedKeys = (...parts: string[]): Map<string, string> =>
  new Map(
    parts
      .flatMap(toLines)
      .filter(line => line.startsWith(">"))
      .map(line => [lineKey(line), lineKey(line.replace(/^>[ \t]?/, ""))])
  );

export function readDetailLedger(value: unknown): Set<string> | undefined {
  if (typeof value !== "string" || !value.startsWith(LEDGER_PREFIX)) return undefined;
  return new Set(value.slice(LEDGER_PREFIX.length).split(",").filter(Boolean));
}

export const formatDetailLedger = (keys: Iterable<string>): string => `${LEDGER_PREFIX}${[...keys].join(",")}`;

function closedFence(text: string): string {
  const open = openFence(toLines(text));
  return open ? `${text.trimEnd()}\n${open.close}` : text;
}

/**
 * The Detail and the ledger after the app wrote `newDetail` over `oldDetail`. The old kept part is always carried; with
 * `keepDropped` the old blocks the user wrote (or changed) and the new Detail no longer holds are added to it.
 * `beforeFormat`: the new text before a format step that may also have changed lines of the user; only a line that was in it
 * can be the app's.
 */
export function detailAfterAiWrite(input: {
  oldDetail: string;
  newDetail: string;
  ledger: Set<string> | undefined;
  keepDropped: boolean;
  beforeFormat?: string;
  /** Title of a new kept part; an existing one keeps its heading. */
  title: string;
}): { detail: string; ledger: string[] } {
  const old = splitKept(input.oldDetail);
  const now = splitKept(input.newDetail);
  const carried = trimBlankLines(old.kept || now.kept);
  const oldBlocks = [old.before, old.after].flatMap(detailBlocks);
  const newKeys = new Set(keysOf(now.before, now.after));
  const quoted = quotedKeys(now.before, now.after);
  const pieces = carried ? [closedFence(carried)] : [];

  if (input.keepDropped) {
    const present = new Set([...(input.ledger ?? []), ...newKeys, ...quoted.values(), ...keysOf(carried)]);
    const headingLine = (line: string): string => line.replace(/^#{1,3}(?=[ \t])/, "####");
    let last = headingText(detailBlocks(carried).at(-1)?.heading ?? "") ?? "";
    for (const block of oldBlocks) {
      if (block.keys.every(key => present.has(key))) continue;
      const heading = headingText(block.heading) ?? "";
      if (!pieces.length) pieces.push(`### ${input.title}`);
      if (heading && (heading !== last || block.isHeading)) pieces.push(headingLine(block.heading));
      last = heading;
      if (!block.isHeading) pieces.push(closedFence(block.text));
      for (const key of [...block.keys, ...(block.heading ? [lineKey(block.heading)] : [])]) present.add(key);
    }
  }

  const kept = pieces.join("\n\n");
  const before = kept && !now.kept ? closedFence(now.before) : now.before;
  const user = new Set(
    [...oldBlocks.flatMap(block => block.keys), ...keysOf(old.kept)].filter(key => !input.ledger?.has(key))
  );
  const unformatted = input.beforeFormat === undefined ? undefined : new Set(keysOf(input.beforeFormat));
  return {
    detail: kept === trimBlankLines(now.kept) ? input.newDetail : joinParts(before, kept, now.after),
    ledger: [...newKeys].filter(
      key => !user.has(key) && !user.has(quoted.get(key) ?? "") && (!unformatted || unformatted.has(key))
    )
  };
}
