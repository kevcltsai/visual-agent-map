import { LEGACY_REGION_BEGIN, LEGACY_REGION_END } from "./legacy-ai-card";
import { isPlaceholder } from "./note-placeholder";
import {
  isNoteLanguage,
  NOTE_HEADING_SETS,
  translate,
  uiLanguageOfHeadings,
  type NoteHeadingName,
  type NoteHeadings,
  type NoteLanguage,
  type UiLanguage
} from "../i18n";
import { sourcesHeadingKeys, standardTemplate, type DetailTemplate } from "../ai/detail-templates";
import { fencedLines } from "../ai/markdown-blocks";
import { neutralizeAiMarkdown } from "../ai/markdown-neutralize";
import { contentHash } from "./content-hash";
import { managedSectionValue } from "../note-values";
import { dedupeImageEmbeds, imageKey, imageKeysIn } from "./image-keys";
import { readCoverBlock, stripCoverBlock } from "./book-pipeline/cover-block";

export const REFERENCE_START = "<!-- visual-agent-map:references:start -->";
export const REFERENCE_END = "<!-- visual-agent-map:references:end -->";
export const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const DETAIL_END = "<!-- visual-agent-map:detail:end -->";
/**
 * The AIM open-items marker of a conclusion note. It is saved right after the Detail block, so Detail holds only what
 * the reader reads; `readNote` hands it back at the end of `detail`, where the AIM code and older notes keep it.
 */
const OPEN_ITEMS_MARKER = /(?<!\n)\n*^<!--\s*aim-open-items\s+\[[^\n]*\]\s*-->[ \t]*$/m;
export function splitOpenItems(value: string): { text: string; marker: string } {
  const match = OPEN_ITEMS_MARKER.exec(value);
  return match
    ? {
        text: (value.slice(0, match.index) + value.slice(match.index + match[0].length)).trim(),
        marker: match[0].trim()
      }
    : { text: value, marker: "" };
}
type NoteSection =
  | "Thinking Origin"
  | "Current Summary"
  | "Prompt"
  | "Rules"
  | "Detail"
  | "Visual References"
  | "Working Findings"
  | "New Findings"
  | "預覽"
  | "Preview"
  | "User Notes";
const SECTION_NAMES: readonly NoteSection[] = [
  "Thinking Origin",
  "Current Summary",
  "Prompt",
  "Rules",
  "Detail",
  "Visual References",
  "Working Findings",
  "New Findings",
  "預覽",
  "Preview",
  "User Notes"
];
const SECTION_HEADING = new RegExp(
  `^##(?=[ \\t]+(?:${SECTION_NAMES.map(name => name.replace(" ", "\\s+")).join("|")})\\s*$)`,
  "gm"
);
/**
 * Text from outside the vault (an imported file, a paste) for a card's Detail: a heading in it named as one of the note's own sections goes
 * one level down. Those sections are found by their heading alone, so "## Rules" in a foreign file would be read as the user's rules to AI.
 */
export const foreignDetail = (text: string): string => text.replace(SECTION_HEADING, "###");
export const noteContentLanguage = (fm: Record<string, unknown>): NoteLanguage | undefined =>
  isNoteLanguage(fm["content-language"]) ? fm["content-language"] : undefined;
export const placeholder = (language: NoteLanguage): string => translate(language, "detail.no_conclusion_yet");
export const previewHeading = (language: NoteLanguage): NoteSection =>
  translate(language, "detail.preview") as NoteSection;

/**
 * Managed section headings in the note's own language (C8). Every function of this module works with the English
 * names; `decodeCalloutSections` turns a localized heading back into its English name when it reads a note, and
 * `localizeHeadings` writes it in the note's heading set again. The sets live in the language registry
 * (`noteHeadings`), not in the dictionaries: they are note format, and every registered set is always read.
 */
export const CANONICAL_HEADINGS: NoteHeadings = Object.freeze(
  Object.fromEntries(Object.keys(NOTE_HEADING_SETS[0]).map(name => [name, name])) as Record<NoteHeadingName, string>
);
export const isCanonical = (set: NoteHeadings): boolean => set.Detail === CANONICAL_HEADINGS.Detail;
/**
 * The heading set a note is already written with, read from its managed Detail heading (the `## ` heading right
 * before the Detail start marker) alone; undefined when it has no marker, unless the user (or a tool) removed the
 * markers of a localized note: then a localized set whose Detail and Current Summary headings are both there (outside
 * fenced code) and no English managed heading is adopted, so such a note keeps decoding and does not gain a second pair. Any other heading there reads as English, so
 * a user's own heading that happens to read like a localized one is never taken for a managed section in older notes.
 */
