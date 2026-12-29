import { escapeRegExp } from "../../escape-regexp";
import { estimateTokens } from "../../../ai/context-builder";
import { guardGivenMedia } from "../../../ai/markdown-neutralize";
import { translate, uiLocale, type ContentLanguage } from "../../../i18n";
import { inLanguage, inLanguageNaming } from "../_shared/fragments";
import type { ReasoningLevel } from "../../../ai/types";
import {
  cleanOutlineSummary,
  OUTLINE_NODE_LIMIT,
  parseOutline,
  sanitizeOutlineDraft,
  type OutlineNode
} from "../../../experiences/visual-map/outline-import";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import limitsEn from "./limits.en.md";
import limitsZh from "./limits.zh.md";
import limitsOneLevelEn from "./limits-one-level.en.md";
import limitsOneLevelZh from "./limits-one-level.zh.md";
import closingFull from "./closing-full.md";
import closingOneLevel from "./closing-one-level.md";
import template from "./prompt.md";
import sourceBlock from "./source-block.md";
import sourceChildren from "./source-children.md";
import sourceMaterial from "./source-material.md";
import sourceNote from "./source-note.md";
import sourceSummary from "./source-summary.md";
import sourcePlace from "./source-place.md";
import summaryBasis from "./summary-basis.md";
import summaryBasisNote from "./summary-basis-note.md";
import summaryBasisSource from "./summary-basis-source.md";
import topicLineEn from "./topic-line.en.md";
import topicLineZh from "./topic-line.zh.md";

export interface OutlineGenerateRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  topic: string;
  /** The preset's instruction text; may contain a topic placeholder. */
  presetText: string;
  language: ContentLanguage;
  /** Language of the prompt and model output; defaults to `language`, which stays the interface language for errors. */
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  /** The content decides how far to split: replaces the preset's own count and depth (the outline ceiling still holds). */
  byContent?: true;
  /**
   * Only the one level directly under the topic, listed in full (an expand of a card that has a parent): replaces the
   * by-content limits and the closing line. The caller still keeps only that level of the reply.
   */
  levels?: 1;
  /** Untrusted: the topic's current note body, quoted as data in the prompt (expansion only). Blank = none. */
  noteDetail?: string;
  /** Untrusted: the topic's current summary, quoted as data (expansion only); the new subtopics start from it. Blank = none. */
  noteSummary?: string;
  /** Untrusted: titles of the topic's current subtopics, quoted as data; the outline must not repeat them. */
  existingChildren?: string[];
  /** Untrusted: the titles above the topic, root first (expansion only). */
  path?: string[];
  /** Untrusted: titles of the topics beside it, at most {@link PLACE_SIBLING_LIMIT}. */
  siblings?: string[];
  /** Untrusted: title and brief of the map's final question, when it has one (cut at {@link PLACE_QUESTION_LIMIT} characters). */
  finalQuestion?: string;
  /** Untrusted: the map's data sources (documents or condensed findings, then the source list), quoted as data in a block of its own before the note. Blank = none. */
  sourceMaterial?: string;
  /** Today's date (YYYY-MM-DD) from the program clock; the service fills it in, so a request does not have to carry it. */
  today?: string;
}
export interface OutlineGenerateResult {
  /** Heading-only Markdown (fence removed, summary lines taken out), ready for the outline textarea and `parseOutline`. */
  markdown: string;
  /** The headings in order; each carries the AI's one-line `summary` (the reply is refused when any heading lacks one). */
  nodes: OutlineNode[];
}
export type OutlineGenerateErrorCode =
  | "empty_topic"
  | "over_budget"
  /** The request carries a note or existing subtopics and exceeds the budget: refused whole, never truncated. */
  | "note_too_long"
  | "stopped"
  | "invalid"
  | "no_headings"
  | "non_heading"
  | "too_many"
  | "missing_summary";
/** Typed failure of outline generation; `message` is already localized. */
export class OutlineGenerateError extends Error {
  constructor(
    readonly code: OutlineGenerateErrorCode,
    message: string
  ) {
    super(message);
    this.name = "OutlineGenerateError";
  }
}

/** The topic placeholders a preset may contain (Traditional Chinese and English); the English one is case-insensitive. */
export const OUTLINE_TOPIC_PLACEHOLDERS: readonly string[] = ["{填入研究主題}", "{research topic}"];
export const OUTLINE_GENERATE_TOKEN_BUDGET = 32_000;
const PLACEHOLDER_PATTERN = new RegExp(OUTLINE_TOPIC_PLACEHOLDERS.map(escapeRegExp).join("|"), "gi");

/**
 * Put the topic into the preset. Every placeholder is replaced by the topic as a JSON string, so the model sees it
 * as quoted data; a preset without a placeholder gets a labelled topic line appended.
 */
