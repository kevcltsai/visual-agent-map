import type { VisualReference } from "./types";
import {
  NOTE_LANGUAGES,
  noteLanguageOf,
  translate,
  verbatimHeadingLanguage,
  type NoteLanguage,
  type ContentLanguage
} from "../i18n";
import { headingsFollowText } from "../i18n/section-names";
import { fencedLines } from "./markdown-blocks";
import { NEW_STANDARD_HEADING_KEYS } from "./section-aliases";
import {
  isBuiltinTemplateId,
  sectionLookup,
  LEGACY_STANDARD,
  STANDARD,
  standardTemplate,
  TEXTBOOK_TEMPLATE_ID,
  type DetailTemplate
} from "./detail-templates";
import { inTextLanguage, localNothingNewOf, nothingNewSentences } from "./section-locale";

export { fencedLines } from "./markdown-blocks";

const SENTENCE_END = /[。！？；!?;]/;

// Full-width and CJK code points take a whole unit of display width; every other character takes half a unit.
const WIDE_CHARACTER =
  /[\u1100-\u115f\u2e80-\u303e\u3040-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const characterWidth = (character: string): number => (WIDE_CHARACTER.test(character) ? 1 : 0.5);
/** The longest one-sentence summary, in display units. */
export const SUMMARY_LIMIT = 80;
/** The length of a summary in the display units of {@link truncateSummary}. */
export const summaryWidth = (value: string): number =>
  Array.from(value.trim()).reduce((sum, character) => sum + characterWidth(character), 0);

/**
 * Shortens a map summary to `limit` display units without leaving trailing whitespace. CJK and full-width characters
 * count 1, other characters 0.5 (80 units = 80 Chinese characters or about 160 Latin ones).
 * Prefers a sentence end, then a word gap, in the second half of the window; otherwise
 * cuts hard. Shortened text that does not end a sentence gets an ellipsis within the limit.
 */
export function truncateSummary(value: string, limit = SUMMARY_LIMIT): string {
  const characters = Array.from(value.trim());
  const widths = characters.map(characterWidth);
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (total <= limit) return characters.join("");
  // `end(count)` is the width of the first `count` characters.
  const prefix: number[] = [0];
  for (const width of widths) prefix.push(prefix[prefix.length - 1] + width);
  const floor = limit / 2;
  for (let index = characters.length - 1; index >= 0; index--) {
    if (prefix[index + 1] > limit || prefix[index + 1] < floor) continue;
    const character = characters[index];
    if (SENTENCE_END.test(character) || (character === "." && /\s/.test(characters[index + 1] ?? "")))
      // Nothing follows any more: a semicolon would say that the text broke off.
      return characters
        .slice(0, index + 1)
        .join("")
        .replace(/[；;]$/, mark => (mark === "；" ? "。" : "."));
  }
  // Room for the ellipsis (one unit) is kept inside the limit.
  let count = 0;
  while (count < characters.length && prefix[count + 1] <= limit - 1) count++;
  const window = characters.slice(0, count);
  let gap = -1;
  for (let index = window.length - 1; index >= 0 && prefix[index] >= floor && gap < 0; index--)
    if (/\s/.test(window[index])) gap = index;
  return `${(gap >= 0 ? window.slice(0, gap) : window).join("").trimEnd()}…`;
}

/** A source wikilink without the `%%vam-src:<node-id|->:<rev8>%%` comment VAM writes after it: two targets name the same source when these match. */
export function withoutSourceIdentity(target: string): string {
  return target.replace(/(?<![ \t])[ \t]*%%vam-src:[^%\n]*%%/g, "").trim();
}

/**
 * A footnote definition VAM writes for a note source: an old `src-` label, a single wikilink (with or without the
 * `%%vam-src:<node-id|->:<rev8>%%` comment), or an external-source note. Other footnotes belong to the writer and are
 * left alone.
 */
export function sourceFootnoteDefinition(line: string): { label: string; target: string } | null {
  const match = /^\[\^([^\]\s]+)\]:[ \t]*(?![ \t])(.*)$/.exec(line);
  if (!match) return null;
  const target = match[2].trim();
  const external = NOTE_LANGUAGES.some(locale =>
    target.startsWith(translate(locale, "note.external_source_0", "").trim())
  );
  return match[1].startsWith("src-") ||
    /^\[\[[^\]]+\]\](?:%%vam-src:[A-Za-z0-9_-]+:[0-9a-f]{8}%%)?$/.test(target) ||
    external
    ? { label: match[1], target }
    : null;
}

/**
 * Textbook layout: the text before the first heading stays on top as the intro, and a section that is empty (or only says
 * there is nothing new, in either language) is left out with its heading. Source footnotes still join the sources section.
 */
function textbookDetail(
  template: DetailTemplate,
  leading: string[],
  sections: Map<number, string[]>,
  footnotes: string[],
  sourcesIndex: number
): string {
  // The note placeholder in both languages, plus the "No new content this time" wording the prompts ask the model to write.
  const placeholders = nothingNewSentences();
  if (footnotes.length && sourcesIndex >= 0) {
    const raw = (sections.get(sourcesIndex) ?? []).join("\n").trim();
    // A placeholder-only evidence section keeps its heading for the footnotes but drops the placeholder sentence.
    const evidence = placeholders.has(raw.replace(/[.。]$/, "")) ? "" : raw;
    sections.set(sourcesIndex, [[evidence, footnotes.join("\n")].filter(Boolean).join("\n\n")]);
  }
  const blocks = [leading.join("\n").trim()];
  template.sections.forEach((section, index) => {
    const body = sections.get(index)?.join("\n").trim() ?? "";
    if (body && !placeholders.has(body.replace(/[.。]$/, ""))) blocks.push(`### ${section.name}\n\n${body}`);
  });
  if (footnotes.length && sourcesIndex < 0) blocks.push(footnotes.join("\n"));
  return blocks.filter(Boolean).join("\n\n");
}

