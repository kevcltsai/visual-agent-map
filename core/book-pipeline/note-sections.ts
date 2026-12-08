/**
 * Pure edits of the note parts the picture-book pipeline owns: the work records of a card's Detail (proof and picture-slot records, the
 * write-back log lines) and the card's proofread result, both kept in hidden `> [!vam-book]-` callouts, and the book plan of the root note (a `> [!vam-book]- 全書企劃` callout; an older root keeps a `## 全書企劃` section until the pipeline writes it again).
 * Older cards keep their `### 研究備註` section (a `[!note]-` callout) and `## 校對結果` section; they are read as before and turned into
 * the hidden callouts the first time the pipeline writes them. Nothing else in the text is touched.
 */
import { escapeRegExp } from "../escape-regexp";
import {
  isNewSourcesHeading,
  isOpenQuestionsHeading,
  isResearchNotesHeading,
  SECTION_NAME
} from "../../ai/section-aliases";
import { NOTE_LANGUAGES, translate, translateNote, type ContentLanguage } from "../../i18n";
import type { BookRole } from "./model";
import { isBookPlanTitle } from "./plan-text";
import {
  headingNamesChapter,
  isProcessNoteSentence,
  researchVoiceHits,
  sentencesOf,
  sentenceNamesChapters
} from "./prose-checks";
import { demoteHeadings } from "./text";
import { findProofModels, findProofRecord, PROOF_STATUSES, type ProofItemResult, type ProofResult } from "./proof";

export const BOOK_PLAN_HEADING = "全書企劃";
const DEFAULT_RESEARCH_HEADING = "研究備註";
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const CALLOUT_HEAD = /^>[ \t]?\[![A-Za-z][\w-]*\][+-]?(?:[ \t].*)?$/;
const RECORD_KEY = /^<!-- book-proof:v1 (\{.*\}) -->$/;
/** The callout type the pipeline writes its work records in: the stylesheet hides it in reading and live preview, source mode still shows it. */
export const HIDDEN_CALLOUT = "vam-book";
const HIDDEN_HEAD = /^[ \t]{0,3}>[ \t]?\[!vam-book\][+-]?(?:[ \t].*)?$/i;
const QUOTE_LINE = /^[ \t]{0,3}>/;
const LOG_LINE = /^(?:[-*+][ \t]+)?\d{4}-\d{2}-\d{2}/;
const ANY_RECORD = /<!-- book-(?:proof|slots|body):v1 \{.*\} -->/;
const bare = (line: string): string => line.replace(/\r$/, "");

/** Per line: true inside a fenced code block (the fence lines included). */
export function fencedLines(lines: string[]): boolean[] {
  const flags: boolean[] = [];
  let open: string | undefined;
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (open) {
      flags.push(true);
      if (m && m[1][0] === open[0] && m[1].length >= open.length && !line.replace(FENCE, "").trim()) open = undefined;
    } else if (m) {
      open = m[1];
      flags.push(true);
    } else flags.push(false);
  }
  return flags;
}

/** The first heading line (outside code) whose text matches, and the index where its section ends (next heading of the same or a higher level). */
function findSection(
  lines: string[],
  fenced: boolean[],
  matches: (text: string, level: number) => boolean,
  from = 0
): { at: number; end: number; text: string } | undefined {
  for (let i = from; i < lines.length; i++) {
    const m = fenced[i] ? null : HEADING.exec(lines[i].replace(/\r$/, ""));
    if (!m || !matches(m[2], m[1].length)) continue;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const n = fenced[j] ? null : HEADING.exec(lines[j].replace(/\r$/, ""));
      if (n && n[1].length <= m[1].length) {
        end = j;
        break;
      }
    }
    return { at: i, end, text: m[2] };
  }
  return undefined;
}

/** A text with the `> ` quote prefix removed from each line, so a record inside a callout is read as the plain record line. */
const unquoted = (text: string): string => text.replace(/^[ \t]{0,3}>[ \t]?/gm, "");

/** The dedupe key of a composed proof record (its `book-proof` line), or undefined. */
function recordKey(record: string): string | undefined {
  for (const line of record.split(/\r?\n/)) {
    const m = RECORD_KEY.exec(line.trim());
    if (!m) continue;
    try {
      const key = (JSON.parse(m[1]) as { key?: unknown }).key;
      if (typeof key === "string") return key;
    } catch {
      // not a record
    }
  }
  return undefined;
}

/** The end (exclusive) of the run of `>` lines that starts at `from`. */
function quoteRunEnd(lines: string[], fenced: boolean[], from: number): number {
  let end = from;
  while (end < lines.length && !fenced[end] && QUOTE_LINE.test(lines[end])) end++;
  return end;
}

/** The hidden callouts of a text (outside code): each from its `> [!vam-book]` line through the `>` lines that follow. */
function hiddenRanges(lines: string[], fenced: boolean[]): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  for (let i = 0; i < lines.length;) {
    if (!fenced[i] && HIDDEN_HEAD.test(bare(lines[i]))) {
      const end = quoteRunEnd(lines, fenced, i + 1);
      found.push({ start: i, end });
      i = end;
    } else i++;
  }
  return found;
}

/** Whether a text (a Detail or a whole note) holds any of the pipeline's hidden `[!vam-book]` callouts (outside code). */
export function hasHiddenCallout(text: string): boolean {
  const lines = text.split("\n");
  return hiddenRanges(lines, fencedLines(lines)).length > 0;
}

/** The hidden callout type as Obsidian may read it: spaces inside the brackets, a `|metadata` tail. */
const HIDDEN_TYPE = /\[!\s*vam-(?:book|trial|review)\s*(?:\|[^\]]*)?\]/gi;
/** The program's owner markers (`%%vam-trial:…%%`, `%%vam-review:…%%`, the version line): an author's copy is turned into full-width percent signs. */
const OWNER_MARKER = /%%(?=[ \t]*vam-(?:trial|review|callout-version)\b)/gi;
const neutralize = (text: string): string => text.replace(HIDDEN_TYPE, "[!note]").replace(OWNER_MARKER, "％％");

/** Author-controlled text outside the Detail span (the summary, the visual references): the same plain replace over the whole text. */
export const neutralizeText = (text: string): string => neutralize(text);

/**
 * Everything the author wrote is model text: in the span from the first Detail start marker to the last Detail end marker (a marker the
 * author forges inside the text only widens the span) every `[!vam-book]` (any case, quote depth, indent, inside a fence too) becomes a
 * visible `[!note]` by plain string replace. Outside the span is the card's own text (Preview, Prompt, plan, proof result), kept as it is.
 * A text without both markers returns null (refused: nothing is written). Only the pipeline itself writes a hidden callout, after this.
 */
export function neutralizeDetail(content: string): string | null {
  const start = content.indexOf(DETAIL_START);
  const end = content.lastIndexOf(DETAIL_END);
  if (start < 0 || end < start + DETAIL_START.length) return null;
  const from = start + DETAIL_START.length;
  return `${content.slice(0, from)}${neutralize(content.slice(from, end))}${content.slice(end)}`;
}

const PROGRAM_HEAD = /^[ \t]{0,3}>[ \t]?\[!(vam-trial|vam-review)(?:\|[^\]]*)?\]([+-])?(?:[ \t].*)?$/i;
const OWNER_LINE =
  /^[ \t]{0,3}>[ \t]?%%vam-(trial|review):([\w.-]+):([\w.-]+)(?::([\w.-]+))?(?::([\w.-]+):([\w.-]+)(?::(q))?)?%%[ \t]*$/;
export interface ProgramCallout {
  kind: "trial" | "review";
  /** Line range: `start` is the head line, `end` is exclusive. */
  start: number;
  end: number;
  sign: "" | "+" | "-";
  runId: string;
  nodeId: string;
  /** The attention fingerprint of a review callout. */
  fp?: string;
  /** A hand-edited chapter's box: the rewrite operation it carries, the integrity fingerprint of the text it was written for, and whether the rewrite is queued. */
  op?: string;
  ifp?: string;
  queued?: boolean;
}

/**
 * The callouts the program wrote for the reader (a trial hint, a review box) in a text's lines: a `[!vam-trial]` / `[!vam-review]` callout
 * that carries its own owner marker of the same kind. One without the marker is the author's and is not listed. Code fences are skipped.
 */
export function programCalloutRanges(lines: string[], fenced = fencedLines(lines)): ProgramCallout[] {
  const found: ProgramCallout[] = [];
  for (let i = 0; i < lines.length;) {
    const head = fenced[i] ? null : PROGRAM_HEAD.exec(bare(lines[i]));
    if (!head) {
      i++;
      continue;
    }
    const end = quoteRunEnd(lines, fenced, i + 1);
    const kind = head[1].toLowerCase() === "vam-trial" ? "trial" : "review";
    for (let j = i + 1; j < end; j++) {
      const owner = OWNER_LINE.exec(bare(lines[j]));
      if (owner && owner[1] === kind) {
        found.push({
          kind,
          start: i,
          end,
          sign: (head[2] ?? "") as "" | "+" | "-",
          runId: owner[2],
          nodeId: owner[3],
          ...(owner[4] ? { fp: owner[4] } : {}),
          ...(owner[5] ? { op: owner[5], ifp: owner[6], ...(owner[7] ? { queued: true } : {}) } : {})
        });
        break;
      }
    }
    i = end;
  }
  return found;
}

