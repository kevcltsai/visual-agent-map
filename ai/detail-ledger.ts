/**
 * Handwriting protection for a planned research write (decision D5): the program, not the prompt, keeps what the user wrote.
 *
 * - Ledger: whenever the app writes a Detail (an AI result, or a chart the program adds), the short hashes of the blocks of
 *   that Detail which the app wrote are stored in the note's frontmatter (`detail-ai-blocks`). A block that was already in
 *   the old Detail and is not in the old ledger is the user's, and never enters the ledger, however often it survives.
 * - Kept section: on a planned merge write, an old block that is not in the ledger and is not verbatim in the new Detail is
 *   appended unchanged, with its nearest heading, to one `## ` section outside the Detail markers. A note with no ledger
 *   (written before this) counts every old block as the user's: when in doubt, keep.
 *
 * Pure functions, no obsidian import.
 */
import { contentHash } from "../core/content-hash";
import { DETAIL_END, DETAIL_START } from "../core/repository-note-body";
import { NOTE_LANGUAGES, translate } from "../i18n";
import { fencedLines } from "./markdown-blocks";

export const DETAIL_LEDGER_KEY = "detail-ai-blocks";
const LEDGER_PREFIX = "v1:";

export interface DetailBlock {
  /** The block as written (paragraph, list, table, callout, fenced code). */
  text: string;
  /** Its nearest heading text, without the `#` marks; empty before the first heading. */
  heading: string;
}

export interface LedgerFilter {
  /** Blocks under this heading belong to the program (the update log): never the user's text. */
  skipHeading?: (heading: string) => boolean;
  /** Blocks that are no content (a placeholder line). */
  skipText?: (text: string) => boolean;
}

const normalize = (text: string): string =>
  text
    .normalize("NFC")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(line => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .trim();
const COMMENT_ONLY = /^<!--[\s\S]*-->$/;
const HEADING = /^#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/;
// A footnote definition is a block of its own: the formatting step moves these lines to the end of the Detail, so a block that
// held one would change (and look like new app text) after a re-format.
const FOOTNOTE_DEFINITION = /^\[\^[^\]\s]+\]:/;

/** Blocks of a Detail: runs of non-blank lines, a fenced block whole; headings and comment-only blocks (markers) are no block. */
export function detailBlocks(detail: string): DetailBlock[] {
  const lines = detail.replace(/\r\n/g, "\n").split("\n");
  const code = fencedLines(lines);
  const blocks: DetailBlock[] = [];
  let heading = "";
  let current: string[] = [];
  let currentCode = false;
  const flush = (): void => {
    const text = current.join("\n").trim();
    if (text && !COMMENT_ONLY.test(text)) blocks.push({ text, heading });
    current = [];
  };
  lines.forEach((line, index) => {
    if (code[index] !== currentCode) {
      flush();
      currentCode = code[index];
    }
    if (code[index]) {
      current.push(line);
      return;
    }
    const match = HEADING.exec(line);
    if (match) {
      flush();
      heading = match[1].trim();
    } else if (!line.trim()) flush();
    else if (FOOTNOTE_DEFINITION.test(line)) {
      flush();
      current.push(line);
      flush();
    } else current.push(line);
  });
  flush();
  return blocks;
}

/** 40-bit hash of a block's normalized text, 10 hex characters. */
export const blockKey = (text: string): string => contentHash(normalize(text)).slice(-10);

export function readDetailLedger(value: unknown): Set<string> | undefined {
  if (typeof value !== "string" || !value.startsWith(LEDGER_PREFIX)) return undefined;
  return new Set(value.slice(LEDGER_PREFIX.length).split(",").filter(Boolean));
}

export const formatDetailLedger = (keys: Iterable<string>): string => `${LEDGER_PREFIX}${[...keys].join(",")}`;

const counted = (blocks: DetailBlock[], filter: LedgerFilter): DetailBlock[] =>
  blocks.filter(block => !filter.skipHeading?.(block.heading) && !filter.skipText?.(block.text));