/**
 * Narrow repair for an output locale whose note language differs from it (today zh-CN): the model sometimes writes a
 * built-in section heading in the output script (`### 核心结论`) instead of the verbatim note heading (`### 核心結論`).
 * Adaptive-format and AIM-profile requests are skipped. Only a `###` line outside code whose text is exactly the output locale's form of one of the fixed built-in headings
 * is rewritten to the note-language heading. A missing template means the default Standard one; a custom template, a
 * locale without a differing note language, near matches, other heading levels and body text are left alone. If both
 * forms are present, `canonicalDetail` then merges them under the one section in reading order.
 */
export function normalizeOutputScriptHeadings(
  detail: string,
  output: ContentLanguage,
  template?: Pick<DetailTemplate, "id">,
  context: { detailFormat?: string } = {}
): string {
  // Adaptive details have no fixed template: their headings are the model's own choice and stay as written.
  if (context.detailFormat === "adaptive") return detail;
  if (!verbatimHeadingLanguage(output) || (template && !isBuiltinTemplateId(template.id))) return detail;
  const note = noteLanguageOf(output);
  const forms = new Map<string, string>();
  for (const key of [
    ...[...STANDARD, ...LEGACY_STANDARD].map(([, standardKey]) => standardKey),
    ...NEW_STANDARD_HEADING_KEYS
  ]) {
    const canonical = translate(note, key);
    const written = translate(output, key);
    if (written !== canonical) forms.set(written, canonical);
  }
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  return lines
    .map((line, index) => {
      const heading = code[index] ? null : /^###([ \t]+)((?![ \t]).+(?<![ \t])|[ \t](?![ \t]))([ \t]*)$/.exec(line);
      const canonical = heading ? forms.get(heading[2]) : undefined;
      return heading && canonical ? `###${heading[1]}${canonical}${heading[3]}` : line;
    })
    .join("\n");
}

export function canonicalDetail(
  value: string,
  language: NoteLanguage = "zh-TW",
  structure: DetailTemplate = standardTemplate(language)
): string {
  const detail = value.trim();
  const template = headingsFollowText(language) ? inTextLanguage(structure, detail) : structure;
  const headings = template.sections.map(section => section.name);
  const aliases = sectionLookup(template);
  const placeholders = nothingNewSentences();
  const sourcesIndex = template.sections.findIndex(section => section.role === "sources");
  const sections = new Map<number, string[]>();
  const leading: string[] = [];
  // Source footnote definitions all belong to the sources section (or the end), wherever the reply put them.
  const footnotes: string[] = [];
  let current: number | null = null;
  const detailLines = detail.split("\n");
  const code = fencedLines(detailLines);
  for (const [index, line] of detailLines.entries()) {
    if (!code[index] && sourceFootnoteDefinition(line)) {
      footnotes.push(line);
      continue;
    }
    const heading = /^###\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/.exec(line);
    const match = heading ? aliases.get(heading[1].toLocaleLowerCase()) : undefined;
    if (match !== undefined) {
      current = match;
      if (!sections.has(match)) sections.set(match, []);
      continue;
    }
    (current === null ? leading : sections.get(current)!).push(line);
  }
  // A note style file with a lead-in, or a structure with `omitEmpty`, is written like Textbook: lead-in kept, empty sections omitted.
  if (template.id === TEXTBOOK_TEMPLATE_ID || template.layout === "intro" || template.omitEmpty)
    return textbookDetail(template, leading, sections, footnotes, sourcesIndex);
  if (sections.size === 0) sections.set(0, [leading.join("\n").trim()]);
  else if (leading.join("\n").trim()) sections.set(0, [leading.join("\n").trim(), ...(sections.get(0) ?? [])]);
  if (footnotes.length && sourcesIndex >= 0) {
    const evidence = (sections.get(sourcesIndex) ?? []).join("\n").trim();
    sections.set(sourcesIndex, [[evidence, footnotes.join("\n")].filter(Boolean).join("\n\n")]);
  }
  const local = headingsFollowText(language) ? localNothingNewOf(detail) : undefined;
  const empty = local ?? translate(language, "note.no_new_information");
  // The sentence the prompt asks for is English: in a section of its own it is written in the language of the text.
  const bodyOf = (index: number): string => {
    const text = sections.get(index)?.join("\n").trim() ?? "";
    return !text || (local && placeholders.has(text.replace(/[.。]$/, ""))) ? empty : text;
  };
  const body = headings.map((heading, index) => `### ${heading}\n\n${bodyOf(index)}`).join("\n\n");
  return footnotes.length && sourcesIndex < 0 ? `${body}\n\n${footnotes.join("\n")}` : body;
}

export function visualReferencesMarkdown(references: VisualReference[] = [], language: NoteLanguage = "zh-TW"): string {
  return references
    .map(item => {
      const title = item.title.trim() || translate(language, "detail.visual_reference");
      const imageUrl = item.imageUrl.trim();
      const sourceUrl = item.sourceUrl.trim();
      if (!imageUrl || !sourceUrl) return "";
      const palette = item.palette
        .map(color => color.trim())
        .filter(Boolean)
        .join(" / ");
      return [
        `**${title}**`,
        "",
        `![${title}](${imageUrl})`,
        "",
        translate(language, "detail.source", sourceUrl),
        item.description.trim() ? translate(language, "detail.purpose", item.description.trim()) : "",
        palette ? translate(language, "detail.palette", palette) : "",
        item.formula.trim() ? translate(language, "detail.reusable_formula", item.formula.trim()) : ""
      ]
        .filter(Boolean)
        .join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}