/** A text without its hidden callouts (the pipeline's work records) and the callouts the program wrote for the reader: no chapter text. */
export function withoutHiddenCallouts(lines: string[]): string[] {
  const fenced = fencedLines(lines);
  // A program callout is followed by one blank line it brought with it; that goes too, so adding or removing a callout never changes the chapter text.
  const own = programCalloutRanges(lines, fenced).map(({ start, end }) => ({
    start,
    end: end < lines.length && !lines[end].trim() ? end + 1 : end
  }));
  const ranges = [...hiddenRanges(lines, fenced), ...own];
  if (!ranges.length) return lines;
  return lines.filter((_, i) => !ranges.some(range => i >= range.start && i < range.end));
}

/** Per line: true where the pipeline keeps its work records: the body of an older Research notes section and every hidden callout. */
function recordLines(lines: string[], fenced: boolean[]): boolean[] {
  const mask = lines.map(() => false);
  const section = findSection(lines, fenced, text => isResearchNotesHeading(text));
  if (section) for (let i = section.at + 1; i < section.end; i++) mask[i] = true;
  for (const range of hiddenRanges(lines, fenced)) for (let i = range.start; i < range.end; i++) mask[i] = true;
  return mask;
}

export const quoteAll = (text: string): string =>
  text
    .split(/\r?\n/)
    .map(line => (line.trim() ? `> ${line}` : ">"))
    .join("\n");

/**
 * `quoted` (lines that already carry the `> ` prefix) added to the last hidden callout of a text, at its end (or right after its title line
 * when `atTop`); no hidden callout yet: a new one at the end of the text, a blank line before it.
 */
function appendHidden(text: string, quoted: string, atTop = false): string {
  const lines = text.split("\n");
  const last = hiddenRanges(lines, fencedLines(lines)).pop();
  if (!last) {
    const base = text.replace(/\s+$/, "");
    return `${base ? `${base}\n\n` : ""}> [!${HIDDEN_CALLOUT}]- ${DEFAULT_RESEARCH_HEADING}\n${quoted}\n`;
  }
  const titleOnly = last.end === last.start + 1;
  if (atTop) lines.splice(last.start + 1, 0, ...quoted.split("\n"));
  else {
    const blankTail = !titleOnly && /^>[ \t]*\r?$/.test(lines[last.end - 1]);
    lines.splice(last.end, 0, ...`${titleOnly || blankTail ? "" : ">\n"}${quoted}`.split("\n"));
  }
  return lines.join("\n");
}

/** `lines` with [at, end) replaced by `middle`: one blank line between the parts that are not empty, the text's final newline kept. */
function spliceBlock(lines: string[], at: number, end: number, middle: string[]): string[] {
  const before = lines.slice(0, at);
  while (before.length && !before[before.length - 1].trim()) before.pop();
  const rest = lines.slice(end);
  const newline = rest.length > 0 && rest[rest.length - 1] === "";
  while (rest.length && !rest[0].trim()) rest.shift();
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
  const parts = [before, middle, rest].filter(part => part.length);
  const out = parts.flatMap((part, i) => (i ? ["", ...part] : part));
  return newline || !rest.length ? [...out, ""] : out;
}

/** The callouts in lines [from, to) outside code: each starts at a callout title line and runs through the `>` lines after it. */
function calloutBlocks(lines: string[], fenced: boolean[], from: number, to: number): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  for (let i = from; i < to;) {
    if (!fenced[i] && CALLOUT_HEAD.test(bare(lines[i]))) {
      const end = Math.min(quoteRunEnd(lines, fenced, i + 1), to);
      found.push({ start: i, end });
      i = end;
    } else i++;
  }
  return found;
}

const asHidden = (head: string): string => head.replace(/^(>[ \t]?)\[![A-Za-z][\w-]*\]/, `$1[!${HIDDEN_CALLOUT}]`);

/**
 * An older Research notes section (a `### 研究備註` heading over a `[!note]-` callout) turned into the hidden callout: a callout of the
 * pipeline (titled as the section, or holding one of its records) gets the hidden type; when nothing else is in the section its heading
 * goes too, else the section's other text and heading stay. Text without such a section is returned as it is.
 */
function hideResearchSection(text: string): string {
  let lines = text.split("\n");
  for (let from = 0; ;) {
    const fenced = fencedLines(lines);
    const section = findSection(lines, fenced, name => isResearchNotesHeading(name), from);
    if (!section) return lines.join("\n");
    const blocks = calloutBlocks(lines, fenced, section.at + 1, section.end);
    const name = section.text.trim().toLowerCase();
    const mine = blocks.filter(
      block =>
        /^>[ \t]?\[![A-Za-z][\w-]*\][+-]?[ \t]*(.*?)[ \t]*$/.exec(bare(lines[block.start]))?.[1].toLowerCase() ===
          name || lines.slice(block.start, block.end).some(line => ANY_RECORD.test(line))
    );
    if (!mine.length) {
      from = section.at + 1;
      continue;
    }
    for (const block of mine) lines[block.start] = asHidden(lines[block.start]);
    const covered = new Set(
      blocks.flatMap(block => lines.slice(block.start, block.end).map((_, k) => block.start + k))
    );
    const others = lines
      .slice(section.at + 1, section.end)
      .some((line, k) => line.trim() && !covered.has(section.at + 1 + k));
    if (mine.length < blocks.length || others) {
      from = section.at + 1;
      continue;
    }
    const body = lines.slice(section.at + 1, section.end);
    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    lines = spliceBlock(lines, section.at, section.end, body);
    from = section.at;
  }
}

const updateLogNames = (): Set<string> =>
  new Set(
    [
      SECTION_NAME.log.zh,
      SECTION_NAME.log.en,
      ...NOTE_LANGUAGES.map(locale => translate(locale, "detail.update_log"))
    ].map(name => name.trim().toLowerCase())
  );

/**
 * The write-back's own "update log" section (a `###` heading over nothing but dated log lines) moved into the hidden callout as its
 * lines; a section with any other text is the author's and stays.
 */
function hideUpdateLog(text: string, own?: (line: string) => boolean): string {
  const names = updateLogNames();
  let lines = text.split("\n");
  const moved: string[] = [];
  for (let from = 0; ;) {
    const section = findSection(
      lines,
      fencedLines(lines),
      (name, level) => level >= 3 && names.has(name.trim().toLowerCase()),
      from
    );
    if (!section) break;
    // A hidden callout right under the heading is not the section's text: it stays (after the section) and never keeps the heading alive.
    const ranges = hiddenRanges(lines, fencedLines(lines)).filter(r => r.start > section.at && r.end <= section.end);
    const inHidden = (i: number): boolean => ranges.some(r => i >= r.start && i < r.end);
    const isText = lines.map((line, i) => i > section.at && i < section.end && !inHidden(i) && line.trim() !== "");
    const body = lines.filter((_, i) => isText[i]).map(bare);
    const hidden = ranges.flatMap((r, i) => (i ? ["", ...lines.slice(r.start, r.end)] : lines.slice(r.start, r.end)));
    if (!body.length || (!own && !body.every(line => LOG_LINE.test(line)))) {
      from = section.at + 1;
      continue;
    }
    if (own) {
      // Only lines the pipeline wrote (the card's earlier lines, this write's own line) move; any other line stays visible in its section.
      const mine = body.filter(line => own(line.trim()));
      if (!mine.length) {
        from = section.at + 1;
        continue;
      }
      moved.push(...mine);
      const rest = lines.filter((line, i) => isText[i] && !own(bare(line).trim()));
      lines = spliceBlock(lines, section.at, section.end, [
        ...(rest.length ? [lines[section.at], "", ...rest] : []),
        ...(rest.length && hidden.length ? [""] : []),
        ...hidden
      ]);
      from = section.at + 1;
      continue;
    }
    moved.push(...body);
    lines = spliceBlock(lines, section.at, section.end, hidden);
    from = section.at;
  }
  if (!moved.length) return text;
  return appendHidden(lines.join("\n"), moved.map(line => `> ${line}`).join("\n"));
}

const RECORD_COPY = /(?:<|&lt;)!-- book-(?:proof|slots|body):v1 /;

/**
 * A visible copy of the work-record callout: the author model saw the card's old Research notes callout and wrote it again in its text (the
 * hidden form is neutralized to a `[!note]` callout, its record comments come out HTML-escaped). A callout of a type other than the pipeline's
 * hidden one, titled "Research notes" in any language and holding a `book-proof`/`book-slots` record, is dropped: the real records are carried
 * back in the hidden callout. Any other callout the author wrote stays.
 */
function dropRecordCopies(text: string): string {
  let lines = text.split("\n");
  const fenced = fencedLines(lines);
  // The older card's own `### 研究備註` section is converted by hideResearchSection, not dropped.
  const older: { at: number; end: number }[] = [];
  for (let from = 0; ;) {
    const section = findSection(lines, fenced, name => isResearchNotesHeading(name), from);
    if (!section) break;
    older.push(section);
    from = section.at + 1;
  }
  const drop = calloutBlocks(lines, fenced, 0, lines.length).filter(block => {
    if (older.some(section => block.start > section.at && block.start < section.end)) return false;
    if (HIDDEN_HEAD.test(bare(lines[block.start]))) return false;
    const title =
      /^[ \t]{0,3}>[ \t]?\[![A-Za-z][\w-]*\][+-]?[ \t]*(.*?)[ \t]*$/.exec(bare(lines[block.start]))?.[1] ?? "";
    return isResearchNotesHeading(title) && lines.slice(block.start, block.end).some(line => RECORD_COPY.test(line));
  });
  for (const block of drop.reverse()) lines = spliceBlock(lines, block.start, block.end, []);
  return lines.join("\n");
}

