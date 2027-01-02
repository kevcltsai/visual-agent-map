/**
 * Note style recipe T4: the three ways a research result is written back into a topic's Detail.
 *
 * - merge: the caller already has the rewritten Detail (canonicalDetail); this only fixes the update-log line.
 * - top: the new findings are inserted into the old Detail and nothing else changes. Every insert is recorded by its
 *   offset in the result, and the old Detail must come back byte for byte once the inserts are cut out again.
 * - fresh: the new Detail replaces the old one; the old log lines stay and one line says that it was rewritten.
 *
 * Pure functions (no obsidian import) plus `backupNote`, which talks to a small port.
 */
import { bareCalloutLines, titleBareCallouts } from "./callout-titles";
import { translate, type NoteLanguage } from "../i18n";
import { headingsFollowText } from "../i18n/section-names";
import { fencedLines, normalizeDetailHeadings } from "./markdown-blocks";
import { neutralizeAiMarkdown, summaryAsText } from "./markdown-neutralize";
import { withoutSourceIdentity } from "./result-utils";
import { sectionLookup, standardTemplate, type DetailTemplate } from "./detail-templates";
import { isResearchNotesHeading, updateLogKeys } from "./section-aliases";
import { inTextLanguage, nothingNewSentences } from "./section-locale";
import { youtubeVideoId } from "../core/video-embeds";

export type WritebackMode = "merge" | "top" | "fresh";

export interface WritebackInsert {
  /** Offset of the inserted text in the written-back Detail. */
  offset: number;
  text: string;
}

export interface WritebackRecord {
  /** Strictly increasing offsets in the result. Empty for merge and fresh. */
  inserts: WritebackInsert[];
  /** The old text between the inserts, in order (inserts.length + 1 pieces, some empty). */
  kept: string[];
}

export interface WritebackInput {
  mode: WritebackMode;
  /** The topic's Detail before the run. */
  oldDetail: string;
  /** merge and fresh: the caller's canonicalDetail of the reply. top: the raw reply (new findings only). */
  aiDetail: string;
  summary: string;
  /** What became of the summary the card had: the end of this run's line in the update log. */
  changes?: string;
  template: DetailTemplate;
  language: NoteLanguage;
  now: Date;
  /**
   * top, a run with a plan: the whole reply is arranged into the note's sections first ({@link arrangeReply}), and a reply
   * that would add nothing without saying so is refused. Without it only the reply's own `###` sections are written.
   * merge and fresh, a run with a plan: a "nothing new this time" line is left out, with the heading it leaves empty.
   */
  planned?: boolean;
  /** Test seam: lets a test damage the assembled top result to prove the invariant check blocks it. */
  afterAssemble?: (detail: string) => string;
}

export type WritebackResult =
  { ok: true; detail: string; record: WritebackRecord } | { ok: false; reason: "top_invariant" | "nothing_added" };

const LOG_LINE_SUMMARY_LIMIT = 60;
const DATE_PREFIX = /^(?:[-*+][ \t]+)?\d{4}-\d{2}-\d{2}[ \t\u3000:：]*/;
const FOOTNOTE_REF = /\[\^([^\]\s]+)\]/g;
const FOOTNOTE_DEF = /^\[\^([^\]\s]+)\]:/;