export function applyTopicToPreset(presetText: string, topic: string, language: ContentLanguage): string {
  const quoted = JSON.stringify(topic.trim());
  PLACEHOLDER_PATTERN.lastIndex = 0;
  if (PLACEHOLDER_PATTERN.test(presetText)) return presetText.replace(PLACEHOLDER_PATTERN, () => quoted);
  const line = renderTemplate(inLanguage({ zh: topicLineZh, en: topicLineEn }, language), { topic: quoted });
  return `${presetText.trimEnd()}\n\n${line}`;
}

export const PLACE_SIBLING_LIMIT = 60;
export const PLACE_QUESTION_LIMIT = 2_000;
/** Where the topic sits, as its own quoted, untrusted block. Empty when the request carries no path, no siblings and no final question. */
function placeSection(request: OutlineGenerateRequest): string {
  const clean = (list?: string[]): string[] => (list ?? []).map(item => item.trim()).filter(Boolean);
  const path = clean(request.path);
  const siblings = clean(request.siblings).slice(0, PLACE_SIBLING_LIMIT);
  const finalQuestion = [...(request.finalQuestion?.trim() ?? "")].slice(0, PLACE_QUESTION_LIMIT).join("");
  if (!path.length && !siblings.length && !finalQuestion) return "";
  const place = {
    ...(path.length ? { path } : {}),
    ...(siblings.length ? { siblings } : {}),
    ...(finalQuestion ? { finalQuestion } : {})
  };
  return `${renderTemplate(sourcePlace, { json: JSON.stringify(place) })}\n\n`;
}
/** The note and existing subtopics a request carries (blank note and blank titles dropped). */
function noteInputs(request: OutlineGenerateRequest): { note: string; summary: string; children: string[] } {
  return {
    summary: request.noteSummary?.trim() ?? "",
    note: request.noteDetail?.trim() ? request.noteDetail : "",
    children: (request.existingChildren ?? []).map(item => item.trim()).filter(Boolean)
  };
}
/** The map's data sources as their own quoted, untrusted block. Empty when the request carries none. */
function sourceSection(request: OutlineGenerateRequest): string {
  const material = request.sourceMaterial?.trim() ? request.sourceMaterial : "";
  return material ? `${renderTemplate(sourceMaterial, { json: JSON.stringify(material) })}\n\n` : "";
}
/** The block placed before the preset: the note and subtopics as quoted, untrusted data. Empty when there are neither. */
function noteSection(request: OutlineGenerateRequest): string {
  const { note, summary, children } = noteInputs(request);
  if (!note && !summary && !children.length) return "";
  return `${renderTemplate(sourceBlock, {
    note: [
      summary ? `\n${renderTemplate(sourceSummary, { json: JSON.stringify(summary) })}` : "",
      note ? `\n${renderTemplate(sourceNote, { json: JSON.stringify(note) })}` : ""
    ].join(""),
    children: children.length ? `\n${renderTemplate(sourceChildren, { json: JSON.stringify(children) })}` : ""
  })}\n\n`;
}

const WRAPPING_FENCE = /^(`{3,}|~{3,})[ \t]*[\w-]*[ \t]*\n([\s\S]*?)\n[ \t]*\1[`~]*[ \t]*$/;
/** Remove one fence that wraps the whole reply; anything else is left for the parser to judge. */
export function stripWrappingFence(raw: string): string {
  const text = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n?/g, "\n").trim();
  const match = WRAPPING_FENCE.exec(text);
  return match ? match[2] : text;
}

const REPLY_HEADING = /^ {0,3}#{1,6}(?:[ \t]+.*)?$/;
const REPLY_SUMMARY = /^ {0,3}>[ \t]?(.*)$/;
/**
 * Take the summary lines out of a reply: a `>` line directly under a heading line is that heading's summary. Every
 * other `>` line stays in the text, where `parseOutline` counts it as a non-heading line. Returns the heading-only
 * text and, per heading in order, its summary (empty string for a bare `>`, undefined for none).
 */
function splitSummaries(text: string): { text: string; summaries: (string | undefined)[] } {
  const kept: string[] = [];
  const summaries: (string | undefined)[] = [];
  let afterHeading = false;
  let gap = false; // blank line(s) right after a heading line
  for (const line of text.split("\n")) {
    const quote = REPLY_SUMMARY.exec(line);
    if (quote && afterHeading) {
      summaries[summaries.length - 1] = quote[1].trim();
      afterHeading = false;
      continue;
    }
    if (quote && gap) {
      // Heading, blank line, `>`: still rejected, but as a missing summary so the retry runs (the heading stays without one).
      gap = false;
      continue;
    }
    gap = (afterHeading || gap) && line.trim() === "";
    afterHeading = REPLY_HEADING.test(line);
    if (afterHeading) summaries.push(undefined);
    kept.push(line);
  }
  return { text: kept.join("\n"), summaries };
}