/** The pipeline's work records of a Detail in the hidden callout: an older Research notes section or write-back log section is turned into it; the same text again changes nothing. */
export function normalizeWorkRecords(detail: string): string {
  return hideUpdateLog(hideResearchSection(dropRecordCopies(detail)));
}

/**
 * A write-back result (the author's text plus the write-back's own log section) with the pipeline's own log lines moved into the hidden
 * callout: a line is the pipeline's when it is one of `known` (the card's earlier log lines) or the write-back's "replaced with new
 * research, backup at <path>.md" line. A log line the author wrote, and every other section the author wrote, stays visible.
 */
export function hidePipelineLog(detail: string, known: ReadonlySet<string>, backupPath?: string): string {
  const marker = "\u0000";
  const shapes = NOTE_LANGUAGES.map(locale =>
    translate(locale, "note.writeback_fresh_replaced_0", marker).split(marker)
  ).filter(parts => parts.length === 2);
  // Only the exact line the write-back made for this write. The write-back takes its own backup of the card (same folder, same note name,
  // a newer time stamp, so a different path from the pipeline's `backupPath`): the path must be that folder + `<note name> <date> <time>[ (n)].md`.
  // A log line the author wrote (any other text or any other folder) stays visible.
  const stamp = /^(.*\/)?(.+) \d{4}-\d{2}-\d{2} \d{6}(?: \(\d+\))?\.md$/.exec(backupPath ?? "");
  const pathShape = stamp
    ? `${escapeRegExp(stamp[1] ?? "")}${escapeRegExp(stamp[2])} \\d{4}-\\d{2}-\\d{2} \\d{6}(?: \\(\\d+\\))?\\.md`
    : "";
  const ownLine = stamp
    ? shapes.map(
        ([head, tail]) =>
          new RegExp(
            `^(?:[-*+][ \\t]+)?\\d{4}-\\d{2}-\\d{2}\u3000${escapeRegExp(head)}${pathShape}${escapeRegExp(tail)}$`
          )
      )
    : [];
  return hideUpdateLog(dropRecordCopies(detail), line => known.has(line) || ownLine.some(re => re.test(line)));
}

/** Whether a log line (plain text) is the write-back's "rewritten, old version backed up at <path>" line, in any note language. */
function replacedLineTest(): (line: string) => boolean {
  const marker = "\u0000";
  const shapes = NOTE_LANGUAGES.map(locale =>
    translate(locale, "note.writeback_fresh_replaced_0", marker).split(marker)
  ).filter(parts => parts.length === 2);
  const res = shapes.map(
    ([head, tail]) =>
      new RegExp(`^(?:[-*+][ \\t]+)?\\d{4}-\\d{2}-\\d{2}\u3000${escapeRegExp(head)}.+${escapeRegExp(tail)}$`)
  );
  return line => res.some(re => re.test(line));
}

/** The dated log lines the write-back keeps in the work records (plain text, the `> ` prefix removed). */
export function workLogLines(detail: string): string[] {
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  const mask = recordLines(lines, fenced);
  return lines.map((line, i) => (mask[i] ? unquoted(bare(line)).trim() : "")).filter(line => LOG_LINE.test(line));
}

/** A rewritten Detail that lost the earlier log lines of the card (the write-back reads only a section it can see by heading): they are put back first in the hidden callout. */
export function carryWorkLog(oldDetail: string, newDetail: string): string {
  const newLines = workLogLines(newDetail);
  const have = new Set(newLines);
  // "Rewritten, backup at <path>" lines do not pile up: only the latest one stays (this write's own, else the newest earlier one).
  const isReplaced = replacedLineTest();
  const oldLines = workLogLines(oldDetail);
  const lastOldReplaced = oldLines.filter(isReplaced).pop();
  const keepOldReplaced = newLines.some(isReplaced) ? undefined : lastOldReplaced;
  const add = oldLines.filter(
    line => !have.has(line) && (!isReplaced(line) || (line === keepOldReplaced && keepOldReplaced !== undefined))
  );
  return add.length ? appendHidden(newDetail, add.map(line => `> ${line}`).join("\n"), true) : newDetail;
}

/**
 * Appends one composed proof record (`composeProofRecord`) to the hidden callout of a Detail (every line a `> ` quote line; no callout yet:
 * a new `> [!vam-book]- 研究備註` at the end, after a blank line). An older Research notes section is turned into the hidden callout first.
 * The same record key already stored (read with the `> ` prefix removed) leaves the text exactly as it is. A record carries
 * no raw model text (composeProofRecord escapes it), and every line gets the quote prefix, so no heading, image, link, `%%`,
 * HTML or fence can form.
 */
export function appendResearchNote(detail: string, record: string): { text: string; appended: boolean } {
  const key = recordKey(record);
  if (key && findProofRecord(unquoted(detail), key)) return { text: detail, appended: false };
  return { text: appendHidden(detail, quoteAll(record)), appended: true };
}

const PIPELINE_RECORD = /^<!-- (book-(?:proof|slots|body)):v1 (\{.*\}) -->$/;
const PROOF_ITEM_LINE = /^- .+ (?:達成|未達成|待查)：/;
const QUOTE_BLANK = /^[ \t]{0,3}>[ \t]*\r?$/;
const validJson = (text: string): boolean => {
  try {
    return typeof JSON.parse(text) === "object";
  } catch {
    return false;
  }
};

/**
 * Puts `record` (a composed `book-proof:v1` or `book-slots:v1` record) into the hidden callout as the only record of its
 * kind: every earlier record of that kind (its readable lines, its machine line and the blank quote line before it) is taken out
 * first. Only the pipeline's own valid records go; any other text of the work records (the author's research, the owner's notes, other
 * callouts), a damaged record and anything inside a code block stay as they are. No work records yet: they are added, as
 * {@link appendResearchNote} does.
 */
export function replaceResearchRecord(detail: string, record: string): string {
  const tag = (record
    .split(/\r?\n/)
    .map(line => PIPELINE_RECORD.exec(line.trim()))
    .find(Boolean) ?? [])[1];
  const base = detail;
  const lines = base.split("\n");
  const mask = recordLines(lines, fencedLines(lines));
  if (!tag || !mask.some(Boolean)) return appendResearchNote(base, record).text;
  const plain = lines.map((line, i) => (mask[i] ? unquoted(line).replace(/\r$/, "") : ""));
  const fenced = fencedLines(plain);
  const drop = new Set<number>();
  for (let k = 0; k < plain.length; k++) {
    const m = !mask[k] || fenced[k] ? null : PIPELINE_RECORD.exec(plain[k].trim());
    if (!m || m[1] !== tag || !validJson(m[2])) continue;
    drop.add(k);
    let j = k - 1;
    if (tag === "book-proof") {
      while (j >= 0 && mask[j] && !fenced[j] && !drop.has(j) && PROOF_ITEM_LINE.test(plain[j])) drop.add(j--);
      if (j >= 0 && mask[j] && !fenced[j] && !drop.has(j) && PROOF_HEADER.test(plain[j].trim())) drop.add(j--);
    }
    if (j >= 0 && mask[j] && !drop.has(j) && QUOTE_BLANK.test(lines[j])) drop.add(j);
  }
  return appendResearchNote(lines.filter((_, i) => !drop.has(i)).join("\n"), record).text;
}

const OLD_MARK = "（舊版）";
const PROOF_HEADER = /^(?:（舊版）)?校對(?:失敗)?（/;
/**
 * Marks every stored proof record whose key is not `currentKey` (or its `:failed` partial) as an old version: its readable first
 * line gets a "（舊版）" prefix; the records themselves stay (nothing is deleted, the machine line is untouched). A text with
 * nothing to mark is returned as it is, so a first run (every record current) changes no byte.
 */
export function markOldProofRecords(detail: string, currentKey: string): string {
  const lines = detail.split("\n");
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const m = RECORD_KEY.exec(unquoted(lines[i]).trim());
    if (!m) continue;
    let key: unknown;
    try {
      key = (JSON.parse(m[1]) as { key?: unknown }).key;
    } catch {
      continue;
    }
    if (typeof key !== "string" || key === currentKey || key === `${currentKey}:failed`) continue;
    for (let j = i - 1; j >= 0; j--) {
      const plain = unquoted(lines[j]);
      if (RECORD_KEY.test(plain.trim())) break;
      if (!PROOF_HEADER.test(plain.trim())) continue;
      if (!plain.trim().startsWith(OLD_MARK)) {
        lines[j] = lines[j].replace(/^([ \t]{0,3}>[ \t]?)?/, prefix => `${prefix}${OLD_MARK}`);
        changed = true;
      }
      break;
    }
  }
  return changed ? lines.join("\n") : detail;
}

/**
 * The stored proof records of a Detail's Research notes, each as its plain record text (the `> ` prefix removed; the readable
 * first line, the item lines and the `book-proof` machine line), oldest first. A rewrite that replaces the whole Detail uses
 * this to carry the earlier records over (`appendResearchNote` takes each back in); other callout text is not returned.
 */