export function formatDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function formatTime(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

const isPlaceholder = (text: string): boolean => nothingNewSentences().has(text.trim().replace(/[.。]$/, ""));

/** A line that only says there is nothing new, also as a list item, a quote or a dated log line. */
const saysNothingNew = (line: string): boolean => {
  const text = line
    .replace(/^[\s>*+_-]+/, "")
    .replace(DATE_PREFIX, "")
    .replace(/(?<![\s*_])[\s*_]+$/, "");
  return isPlaceholder(text) || /^本次无(?:新增|添加)内容[.。]?$/.test(text);
};

// ---------------------------------------------------------------------------------------------------------------------
// Scanning

interface Heading {
  line: number;
  /** Heading text as written. */
  text: string;
  /** Section identity: `t<index>` for a template section, `log` for an update-log heading outside the template, else `h:<lower-cased text>`. */
  key: string;
}

interface Scan {
  text: string;
  lines: string[];
  starts: number[];
  code: boolean[];
  headings: Heading[];
}

interface Classifier {
  classify(text: string): string;
  logKey: string;
  sourcesKey: string | null;
}

function classifier(template: DetailTemplate, language: NoteLanguage): Classifier {
  const lookup = sectionLookup(template);
  const logIndex = template.sections.findIndex(section => section.role === "log");
  const sourcesIndex = template.sections.findIndex(section => section.role === "sources");
  const logNames = updateLogKeys();
  return {
    classify(text) {
      const key = text.toLocaleLowerCase();
      const index = lookup.get(key);
      if (index !== undefined) return `t${index}`;
      if (logIndex < 0 && logNames.has(key)) return "log";
      return `h:${key}`;
    },
    logKey: logIndex >= 0 ? `t${logIndex}` : "log",
    sourcesKey: sourcesIndex >= 0 ? `t${sourcesIndex}` : null
  };
}

function scan(text: string, classify: Classifier): Scan {
  const lines = text.split("\n");
  const starts: number[] = [];
  let position = 0;
  for (const line of lines) {
    starts.push(position);
    position += line.length + 1;
  }
  const code = fencedLines(lines);
  const headings: Heading[] = [];
  lines.forEach((line, index) => {
    if (code[index]) return;
    const match = /^###\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/.exec(line);
    if (match) headings.push({ line: index, text: match[1], key: classify.classify(match[1]) });
  });
  return { text, lines, starts, code, headings };
}

const lineEnd = (view: Scan, line: number): number => view.starts[line] + view.lines[line].length;

/** The first heading of a section and the line range of its body (heading excluded). */
function sectionRange(view: Scan, key: string): { heading: Heading; from: number; to: number } | null {
  const position = view.headings.findIndex(heading => heading.key === key);
  if (position < 0) return null;
  const heading = view.headings[position];
  return { heading, from: heading.line + 1, to: view.headings[position + 1]?.line ?? view.lines.length };
}

interface FootnoteDefinition {
  label: string;
  first: number;
  last: number;
  text: string;
  target: string;
}

/** Footnote definitions outside code, each with its indented continuation lines. */
function definitions(view: { lines: string[]; code: boolean[] }): FootnoteDefinition[] {
  const found: FootnoteDefinition[] = [];
  for (let index = 0; index < view.lines.length; index++) {
    const match = view.code[index] ? null : FOOTNOTE_DEF.exec(view.lines[index]);
    if (!match) continue;
    let last = index;
    while (last + 1 < view.lines.length && !view.code[last + 1] && /^(?: {2,}|\t)\S/.test(view.lines[last + 1])) last++;
    const text = view.lines.slice(index, last + 1).join("\n");
    found.push({
      label: match[1],
      first: index,
      last,
      text,
      target: text.slice(match[0].length).replace(/\s+/g, " ").trim()
    });
    index = last;
  }
  return found;
}

function lastContentLine(view: Scan, from: number, to: number): number {
  const definition = new Set<number>();
  for (const item of definitions(view)) for (let line = item.first; line <= item.last; line++) definition.add(line);
  for (let index = to - 1; index >= from; index--) if (view.lines[index].trim() && !definition.has(index)) return index;
  return -1;
}

// ---------------------------------------------------------------------------------------------------------------------
// Update-log lines

const summaryLine = (now: Date, summary: string): string =>
  `${formatDate(now)}\u3000${summaryAsText(Array.from(summary.replace(/\s+/g, " ").trim()).slice(0, LOG_LINE_SUMMARY_LIMIT).join(""))}`;

/** A log line with what became of the old conclusion behind it; all on the one line of the run. */
const withChanges = (line: string, { changes, language }: WritebackInput): string =>
  changes
    ? translate(
        language,
        "note.log_joined_0_1",
        line.replace(/(?<![。.；;\s])[。.；;\s]+$/, ""),
        summaryAsText(changes)
      )
    : line;

/** The list marker the old log lines use ("- " and the like); empty when the last old line has none (or there is no old line). */
function logMarker(oldLines: string[]): string {
  const last = oldLines.at(-1);
  return last ? (/^\s*[-*+]\s+/.exec(last)?.[0] ?? "") : "";
}

/** Line indexes that belong to a footnote definition (first line and indented continuation lines). */
function definitionLines(view: Scan): Set<number> {
  const found = new Set<number>();
  for (const item of definitions(view)) for (let line = item.first; line <= item.last; line++) found.add(line);
  return found;
}

const CALLOUT_HEAD = /^>[ \t]?\[![A-Za-z][\w-]*\][+-]?(?:[ \t].*)?$/;

/**
 * The log section's body lines: non-empty, placeholders and footnote definitions left out. A line of a callout (the
 * folded record of a Research notes section) is read without its "> " prefix, and the callout's own title line is no log line.
 */
function logLines(view: Scan, key: string): string[] {
  const range = sectionRange(view, key);
  if (!range) return [];
  const definition = definitionLines(view);
  // Only a Research notes section is read as a callout; any other log section is read exactly as before.
  const folded = isResearchNotesHeading(range.heading.text);
  const found: string[] = [];
  for (let at = range.from; at < range.to; at++) {
    const raw = view.lines[at];
    if (definition.has(at) || (folded && !view.code[at] && CALLOUT_HEAD.test(raw))) continue;
    const line = folded && !view.code[at] ? raw.replace(/^>[ \t]?/, "") : raw;
    if (line.trim() && !isPlaceholder(line)) found.push(line);
  }
  return found;
}

/** True when the section's body already holds a callout (the folded form), so a new line goes inside it. */
function logIsCallout(view: Scan, key: string): boolean {
  const range = sectionRange(view, key);
  return (
    !!range &&
    isResearchNotesHeading(range.heading.text) &&
    view.lines
      .slice(range.from, range.to)
      .some((line, offset) => !view.code[range.from + offset] && CALLOUT_HEAD.test(line))
  );
}

/** The record as the folded callout the Research notes section is written in. */
function foldedLog(lines: string[], title: string): string {
  return [`> [!note]- ${title}`, ...lines.map(line => `> ${line}`)].join("\n");
}

function logHeadingName(template: DetailTemplate, language: NoteLanguage): string {
  return template.sections.find(section => section.role === "log")?.name ?? translate(language, "detail.update_log");
}

/** Rewrites the log section of a whole Detail with the given lines (placeholder and blank lines go), or adds it at the end. */
function withLogLines(
  detail: string,
  view: Scan,
  key: string,
  heading: string,
  language: NoteLanguage,
  linesFor: (existing: string[]) => string[]
): string {
  const range = sectionRange(view, key);
  const existing = range ? logLines(view, key) : [];
  // A Research notes section keeps its record in a folded callout; every other log section is written as plain lines.
  const folded = isResearchNotesHeading(heading);
  const lines = linesFor(existing);
  let body = folded ? foldedLog(lines, heading) : lines.join("\n");
  if (!range) return `${detail.trimEnd()}\n\n### ${heading}\n\n${body}`;
  // Footnote definitions that sit in the log section stay right after the rewritten log lines.
  const definition = definitionLines(view);
  const kept = view.lines
    .slice(range.from, range.to)
    .filter((line, offset) => line.trim() && definition.has(range.from + offset));
  if (kept.length) body = `${body}\n\n${kept.join("\n")}`;
  const before = view.lines.slice(0, range.from).join("\n");
  const after = range.to < view.lines.length ? `\n\n${view.lines.slice(range.to).join("\n")}` : "";
  return `${before}\n\n${body}${after}`;
}

function mergeLogLines(existing: string[], oldLines: string[], summary: string, now: Date): string[] {
  const marker = logMarker(oldLines);
  const old = new Set(oldLines.map(line => line.trim()));
  const added = existing.filter(line => !old.has(line.trim()));
  // The AI text was made safe on its own; next to an old line that ends in a backtick its start needs it again.
  if (added.length && /`\s*$/.test(oldLines.at(-1) ?? "")) added[0] = added[0].replace(/^([\s>]*)(?=\$?=)/, "$1\u200b");
  // Every old log line stays, in its order, whether or not the AI copied it back.
  const kept = oldLines;
  if (added.length === 1) return [...kept, added[0]];
  if (added.length === 0) return [...kept, `${marker}${summaryLine(now, summary)}`];
  const [first, ...rest] = added;
  return [...kept, [first, ...rest.map(line => line.trim().replace(DATE_PREFIX, "").trim())].join("；")];
}

// ---------------------------------------------------------------------------------------------------------------------
// top

interface PlannedInsert {
  at: number;
  text: string;
  order: number;
}

interface NewSection {
  key: string;
  name: string;
  role: "none" | "sources" | "log";
  body: string;
}

/**
 * Splits a reply into sections by heading (code fences respected); the text before the first heading is not a section.
 * `arranged`: the parts of one section are joined without the blank lines around them.
 */
function replySections(reply: string, classify: Classifier, template: DetailTemplate, arranged: boolean): NewSection[] {
  const view = scan(reply, classify);
  const found = new Map<string, NewSection>();
  view.headings.forEach((heading, position) => {
    const to = view.headings[position + 1]?.line ?? view.lines.length;
    const body = view.lines.slice(heading.line + 1, to);
    const existing = found.get(heading.key);
    const part = arranged
      ? body.join("\n").replace(/^(?:[ \t]*\n)+|(?:(?<!\s)|(?<=\n)(?![ \t]*\n)(?<=^(?:[ \t]*\n)+))\s+$/g, "")
      : body.join("\n");
    if (arranged && existing && !(part && existing.body)) {
      existing.body ||= part;
      return;
    }
    if (existing) {
      existing.body = `${existing.body}\n\n${part}`;
      return;
    }
    const index = heading.key.startsWith("t") ? Number(heading.key.slice(1)) : -1;
    const section = index >= 0 ? template.sections[index] : undefined;
    found.set(heading.key, {
      key: heading.key,
      name: section?.name ?? heading.text,
      role: section?.role ?? (heading.key === "log" ? "log" : "none"),
      body: part
    });
  });
  const sections = [...found.values()];
  const order = (section: NewSection) => (section.key.startsWith("t") ? Number(section.key.slice(1)) : 1e6);
  return sections
    .map((section, position) => ({ section, position }))
    .sort((a, b) => order(a.section) - order(b.section) || a.position - b.position)
    .map(item => item.section);
}

/** What ends the update-log lines of a reply: a table, an image or a heading that is not a date. */
const NOT_LOG = /^(?:\||!\[|#{1,6}[ \t]+(?!\d{4}-\d{2}))/;

/**
 * A planned top run: the reply with every line under a section the template or the note has, as `canonicalDetail` does for
 * a merge. Text before the first section goes to the first section that is neither log nor sources; an unknown section stays
 * in the one before it as a sub-section (after the log or the sources: in that first section). The log lines, which the
 * plugin writes itself, and lines that only say there is nothing new are left out.
 */
function arrangeReply(
  reply: string,
  old: Scan,
  classify: Classifier,
  template: DetailTemplate,
  language: NoteLanguage
): { reply: string; nothingNew: boolean } {
  const view = scan(normalizeDetailHeadings(reply), classify);
  const headings = new Map(view.headings.map(heading => [heading.line, heading]));
  const definition = definitionLines(view);
  const inNote = new Set(old.headings.map(heading => heading.key));
  const logNames = new Set([...updateLogKeys()].map(name => `h:${name}`));
  const plain = [...template.sections, ...standardTemplate(language).sections].find(
    section => section.role === "none"
  )!;
  const toFirst = ["", `### ${plain.name}`, ""];
  const out = [...toFirst];
  let at: "text" | "sources" | "log" = "text";
  let nothingNew = false;
  const levelOf = (line: number): number =>
    view.code[line] ? 0 : (/^(#{1,6})[ \t]/.exec(view.lines[line] ?? "")?.[1].length ?? 0);
  view.lines.forEach((line, index) => {
    const heading = headings.get(index);
    if (heading) {
      if (heading.key === classify.logKey || logNames.has(heading.key)) at = "log";
      else if (heading.key.startsWith("t") || inNote.has(heading.key)) {
        at = heading.key === classify.sourcesKey ? "sources" : "text";
        out.push(line);
      } else {
        if (at !== "text") out.push(...toFirst);
        at = "text";
        out.push(`#${line}`);
      }
      return;
    }
    // A footnote definition is taken out of whatever section it is in, so it may follow any line.
    if (definition.has(index)) return void out.push(line);
    if (!view.code[index] && saysNothingNew(line)) {
      nothingNew = true;
      // A sub-heading with only this line under it goes too.
      let before = index - 1;
      while (before >= 0 && !view.lines[before].trim()) before--;
      let after = index + 1;
      while (after < view.lines.length && !view.lines[after].trim()) after++;
      const ends = after === view.lines.length || (levelOf(after) > 0 && levelOf(after) <= levelOf(before));
      if (at !== "log" && ends && levelOf(before)) {
        while (!out[out.length - 1].trim()) out.pop();
        if (/^#{4,6}[ \t]/.test(out[out.length - 1])) out.pop();
      }
      return;
    }
    if (at === "log") {
      if (!view.code[index] && !NOT_LOG.test(line)) return;
      out.push(...toFirst);
      at = "text";
    }
    out.push(line);
  });
  return { reply: out.join("\n"), nothingNew };
}

/** Planned top, sources: the lines the old section lacks. A table, quote or code block is left out only as a whole. */
function newSourceLines(body: string, existing: string): string {
  const lines = body.split("\n");
  const code = fencedLines(lines);
  const old = existing.split("\n").map(line => line.trim());
  const oldText = `\n${old.join("\n")}\n`;
  const out: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const kind = (line: number): string => (code[line] ? "code" : (/^\s*([|>])/.exec(lines[line] ?? "")?.[1] ?? ""));
    const first = index;
    if (kind(first)) while (index + 1 < lines.length && kind(index + 1) === kind(first)) index++;
    const block = lines.slice(first, index + 1);
    const text = block.map(line => line.trim()).join("\n");
    if (!text || !oldText.includes(`\n${text}\n`)) out.push(...block);
  }
  return out.join("\n").trim();
}

/** A sub-heading inside inserted content must sit below the `####` date heading. */
function deepenHeadings(body: string): string {
  const lines = body.split("\n");
  const code = fencedLines(lines);
  return lines
    .map((line, index) => {
      const match = code[index] ? null : /^(#{1,6})([ \t].*|[ \t]*)$/.exec(line);
      return match && match[1].length < 5 ? `#####${match[2]}` : line;
    })
    .join("\n");
}

function relabel(text: string, map: Map<string, string>): string {
  if (!map.size) return text;
  const lines = text.split("\n");
  const code = fencedLines(lines);
  return lines
    .map((line, index) =>
      code[index]
        ? line
        : line.replace(FOOTNOTE_REF, (whole, label: string) => (map.has(label) ? `[^${map.get(label)}]` : whole))
    )
    .join("\n");
}

function composeTop(input: WritebackInput): WritebackResult {
  const { oldDetail: old, template, language, now } = input;
  const classify = classifier(template, language);
  const oldView = scan(old, classify);
  const date = formatDate(now);
  const arranged = input.planned ? arrangeReply(input.aiDetail, oldView, classify, template, language) : null;
  const sections = replySections(arranged?.reply ?? input.aiDetail, classify, template, !!arranged).filter(
    section => section.key !== classify.logKey
  );

  // Footnotes: definitions leave the section bodies; labels the reply defines itself are renumbered after the old ones.
  const oldDefinitions = definitions(oldView);
  const oldTargets = new Map(oldDefinitions.map(item => [item.label, item.target]));
  let counter = 0;
  oldView.lines.forEach((line, index) => {
    if (oldView.code[index]) return;
    for (const match of line.matchAll(FOOTNOTE_REF))
      if (/^\d+$/.test(match[1])) counter = Math.max(counter, Number(match[1]));
  });
  const used = new Set([...oldTargets.keys()]);
  const map = new Map<string, string>();
  const newDefinitions: { label: string; text: string; target: string }[] = [];
  const seen = new Set<string>();
  const bodies = sections.map(section => {
    const lines = section.body.split("\n");
    const view = { lines, code: fencedLines(lines) };
    const defined = definitions(view);
    const drop = new Set<number>();
    for (const item of defined) {
      for (let line = item.first; line <= item.last; line++) drop.add(line);
      const again = seen.has(item.label);
      // A second definition of one label is never shown; a planned run still keeps its text, under a label of its own.
      if (again && (!arranged || newDefinitions.some(known => known.target === item.target))) continue;
      seen.add(item.label);
      // The same source wikilink is the same definition, whether or not either carries the `%%vam-src:…%%` comment.
      const oldTarget = oldTargets.get(item.label);
      if (oldTarget !== undefined && withoutSourceIdentity(oldTarget) === withoutSourceIdentity(item.target)) continue;
      let label = item.label;
      if (/^\d+$/.test(label)) {
        counter++;
        label = String(counter);
      } else if (used.has(label)) {
        let suffix = 2;
        while (used.has(`${label}-${suffix}`)) suffix++;
        label = `${label}-${suffix}`;
      }
      used.add(label);
      if (label !== item.label && !again) map.set(item.label, label);
      newDefinitions.push({ label, text: item.text, target: item.target });
    }
    return lines.filter((_line, index) => !drop.has(index)).join("\n");
  });

  const plan: PlannedInsert[] = [];
  const endParts: string[] = [];
  const batch: string[] = [];
  const bodyOf = (index: number, dated: boolean): string => {
    const body = relabel(bodies[index].trim(), map);
    return dated ? deepenHeadings(body) : body;
  };
  const needsBlank = (at: number): boolean => old[at] === "\n" && at + 1 < old.length && old[at + 1] !== "\n";

  sections.forEach((section, index) => {
    const content = bodies[index].trim();
    if (!content || isPlaceholder(content)) return;
    const dated = section.role !== "sources";
    const body = bodyOf(index, dated);
    const range = sectionRange(oldView, section.key);
    if (!range) {
      batch.push(dated ? `### ${section.name}\n\n#### ${date}\n\n${body}` : `### ${section.name}\n\n${body}`);
      return;
    }
    if (dated) {
      const at = lineEnd(oldView, range.heading.line);
      plan.push({ at, text: `\n\n#### ${date}\n\n${body}${needsBlank(at) ? "\n" : ""}`, order: 0 });
      return;
    }
    const last = lastContentLine(oldView, range.from, range.to);
    const oldLines = oldView.lines.slice(range.from, range.to);
    const existing = new Set(oldLines.map(line => line.trim()));
    const items = arranged
      ? newSourceLines(body, oldLines.join("\n"))
      : body
          .split("\n")
          .filter(line => !line.trim() || !existing.has(line.trim()))
          .join("\n")
          .trim();
    if (!items) return;
    const at = lineEnd(oldView, last >= 0 ? last : range.heading.line);
    // One list goes on as one list; a planned reply's table or paragraph must not run into the old last line.
    const joins = last >= 0 && (!arranged || [oldView.lines[last], items].every(text => /^\s*[-*+][ \t]/.test(text)));
    plan.push({
      at,
      text: `${joins ? "\n" : "\n\n"}${items}${last >= 0 || !needsBlank(at) ? "" : "\n"}`,
      order: 0
    });
  });

  // Nothing would be written but the log line: right for a reply that is empty or says so, else its text would be lost.
  if (
    arranged &&
    !arranged.nothingNew &&
    input.aiDetail.trim() &&
    !plan.length &&
    !batch.length &&
    !newDefinitions.length
  )
    return { ok: false, reason: "nothing_added" };

  if (batch.length) {
    if (oldView.headings.length) {
      const at = oldView.starts[oldView.headings[0].line];
      const lead = at > 0 && old.slice(at - 2, at) !== "\n\n" ? "\n" : "";
      plan.push({ at, text: `${lead}${batch.join("\n\n")}\n\n`, order: 0 });
    } else if (!input.planned && old.trim()) plan.push({ at: 0, text: `${batch.join("\n\n")}\n\n`, order: 0 });
    else endParts.push(batch.join("\n\n"));
  }

  // The plugin's own log line goes last in the log section; a missing section is added at the end.
  const logRange = sectionRange(oldView, classify.logKey);
  // The new line uses the same list marker as the old log lines, so the section stays one list.
  const logLine = `${logMarker(logLines(oldView, classify.logKey))}${withChanges(summaryLine(now, input.summary), input)}`;
  if (logRange) {
    const content = lastContentLine(oldView, logRange.from, logRange.to);
    const at = lineEnd(oldView, content >= 0 ? content : logRange.heading.line);
    // Inside an existing folded callout the new line is one more callout line.
    const written = content >= 0 && logIsCallout(oldView, classify.logKey) ? `> ${logLine}` : logLine;
    plan.push({
      at,
      text: `${content >= 0 ? "\n" : "\n\n"}${written}${content >= 0 || !needsBlank(at) ? "" : "\n"}`,
      order: 1
    });
  } else {
    const name = logHeadingName(template, language);
    endParts.push(`### ${name}\n\n${isResearchNotesHeading(name) ? foldedLog([logLine], name) : logLine}`);
  }

  if (newDefinitions.length) {
    const text = newDefinitions.map(item => item.text.replace(/^\[\^[^\]\s]+\]/, () => `[^${item.label}]`)).join("\n");
    const last = oldDefinitions[oldDefinitions.length - 1];
    if (last) plan.push({ at: lineEnd(oldView, last.last), text: `\n${text}`, order: -1 });
    else endParts.push(text);
  }

  if (endParts.length) {
    const separator = !old ? "" : old.endsWith("\n\n") ? "" : old.endsWith("\n") ? "\n" : "\n\n";
    plan.push({ at: old.length, text: `${separator}${endParts.join("\n\n")}`, order: 2 });
  }

  plan.sort((a, b) => a.at - b.at || a.order - b.order);
  let detail = "";
  let cursor = 0;
  const inserts: WritebackInsert[] = [];
  for (const item of plan) {
    // Last, as in intakeAiMarkdown: a line left out above (log, placeholder, footnote, known source) can put a backtick next to `= …`.
    let text = neutralizeAiMarkdown(item.text, { topicCard: true });
    detail += old.slice(cursor, item.at);
    // The same across the border with the old text, which stays as it is: the zero-width space goes into the insert.
    if (/`[\s>]*$/.test(detail)) text = text.replace(/^([\s>]*)(?=\$?=)/, "$1\u200b");
    if (/^[\s>]*\$?=/.test(old.slice(item.at))) text = text.replace(/`(?=[\s>]*$)/, "`\u200b");
    inserts.push({ offset: detail.length, text });
    detail += text;
    cursor = item.at;
  }
  detail += old.slice(cursor);
  if (input.afterAssemble) detail = input.afterAssemble(detail);
  const record = recordOf(detail, inserts);
  return verifyInserts(old, detail, inserts) ? { ok: true, detail, record } : { ok: false, reason: "top_invariant" };
}

function recordOf(detail: string, inserts: WritebackInsert[]): WritebackRecord {
  const kept: string[] = [];
  let position = 0;
  for (const insert of inserts) {
    kept.push(detail.slice(position, insert.offset));
    position = insert.offset + insert.text.length;
  }
  kept.push(detail.slice(position));
  return { inserts, kept };
}

/**
 * The top invariant: cut every recorded insert out of the result by its offset and the old Detail must come back exactly.
 * Offsets must increase without overlap and each insert must really sit at its offset. No substring search.
 */
export function verifyInserts(oldDetail: string, detail: string, inserts: WritebackInsert[]): boolean {
  const pieces: string[] = [];
  let position = 0;
  for (const insert of inserts) {
    if (!insert.text || insert.offset < position || insert.offset + insert.text.length > detail.length) return false;
    if (detail.slice(insert.offset, insert.offset + insert.text.length) !== insert.text) return false;
    pieces.push(detail.slice(position, insert.offset));
    position = insert.offset + insert.text.length;
  }
  pieces.push(detail.slice(position));
  return pieces.join("") === oldDetail;
}

/**
 * After background charting: the old text pieces must all still be there, in order and without overlap, and nothing may
 * come before the first of them unless the first insert was at the very start. Only the inserted content may have changed.
 */
export function chartPreserves(record: WritebackRecord, charted: string): boolean {
  let position = 0;
  let first = true;
  for (const piece of record.kept) {
    if (!piece) {
      first = false;
      continue;
    }
    const found =
      first && record.inserts[0]?.offset !== 0
        ? charted.startsWith(piece)
          ? 0
          : -1
        : charted.indexOf(piece, position);
    if (found < 0) return false;
    position = found + piece.length;
    first = false;
  }
  return true;
}

/** The Detail without its "nothing new this time" lines and the headings they leave empty; code and the log section stay. */
function withoutNothingNew(detail: string, classify: Classifier): string {
  const view = scan(detail, classify);
  const log = sectionRange(view, classify.logKey);
  const levelOf = (line: number): number =>
    view.code[line] ? 0 : (/^(#{1,6})[ \t]/.exec(view.lines[line] ?? "")?.[1].length ?? 0);
  const gone = new Set<number>();
  const next = (line: number, step: 1 | -1): number => {
    do line += step;
    while (line >= 0 && line < view.lines.length && (gone.has(line) || !view.lines[line].trim()));
    return line;
  };
  view.lines.forEach((line, index) => {
    if (view.code[index] || line.startsWith(">") || (log && index >= log.from && index < log.to)) return;
    if (!saysNothingNew(line)) return;
    gone.add(index);
    const after = next(index, 1);
    for (let before = next(index, -1); levelOf(before); before = next(before, -1)) {
      if (after < view.lines.length && !(levelOf(after) && levelOf(after) <= levelOf(before))) break;
      gone.add(before);
    }
  });
  if (!gone.size) return detail;
  const kept = view.lines
    .filter((line, index) => !gone.has(index) && (line.trim() || view.code[index] || !gone.has(index - 1)))
    .join("\n");
  // Lines that were apart now follow each other: made safe again as they are written.
  return neutralizeAiMarkdown(kept, { topicCard: true });
}

// ---------------------------------------------------------------------------------------------------------------------
// Pictures of the old note. Earlier versions wrote them at the end of Detail, inside the update log, and a rewrite that
// puts dropped pictures back would then show them twice: the log holds record lines only, and each picture is written once.

/** A picture or video alone on its line; the group is its address. */
const PICTURE_LINE = /^\s*!\[[^\]]*\]\(\s*(<[^<>]*>|(?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"]*")?\s*\)\s*$/;
/** A line that is only a link: under a picture it names where the picture is from. */
const LINK_LINE = /^\s*\[[^\]]*\]\(\s*(<[^<>]*>|(?:[^\s()]|\([^\s()]*\))+)\s*\)\s*$/;

interface Picture {
  url: string;
  image: string;
  link?: { url: string; line: string };
}

const addressIn = (pattern: RegExp, line: string): string | undefined => pattern.exec(line)?.[1].replace(/^<|>$/g, "");

/** Every picture or video written in a line, wherever it stands; the group is its address. */
const EMBEDS = /(?<!!\[)!\[[^\]]*\]\(\s*(<[^<>]*>|(?:[^\s()]|\([^\s()]*\))+)/g;

/** Whether `text` already embeds this address (a plain link to it does not show it); a video counts under any spelling. */
function shows(text: string, url: string): boolean {
  const lines = text.split("\n");
  const code = fencedLines(lines);
  const wanted = youtubeVideoId(url) ?? url;
  return lines.some(
    (line, at) =>
      !code[at] &&
      [...line.matchAll(EMBEDS)].some(found => {
        const address = found[1].replace(/^<|>$/g, "");
        return (youtubeVideoId(address) ?? address) === wanted;
      })
  );
}

function splitPictures(lines: string[]): { text: string[]; pictures: Picture[] } {
  const code = fencedLines(lines);
  const text: string[] = [];
  const pictures: Picture[] = [];
  for (let at = 0; at < lines.length; at++) {
    const url = code[at] ? undefined : addressIn(PICTURE_LINE, lines[at]);
    if (!url) {
      text.push(lines[at]);
      continue;
    }
    const picture: Picture = { url, image: lines[at].trim() };
    let next = at + 1;
    while (next < lines.length && !lines[next].trim()) next++;
    const source = next < lines.length && !code[next] ? addressIn(LINK_LINE, lines[next]) : undefined;
    if (source) {
      picture.link = { url: source, line: lines[next].trim() };
      at = next;
    }
    pictures.push(picture);
  }
  return { text, pictures };
}

/** Writes each picture into the text: where it already stands, else before the sources and the log. Its source link goes under it. */
function placeInText(detail: string, pictures: Picture[], classify: Classifier): string {
  for (const picture of pictures) {
    const lines = detail.split("\n");
    const code = fencedLines(lines);
    const block = [picture.image];
    if (picture.link && !detail.includes(picture.link.url)) block.push("", picture.link.line);
    const there = lines.findIndex((line, at) => !code[at] && addressIn(PICTURE_LINE, line) === picture.url);
    if (there >= 0) {
      // As the note had it, with its source link.
      lines.splice(there, 1, ...block);
      detail = lines.join("\n");
      continue;
    }
    if (shows(detail, picture.url)) continue;
    const tail = scan(detail, classify).headings.find(
      heading => heading.key === classify.sourcesKey || heading.key === classify.logKey
    );
    const at = tail ? tail.line : lines.length;
    const head = lines.slice(0, at).join("\n").trimEnd();
    const rest = lines.slice(at).join("\n");
    detail = [head, block.join("\n"), rest].filter(Boolean).join("\n\n");
  }
  return detail;
}

/** top: the old text stays as it is, so a picture it already has is left out of the reply. */
function withoutOldPictures(reply: string, old: string): string {
  const lines = reply.split("\n");
  const code = fencedLines(lines);
  const gone = new Set<number>();
  lines.forEach((line, at) => {
    const url = code[at] ? undefined : addressIn(PICTURE_LINE, line);
    if (!url || !shows(old, url)) return;
    gone.add(at);
    let next = at + 1;
    while (next < lines.length && !lines[next].trim()) next++;
    const source = next < lines.length && !code[next] ? addressIn(LINK_LINE, lines[next]) : undefined;
    if (source && old.includes(source)) gone.add(next);
  });
  return gone.size ? lines.filter((_line, at) => !gone.has(at)).join("\n") : reply;
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry point

export function composeWriteback(raw: WritebackInput): WritebackResult {
  const input = {
    ...raw,
    // New headings are written in the language of the text; headings the note already has stay as they are.
    template: headingsFollowText(raw.language)
      ? inTextLanguage(raw.template, `${raw.oldDetail}\n${raw.aiDetail}`)
      : raw.template,
    aiDetail: titleBareCallouts(raw.aiDetail, raw.language, bareCalloutLines(raw.oldDetail))
  };
  if (input.mode === "top")
    return composeTop({ ...input, aiDetail: withoutOldPictures(input.aiDetail, input.oldDetail) });
  const classify = classifier(input.template, input.language);
  const key = classify.logKey;
  const heading = logHeadingName(input.template, input.language);
  if (input.planned) input.aiDetail = withoutNothingNew(input.aiDetail, classify);
  const view = scan(input.aiDetail, classify);
  const oldLog = splitPictures(logLines(scan(input.oldDetail, classify), key));
  const oldLines = oldLog.text;
  const pictures = oldLog.pictures;
  let detail: string;
  if (input.mode === "merge") {
    detail = withLogLines(input.aiDetail, view, key, heading, input.language, existing => {
      const added = splitPictures(existing);
      pictures.push(...added.pictures);
      const lines = mergeLogLines(added.text, oldLines, input.summary, input.now);
      return [...lines.slice(0, -1), withChanges(lines.at(-1)!, input)];
    });
  } else {
    const line = `${logMarker(oldLines)}${formatDate(input.now)}\u3000${translate(input.language, "note.writeback_fresh")}`;
    const logged = withChanges(line, input);
    detail = withLogLines(input.aiDetail, view, key, heading, input.language, () => [...oldLines, logged]);
  }
  // A rewrite that puts a dropped picture back writes the picture only; its source link goes back under it here.
  const linked = splitPictures(input.oldDetail.split("\n")).pictures.filter(it => it.link && shows(detail, it.url));
  detail = placeInText(detail, [...linked, ...pictures], classify);
  return { ok: true, detail, record: { inserts: [], kept: [detail] } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Backup

export interface BackupPort {
  folderExists(path: string): Promise<boolean>;
  /** File names (or paths) in the folder. */
  list(folder: string): Promise<string[]>;
  createFolder(path: string): Promise<void>;
  create(path: string, content: string): Promise<void>;
  read(path: string): Promise<string>;
}

export type BackupResult = { ok: true; path: string } | { ok: false };

/**
 * Copies a note file byte for byte to `<folder>/<note name> YYYY-MM-DD HHmmss.md` (never overwriting: ` (n)` on a clash)
 * and reads it back. Any failure, or a copy that differs, is `{ ok: false }`; it never throws. The folder is created only here.
 */
export async function backupNote(
  port: BackupPort,
  input: { notePath: string; content: string; folder: string; now: Date }
): Promise<BackupResult> {
  try {
    const folder = input.folder.replace(/(?<!\/)\/+$/, "");
    const parts = folder.split("/").filter(Boolean);
    let exists = true;
    for (let index = 0; index < parts.length; index++) {
      const path = parts.slice(0, index + 1).join("/");
      if (await port.folderExists(path)) continue;
      exists = false;
      await port.createFolder(path);
    }
    const taken = new Set(
      exists ? (await port.list(folder)).map(name => (name.split("/").pop() ?? name).toLocaleLowerCase()) : []
    );
    const base = (input.notePath.split("/").pop() ?? input.notePath).replace(/\.md$/i, "");
    const stem = `${base} ${formatDate(input.now)} ${formatTime(input.now)}`;
    let name = `${stem}.md`;
    for (let attempt = 1; taken.has(name.toLocaleLowerCase()); attempt++) name = `${stem} (${attempt}).md`;
    const path = `${folder}/${name}`;
    await port.create(path, input.content);
    return (await port.read(path)) === input.content ? { ok: true, path } : { ok: false };
  } catch {
    return { ok: false };
  }
}