/**
 * The ledger after the app wrote `newDetail` over `oldDetail`: the blocks of the new Detail, except those the user wrote
 * (old blocks that are not in the old ledger; with no ledger every old block). Blocks no longer there leave the ledger.
 */
export function ledgerAfterWrite(
  oldDetail: string,
  oldLedger: Set<string> | undefined,
  newDetail: string,
  filter: LedgerFilter = {}
): string[] {
  const user = new Set(
    counted(detailBlocks(oldDetail), filter)
      .map(block => blockKey(block.text))
      .filter(key => !oldLedger?.has(key))
  );
  return [...new Set(counted(detailBlocks(newDetail), filter).map(block => blockKey(block.text)))].filter(
    key => !user.has(key)
  );
}

/** Old blocks the user wrote (not in the ledger) that the new Detail no longer holds verbatim and the kept section does not hold yet. */
export function droppedUserBlocks(input: {
  oldDetail: string;
  newDetail: string;
  ledger: Set<string> | undefined;
  alreadyKept: string;
  filter?: LedgerFilter;
}): DetailBlock[] {
  const filter = input.filter ?? {};
  const here = new Set(detailBlocks(input.newDetail).map(block => normalize(block.text)));
  const kept = new Set(detailBlocks(input.alreadyKept).map(block => normalize(block.text)));
  const seen = new Set<string>();
  return counted(detailBlocks(input.oldDetail), filter).filter(block => {
    const text = normalize(block.text);
    if (input.ledger?.has(blockKey(block.text)) || here.has(text) || kept.has(text) || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

/** The kept section's text after adding blocks: each new run of blocks of one heading comes under a `####` line of that heading. */
export function addKeptBlocks(existing: string, blocks: DetailBlock[]): string {
  const pieces = existing.trim() ? [existing.trim()] : [];
  let last: string | undefined;
  for (const block of blocks) {
    if (block.heading && block.heading !== last) pieces.push(`#### ${block.heading}`);
    last = block.heading;
    pieces.push(block.text);
  }
  return pieces.join("\n\n");
}

const keptHeadings = (): string[] => NOTE_LANGUAGES.map(language => translate(language, "note.kept_section_title"));
const keptHeadingLine = (): RegExp => new RegExp(`^## (?:${keptHeadings().map(escape).join("|")})[ \\t]*\\r?$`);
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A note body split into the kept section's text and the rest (the rest keeps the text before and after the section).
 * Only a `## ` line outside the Detail markers and outside fenced code counts, for the heading and for the end of the section:
 * the user's text may hold a line like it.
 */
export function splitKeptSection(body: string): { rest: string; kept: string } {
  const detailStart = body.indexOf(DETAIL_START);
  const detailEnd = detailStart >= 0 ? body.indexOf(DETAIL_END, detailStart) : -1;
  const lines = body.split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  const inDetail = (index: number): boolean =>
    detailEnd > detailStart && offsets[index] >= detailStart && offsets[index] < detailEnd + DETAIL_END.length;
  // Fences are read without the Detail, so an unclosed fence the user left in it cannot hide the sections after it.
  const code = fencedLines(lines.map((line, index) => (inDetail(index) ? "" : line)));
  const heading = keptHeadingLine();
  const first = lines.findIndex((line, index) => !code[index] && !inDetail(index) && heading.test(line));
  if (first < 0) return { rest: body, kept: "" };
  const next = lines.findIndex(
    (line, index) => index > first && !code[index] && !inDetail(index) && /^## .+$/.test(line)
  );
  const start = offsets[first] + lines[first].length;
  const end = next >= 0 ? offsets[next] : body.length;
  return {
    rest: `${body.slice(0, offsets[first]).trimEnd()}${next >= 0 ? `\n\n${body.slice(end)}` : ""}`.trimEnd(),
    kept: body.slice(start, end).trim()
  };
}

/** The body with the kept section set to `kept` (empty removes it), at the end of the note. */
export function withKeptSection(body: string, kept: string, label: string): string {
  const { rest } = splitKeptSection(body);
  return kept.trim() ? `${rest.trimEnd()}\n\n## ${label}\n\n${kept.trim()}\n` : `${rest.trimEnd()}\n`;
}