export function extractProofRecords(detail: string): string[] {
  const lines = detail.split("\n");
  const mask = recordLines(lines, fencedLines(lines));
  const records: string[] = [];
  const plain = lines.map((line, i) => (mask[i] ? unquoted(line).replace(/\r$/, "") : ""));
  for (let k = 0; k < plain.length; k++) {
    if (!mask[k] || !RECORD_KEY.test(plain[k].trim())) continue;
    // Only the record's own lines (the machine line, its item lines and its readable first line: the range `replaceResearchRecord` deletes);
    // the log lines and escaped lines before it are not part of the record.
    const own = [plain[k].trim()];
    let j = k - 1;
    while (j >= 0 && mask[j] && PROOF_ITEM_LINE.test(plain[j])) own.unshift(plain[j--]);
    if (j >= 0 && mask[j] && PROOF_HEADER.test(plain[j].trim())) own.unshift(plain[j].trim());
    records.push(own.join("\n"));
  }
  return records;
}

/** The stored proof result for `key` in a Detail's Research notes (read through the `> ` quote prefix), or undefined. */
export function findStoredProof(detail: string, key: string): ReturnType<typeof findProofRecord> {
  return findProofRecord(unquoted(detail), key);
}

/** The model ids kept in the stored record for `key` (empty fields: a record from before they were kept), or undefined when there is no such record. */
export function findStoredProofModels(detail: string, key: string): ReturnType<typeof findProofModels> {
  return findProofModels(unquoted(detail), key);
}

/** What the panel shows of the newest proof record: every field is re-read and cut to plain values (the note may have been edited by hand). */
export interface StoredProofView {
  aggregate: "checked" | "needs-review";
  factsUnverified: boolean;
  failed?: string;
  counts?: { openedPages: number; searches: number };
  items: Pick<ProofItemResult, "id" | "type" | "status" | "note" | "sources">[];
}
const shortText = (value: unknown, max: number): string =>
  typeof value === "string" ? Array.from(value).slice(0, max).join("") : "";
const count = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;

/**
 * The newest proof record inside the Research notes section (the last one stored is the latest; an older run's records stay above it).
 * Only that section is read, so a record-looking line elsewhere in the chapter is ignored. A damaged record is skipped.
 */
export function latestStoredProof(detail: string): StoredProofView | undefined {
  const lines = detail.split("\n");
  const mask = recordLines(lines, fencedLines(lines));
  let found: StoredProofView | undefined;
  for (const [at, line] of lines.entries()) {
    if (!mask[at]) continue;
    const m = RECORD_KEY.exec(unquoted(line).trim());
    if (!m) continue;
    try {
      const data = JSON.parse(m[1]) as { result?: Partial<ProofResult>; failed?: unknown };
      const result = data.result;
      if (!result || !Array.isArray(result.items)) continue;
      const items: StoredProofView["items"] = [];
      for (const raw of result.items.slice(0, 100) as unknown as Record<string, unknown>[]) {
        if (!raw || typeof raw !== "object") continue;
        const status = PROOF_STATUSES.find(item => item === raw.status);
        if (!status || typeof raw.id !== "string") continue;
        items.push({
          id: shortText(raw.id, 20),
          type: raw.type === "structure" ? "structure" : "fact",
          status,
          note: shortText(raw.note, 300),
          sources: Array.isArray(raw.sources)
            ? raw.sources
                .filter((src): src is string => typeof src === "string")
                .slice(0, 10)
                .map(src => shortText(src, 300))
            : []
        });
      }
      const counts = result.counts;
      found = {
        aggregate: result.aggregate === "checked" ? "checked" : "needs-review",
        factsUnverified: result.factsUnverified === true,
        ...(typeof data.failed === "string" ? { failed: shortText(data.failed, 40) } : {}),
        ...(counts && typeof counts === "object"
          ? { counts: { openedPages: count(counts.openedPages), searches: count(counts.searches) } }
          : {}),
        items
      };
    } catch {
      // a damaged record is just not shown
    }
  }
  return found;
}

/** The Detail without its work records (the hidden callouts, an older Research notes section): the chapter text a proof is judged and keyed on (the records it adds do not change it). */
export function withoutResearchNotes(detail: string): string {
  const lines = withoutHiddenCallouts(detail.split("\n"));
  const section = findSection(lines, fencedLines(lines), text => isResearchNotesHeading(text));
  if (!section) return lines.join("\n").replace(/\s+$/, "");
  return [...lines.slice(0, section.at), ...lines.slice(section.end)].join("\n").replace(/\s+$/, "");
}

/**
 * Sets the root note's book plan to `markdown` (the body only; its `#`/`##` heading lines are demoted so it can never open or close a section)
 * as a hidden callout `> [!vam-book]- 全書企劃` (every line a `> ` quote line, so nothing in it can form a heading, link or callout). The plan is
 * the pipeline's own record: reading and live preview do not show it, `parseBookPlanBody`/`parseBookPlanDecisions` read both forms.
 * An existing plan callout is replaced in place; an older `## 全書企劃` section is replaced by the callout (a hidden callout of another kind
 * inside it, such as the proofread result, stays right after); neither: the callout is added at the end. Every other section, the frontmatter and
 * the text around it stay as they are.
 */
export function replaceBookPlanSection(content: string, markdown: string): string {
  const body = demoteHeadings(markdown.replace(/\r\n?/g, "\n")).trim();
  const entry = `> [!${HIDDEN_CALLOUT}]- ${BOOK_PLAN_HEADING}\n${quoteAll(body)}`.split("\n");
  let lines = content.split("\n");
  const fenced = fencedLines(lines);
  // The frontmatter block is not a place for a section heading.
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      for (let k = 0; k <= i; k++) fenced[k] = true;
      if (lines[i].trim() === "---") break;
    }
  }
  const titleOf = (line: string): string =>
    /^[ \t]{0,3}>[ \t]?\[![^\]]+\][+-]?[ \t]*(.*?)[ \t]*$/.exec(bare(line))?.[1] ?? "";
  const isPlan = (range: { start: number }): boolean => isBookPlanTitle(titleOf(lines[range.start]));
  const callout = hiddenRanges(lines, fenced).find(isPlan);
  const section = findSection(lines, fenced, (text, level) => level === 2 && text === BOOK_PLAN_HEADING);
  const edits: { at: number; end: number; middle: string[] }[] = [];
  // A plan callout inside the old section is replaced with it; one outside the section is replaced in place and the section keeps only its other hidden callouts.
  const apart = callout && !(section && callout.start > section.at && callout.end <= section.end);
  if (section) {
    const kept = hiddenRanges(lines, fenced)
      .filter(range => range.start > section.at && range.end <= section.end && !isPlan(range))
      .map(range => lines.slice(range.start, range.end));
    const middle = kept.flatMap((block, i) => (i ? ["", ...block] : block));
    edits.push({
      at: section.at,
      end: section.end,
      middle: apart ? middle : [...entry, ...(middle.length ? ["", ...middle] : [])]
    });
  }
  if (callout && apart) edits.push({ at: callout.start, end: callout.end, middle: entry });
  if (!edits.length) {
    const base = content.replace(/\s+$/, "");
    return `${base ? `${base}\n\n` : ""}${entry.join("\n")}\n`;
  }
  for (const edit of edits.sort((x, y) => y.at - x.at)) lines = spliceBlock(lines, edit.at, edit.end, edit.middle);
  return lines.join("\n");
}

/**
 * The root note without its book-plan callout (`> [!vam-book]- 全書企劃`, any language's title): the callout and the one blank line after it go,
 * so a plan added at the end and taken off again gives the earlier text back. Every other callout, the frontmatter and all other text stay byte for byte; a text without the callout comes back as the same string.
 */
export function removeBookPlanCallout(content: string): string {
  const lines = content.split("\n");
  const fenced = fencedLines(lines);
  const gone = new Set<number>();
  for (const range of hiddenRanges(lines, fenced)) {
    const title = /^[ \t]{0,3}>[ \t]?\[![^\]]+\][+-]?[ \t]*(.*?)[ \t]*$/.exec(bare(lines[range.start]))?.[1] ?? "";
    if (!isBookPlanTitle(title)) continue;
    for (let i = range.start; i < range.end; i++) gone.add(i);
    // The blank line after goes only when the line before is blank (or there is none): text right above the callout keeps its separation from what follows.
    const apart = range.start === 0 || !bare(lines[range.start - 1]).trim();
    if (apart && range.end < lines.length && !bare(lines[range.end]).trim()) gone.add(range.end);
  }
  return gone.size ? lines.filter((_, i) => !gone.has(i)).join("\n") : content;
}

const isUpdateLogHeading = (text: string): boolean =>
  [SECTION_NAME.log.zh, SECTION_NAME.log.en].some(name => name.toLowerCase() === text.trim().toLowerCase());
/** The "### 圖像" section the system writes after the picture search (its captions are not chapter facts). */
export const IMAGES_HEADING = { zh: "圖像", en: "Images" };
const isImagesHeading = (text: string): boolean =>
  [IMAGES_HEADING.zh, IMAGES_HEADING.en, "图像"].some(name => name.toLowerCase() === text.trim().toLowerCase());
/** A sources heading, also with a trailing full-width or ASCII colon ("來源：", which a model writes); the shared alias list stays exact. */
const isSourcesHeading = (text: string): boolean => isNewSourcesHeading(text.replace(/[：:][ \t]*$/, ""));
const isSystemSection = (text: string): boolean =>
  isResearchNotesHeading(text) || isUpdateLogHeading(text) || isSourcesHeading(text) || isOpenQuestionsHeading(text);

/**
 * The first "### 圖像" section in the exact form the system writes (level 3; its body is only pairs of an `![..](https://..)` line and one
 * plain caption line, blank lines between). A same-named heading with anything else under it is the author's text and is not found.
 */