function markerlessHeadingSet(content: string): NoteHeadings | undefined {
  const lines = content.split("\n");
  const code = fencedLines(lines);
  const headings = new Set<string>();
  lines.forEach((line, index) => {
    const text = code[index] ? undefined : /^## (.*[^ \t\n\r\u2028\u2029]|.)[ \t]*\r?$/.exec(line)?.[1];
    if (text !== undefined) headings.add(text);
  });
  if (headings.has("Current Summary") || headings.has("Detail")) return undefined;
  return NOTE_HEADING_SETS.filter(set => !isCanonical(set)).find(
    set => headings.has(set.Detail) && headings.has(set["Current Summary"])
  );
}
export function noteHeadingSet(content: string): NoteHeadings | undefined {
  const start = content.indexOf(DETAIL_START);
  if (start < 0) return markerlessHeadingSet(content);
  const before = content.slice(0, start);
  const heading = [...before.matchAll(/^## (.*[^ \t\n\r\u2028\u2029]|.)[ \t]*\r?$/gm)].at(-1)?.[1];
  const localized = NOTE_HEADING_SETS.filter(set => !isCanonical(set));
  // A Detail heading the user renamed: the summary heading (written right under the title) still names the set.
  const summary = (set: NoteHeadings): boolean =>
    new RegExp(`^## ${set["Current Summary"]}[ \\t]*\\r?$`, "m").test(before) &&
    !/^## Current Summary[ \t]*\r?$/m.test(before);
  return (
    localized.find(set => set.Detail === heading) ??
    (heading === CANONICAL_HEADINGS.Detail ? undefined : localized.find(summary)) ??
    CANONICAL_HEADINGS
  );
}
const SUMMARY_HEADING = new RegExp(
  `^## (?:${NOTE_HEADING_SETS.map(set => set["Current Summary"]).join("|")})[ \\t]*\\r?$`
);
/** Where the summary and its preview stand in a note's text: from the summary heading to the next "## " heading. */
export function summaryRegion(content: string): { from: number; to: number } | null {
  const heading = new RegExp(SUMMARY_HEADING.source, "m").exec(content);
  if (!heading) return null;
  const from = heading.index + heading[0].length;
  const next = content.slice(from).search(/^## /m);
  return { from, to: next < 0 ? content.length : from + next };
}
/** The summary and the preview of a note as far as the AI wrote them (see `aiWordsIn`). */
export interface AiWords {
  summary?: string;
  preview?: string;
}
/**
 * The words of `doc` between `from` and `to` whose tags a replacement keeps: all but the lines the AI itself wrote into the
 * summary or the preview, one of which may be the very tag that hid what follows.
 */
export function oldWordsKept(doc: string, from: number, to: number, ai: AiWords): string {
  const start = summaryRegion(doc)?.from ?? 0;
  const callout = doc.slice(start).search(/^> \[!/m);
  // Each is looked for where it stands: a preview often repeats words of a summary that is the user's.
  const theirs = [
    { words: ai.summary, start },
    { words: ai.preview, start: callout < 0 ? doc.length : start + callout }
  ]
    .flatMap(part =>
      (part.words ?? "")
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => ({ at: doc.indexOf(line, part.start), length: line.length }))
    )
    .filter(found => found.at >= 0)
    .sort((a, b) => a.at - b.at);
  const kept: string[] = [];
  let at = from;
  for (const words of theirs) {
    if (words.at > at) kept.push(doc.slice(at, Math.min(words.at, to)));
    at = Math.max(at, words.at + words.length);
  }
  kept.push(doc.slice(at, Math.max(at, to)));
  return kept.join("\n");
}
/**
 * Fenced-code lines of a note body, the Detail block left out: a fence the Detail text opens and never closes must not
 * turn every section after the block into code (it would hide their headings from decoding and encoding).
 */
function fencedOutsideDetail(lines: string[]): boolean[] {
  let inDetail = false;
  const masked = lines.map(line => {
    if (line.trim() === DETAIL_START) inDetail = true;
    const value = inDetail ? "" : line;
    if (line.trim() === DETAIL_END) inDetail = false;
    return value;
  });
  const code = fencedLines(masked);
  // A fence that runs over the Detail block, over the note's only summary heading or to the end of the note was never
  // closed by its writer: what follows it is still the note.
  const summary = (index: number): boolean => SUMMARY_HEADING.test(lines[index]);
  const summaryOutside = lines.some((_, index) => !code[index] && summary(index));
  for (let from = 0; from < lines.length; from++) {
    if (!code[from]) continue;
    let end = from;
    while (end < lines.length && code[end]) end++;
    const open =
      fencedLines([...masked.slice(from, end), ""])[end - from] ||
      lines
        .slice(from, end)
        .some((line, at) => line.trim() === DETAIL_START || (!summaryOutside && summary(from + at)));
    if (open) code.fill(false, from, end);
    from = end;
  }
  return code;
}
/** The interface language whose headings a note is written with (for tests and diagnostics); English without a marker. */
export function noteHeadingLanguage(content: string): UiLanguage {
  return uiLanguageOfHeadings(noteHeadingSet(content) ?? CANONICAL_HEADINGS);
}
/**
 * The heading set a write gives a note: the one it is written with; a note with no managed section yet (no Detail
 * marker and no English managed heading, such as a bare stub) gets `fallback`, the set of a new note.
 */
export function writtenHeadingSet(content: string, fallback: NoteHeadings): NoteHeadings {
  const set = noteHeadingSet(content);
  if (set) return set;
  return /^## (?:Current Summary|Detail|Prompt|Rules|Working Findings|Thinking Origin)[ \t]*\r?$/m.test(content)
    ? CANONICAL_HEADINGS
    : fallback;
}
/**
 * `language` when the note's headings are that language's set (or it has none of its own), else undefined: an old note may
 * mix English headings with Chinese labels, and such a note is never relabelled, so an undo can give it back as it was.
 */
export function ownLanguage<L>(
  content: string,
  language: L,
  headingsFor: (language: L) => NoteHeadings
): L | undefined {
  const headings = headingsFor(language),
    set = writtenHeadingSet(content, headings);
  const same = set.Detail === headings.Detail && set["Current Summary"] === headings["Current Summary"];
  return same ? language : undefined;
}
const CALLOUT_TITLE = /^(> \[!(?:info|vam-book)\][+-]? )(.*[^ \t\n\r\u2028\u2029]|.)([ \t]*\r?)$/;
/**
 * Walks a note body's lines outside fenced code, the Detail block and the quoted Thinking Origin text (the places
 * where a heading-like line is content), and lets `rename` replace a `## ` heading text or a callout title.
 */
function renameManagedHeadings(
  content: string,
  rename: (text: string, kind: "heading" | "callout") => string | undefined
): string {
  const lines = content.split("\n");
  const code = fencedOutsideDetail(lines);
  let inDetail = false;
  let origin: "none" | "heading" | "quote" = "none";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim() === DETAIL_START) inDetail = true;
    if (line.trim() === DETAIL_END) inDetail = false;
    if (inDetail || code[index]) continue;
    if (origin === "heading" && line.startsWith(">")) origin = "quote";
    else if (origin === "heading" && line.trim()) origin = "none";
    else if (origin === "quote" && !line.startsWith(">")) origin = "none";
    if (origin === "quote") continue;
    const heading = /^## (.*[^ \t\n\r\u2028\u2029]|.)([ \t]*\r?)$/.exec(line);
    const callout = heading ? null : CALLOUT_TITLE.exec(line);
    const current = heading?.[1] ?? callout?.[2];
    const next = current === undefined ? undefined : rename(current, heading ? "heading" : "callout");
    if (next !== undefined && next !== current)
      lines[index] = heading ? `## ${next}${heading[2]}` : `${callout![1]}${next}${callout![3]}`;
    // The English name on either side of the rename: decoding meets it after, encoding before.
    if (heading && (current === "Thinking Origin" || next === "Thinking Origin")) origin = "heading";
  }
  return lines.join("\n");
}
/** Localized managed headings back to their English names (the inverse of localizeHeadings). */
export function canonicalHeadings(content: string, set: NoteHeadings): string {
  if (isCanonical(set)) return content;
  const back = new Map(Object.entries(set).map(([english, local]) => [local, english]));
  // Prompt is written as a callout only (a "## 提示" heading is the user's own); every other name is a "## " heading.
  return renameManagedHeadings(content, (text, kind) => {
    const english = back.get(text);
    return (kind === "callout") === (english === "Prompt") ? english : undefined;
  });
}
/** English managed headings to the names of `set`; the English set leaves the text as it is. */
export function localizeHeadings(content: string, set: NoteHeadings): string {
  if (isCanonical(set)) return content;
  const names = set as Readonly<Record<string, string>>;
  return renameManagedHeadings(content, (text, kind) =>
    Object.hasOwn(names, text) && (kind === "callout") === (text === "Prompt") ? names[text] : undefined
  );
}

/**
 * Preview (right after the summary) and Prompt (after Detail) are written as collapsed callouts (`> [!info]- 預覽`,
 * `> [!info]- Prompt`) so the note opens on the answer. Every read and write first turns these callouts back into the `## ` sections the rest
 * of this module works with; `noteBody` writes them as callouts again. Older notes keep their `## ` sections.
 * A picture-book card (see {@link isBookCardFrontmatter}) writes them as `> [!vam-book]-` callouts, which the stylesheet hides; both types are read.
 */
const CALLOUT_SECTION = /^> \[!(?:info|vam-book)\][+-]? (預覽|Preview|Prompt)[ \t]*\r?$/;
/** A picture-book card: its frontmatter has `pipeline-stage` or `book-role`. */
export const isBookCardFrontmatter = (fm: Record<string, unknown>): boolean =>
  fm["pipeline-stage"] !== undefined || fm["book-role"] !== undefined;
/**
 * A Prompt may hold "## " headings of its own. While it is a `## Prompt` section they carry one more leading space, so none of them ends
 * the section or passes for a managed one; `section` gives the text back as it was written, and the saved callout holds it as it is.
 */
const guardPromptHeadings = (value: string): string => value.replace(/^(?= *## )/gm, " ");
const plainPromptHeadings = (value: string): string => value.replace(/^ (?= *## )/gm, "");
/** Stands after a decoded callout that has the user's own text right under it; never saved ({@link normalizeBodyOrder} takes it out). */
const CALLOUT_END = "<!-- visual-agent-map:callout:end -->";
const CALLOUT_ENDS = new RegExp(`\\n*${CALLOUT_END}(?:[ \\t]*\\r?\\n)*`, "g");
/** Stands before a "## " line of the user's own fenced code while a note is decoded, so it is no section heading; never saved. */
const CODE_LINE = "<!-- visual-agent-map:code-line -->";
const userWords = (text: string): string => text.replaceAll(CALLOUT_END, "").replaceAll(CODE_LINE, "");
export function decodeCalloutSections(content: string): string {
  const lines = canonicalHeadings(content, noteHeadingSet(content) ?? CANONICAL_HEADINGS).split("\n");
  const code = fencedOutsideDetail(lines);
  lines.forEach((line, index) => {
    if (code[index] && line.startsWith("## ")) lines[index] = CODE_LINE + line;
  });
  const out: string[] = [];
  let inDetail = false;
  // Thinking Origin is quoted source text: a line there that looks like a callout title is still source text.
  let origin: "none" | "heading" | "quote" = "none";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim() === DETAIL_START) inDetail = true;
    if (line.trim() === DETAIL_END) inDetail = false;
    if (/^## Thinking Origin\s*$/.test(line)) origin = "heading";
    else if (origin === "heading" && line.startsWith(">")) origin = "quote";
    else if (origin === "heading" && line.trim()) origin = "none";
    else if (origin === "quote" && !line.startsWith(">")) origin = "none";
    const callout = inDetail || code[index] || origin !== "none" ? null : CALLOUT_SECTION.exec(line);
    if (!callout) {
      out.push(line);
      continue;
    }
    // A callout ends at the first line without ">" or at the next Preview/Prompt callout title.
    let end = index + 1;
    while (end < lines.length && lines[end].startsWith(">") && !CALLOUT_SECTION.test(lines[end])) end++;
    const text = lines.slice(index + 1, end).map(item => item.replace(/^> ?/, "").replace(/\r$/, ""));
    out.push(`## ${callout[1]}`, "", ...(callout[1] === "Prompt" ? text.map(guardPromptHeadings) : text), "");
    // Text the user wrote under the callout is not part of it.
    const next = lines.slice(end).find(item => item.trim());
    if (next !== undefined && !next.startsWith("## ") && !CALLOUT_SECTION.test(next)) out.push(CALLOUT_END, "");
    index = end - 1;
  }
  return out.join("\n");
}
function calloutSection(title: string, value: string, type = "info"): string {
  const lines = value.trim().split("\n");
  return [`> [!${type}]- ${title}`, ...lines.map(line => (line ? `> ${line}` : ">"))].join("\n");
}
export const previewSection = (content: string): string =>
  [...new Set([section(content, "Preview"), section(content, "預覽")].filter(Boolean))].join("\n\n");

// Only the sections a book card writes as a callout (Prompt, Preview) end at its hidden callout, and only in the exact `vam-book` spelling: a note
// that is no book card keeps every other section whole (the section text here has no frontmatter, so the card type is not known).
const HIDDEN_AFTER: ReadonlySet<NoteSection> = new Set<NoteSection>(["Prompt", "Preview", "預覽"]);
function sectionBounds(content: string, heading: NoteSection): { start: number; end: number } | null {
  if (heading === "Detail") {
    const managedStart = content.indexOf(DETAIL_START),
      managedEnd = content.indexOf(DETAIL_END);
    if (managedStart >= 0 && managedEnd > managedStart)
      return { start: managedStart + DETAIL_START.length, end: managedEnd };
  }
  const match = new RegExp(`^## ${heading.replace(" ", "\\s+")}\\s*$`, "m").exec(content);
  if (!match) return null;
  const start = match.index + match[0].length;
  const next = /^## .+$/m.exec(content.slice(start));
  const reference = content.indexOf(REFERENCE_START, start);
  const living = [LEGACY_REGION_BEGIN, LEGACY_REGION_END].map(mark => content.indexOf(mark, start)).filter(i => i >= 0);
  // A hidden work-record callout (`> [!vam-book]- ...`, the proofread result) after a section is no part of it: Preview and Prompt callouts were turned into `## ` sections before.
  const hidden = HIDDEN_AFTER.has(heading) ? /^> \[!vam-book\]/m.exec(content.slice(start)) : null;
  const calloutEnd = HIDDEN_AFTER.has(heading) ? content.indexOf(CALLOUT_END, start) : -1;
  const candidates = [
    calloutEnd >= 0 ? calloutEnd : content.length,
    next ? start + next.index : content.length,
    reference >= 0 ? reference : content.length,
    ...living,
    hidden ? start + hidden.index : content.length
  ];
  return { start, end: Math.min(...candidates) };
}

const DETAIL_HEADING = new RegExp(`^## (?:${NOTE_HEADING_SETS.map(set => set.Detail).join("|")})[ \\t]*\\r?$`, "gm");
/** The raw text from the Detail heading to the Detail block (outside the block `detail` reads), or null with no block. */
function detailGap(content: string): { from: number; to: number } | null {
  const to = content.indexOf(DETAIL_START);
  if (to < 0) return null;
  const heading = [...content.slice(0, to).matchAll(DETAIL_HEADING)].at(-1);
  return heading ? { from: heading.index + heading[0].length, to } : null;
}
/** What the owner typed between the Detail heading and the Detail block: empty when nothing is there. */
export function detailLead(content: string): string {
  const body = content;
  const gap = detailGap(body);
  return gap ? userWords(body.slice(gap.from, gap.to)).trim() : "";
}
/** A rebuilt note keeps the text the owner typed between the Detail heading and the Detail block, where it was. */
export function keepDetailLead(rebuilt: string, original: string): string {
  const body = original;
  const gap = detailGap(body);
  const lead = gap ? userWords(body.slice(gap.from, gap.to)) : "";
  const now = detailGap(rebuilt);
  return lead.trim() && now && !rebuilt.slice(now.from, now.to).trim()
    ? `${rebuilt.slice(0, now.from)}${lead}${rebuilt.slice(now.to)}`
    : rebuilt;
}

/** Detail as the app uses it: the Detail block, plus the open-items marker saved after it. */
export function detailWithOpenItems(content: string): string {
  const detail = section(content, "Detail");
  if (splitOpenItems(detail).marker) return detail;
  const end = content.indexOf(DETAIL_END);
  const after = end >= 0 ? content.slice(end + DETAIL_END.length) : "";
  const next = after.search(/^## /m);
  const { marker } = splitOpenItems(next >= 0 ? after.slice(0, next) : after);
  return marker ? `${detail}\n\n${marker}` : detail;
}

export function section(content: string, heading: NoteSection): string {
  const bounds = sectionBounds(content, heading);
  const value = bounds ? content.slice(bounds.start, bounds.end).replaceAll(CODE_LINE, "").trim() : "";
  return heading === "Prompt" ? plainPromptHeadings(value) : value;
}

export function replaceSection(content: string, heading: NoteSection, value: string): string {
  const bounds = sectionBounds(content, heading);
  const text = heading === "Prompt" ? guardPromptHeadings(managedSectionValue(value)) : managedSectionValue(value);
  if (bounds) {
    if (heading === "Detail" && !content.slice(0, bounds.start).includes(DETAIL_START)) {
      return `${content.slice(0, bounds.start)}\n\n${DETAIL_START}\n${text}\n${DETAIL_END}\n\n${content.slice(bounds.end).replace(/^\s*/, "")}`;
    }
    return `${content.slice(0, bounds.start)}\n${text}\n${content.slice(bounds.end)}`;
  }
  const reference = content.indexOf(REFERENCE_START);
  const at = reference >= 0 ? reference : content.length;
  const managed = heading === "Detail" ? `${DETAIL_START}\n${text}\n${DETAIL_END}` : text;
  return `${content.slice(0, at).trimEnd()}\n\n## ${heading}\n\n${managed}\n\n${content.slice(at).trimStart()}`;
}

// Blockquoted, escaped source text cannot impersonate managed sections or markers.
export function originMarkdown(value: string): string {
  return value
    .split(/\r?\n/)
    .map(line => `> ${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`)
    .join("\n");
}
export function readThinkingOrigin(content: string): string | undefined {
  const value = section(content, "Thinking Origin");
  if (!value) return undefined;
  return value
    .split("\n")
    .map(line => line.replace(/^> ?/, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"))
    .join("\n");
}

export function replaceSummarySection(content: string, value: string): string {
  if (sectionBounds(content, "Current Summary")) return replaceSection(content, "Current Summary", value);
  const title = /^# .*$/m.exec(content);
  if (!title) return replaceSection(content, "Current Summary", value);
  const at = title.index + title[0].length;
  return `${content.slice(0, at)}\n\n## Current Summary\n\n${managedSectionValue(value)}\n\n${content.slice(at).trimStart()}`;
}

/** Takes the Prompt callout (`> [!info]- Prompt` and its quoted lines) out of a note; outside the Detail only. */
function removePromptCallout(content: string): string {
  // The callout title is in the note's language (`> [!info]- 提示`): scan the canonical text (same lines) and cut the original.
  const original = content.split("\n");
  const lines = canonicalHeadings(content, noteHeadingSet(content) ?? CANONICAL_HEADINGS).split("\n");
  const code = fencedOutsideDetail(lines);
  let inDetail = false;
  let origin: "none" | "heading" | "quote" = "none";
  for (let index = 0; index < lines.length; index++) {
    if (code[index]) continue;
    if (lines[index].trim() === DETAIL_START) inDetail = true;
    if (lines[index].trim() === DETAIL_END) inDetail = false;
    // Quoted Thinking Origin text is source text: a line there that looks like a callout title is not one.
    if (/^## Thinking Origin\s*$/.test(lines[index])) origin = "heading";
    else if (origin === "heading" && lines[index].startsWith(">")) origin = "quote";
    else if (origin === "heading" && lines[index].trim()) origin = "none";
    else if (origin === "quote" && !lines[index].startsWith(">")) origin = "none";
    const callout = inDetail || origin !== "none" ? null : CALLOUT_SECTION.exec(lines[index]);
    if (callout?.[1] !== "Prompt") continue;
    let end = index + 1;
    while (end < lines.length && lines[end].startsWith(">") && !CALLOUT_SECTION.test(lines[end])) end++;
    while (end < lines.length && !lines[end].trim()) end++;
    return `${original.slice(0, index).join("\n").trimEnd()}\n\n${original.slice(end).join("\n")}`;
  }
  return content;
}

export function removeSection(content: string, heading: NoteSection): string {
  if (heading === "Prompt") content = removePromptCallout(content);
  if (heading === "Detail") {
    const managedStart = content.indexOf(DETAIL_START),
      managedEnd = content.indexOf(DETAIL_END);
    if (managedStart >= 0 && managedEnd > managedStart) {
      const headingMatch = /^## Detail\s*$/m.exec(content.slice(0, managedStart));
      const start = headingMatch ? headingMatch.index : managedStart;
      return `${content.slice(0, start).trimEnd()}\n\n${content.slice(managedEnd + DETAIL_END.length).trimStart()}`;
    }
  }
  const bounds = sectionBounds(content, heading);
  if (!bounds) return content;
  const headingMatch = new RegExp(`^## ${heading.replace(" ", "\\s+")}\\s*$`, "m").exec(content.slice(0, bounds.start));
  if (!headingMatch) return content;
  return `${content.slice(0, headingMatch.index).trimEnd()}\n\n${content.slice(bounds.end).trimStart()}`;
}

/**
 * The `## User Notes` section when it holds pictures only: that is how the app stores a picture put on a card, and the
 * Preview takes it over. A section with words is the user's own and stays where it is.
 */
function pictureNotes(content: string): string {
  const value = section(content, "User Notes");
  const words = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)/g, "")
    .trim();
  return words ? "" : value;
}

/** The Preview section as it stands, and with the note's dropped pictures. */
export function notePreview(content: string): { preview: string; previewSection: string } {
  const written = previewSection(content);
  const preview = isPlaceholder(written) ? "" : written;
  return { preview: [preview, pictureNotes(content)].filter(Boolean).join("\n\n"), previewSection: preview };
}

export function ensurePreview(content: string, language: NoteLanguage, textLanguage: NoteLanguage = language): string {
  const pictures = pictureNotes(content);
  const preview = previewSection(content);
  const merged = [isPlaceholder(preview) ? placeholder(textLanguage) : preview, pictures].filter(Boolean).join("\n\n");
  let clean = pictures ? removeSection(content, "User Notes") : content;
  // Written where it stands: the user's own sections keep their place by the section above them.
  const own = previewHeading(language);
  const other: NoteSection = own === "Preview" ? "預覽" : "Preview";
  const at = (heading: NoteSection): number => clean.search(new RegExp(`^## ${heading}[ \\t]*$`, "m"));
  // A note with both keeps the first: text under the second then stands under the first, never under the section above.
  if (at(other) >= 0) {
    if (at(own) >= 0 && at(own) < at(other)) clean = removeSection(clean, other);
    else {
      if (at(own) >= 0) clean = removeSection(clean, own);
      clean = clean.replace(new RegExp(`^## ${other}[ \\t]*$`, "m"), () => `## ${own}`);
    }
  }
  return replaceSection(clean, own, merged);
}

const MANAGED_TITLE = new RegExp(
  `^(?:## |> \\[!(?:info|vam-book)\\][+-]? )(?:${[
    ...new Set(NOTE_HEADING_SETS.flatMap(set => Object.values(set))),
    ...["預覽", "Preview", "Visual References", "New Findings", "User Notes"]
  ].join("|")})[ \\t]*\\r?$`
);
/**
 * The user's text after the references block, apart from the note above it: a write puts it back byte for byte, so it
 * never reads as part of the last section once the block is taken out. It ends at the first managed section down there:
 * that one stays in `note`.
 */
export function splitAfterReferences(raw: string): { note: string; after: string } {
  const start = raw.indexOf(REFERENCE_START);
  const found = start >= 0 ? raw.indexOf(REFERENCE_END, start) : -1;
  const end = found + REFERENCE_END.length;
  const lines = found >= 0 ? raw.slice(end).split("\n") : [];
  const code = fencedLines(lines);
  const managed = lines.findIndex(
    (line, at) => line.trim() === DETAIL_START || (!code[at] && MANAGED_TITLE.test(line))
  );
  const after = (managed < 0 ? lines : lines.slice(0, managed)).join("\n");
  if (!after.trim()) return { note: raw, after: "" };
  return {
    note: managed < 0 ? raw.slice(0, end) : `${raw.slice(0, end)}\n\n${lines.slice(managed).join("\n")}`,
    after
  };
}
const OPEN_ENDED = new RegExp(
  `^## (?:${NOTE_HEADING_SETS.flatMap(set => [set.Rules, set["Working Findings"]]).join("|")})[ \\t]*\\r?$`
);
/**
 * The written note with that text back. Where the references block is gone, Rules and Working Findings have no end the
 * text could stand after, so it goes above them.
 */
export function joinAfterReferences(written: string, after: string): string {
  if (!after) return written;
  const body = written.trimEnd();
  if (body.endsWith(REFERENCE_END)) return body + after;
  const text = after.replace(/^(?:[ \t]*\r?\n)+/, "");
  const lines = body.split("\n");
  const code = fencedOutsideDetail(lines);
  const detail = lines.findIndex(line => line.trim() === DETAIL_END);
  const open = lines.findIndex((line, index) => index > detail && !code[index] && OPEN_ENDED.test(line));
  return open < 0
    ? `${body}\n\n${text}`
    : `${[...lines.slice(0, open), text.trimEnd(), "", ...lines.slice(open)].join("\n")}\n`;
}
export function withoutReference(content: string): string {
  const managed = new RegExp(`\\n?${REFERENCE_START}[\\s\\S]*?${REFERENCE_END}\\n?`, "m");
  if (managed.test(content)) return content.replace(managed, "\n");
  const legacy = /\n?^## 關聯議題\s*\n+(?:母議題：[^\n]*\n+)?(?:子議題：[^\n]*\n*)?$/m;
  return legacy.test(content) ? content.replace(legacy, "\n") : content;
}

/**
 * Puts each visual reference block into the Detail. By default a block whose exact image link the Detail already has is left
 * out. With `keepText` (new AI content): a block whose image the Detail already has (same image key, see imageKey) keeps its
 * title and source text and drops only the image line.
 */
export function detailWithVisualReferences(
  detail: string,
  visualReferences: string,
  template: DetailTemplate,
  keepText = false
): string {
  let current = detail.trim();
  const references = visualReferences
    .trim()
    .split(/\n(?=\*\*[^\n]+\*\*\n|### )/)
    .filter(Boolean);
  for (const reference of references) {
    const image = reference.match(/!\[[^\]]*\]\(([^)]+)\)/);
    if (!image) continue;
    const repeated = keepText ? imageKeysIn(current).has(imageKey(image[1])) : current.includes(`](${image[1]})`);
    if (repeated && !keepText) continue;
    // The image is already in the Detail: only the title and the source line stay. The purpose, palette and formula lines
    // describe the picture to the model and read as stray body text once the picture is not under them.
    const written = repeated
      ? dedupeImageEmbeds(reference, { seen: [imageKey(image[1])] })
          .split("\n")
          .filter(
            (line, index, lines) => !line.trim() || index === 0 || line === lines.find(text => /:\/\//.test(text))
          )
          .join("\n")
      : reference;
    const block = written.replace(/^### (.+)$/gm, "**$1**").trim();
    const title = block.match(/^\*\*(.+)\*\*/)?.[1];
    const paragraphs = current.split("\n\n");
    const related = title ? paragraphs.findIndex(text => !/^#{1,6} /.test(text) && text.includes(title)) : -1;
    if (related >= 0) {
      paragraphs.splice(related + 1, 0, block);
      current = paragraphs.join("\n\n");
    } else {
      const keys = sourcesHeadingKeys(template);
      const lines = current.split("\n");
      const code = fencedLines(lines);
      const at = lines.findIndex((line, index) => {
        const heading = code[index] ? null : /^###\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/.exec(line);
        return !!heading && keys.has(heading[1].toLocaleLowerCase());
      });
      current =
        at < 0
          ? [current.trimEnd(), block].filter(Boolean).join("\n\n")
          : [lines.slice(0, at).join("\n").trimEnd(), block, lines.slice(at).join("\n").trimStart()]
              .filter(Boolean)
              .join("\n\n");
    }
  }
  return current;
}

export function initialPreview(summary: string, detail: string): string {
  // A backslash before the `!` (an odd number of them) writes the picture as text: it is never the preview picture.
  const image = [...detail.matchAll(/(?<!\\)(\\*)(!\[[^\]]*\]\((?:https?:\/\/[^)\s]+)\))/g)].find(
    match => match[1].length % 2 === 0
  )?.[2];
  return [summary.trim(), image].filter(Boolean).join("\n\n");
}

export const PREVIEW_MANUAL = "manual";
const normalizePreviewText = (value: string): string =>
  value
    .normalize("NFC")
    .replace(/\r\n/g, "\n")
    .replace(/(?<![ \t])[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
const previewHash = (value: string): string => `v1:${contentHash(normalizePreviewText(value))}`;
export const readPreviewAutoHash = (value: unknown): string =>
  typeof value === "string" && (value === PREVIEW_MANUAL || /^v1:[0-9a-f]{14}$/.test(value)) ? value : "";
/** The Preview is still what the program wrote last. */
export const isAutoPreview = (preview: string, hash: string): boolean => previewHash(preview) === hash;
const LEGACY_PREVIEW_BLOCK_START = /^(?:#|>|-|\*|\+|\||<|!|```|\d+[.)])/;
const LEGACY_PREVIEW_IMAGE = /^!\[[^\]]*\]\(https?:\/\/[^)\s]+\)$/;

/** Longest AI preview that is written (characters); a longer one is cut at a paragraph boundary. */
const AUTO_PREVIEW_MAX = 3000;
const EMBED_WIKI = /!\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g;
/** One strict Markdown image (a `"title"` allowed) or one strict `![[target]]` embed: the only forms read as the same thing by every parser. */
const STRICT_IMAGE = /!\[([^[\]\n]*)\]\(\s*(<[^<>\n]*>|(?:[^\s()<>]|\([^\s()<>]*\))+|(?!\s))\s*(?:"[^"\n]*")?\)/g;
const STRICT_EMBED = /!\[\[([^[\]\n|]*)(?:\|[^[\]\n]*)?\]\]/g;
const STRICT_ANY = new RegExp(`${STRICT_IMAGE.source}|${STRICT_EMBED.source}`, "g");
/** An image address or embed target that can be written back as it is: no character that ends, nests or opens anything. */
const SAFE_URL =
  /^(?:https?:\/\/)?[^\s()<>`[\]"'\\~:][^\s()<>`[\]"'\\~:?]*(?:\?[^\s()<>`[\]"'\\~]*)?$|^https?:\/\/[^\s()<>`[\]"'\\~]+$/;
const SAFE_TARGET = /^[^[\]|`<>\\~:\n]+$/;
/** A reference definition whose target is an address, or a footnote definition: dropped. Any other `[x]: text` line is text. */
const REFERENCE_DEFINITION = /^\s*\[\^[^\]\n]+\]:|^\s*\[[^\]\n]+\]:\s*(?:<[^>\n]*>|[A-Za-z][A-Za-z0-9+.-]*:\/\/\S*)/;
/** A link label that is only a number (1, 1-3, [1], **1**, 2024) is shown in brackets: bare, it would join the number before it. */
const linkText = (label: string): string => {
  const shown = label.trim();
  if (!/\d/.test(shown) || !/^[\d\s.,，、;；:–—*_^[\]-]+$/.test(shown)) return label;
  return `[${shown.replace(/^\[(.*)\]$/, "$1")}]`;
};
/** The only tags kept as tags: lowercase, no attributes, a short single line of letters, digits, spaces and + - − = ( ) , . / . */
const SUB_SUP = /<(sub|sup)>((?![^<]*[wW]{3}\.)[\p{L}\p{N} +\-−=(),./]{1,12})<\/\1>/gu;
/** Code written back as literal text: every ASCII punctuation character (and an edge space) is an entity. */
const literalCode = (span: string): string =>
  span.replace(/[!-/:-@[-`{-~]/g, char => `&#${char.charCodeAt(0)};`).replace(/^\s|\s$/g, "&#32;");
/** Parentheses in an image address are written percent-encoded, so the address never ends or nests the image syntax. */
const encodeParens = (url: string): string => url.replace(/\(/g, "%28").replace(/\)/g, "%29");
const canonicalImage = (alt: string, url: string): string => `![${alt.replace(/[[\]|`<>\\\n\r]/g, "")}](${url})`;

/**
 * The AI's longer preview, made safe to store. Method (nothing is deleted after step 3): (1) one readability pass (code
 * fences, footnotes and link syntax out, headings to bold, a first paragraph equal to the summary out, cut at a paragraph
 * boundary over 3000 characters); (2) only images the final Detail already has stay, each re-emitted in one canonical form;
 * (3) over the whole remaining text every active opener (backtick, `[`, `]`, a `<` that can open a tag or comment, a run of
 * three or more `~`) becomes an HTML entity, and "://" is written "&#58;//" so an address stays readable but cannot link (real
 * math holding one of those characters makes the whole preview fall back instead of being rewritten); (4) neutralizeAiMarkdown on the whole result; (5) a fail-closed check: "" when
 * anything active is left (the note then falls back to the summary).
 */
export function cleanAutoPreview(raw: string, detail: string, summary: string): string {
  // Allowlist: image key -> the address Detail has it under; embed targets of Detail.
  const urls = new Map<string, string>();
  {
    const lines = detail.split("\n");
    const code = fencedLines(lines);
    lines.forEach((line, index) => {
      if (code[index]) return;
      for (const match of line.matchAll(new RegExp(STRICT_IMAGE.source, "g"))) {
        const url = encodeParens(match[2].trim().replace(/^<(.*)>$/, "$1"));
        if (SAFE_URL.test(url) && !urls.has(imageKey(url))) urls.set(imageKey(url), url);
      }
    });
  }
  const embeds = new Set(
    [...detail.matchAll(EMBED_WIKI)]
      .map(match => match[1].trim())
      .filter(target => SAFE_TARGET.test(target) && !target.includes("//"))
  );
  const allowedUrls = new Set(urls.values());

  // 1. Readability. Code spans and kept images become indexed slots first (input text cannot hold a slot character), so no
  // later conversion can touch them or join text across them.
  const lines = raw
    .replace(/[\uE000-\uE002]/g, "")
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
    .split("\n");
  // A code block is a closed fence pair with no blank line inside; an opener without such a closer stays as text (entities
  // below), so a stray fence cannot swallow the paragraphs around it.
  const code = lines.map(() => false);
  for (let at = 0; at < lines.length; at++) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[at]);
    if (!open) continue;
    for (let end = at + 1; end < lines.length && lines[end].trim(); end++) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[end]);
      if (!close || close[1][0] !== open[1][0] || close[1].length < open[1].length) continue;
      for (let k = at; k <= end; k++) code[k] = true;
      at = end;
      break;
    }
  }
  const kept: string[] = []; // allowlisted images, canonical form
  const pieces: string[] = []; // code spans and exact sub/sup tags, as they are written back last
  const imageSlot = (value: string): string => `\uE000${kept.push(value) - 1}\uE002`;
  const pieceSlot = (value: string): string => `\uE001${pieces.push(value) - 1}\uE002`;
  let text = lines
    .filter((line, index) => !code[index] && !REFERENCE_DEFINITION.test(line))
    .join("\n")
    // A single-line code span is literal text: every punctuation character is an entity, so it reads the same without the backticks.
    .replace(/`([^`\n]+)`/g, (_m, span: string) => pieceSlot(literalCode(span)))
    // A footnote reference is removed before the images are read (what it joins is then read as it will be written); one
    // followed by "(" is a link label and is read as a link below.
    .replace(/\[\^[^\]\n]+\](?!\()/g, "")
    // Allowlisted images only, in canonical form; any other image or embed is removed.
    .replace(STRICT_ANY, (_m, alt: string | undefined, url: string | undefined, target: string | undefined) => {
      if (url !== undefined) {
        const own = urls.get(imageKey(encodeParens(url.trim().replace(/^<(.*)>$/, "$1"))));
        return own === undefined ? "" : imageSlot(canonicalImage(alt ?? "", own));
      }
      const name = (target ?? "").trim();
      return embeds.has(name) ? imageSlot(`![[${name}]]`) : "";
    });

  // Real math is not rewritten: when it holds a character the steps below would change, the whole preview falls back. This
  // runs before any link or tag conversion.
  const mathSpans = [
    ...text.matchAll(/\$\$[\s\S]*?\$\$/g),
    ...text.matchAll(/(?<![\\$])\$(?![\s$])[^$\n]*?[^\s$\\]\$(?![\d$])/g)
  ];
  if (mathSpans.some(match => /[`[\]\uE001]|<(?=[A-Za-z/!?%\uE000\uE001])/.test(match[0]))) return "";

  // Conversions that keep the meaning. A link keeps its label, a number label in brackets;
  // an exact <sub>/<sup> tag is a slot; paired s/del become "~~"; any other tag stays and the escaping step shows it as text.
  text = text
    .replace(
      /(?<!!)\[((?:\[[^[\]\n]*\]|[^[\]\n])*)\]\((?:<[^>\n]*>|[^)\s]*)(?:\s+"[^"\n]*")?\)/g,
      (_m, label: string) => linkText(label)
    )
    .replace(/\[\^[^\]\n]+\]/g, "")
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(SUB_SUP, (_m, tag: string, inner: string) => pieceSlot(`<${tag}>${inner}</${tag}>`))
    .replace(/<(s|del)>([^\s<>~](?:[^<>\n~]*[^\s<>~])?)<\/\1>/gi, "~~$2~~")
    .replace(/<\/?(?:b|i|em|strong|u|mark|small|kbd)>/gi, "")
    .replace(/<\/?a(?:\s[^>]*)?>/gi, "")
    .replace(/(?<!!|(?<!!)\[)\[\[([^\]\n|]+)(?:\|([^\]\n]*))?\]\]/g, (_m, target: string, alias?: string) =>
      linkText(alias || target)
    );
  // A slot counts as what it is written back as.
  const written = (value: string): number =>
    value.replace(
      /([\uE000\uE001])(\d+)\uE002/g,
      (_m, kind: string, index: string) => (kind === "\uE000" ? kept : pieces)[+index] ?? ""
    ).length;
  let paragraphs = normalizePreviewText(text).split("\n\n").filter(Boolean);
  if (paragraphs[0] !== undefined && normalizePreviewText(paragraphs[0]) === normalizePreviewText(summary))
    paragraphs = paragraphs.slice(1);
  const out: string[] = [];
  let size = 0;
  for (const paragraph of paragraphs) {
    size += written(paragraph) + (out.length ? 2 : 0);
    if (size > AUTO_PREVIEW_MAX) break;
    out.push(paragraph);
  }
  text = out.join("\n\n");

  // An address is kept as readable text that no parser links: "://" and "www." are written with an entity (images are slots).
  text = text.replace(/:\/\//g, "&#58;//").replace(/(www)\./gi, "$1&#46;");

  // Every removal is done: only now do line starts mean anything. A heading line becomes bold (the last line-start step).
  text = text
    .split("\n")
    .map(line =>
      line.replace(
        /^ {0,3}#{1,6}[ \t]+((?![ \t])(?:.+(?<![ \t])(?=[ \t]+#+[ \t]*$)|.+(?<![ \t]))|[ \t](?![ \t]))(?:[ \t]+#+)?[ \t]*$/,
        "**$1**"
      )
    )
    .join("\n");

  // 3. Every active opener in the rest, over the whole string, becomes an entity.
  text = text
    .replace(/`/g, "&#96;")
    .replace(/\[/g, "&#91;")
    .replace(/\]/g, "&#93;")
    .replace(/<(?=[A-Za-z/!?%\uE000\uE001])/g, "&lt;")
    .replace(/~{3,}/g, run => "&#126;".repeat(run.length))
    .replace(/\uE000(\d+)\uE002/g, (_m, index: string) => kept[+index] ?? "");

  // 4. neutralize the whole result (a no-op on what step 3 left; it is the existing safety net), then write the code spans
  // and exact tags back (they are entities and fixed tags, so there is nothing left to neutralize in them).
  text = neutralizeAiMarkdown(text, { topicCard: true }).replace(
    /\uE001(\d+)\uE002/g,
    (_m, index: string) => pieces[+index] ?? ""
  );
  text = normalizePreviewText(text);

  // 5. Fail closed.
  const rest = text
    .replace(SUB_SUP, "\uFFFE")
    .replace(STRICT_ANY, (match, alt: string | undefined, url: string | undefined, target: string | undefined) => {
      if (url !== undefined)
        return allowedUrls.has(url) && match === canonicalImage(alt ?? "", url) ? "\uFFFE" : "\uFFFF";
      return embeds.has((target ?? "").trim()) && match === `![[${(target ?? "").trim()}]]` ? "\uFFFE" : "\uFFFF";
    });
  // No line may read as a heading (a managed section start) or a managed callout title once stored.
  if (/^ {0,3}#{1,6}(?:[ \t]|$)/m.test(text) || decodeCalloutSections(text) !== text) return "";
  if (/[`[\]\uFFFF\uE000-\uE002]|<[A-Za-z/!?%]|<!--|`{3}|~{3}|!\[|:\/\/|www\./i.test(rest)) return "";
  return text;
}

/**
 * A summary-only write (no new Detail) leaves the preview alone when it is an auto-written one (its hash matches) that is
 * more than the summary. Old summary present: it is kept unless its first paragraph is the old summary (the whole paragraph,
 * not a longer one that begins with it). Old summary empty or a placeholder: it is kept only with two or more paragraphs that
 * are not image-only (a table counts); a one-paragraph preview then follows the new summary.
 */
export function detailedPreviewKept(current: string, hash: string, oldSummary: string): boolean {
  if (!/^v1:/.test(hash) || isPlaceholder(current)) return false;
  const text = normalizePreviewText(current);
  const paragraphs = text.split("\n\n");
  const old = normalizePreviewText(isPlaceholder(oldSummary) ? "" : oldSummary);
  let matched = 0;
  for (let k = 1; k <= paragraphs.length && !matched; k++)
    if (previewHash(paragraphs.slice(0, k).join("\n\n")) === hash) matched = k;
  if (!matched) return false;
  if (old) return text !== old && !text.startsWith(`${old}\n\n`);
  // Only the paragraphs the hash covers are the auto preview; text the user added after them does not make it detailed.
  const imageOnly = /^(?:!\[[^\]\n]*\]\([^)\n]*\)|!\[\[[^\]\n]*\]\])$/;
  return paragraphs.slice(0, matched).filter(paragraph => !imageOnly.test(paragraph.trim())).length >= 2;
}

const MARKUP = /[[\]<>`\n\\]|!$|:\/\/|www\.|(?:javascript|data|obsidian|file):/i;
/** What of a preview paragraph is not plain words: its pictures and links, and the marks its lines begin with. */
const markupOf = (text: string): string =>
  JSON.stringify([
    text.match(/(?<!\[)!?\[[^\]\n]*\](?:\([^)\n]*\)|\])?|(?<!<)<[^>\n]*>|(?<!\w)\w+:\/\/\S+/g),
    text.split("|").length,
    text.split("\n").map(line => /^\s*(?:#+|>+|[-+*]\s|\d+[.)]\s|\||~{3,}|={3,})?/.exec(line)?.[0])
  ]);

/**
 * The preview after a proofread changed passages of the note: an auto-written preview that is more than the summary keeps its content (a
 * table, the text after it), and a passage that stands in it once takes the same change. Null: no such preview (the usual rule applies).
 */
export function proofreadPreview(
  current: string,
  hash: string,
  oldSummary: string,
  newSummary: string,
  edits: ReadonlyArray<{ old: string; new: string }>
): { preview: string; hash: string } | null {
  if (!/^v1:/.test(hash) || isPlaceholder(current)) return null;
  const paragraphs = normalizePreviewText(current).split("\n\n");
  const matched = paragraphs.findIndex((_, at) => previewHash(paragraphs.slice(0, at + 1).join("\n\n")) === hash) + 1;
  if (!matched) return null;
  const old = normalizePreviewText(isPlaceholder(oldSummary) ? "" : oldSummary);
  const image = /^(?:!\[[^\]\n]*\]\([^)\n]*\)|!\[\[[^\]\n]*\]\])$/;
  const auto = paragraphs.slice(0, matched);
  if (!auto.some(item => item !== old && !image.test(item.trim()))) return null;
  const next = auto.map(item => (old && item === old ? normalizePreviewText(initialPreview(newSummary, "")) : item));
  const unmarked = (text: string): string => text.replace(/\*\*|==/g, "");
  for (const passage of edits) {
    // A preview has the words of a passage without its bold.
    const edit =
      !next.some(item => item.includes(passage.old)) && next.some(item => item.includes(unmarked(passage.old)))
        ? { old: unmarked(passage.old), new: unmarked(passage.new) }
        : passage;
    // Plain words only: no link, picture, tag, code or new line goes in or out, and none that is there is touched.
    if (!edit.old || MARKUP.test(edit.old) || MARKUP.test(edit.new)) continue;
    // The paragraph that is the summary already is the new one.
    const at = next.flatMap((item, index) => (auto[index] !== old && item.includes(edit.old) ? [index] : []));
    if (at.length !== 1 || next[at[0]].split(edit.old).length !== 2) continue;
    const [head, tail] = next[at[0]].split(edit.old);
    // Never a part of a longer number (200 in 1,200).
    if ((/\d[.,]?$/.test(head) && /^\d/.test(edit.old)) || (/\d$/.test(edit.old) && /^[.,]?\d/.test(tail))) continue;
    const after = `${head}${edit.new}${tail}`;
    if (markupOf(after) === markupOf(next[at[0]])) next[at[0]] = after;
  }
  const text = next.join("\n\n");
  return { preview: [text, ...paragraphs.slice(matched)].join("\n\n"), hash: previewHash(text) };
}

/**
 * A preview after a change the user pressed for (`edit`), and the hash to store: what the AI wrote of it stays the AI's, so it goes on
 * following the summary.
 */
export function editedPreview(
  current: string,
  hash: string,
  edit: (text: string) => string
): { text: string; hash: string } {
  const paragraphs = normalizePreviewText(current).split("\n\n");
  const matched = /^v1:/.test(hash)
    ? paragraphs.findIndex((_, at) => previewHash(paragraphs.slice(0, at + 1).join("\n\n")) === hash) + 1
    : 0;
  if (!matched) return { text: edit(current), hash };
  const next = edit(normalizePreviewText(current));
  const rest = paragraphs.slice(matched).join("\n\n");
  // The user's own paragraphs under the AI's: when the change was in those, the AI's are as they were.
  if (rest && !next.endsWith(rest)) return { text: next, hash };
  return { text: next, hash: previewHash(rest ? next.slice(0, -rest.length) : next) };
}

/** What a new summary does to the preview: the new preview text (null = leave it) and the hash to store. */
export function followedPreview(
  current: string,
  auto: string,
  hash: string,
  initialized: boolean
): { preview: string | null; hash: string } {
  if (hash === PREVIEW_MANUAL) return { preview: null, hash };
  const text = isPlaceholder(current) ? "" : normalizePreviewText(current);
  const paragraphs = text ? text.split("\n\n") : [];
  const replaceFirst = (count: number): { preview: string; hash: string } => ({
    preview: [auto, ...paragraphs.slice(count)].join("\n\n"),
    hash: previewHash(auto)
  });
  if (hash) {
    for (let k = 1; k <= paragraphs.length; k++)
      if (previewHash(paragraphs.slice(0, k).join("\n\n")) === hash) return replaceFirst(k);
    return { preview: null, hash };
  }
  if (!initialized) return text ? { preview: null, hash: PREVIEW_MANUAL } : replaceFirst(0);
  const [first, second] = paragraphs;
  if (!first || first.includes("\n") || LEGACY_PREVIEW_BLOCK_START.test(first))
    return { preview: null, hash: PREVIEW_MANUAL };
  return replaceFirst(second !== undefined && LEGACY_PREVIEW_IMAGE.test(second) ? 2 : 1);
}

export function noteBody(
  title: string,
  summary: string,
  language: NoteLanguage,
  prompt = "",
  rules = "",
  preview = "",
  detail = "",
  visualReferences = "",
  newFindings = "",
  leftover = "",
  layout: "answer-first" | "legacy" = "answer-first",
  calloutType = "info",
  coverBlock = "",
  /** The user's own text, by the section it stands under ("" = the title). */
  kept: UserText = {}
): string {
  if (layout === "legacy") {
    const legacyBlock = `${DETAIL_START}\n${detailWithVisualReferences(detail, visualReferences, standardTemplate(language))}\n${DETAIL_END}`;
    return (
      [
        `# ${title}`,
        coverBlock,
        kept[""] ?? "",
        `## Current Summary\n\n${summary.trim() || placeholder(language)}`,
        kept["Current Summary"] ?? "",
        `## Prompt\n\n${guardPromptHeadings(prompt.trim())}`,
        kept.Prompt ?? "",
        rules.trim() ? `## Rules\n\n${rules.trim()}` : "",
        kept.Rules ?? "",
        `## ${previewHeading(language)}\n\n${preview.trim()}`,
        kept.Preview ?? "",
        `## Detail\n\n${legacyBlock}`,
        kept.Detail ?? "",
        newFindings.trim() ? `## Working Findings\n\n${newFindings.trim()}` : "",
        kept["Working Findings"] ?? "",
        leftover.trim()
      ]
        .filter(Boolean)
        .join("\n\n") + "\n"
    );
  }
  const { text: readerDetail, marker } = splitOpenItems(detail);
  const detailBlock = `${DETAIL_START}\n${detailWithVisualReferences(readerDetail, visualReferences, standardTemplate(language))}\n${DETAIL_END}${marker ? `\n\n${marker}` : ""}`;
  // The answer comes first: summary, the Preview callout (it feeds the hover card), then Detail; the task text follows
  // as a collapsed callout, and an empty (or placeholder) Preview and an empty Prompt are left out. Whether Preview was initialized stays in frontmatter.
  return (
    [
      `# ${title}`,
      coverBlock,
      kept[""] ?? "",
      `## Current Summary\n\n${summary.trim() || placeholder(language)}`,
      kept["Current Summary"] ?? "",
      // Text right under an empty Preview keeps the callout above it: without one it would read as part of the summary.
      (preview.trim() && !isPlaceholder(preview.trim())) ||
      (kept.Preview && !["## ", LEGACY_REGION_BEGIN].some(end => kept.Preview?.startsWith(end)))
        ? calloutSection(previewHeading(language), preview.trim() || placeholder(language), calloutType)
        : "",
      kept.Preview ?? "",
      `## Detail\n\n${detailBlock}`,
      kept.Detail ?? "",
      prompt.trim() ? calloutSection("Prompt", prompt, calloutType) : "",
      kept.Prompt ?? "",
      rules.trim() ? `## Rules\n\n${rules.trim()}` : "",
      kept.Rules ?? "",
      newFindings.trim() ? `## Working Findings\n\n${newFindings.trim()}` : "",
      kept["Working Findings"] ?? "",
      leftover.trim()
    ]
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}

type UserTextPlace = "" | "Current Summary" | "Preview" | "Detail" | "Prompt" | "Rules" | "Working Findings";
type UserText = Partial<Record<UserTextPlace, string>>;
const MANAGED: ReadonlyArray<[NoteSection, UserTextPlace]> = [
  ["Current Summary", "Current Summary"],
  ["Prompt", "Prompt"],
  ["Rules", "Rules"],
  ["預覽", "Preview"],
  ["Preview", "Preview"],
  ["Detail", "Detail"],
  ["Visual References", "Detail"],
  ["Working Findings", "Working Findings"],
  ["New Findings", "Working Findings"]
];
/**
 * Everything in a decoded note that is no managed section, by the section it stands under. From a second managed
 * heading on it goes to the end (`leftover`), so it is never read as the managed section on the next write.
 */
function userText(content: string): { kept: UserText; leftover: string } {
  const spans = MANAGED.flatMap(([heading, place]) => {
    const bounds = sectionBounds(content, heading);
    if (!bounds) return [];
    const title = new RegExp(`^## ${heading.replace(" ", "\\s+")}\\s*$`, "m").exec(content.slice(0, bounds.start));
    const marked = heading === "Detail" && content.startsWith(DETAIL_END, bounds.end);
    const from = title?.index ?? (marked ? content.indexOf(DETAIL_START) : bounds.start);
    return [{ from, to: marked ? bounds.end + DETAIL_END.length : bounds.end, place }];
  }).sort((a, b) => a.from - b.from);
  const pieces: Array<{ place: UserTextPlace; text: string }> = [];
  let at = 0;
  let place: UserTextPlace = "";
  for (const span of [...spans, { from: content.length, to: content.length, place: "" as UserTextPlace }]) {
    if (span.from >= at) pieces.push({ place, text: content.slice(at, span.from) });
    if (span.to > at) [at, place] = [span.to, span.place];
  }
  const kept: UserText = {};
  const rest: string[] = [];
  const managed = new RegExp(`^## (?:${MANAGED.map(([heading]) => heading).join("|")})[ \\t]*$`, "m");
  for (const [index, piece] of pieces.entries()) {
    // The first line keeps its indent (it can be a code block); only blank lines around the text go.
    const raw = (index ? piece.text : piece.text.replace(/^# .*$(?:\r?\n)*/m, ""))
      .replace(CALLOUT_ENDS, "\n\n")
      .replace(/^\uFEFF?(?:[ \t]*\r?\n)*/, "")
      .trimEnd();
    if (!raw.trim()) continue;
    const second = raw.search(managed);
    const own = second < 0 ? raw : raw.slice(0, second).trimEnd();
    if (own.trim()) kept[piece.place] = [kept[piece.place], userWords(own)].filter(Boolean).join("\n\n");
    if (second >= 0) rest.push(userWords(raw.slice(second)));
  }
  return { kept, leftover: rest.join("\n\n") };
}

export function normalizeBodyOrder(
  content: string,
  title: string,
  summaryFallback: string,
  language: NoteLanguage,
  textLanguage: NoteLanguage = language,
  book = false
): string {
  // The cover block of a picture-book note (see core/book-pipeline/cover-block.ts) stays directly under the title wherever it was found;
  // it is taken out first so its embed never feeds the Preview.
  const cover = readCoverBlock(content);
  const coverBlock = cover ? content.slice(cover.from, cover.to) : "";
  const clean = ensurePreview(withoutReference(cover ? stripCoverBlock(content) : content), language, textLanguage);
  const currentSummary = section(clean, "Current Summary") || summaryFallback;
  const summary = isPlaceholder(currentSummary) ? placeholder(textLanguage) : currentSummary;
  const prompt = section(clean, "Prompt");
  const rules = section(clean, "Rules");
  const preview = previewSection(clean);
  const detail = detailWithVisualReferences(
    section(clean, "Detail"),
    section(clean, "Visual References"),
    standardTemplate(language)
  );
  const newFindings = section(clean, "Working Findings") || section(clean, "New Findings");
  const user = userText(clean);
  // An open-items marker saved after the Detail block goes back beside Detail.
  const openItems = splitOpenItems(user.kept.Detail ?? "");
  const kept: UserText = { ...user.kept, Detail: openItems.text };
  const withMarker = openItems.marker && !splitOpenItems(detail).marker ? `${detail}\n\n${openItems.marker}` : detail;
  // A note written before the answer-first layout (its Prompt sits above Detail) keeps its layout, so a write that
  // does not change its content leaves it byte-identical; new notes use the answer-first layout.
  const detailAt = clean.search(/^## Detail\s*$/m);
  // (Not one with the user's text under a callout: as `## ` sections that text would read as part of them.)
  const legacy =
    !clean.includes(CALLOUT_END) && /^## Prompt\s*$/m.test(detailAt >= 0 ? clean.slice(0, detailAt) : clean);
  return noteBody(
    title,
    summary,
    language,
    prompt,
    rules,
    preview,
    withMarker,
    "",
    newFindings,
    user.leftover,
    legacy && !book ? "legacy" : "answer-first",
    book ? "vam-book" : "info",
    coverBlock,
    kept
  );
}

/** A note's title: its first heading, else what its frontmatter says, else `fallback`. */
export function noteTitle(content: string, fm: Record<string, unknown>, fallback: string): string {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  return /^# (.+)$/m.exec(body)?.[1]?.trim() || (typeof fm.title === "string" ? fm.title : fallback);
}