/**
 * Accept only heading Markdown where each heading line is followed by one `> summary` line: wrapping fence removed,
 * summary lines taken out, headings cleaned with `sanitizeOutlineDraft`, then `parseOutline` (not relaxed). Anything the
 * parser reports as an error, any non-heading line (a `>` line anywhere but right under a heading included), comment,
 * fenced block or front matter, no heading at all, more than the 100-heading limit, or a heading (the root too) without
 * a non-empty summary rejects the whole reply.
 */
export function parseOutlineReply(raw: string, language: ContentLanguage): OutlineGenerateResult {
  const locale = uiLocale(language);
  const split = splitSummaries(stripWrappingFence(raw));
  // A heading title that would break a note (unpaired [[ ]], an escaped fence) is cleaned here, as the outline box does,
  // so one such heading does not fail the whole AI reply; the user's own pasted outline still goes through the strict parser.
  const text = sanitizeOutlineDraft(split.text);
  const parsed = parseOutline(text);
  if (parsed.nodes.length > OUTLINE_NODE_LIMIT)
    throw new OutlineGenerateError(
      "too_many",
      translate(locale, "error.outline_generate_too_many", parsed.nodes.length, OUTLINE_NODE_LIMIT)
    );
  if (!parsed.nodes.length && parsed.headingLines === 0)
    throw new OutlineGenerateError("no_headings", translate(locale, "error.outline_generate_no_headings"));
  const first = parsed.errors[0];
  if (first)
    throw new OutlineGenerateError(
      "invalid",
      translate(locale, "error.outline_generate_invalid", translate(locale, first.key, ...first.values))
    );
  if (parsed.ignoredLines || parsed.skippedLines)
    throw new OutlineGenerateError(
      "non_heading",
      translate(locale, "error.outline_generate_non_heading", parsed.ignoredLines + parsed.skippedLines)
    );
  // The request may carry the user's sources, and a one-line summary has no use for a web picture: no address counts as given.
  const summaries = split.summaries.map(summary => guardGivenMedia(cleanOutlineSummary(summary), new Set()));
  const missing =
    parsed.nodes.length !== summaries.length ? parsed.nodes.length : summaries.filter(item => !item).length;
  if (missing)
    throw new OutlineGenerateError(
      "missing_summary",
      translate(locale, "error.outline_generate_missing_summary", missing)
    );
  const nodes = parsed.nodes.map((node, index) => ({ ...node, summary: summaries[index] }));
  return { markdown: `${text}\n`, nodes };
}

/**
 * Generate an outline (headings, each with a one-line summary) from a topic and a preset. The whole request must fit the token budget; nothing is
 * truncated. Plain text reply (no response schema).
 */
export const outlineGenerateStep: StepDefinition<OutlineGenerateRequest, OutlineGenerateResult> = {
  id: "outline-generate",
  version: 10,
  render: request => {
    const content = request.contentLanguage ?? request.language;
    const hasSource = !!sourceSection(request);
    const hasNote = !!noteSection(request);
    return renderTemplate(template, {
      noteSection: `${sourceSection(request)}${placeSection(request)}${noteSection(request)}`,
      // The outline is written offline; the date lets it place a recent topic.
      todayLine: request.today ? ` Today's date: ${request.today}.` : "",
      summaryBasis: hasSource ? summaryBasisSource : hasNote ? summaryBasisNote : summaryBasis,
      languageInstruction: inLanguageNaming({ zh: languageZh, en: languageEn }, content, { language: "region" }, "en", {
        kind: "topic",
        text: request.topic
      }),
      preset:
        request.levels === 1
          ? `${applyTopicToPreset(request.presetText, request.topic, content)}\n\n${inLanguage({ zh: limitsOneLevelZh, en: limitsOneLevelEn }, content)}`
          : request.byContent
            ? `${applyTopicToPreset(request.presetText, request.topic, content)}\n\n${inLanguage({ zh: limitsZh, en: limitsEn }, content)}`
            : applyTopicToPreset(request.presetText, request.topic, content),
      closingLine: (request.levels === 1 ? closingOneLevel : closingFull).trimEnd()
    });
  },
  policy: (prompt, request) => {
    const locale = uiLocale(request.language);
    if (!request.topic.trim())
      throw new OutlineGenerateError("empty_topic", translate(locale, "error.outline_generate_empty_topic"));
    if (estimateTokens(prompt) > OUTLINE_GENERATE_TOKEN_BUDGET) {
      // A request with a note or subtopics is refused whole (never truncated, never retried with the title only), with its own wording.
      const { note, summary, children } = noteInputs(request);
      if (note || summary || children.length || request.sourceMaterial?.trim())
        throw new OutlineGenerateError("note_too_long", translate(locale, "error.outline_generate_note_too_long"));
      throw new OutlineGenerateError("over_budget", translate(locale, "error.outline_generate_over_budget"));
    }
  },
  parse: (raw, request) => parseOutlineReply(raw, request.language)
};