function findImageSection(lines: string[]): { at: number; end: number } | undefined {
  const fenced = fencedLines(lines);
  for (let from = 0; ;) {
    const s = findSection(lines, fenced, (text, level) => level === 3 && isImagesHeading(text), from);
    if (!s) return undefined;
    // A hidden work-record callout after the pictures is no part of the section.
    const hidden = hiddenRanges(lines, fenced).find(range => range.start > s.at && range.start < s.end);
    if (hidden) s.end = hidden.start;
    const body = lines
      .slice(s.at + 1, s.end)
      .map(l => l.replace(/\r$/, ""))
      .filter(l => l.trim());
    const ok =
      body.length > 0 &&
      body.length % 2 === 0 &&
      body.every((l, i) =>
        i % 2 === 0 ? /^!\[[^\]]*\]\(https:\/\/\S+\)$/.test(l) : !/!\[|^\s*(#|[-*+>]|\d+[.)])|<!--/.test(l)
      );
    if (ok) return s;
    from = s.at + 1;
  }
}

/** Where a picture block goes in a Detail: between the chapter text and its first Sources section (else the first Open questions, Research notes or Update log section, else the end). */
function withImageBlock(lines: string[], block: string): string {
  const fenced = fencedLines(lines);
  const sources = findSection(lines, fenced, text => isSourcesHeading(text));
  const other = findSection(
    lines,
    fenced,
    text => isOpenQuestionsHeading(text) || isResearchNotesHeading(text) || isUpdateLogHeading(text)
  );
  const hidden = hiddenRanges(lines, fenced)[0];
  const at = Math.min(sources?.at ?? lines.length, other?.at ?? lines.length, hidden?.start ?? lines.length);
  const head = lines.slice(0, at).join("\n").replace(/\s+$/, "");
  const tail = lines.slice(at).join("\n");
  return `${head ? `${head}\n\n` : ""}${block}\n${tail ? `\n${tail}` : ""}`;
}

/**
 * A Detail with its picture section replaced by `section` (the lines after a `### 圖像` / `### Images` heading; null: removed).
 * The section sits between the chapter text and its first Sources section (else the first Open questions, Research notes or
 * Update log section, else the end). Every other line stays as it is.
 */
export function setImageSection(detail: string, section: string | null, language: string): string {
  let lines = detail.split("\n");
  for (;;) {
    const old = findImageSection(lines);
    if (!old) break;
    lines = [...lines.slice(0, old.at), ...lines.slice(old.end)];
  }
  if (section === null) return lines.join("\n");
  const heading = /^zh/i.test(language) ? IMAGES_HEADING.zh : IMAGES_HEADING.en;
  return withImageBlock(lines, `### ${heading}\n\n${section.trim()}`);
}

/**
 * The sources of the placed pictures added to the card's Sources section as list entries (a new section when the card has none), each
 * page address once: an entry whose address the section already holds is skipped, so a repeated fill never doubles a line. The author's
 * own source lines stay as they are. Entries are built by the caller from escaped text.
 */
export function addPictureSources(
  detail: string,
  sources: readonly { href: string; entry: string }[],
  language: string
): string {
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  const cr = detail.includes("\r\n") ? "\r" : "";
  const section = findSection(lines, fenced, text => isSourcesHeading(text));
  const have = section ? lines.slice(section.at, section.end).join("\n") : "";
  const seen = new Set<string>();
  const fresh = sources.filter(({ href }) => {
    const encoded = href.replace(/\(/g, "%28").replace(/\)/g, "%29");
    if (seen.has(href) || have.includes(href) || have.includes(encoded)) return false;
    seen.add(href);
    return true;
  });
  if (!fresh.length) return detail;
  const items = fresh.map(({ entry }) => `- ${entry}${cr}`);
  if (!section)
    return withImageBlock(
      lines,
      `## ${translateNote(language as ContentLanguage, "detail.sources_heading")}\n\n${items.join("\n")}`
    );
  const hidden = hiddenRanges(lines, fenced).find(range => range.start > section.at && range.start < section.end);
  let at = hidden?.start ?? section.end;
  while (at > section.at + 1 && !lines[at - 1].trim()) at--;
  const previous = lines[at - 1].trim();
  const lead = /^[-*+]\s/.test(previous) || at === section.at + 1 ? [] : [cr];
  const tail = at < lines.length && lines[at].trim() ? [cr] : [];
  return [...lines.slice(0, at), ...lead, ...items, ...tail, ...lines.slice(at)].join("\n");
}

/**
 * A rewritten Detail that lost the picture section the card had: the old section (heading and lines exactly as they were) is put
 * back where {@link setImageSection} would put it. A rewrite that has a picture section of its own, or an old Detail without one
 * in the system's form, is returned as it is.
 */
export function carryImageSection(oldDetail: string, newDetail: string): string {
  const oldLines = oldDetail.split("\n");
  const old = findImageSection(oldLines);
  if (!old || findImageSection(newDetail.split("\n"))) return newDetail;
  const block = oldLines.slice(old.at, old.end).join("\n").replace(/\s+$/, "");
  return withImageBlock(newDetail.split("\n"), block);
}

/**
 * The chapter text alone: the Detail without the hidden callouts and the sections the system adds or keeps (Research notes, Update log, Sources, Open questions).
 * The proofread sees and keys on this, so a system line is never taken for the chapter's ending.
 */
export function chapterBody(detail: string): string {
  let lines = withoutHiddenCallouts(detail.split("\n"));
  for (;;) {
    const section = findSection(lines, fencedLines(lines), text => isSystemSection(text)) ?? findImageSection(lines);
    if (!section) break;
    lines = [...lines.slice(0, section.at), ...lines.slice(section.end)];
  }
  return lines.join("\n").replace(/\s+$/, "");
}

/** The line where the chapter text ends: the first system section, the picture section or the first hidden callout (the end when none). */
function chapterTextEnd(lines: string[]): number {
  const fenced = fencedLines(lines);
  return Math.min(
    findSection(lines, fenced, text => isSystemSection(text))?.at ?? lines.length,
    findImageSection(lines)?.at ?? lines.length,
    hiddenRanges(lines, fenced)[0]?.start ?? lines.length
  );
}

/**
 * Whether the chapter text of a Detail is one block that {@link replaceChapterBody} can replace without losing or repeating a line:
 * what {@link chapterBody} reads is exactly what stands before the first system section, picture section or hidden callout. A system
 * heading (Sources, Open questions) or a hidden callout in the middle of the text makes it false: the lines after it are not "the end".
 */
export function chapterTextIsOneBlock(detail: string): boolean {
  const lines = detail.split("\n");
  return chapterBody(detail) === lines.slice(0, chapterTextEnd(lines)).join("\n").replace(/\s+$/, "");
}

/**
 * A Detail with its chapter text replaced by `body`: the chapter text is everything before the first system section (Research notes,
 * Update log, Sources, Open questions), the picture section or the first hidden callout. Everything from there on stays byte for byte,
 * so the sources, the pictures section and the hidden records survive. A Detail with none of those is all chapter text.
 */
export function replaceChapterBody(detail: string, body: string): string {
  const lines = detail.split("\n");
  const at = chapterTextEnd(lines);
  const head = body.replace(/\s+$/, "");
  if (at >= lines.length) return `${head}${/\s+$/.exec(detail)?.[0] ?? ""}`;
  return `${head ? `${head}\n\n` : ""}${lines.slice(at).join("\n")}`;
}

/**
 * The text of the reader-visible callouts of a Detail that {@link chapterBody} leaves out (a `[!note]`/`[!question]` box the author put
 * under the Sources section, live v6): not the pipeline's own `vam-*` callouts, not a box the chapter text already holds. The research-voice
 * check reads these too, since a reader sees them. Quote prefixes removed, one box per paragraph; "" when there is none.
 */
export function readerCallouts(detail: string): string {
  const lines = withoutHiddenCallouts(detail.split("\n"));
  const body = chapterBody(detail);
  return calloutBlocks(lines, fencedLines(lines), 0, lines.length)
    .filter(block => !/^[ \t]{0,3}>[ \t]?\[!\s*vam-/i.test(bare(lines[block.start])))
    .map(block => lines.slice(block.start, block.end).join("\n"))
    .filter(text => !body.includes(text))
    .map(text => unquoted(text).replace(/\r/g, "").trim())
    .join("\n\n");
}

const IMAGE_ONLY_LINE = /^\s*(?:(?:!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\])\s*)+$/;

/**
 * Per line of a whole note text: true where the visible chapter text stands (the lines a reader's note may be put on). Not in it: anything
 * outside the Detail block, code fences, the hidden work records and the program's own callouts, headings, picture-only lines and the
 * sections the system adds (research notes, update log, sources, open questions, the pictures section). Same rules as {@link chapterBody}.
 */
export function chapterTextMask(lines: string[]): boolean[] {
  const mask = lines.map(() => false);
  const start = lines.findIndex(line => line.trim() === DETAIL_START);
  const end = start < 0 ? -1 : lines.findIndex((line, i) => i > start && line.trim() === DETAIL_END);
  if (start < 0 || end < 0) return mask;
  let index = lines.slice(start + 1, end).map((_, i) => start + 1 + i);
  let cur = index.map(i => lines[i]);
  const drop = (from: number, to: number): void => {
    index = [...index.slice(0, from), ...index.slice(to)];
    cur = [...cur.slice(0, from), ...cur.slice(to)];
  };
  const fenced = fencedLines(cur);
  const gone = [
    ...hiddenRanges(cur, fenced),
    ...programCalloutRanges(cur, fenced).map(({ start: from, end: to }) => ({ start: from, end: to }))
  ];
  const keep = cur.map((_, i) => !gone.some(range => i >= range.start && i < range.end));
  index = index.filter((_, i) => keep[i]);
  cur = cur.filter((_, i) => keep[i]);
  for (;;) {
    const section = findSection(cur, fencedLines(cur), text => isSystemSection(text)) ?? findImageSection(cur);
    if (!section) break;
    drop(section.at, section.end);
  }
  const code = fencedLines(cur);
  cur.forEach((line, i) => {
    const text = bare(line);
    mask[index[i]] = !code[i] && !HEADING.test(text) && !IMAGE_ONLY_LINE.test(text);
  });
  return mask;
}

const REFERENCE_START = "<!-- visual-agent-map:references:start -->";
const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const DETAIL_END = "<!-- visual-agent-map:detail:end -->";

/** The Detail block of a whole note (between the managed markers); undefined when the note has none. */
export function detailBlockOf(content: string): string | undefined {
  const start = content.indexOf(DETAIL_START);
  const end = content.indexOf(DETAIL_END, start + 1);
  return start < 0 || end < 0 ? undefined : content.slice(start + DETAIL_START.length, end);
}

/** Per line: true where a heading must not be read: the frontmatter, the Detail block (unless `withDetail` is false) and code fences. */
function protectedLines(lines: string[], withDetail = true): boolean[] {
  const flags = fencedLines(lines);
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      for (let k = 0; k <= i; k++) flags[k] = true;
      if (lines[i].trim() === "---") break;
    }
  }
  let inDetail = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === DETAIL_START) inDetail = true;
    if (inDetail && withDetail) flags[i] = true;
    if (lines[i].trim() === DETAIL_END) inDetail = false;
  }
  return flags;
}

/**
 * The note's proofread result set to `body` as a hidden callout `> [!vam-book]- <heading>` (any language's heading of it is found; the new
 * title is `heading`): an existing hidden proof callout is replaced in place; an older `## <heading>` section is replaced by the callout (it is the
 * heading and the `- ` lines right after it, so any other text that follows it stays); else the callout is added before the reference-links block,
 * else at the end. A blank line stands before and after it. The Detail block, the frontmatter and everything else stay byte for byte.
 */
export function replaceProofSection(content: string, heading: string, body: string): string {
  const lines = content.split("\n");
  const flags = protectedLines(lines);
  const names = new Set(NOTE_LANGUAGES.map(locale => translate(locale, "detail.book_proof_heading").trim()));
  const entry = `> [!${HIDDEN_CALLOUT}]- ${heading}\n${quoteAll(body.trim())}`;
  const join = (before: string, after: string): string => {
    const lead = before && !before.endsWith("\n") ? `${before}\n\n` : before ? `${before}\n` : "";
    return `${lead}${entry}${after ? `\n\n${after}` : "\n"}`;
  };
  const callout = hiddenRanges(lines, flags).find(range => {
    const title = /^>[ \t]?\[![^\]]+\][+-]?[ \t]*(.*?)[ \t]*$/.exec(bare(lines[range.start]))?.[1] ?? "";
    return names.has(title);
  });
  if (callout)
    return join(lines.slice(0, callout.start).join("\n"), lines.slice(callout.end).join("\n").replace(/^\s+/, ""));
  const found = findSection(lines, flags, (text, level) => level === 2 && names.has(text.trim()));
  if (found) {
    // The old section is what this function wrote: its heading and the `- ` list lines right after it. Any other text (the owner's, another heading, a marker, a callout) ends it and stays.
    // At most one blank line after the heading, then the consecutive `- ` lines; anything after a later blank line (even a `- ` list) is the owner's and stays.
    let end = found.at + 1;
    if (end < found.end && !lines[end].trim()) end++;
    while (end < found.end && /^- /.test(lines[end])) end++;
    while (end > found.at + 1 && !lines[end - 1].trim()) end--;
    return join(lines.slice(0, found.at).join("\n"), lines.slice(end).join("\n").replace(/^\s+/, ""));
  }
  const marker = lines.findIndex((line, i) => !flags[i] && line.trim() === REFERENCE_START);
  if (marker >= 0) {
    const before = lines.slice(0, marker).join("\n").replace(/\s+$/, "");
    return `${before ? `${before}\n\n` : ""}${entry}\n\n${lines.slice(marker).join("\n")}`;
  }
  const base = content.replace(/\s+$/, "");
  return `${base ? `${base}\n\n` : ""}${entry}\n`;
}

/** "Nothing new" sentences the app and its prompts write into an empty section, in every language (without the final full stop). */
const PLACEHOLDERS = (): Set<string> =>
  new Set([
    ...NOTE_LANGUAGES.map(locale => translate(locale, "note.no_new_information").replace(/[.。]$/, "")),
    "No new content this time",
    "本次無新增內容"
  ]);

/**
 * A text without its `###`-or-deeper sections that hold nothing but the "no new information" sentence (heading and sentence both
 * go). A section with any other text or a sub-section, a title, the frontmatter and code are never touched.
 */
export function dropPlaceholderSections(content: string): string {
  const placeholders = PLACEHOLDERS();
  let lines = content.split("\n");
  for (let from = 0; ;) {
    // The Detail block is where these sections live, so only the frontmatter and code are protected here.
    const flags = protectedLines(lines, false);
    const hit = findSection(lines, flags, (_, level) => level >= 3, from);
    if (!hit) break;
    // The section ends at the app's own marker comment (the Detail block's end), which is never part of it.
    let end = hit.end;
    for (let i = hit.at + 1; i < hit.end; i++)
      if (lines[i].trim().startsWith("<!-- visual-agent-map:")) {
        end = i;
        break;
      }
    const body = lines
      .slice(hit.at + 1, end)
      .join("\n")
      .trim();
    if (!placeholders.has(body.replace(/[.。]$/, ""))) {
      from = hit.at + 1;
      continue;
    }
    lines = [...lines.slice(0, hit.at), ...lines.slice(end)];
    if (hit.at > 0 && !lines[hit.at - 1]?.trim() && !lines[hit.at]?.trim()) lines.splice(hit.at, 1);
    from = Math.max(0, hit.at - 1);
  }
  return lines.join("\n");
}

/** A whole note text with its Detail block (between the managed markers) replaced by `detail`; a note without the block is returned as it is. */
export function replaceDetailBlock(content: string, detail: string): string {
  const start = content.indexOf(DETAIL_START);
  const end = content.indexOf(DETAIL_END, start + 1);
  if (start < 0 || end < 0) return content;
  return content.slice(0, start + DETAIL_START.length) + detail + content.slice(end);
}

// ---- the automatic expansion of a too-short chapter ---------------------------------------------------------------------------------

/**
 * One change the author returns for a too-short chapter: new text put after an existing heading's section (no heading, or one the
 * chapter does not have: before the chapter's last section, so its ending stays last), or one passage of the chapter replaced word for word.
 */
export type ChapterEdit =
  { kind: "insert"; after?: string; text: string } | { kind: "replace"; find: string; text: string };
const EDIT_HEAD = /^[ \t]*@@[ \t]*(insert|replace|with)\b(?:[ \t]+after\b)?[ \t]*[:：]?[ \t]*(.*?)[ \t]*$/i;
const blockText = (lines: readonly string[]): string =>
  lines
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .replace(/\s+$/, "");

/** The change blocks of an expansion answer (`@@insert [after: heading]`, `@@replace` … `@@with` …); undefined when the text has no block line at all. Text before the first block is ignored. */
export function parseChapterEdits(text: string): ChapterEdit[] | undefined {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (!lines.some(line => EDIT_HEAD.test(line))) return undefined;
  const edits: ChapterEdit[] = [];
  let open:
    | { kind: "insert"; after: string; lines: string[] }
    | { kind: "replace"; find: string[]; lines?: string[] }
    | undefined;
  const close = (): void => {
    if (open?.kind === "insert") {
      const body = blockText(open.lines);
      if (body) edits.push({ kind: "insert", ...(open.after ? { after: open.after } : {}), text: body });
    } else if (open?.kind === "replace" && open.lines) {
      const find = open.find.join("\n").trim();
      if (find) edits.push({ kind: "replace", find, text: blockText(open.lines) });
    }
    open = undefined;
  };
  for (const line of lines) {
    const m = EDIT_HEAD.exec(line);
    const kind = m?.[1].toLowerCase();
    if (kind === "insert") {
      close();
      open = { kind: "insert", after: m?.[2] ?? "", lines: [] };
    } else if (kind === "replace") {
      close();
      open = { kind: "replace", find: m?.[2] ? [m[2]] : [] };
    } else if (kind === "with") {
      if (open?.kind === "replace" && !open.lines) open.lines = m?.[2] ? [m[2]] : [];
    } else if (open?.kind === "insert") open.lines.push(line);
    else if (open?.kind === "replace") (open.lines ?? open.find).push(line);
  }
  close();
  return edits;
}

/** Per line of a Detail: true where the chapter text stands (headings and blank lines included); not the hidden records, the program's callouts or the system's sections. */
function chapterRegion(lines: string[]): boolean[] {
  const fenced = fencedLines(lines);
  const region = lines.map(() => true);
  const drop = (start: number, end: number): void => {
    for (let i = start; i < end; i++) region[i] = false;
  };
  for (const range of [...hiddenRanges(lines, fenced), ...programCalloutRanges(lines, fenced)])
    drop(range.start, range.end);
  for (let from = 0; ;) {
    const section = findSection(lines, fenced, text => isSystemSection(text), from);
    if (!section) break;
    drop(section.at, section.end);
    from = section.at + 1;
  }
  const images = findImageSection(lines);
  if (images) drop(images.at, images.end);
  return region;
}
const headingKey = (text: string): string =>
  text
    .replace(/^[ \t]*#{1,6}[ \t]+/, "")
    .replace(/[ \t]*#*[ \t]*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Where an insertion goes: the end of the named heading's section (never after the closing paragraph), else before the chapter's last heading (or its last paragraph). */
function insertAt(lines: string[], after: string | undefined): number {
  const region = chapterRegion(lines);
  const fenced = fencedLines(lines);
  const level = (i: number): number => (region[i] && !fenced[i] ? (HEADING.exec(bare(lines[i]))?.[1].length ?? 0) : 0);
  const heads = lines.map((_, i) => i).filter(i => level(i) > 0);
  const named = after ? heads.find(i => headingKey(bare(lines[i])) === headingKey(after)) : undefined;
  const text = lines.map((_, i) => i).filter(i => region[i] && lines[i].trim());
  // The closing paragraph: the last ordinary prose paragraph of the chapter text. Images, embeds, quotes/callouts and fenced code are not
  // prose (skipped); a heading ends the search. The paragraph starts after the previous blank line, heading, fence or non-prose line.
  const prose = (i: number): boolean =>
    region[i] && !fenced[i] && !!lines[i].trim() && level(i) === 0 && !/^[ \t]*(?:!\[|>)/.test(bare(lines[i]));
  let closing: number | undefined;
  for (let i = text.length - 1; i >= 0; i--) {
    if (level(text[i]) > 0) break;
    if (!prose(text[i])) continue;
    closing = text[i];
    while (closing > 0 && prose(closing - 1)) closing--;
    break;
  }
  if (named !== undefined) {
    const own = level(named);
    let end = lines.length;
    for (let j = named + 1; j < lines.length; j++)
      if (!region[j] || (level(j) > 0 && level(j) <= own)) {
        end = j;
        break;
      }
    return closing !== undefined && end > closing ? closing : end;
  }
  if (!text.length) {
    const outside = region.indexOf(false);
    return outside < 0 ? lines.length : outside;
  }
  const last = heads[heads.length - 1];
  if (last !== undefined && last > text[0]) return last;
  let k = text[text.length - 1];
  while (k > 0 && region[k - 1] && lines[k - 1].trim()) k--;
  return k;
}

/**
 * A Detail with the change blocks put in by the program: every exact passage of whole lines replaced once (only inside the chapter text), then every
 * insertion placed. The hidden records, the program's callouts, the picture section and the system's sections stay as they are.
 */
export function applyChapterEdits(
  detail: string,
  edits: readonly ChapterEdit[]
): { detail: string; applied: number; mismatched: number } {
  const crlf = detail.includes("\r\n");
  let text = crlf ? detail.replace(/\r\n/g, "\n") : detail;
  let applied = 0;
  let mismatched = 0;
  for (const edit of edits) {
    if (edit.kind !== "replace") continue;
    const region = chapterRegion(text.split("\n"));
    const before = applied;
    for (let from = 0; ;) {
      const at = text.indexOf(edit.find, from);
      if (at < 0) break;
      const first = text.slice(0, at).split("\n").length - 1;
      const count = edit.find.split("\n").length;
      const end = at + edit.find.length;
      // Whole lines only: a passage that starts or ends inside a line could join text into a new marker or image.
      const whole = (at === 0 || text[at - 1] === "\n") && (end === text.length || text[end] === "\n");
      if (whole && region.slice(first, first + count).every(Boolean)) {
        text = text.slice(0, at) + edit.text + text.slice(at + edit.find.length);
        applied++;
        break;
      }
      from = at + 1;
    }
    if (applied > before) continue;
    // No exact copy: the same whole lines with their whitespace normalised (the author re-spaced a sentence it quoted, live v5).
    const lines = text.split("\n");
    const want = edit.find.split("\n").map(spaceKey);
    const at = want.some(Boolean)
      ? lines.findIndex(
          (_, i) =>
            i + want.length <= lines.length && want.every((key, k) => region[i + k] && spaceKey(lines[i + k]) === key)
        )
      : -1;
    if (at < 0) {
      mismatched++;
      continue;
    }
    text = [...lines.slice(0, at), ...edit.text.split("\n"), ...lines.slice(at + want.length)].join("\n");
    applied++;
  }
  for (const edit of edits) {
    if (edit.kind !== "insert") continue;
    const lines = text.split("\n");
    const p = insertAt(lines, edit.after);
    let a = p;
    while (a > 0 && !lines[a - 1].trim()) a--;
    let b = p;
    while (b < lines.length && !lines[b].trim()) b++;
    const tail = b < lines.length ? ["", ...lines.slice(b)] : [""];
    text = [...lines.slice(0, a), ...(a > 0 ? [""] : []), ...edit.text.split("\n"), ...tail].join("\n");
    applied++;
  }
  return { detail: crlf ? text.replace(/\n/g, "\r\n") : text, applied, mismatched };
}
const spaceKey = (line: string): string => line.replace(/\s+/g, " ").trim();

/** Letters and digits only (NFKC, lower case): how an echoed line is compared with the request text. */
const echoKey = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
/** The shortest line (letters and digits) that counts as a copy of the request text: a short phrase may well be the chapter's own. */
const ECHO_MIN = 12;
/** A whole-line note in brackets that talks about the chapter's structure or where the new text goes (the author's note to the program, never prose). */
const META_NOTE = /^[\s*_>]*[（(]([^（）()]*)[）)][\s*_]*$/u;
const META_SELF = /本章|本節|本段|章節|以下|上述|this chapter|this section|the chapter|below|above/i;
const META_PLACE =
  /標題|結構|新增|插入|放在|接在|段落|heading|structure|insert|placed|placement|new (?:text|paragraphs?|sections?)|blocks?/i;
/** The plan's per-slot search part (`｜英文搜尋詞：a, b`, zh-CN `英文搜索词`, en `Search terms:`): author-prompt text, never chapter text or part of a marker. */
export const SEARCH_TERMS_SEGMENT = /[｜|]\s*(?:英文搜[尋寻索]詞|英文搜[尋寻索]词|Search terms)\s*[：:]/i;
/** `text` with a search-terms segment cut off from its start to the end (or to the marker's closing `〕`). */
export function stripSearchTerms(text: string): string {
  return text.replace(/\s*[｜|]\s*(?:英文搜[尋寻索]詞|英文搜[尋寻索]词|Search terms)\s*[：:][^〕〔\n]*/gi, "");
}
/**
 * The lines of a change block that are the request echoed back or a note about the edit itself, not chapter text: a line whose letters
 * and digits are a copy of the request text actually sent (`sent`, its chapter data left out), or a bracketed note about the chapter's
 * structure or where the text goes (the 2026-11-20 run saved 「（本章結構以既有標題為準，以下新增段落接在章節正文各處；若找不到對應標題，請放在結語之前。）」).
 */
export function isEchoedLine(line: string, sent: string): boolean {
  if (SEARCH_TERMS_SEGMENT.test(line)) return true;
  const note = META_NOTE.exec(line)?.[1];
  if (note !== undefined && META_SELF.test(note) && META_PLACE.test(note)) return true;
  const key = echoKey(line);
  return key.length >= ECHO_MIN && echoKey(sent).includes(key);
}
const dropEchoes = (text: string, sent: string, stats?: ExpandStats): string =>
  text
    .split("\n")
    .filter(line => !(isEchoedLine(line, sent) && (stats ? ++stats.echo : true)))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * A line that only says the answer adds nothing (the 2026-11-20 v4 run put the model's 「本次無新增內容。」 into the intro as prose):
 * 「本次無新增內容」「無需修改」「本章没有新增内容」 "No new content." "Nothing to add.", brackets, quotes and end marks aside.
 */
export function isNoOpLine(line: string): boolean {
  const text = line
    .trim()
    .replace(/^[>\s*_（(「『"'-]+|[\s。．.!！）)」』"'*_]+$/gu, "")
    .trim();
  if (!text || Array.from(text).length > 40) return false;
  return (
    /^(?:本次|此次|這次|这次|本章|本節|本节|這裡|这里)?(?:並|并)?(?:無|无|沒有|没有|不需|不須|无需|無需|毋須|毋须|不用|未)(?:任何)?(?:新增|新的|需要|要|作)?(?:的)?(?:內容|内容|修改|修正|更動|更动|更改|補充|补充|變更|变更|調整|调整|改動|改动)(?:之處|之处)?(?:可(?:新增|補充|补充))?$/u.test(
      text
    ) ||
    /^(?:there is |there are )?(?:no (?:new content|new text|additions?|changes?|edits?)(?: (?:is |are )?(?:needed|required|necessary|to add|this time))?|nothing (?:new )?to (?:add|change))$/i.test(
      text
    )
  );
}
const dropNoOps = (text: string, stats?: ExpandStats): string =>
  text
    .split("\n")
    .filter(line => !(isNoOpLine(line) && (stats ? ++stats.noop : true)))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A heading that says nothing of its own: a supplement, the small details, what the preview did not finish (the v4 run's 「土壤與容器：預告裡沒講完的小細節」). */
const GENERIC_HEADING =
  /預告|预告|沒講完|没讲完|未講完|未讲完|小細節|小细节|(?:^|[:：、\s])(?:補充|补充)(?:說明|说明|資料|资料|內容|内容)?$|^(?:其他|其它|更多細節|更多细节|補遺|补遗)$|^(?:more details|additional (?:notes?|details?|information)|miscellaneous|extra notes?|other notes?)$/iu;
export const isGenericHeading = (heading: string): boolean =>
  GENERIC_HEADING.test(
    heading
      .replace(/^[ \t]*#{1,6}[ \t]+/, "")
      .replace(/[ \t]*#*[ \t]*$/, "")
      .trim()
  );
/** Where an expansion stands in the book: the chapter's role and the other chapters' titles (what it must not cover). */
export interface ExpandScope {
  role?: BookRole;
  others?: readonly string[];
}
const PREVIEW_WORD = /預告|预告/u;
/** The most new sections (a heading and its text) one expansion may add to a chapter. */
export const MAX_INSERTED_SECTIONS = 3;
/**
 * The new text of one insertion with what does not deepen the chapter left out: a section (heading and its paragraphs) whose heading is
 * generic or repeats a heading the chapter has (or an earlier insertion added); for an intro or closing chapter also a section that
 * names another chapter (heading or text) or previews, and a paragraph outside a section that does. `seen` collects the heading keys kept.
 * At most `cap.left` new sections are kept over the whole answer; the rest are dropped and counted in `cap.dropped`.
 */
function keepOwnSections(
  text: string,
  seen: Set<string>,
  scope: ExpandScope,
  cap: { left: number; dropped: number },
  stats: ExpandStats
): string {
  const guide = scope.role === "intro" || scope.role === "closing";
  const others = scope.others ?? [];
  const names = (part: string): boolean => PREVIEW_WORD.test(part) || sentenceNamesChapters(part, others).length > 0;
  const lines = text.split("\n");
  const out: string[] = [];
  let lead: string[] = [];
  const flushLead = (): void => {
    const paragraphs = lead.join("\n").split(/\n[ \t]*\n/);
    out.push(
      ...paragraphs
        .filter(paragraph => !(guide && names(paragraph) && ++stats.scope))
        .join("\n\n")
        .split("\n")
    );
    lead = [];
  };
  for (let i = 0; i < lines.length;) {
    if (!HEADING.test(lines[i])) {
      lead.push(lines[i]);
      i++;
      continue;
    }
    flushLead();
    let end = i + 1;
    while (end < lines.length && !HEADING.test(lines[end])) end++;
    const heading = lines[i];
    const section = lines.slice(i, end);
    const key = headingKey(heading);
    const bad = seen.has(key)
      ? ++stats.repeat
      : isGenericHeading(heading)
        ? ++stats.generic
        : guide && (!!headingNamesChapter(heading, others) || names(section.join("\n")))
          ? ++stats.scope
          : 0;
    if (!bad && cap.left <= 0) cap.dropped++;
    else if (!bad) {
      cap.left--;
      seen.add(key);
      out.push(...section);
    }
    i = end;
  }
  flushLead();
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
/** The heading keys of a Detail's chapter text (what an inserted heading must not repeat). */
function chapterHeadingKeys(detail: string): Set<string> {
  const lines = detail.replace(/\r\n?/g, "\n").split("\n");
  const region = chapterRegion(lines);
  const fenced = fencedLines(lines);
  return new Set(lines.filter((line, i) => region[i] && !fenced[i] && HEADING.test(line)).map(headingKey));
}

/**
 * A Detail with the self-contained process notes taken out of its chapter text (after the automatic fix, when the author left a flagged
 * sentence such as 「現有資料不足，我沒有查到可靠的官方建議，所以這裡只分享常見的家庭做法，請當作參考。」): each sentence that is only a process
 * note ({@link isProcessNoteSentence}) goes; a line left empty goes. Headings, hidden records, callouts, pictures and system sections
 * stay. A sentence that carries a fact (a number, a link) stays, so the proofread flags it again and the chapter needs a person.
 */
export function dropProcessNotes(detail: string): { detail: string; removed: string[] } {
  const crlf = detail.includes("\r\n");
  const lines = (crlf ? detail.replace(/\r\n/g, "\n") : detail).split("\n");
  const region = chapterRegion(lines);
  const fenced = fencedLines(lines);
  const removed: string[] = [];
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sentences = region[i] && !fenced[i] && !HEADING.test(line) ? sentencesOf(line) : [];
    if (!sentences.some(isProcessNoteSentence)) {
      out.push(line);
      continue;
    }
    const prefix = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/.exec(line)?.[0] ?? "";
    const rest = sentencesOf(line.slice(prefix.length));
    removed.push(...rest.filter(isProcessNoteSentence));
    const kept = rest
      .filter(sentence => !isProcessNoteSentence(sentence))
      .join(/\p{Script=Han}/u.test(line) ? "" : " ");
    if (kept) out.push(prefix + kept);
    // A line left empty goes with the blank line after it, so no double blank is left.
    else if (i + 1 < lines.length && !lines[i + 1].trim() && (!out.length || !out[out.length - 1].trim())) i++;
  }
  if (!removed.length) return { detail, removed };
  const text = out.join("\n");
  return { detail: crlf ? text.replace(/\n/g, "\r\n") : text, removed };
}

/**
 * What one in-place redo did with the author's answer, for its log line: blocks parsed and applied, and what was left out per rule
 * (echoed request lines, "nothing added" lines, generic or repeated headings, sections or paragraphs about another chapter in an
 * intro or closing, replacements whose lines were not found, sections over the cap, research-voice or vague-source sentences).
 */
export interface ExpandStats {
  parsed: number;
  applied: number;
  echo: number;
  noop: number;
  generic: number;
  repeat: number;
  scope: number;
  mismatch: number;
  cap: number;
  voice: number;
}
export const emptyExpandStats = (): ExpandStats => ({
  parsed: 0,
  applied: 0,
  echo: 0,
  noop: 0,
  generic: 0,
  repeat: 0,
  scope: 0,
  mismatch: 0,
  cap: 0,
  voice: 0
});
/**
 * New text without its research-voice or vague-source sentences (live v5: 6 of 7 vague attributions came in with the expansion):
 * each such sentence of a non-heading line goes, a line left empty goes; `stats.voice` counts them. Fenced lines stay.
 */
function dropVoiceSentences(text: string, stats: ExpandStats): string {
  const lines = text.split("\n");
  const fenced = fencedLines(lines);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenced[i] || HEADING.test(line) || !researchVoiceHits(line).length) {
      out.push(line);
      continue;
    }
    const prefix = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/.exec(line)?.[0] ?? "";
    const rest = sentencesOf(line.slice(prefix.length));
    const kept = rest.filter(sentence => !(researchVoiceHits(sentence).length && ++stats.voice));
    // A hit that spans sentences (none of them alone matches): the whole line goes.
    if (kept.length === rest.length) {
      stats.voice++;
      continue;
    }
    if (kept.length) out.push(prefix + kept.join(/\p{Script=Han}/u.test(line) ? "" : " "));
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The automatic redo of a chapter, done by the program: the author's answer (`newDetail`, already cleaned) carries only change blocks,
 * which go into the chapter as it was (`oldDetail`); the source entries the answer added join the chapter's Sources section. Lines that
 * echo the request (`sent`, see {@link isEchoedLine}) or only say nothing was added ({@link isNoOpLine}) are left out of every block, and an
 * insertion keeps only the sections that deepen this chapter (see `keepOwnSections`; `scope` is its role and the other chapters' titles). Undefined when no block applies (an answer with no
 * block line, or blocks that match nothing): the caller keeps the chapter as it was; a whole chapter is never put in.
 * At most {@link MAX_INSERTED_SECTIONS} new sections go in per answer (live v5: one expand added many); `dropped` counts the rest.
 */
export function expandChapterDetail(
  oldDetail: string,
  newDetail: string,
  language: string,
  sent = "",
  scope: ExpandScope = {},
  stats: ExpandStats = emptyExpandStats()
): { detail: string; applied: number; dropped: number } | undefined {
  const parsed = parseChapterEdits(chapterBody(newDetail));
  if (!parsed) return undefined;
  stats.parsed = parsed.length;
  const seen = chapterHeadingKeys(oldDetail);
  const cap = { left: MAX_INSERTED_SECTIONS, dropped: 0 };
  const edits = parsed.flatMap((edit): ChapterEdit[] => {
    const plain = dropVoiceSentences(dropNoOps(dropEchoes(edit.text, sent, stats), stats), stats);
    const text = edit.kind === "insert" ? keepOwnSections(plain, seen, scope, cap, stats) : plain;
    // An insertion that was only an echo is no insertion; a replacement that became empty would delete the passage, so it goes too.
    if (!text && (edit.kind === "insert" || edit.text.trim())) return [];
    return [{ ...edit, text }];
  });
  stats.cap = cap.dropped;
  const done = applyChapterEdits(oldDetail, edits);
  stats.applied = done.applied;
  stats.mismatch = done.mismatched;
  if (!done.applied) return undefined;
  const lines = newDetail.split("\n");
  const section = findSection(lines, fencedLines(lines), text => isSourcesHeading(text));
  const sources = section
    ? lines.slice(section.at + 1, section.end).flatMap(line => {
        const entry = /^[ \t]*[-*+][ \t]+(.+?)\s*$/.exec(line)?.[1];
        const href = entry ? /https:\/\/[^\s)<>\]]+/.exec(entry)?.[0] : undefined;
        return entry && href ? [{ href, entry }] : [];
      })
    : [];
  return {
    detail: sources.length ? addPictureSources(done.detail, sources, language) : done.detail,
    applied: done.applied,
    dropped: cap.dropped
  };
}
