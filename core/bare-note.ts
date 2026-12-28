/**
 * A card's note with its text taken out: the title, the summary as it is written and what the user set on the card (colour, style, marks,
 * links, tags, an AI card's prompt) stay. For a copy of a map without its notes, and for 「刪除筆記」. Pure.
 */
import { stringifyYaml } from "obsidian";
import type { NoteHeadings, NoteLanguage } from "../i18n";
import { upgradeLegacyAimText } from "./legacy-names";
import { isPlaceholder } from "./note-placeholder";
import { plainSourceHash, plainTextHash, readPlain } from "./plain-language/note-store";
import { hasOwnStamp } from "./card-props";
import { frontmatter } from "./repository-frontmatter";
import {
  decodeCalloutSections,
  isBookCardFrontmatter,
  localizeHeadings,
  noteBody,
  placeholder,
  previewSection,
  section,
  withoutReference,
  writtenHeadingSet
} from "./repository-note-body";
import { withReferenceLinks } from "./repository-note-references";
import { withoutPlanRegions } from "./research-plan-region";

/** What the frontmatter says about the text that goes. A key that is not named here, a user's own one too, stays. */
const ABOUT_THE_TEXT = [
  "aligned-to",
  "ai-card",
  "cover",
  "cover-credit",
  "cover-source",
  "detail-ai-hash",
  "detail-format-issues",
  "last-error",
  "pipeline-issue",
  "pipeline-seam",
  "pipeline-stage",
  "preview-auto-hash",
  "reference-materials",
  "research-checked",
  "research-mode",
  "research-overview",
  "research-retrieved-at",
  "research-unsourced",
  "researched-as",
  "source-notes",
  "title-suggestion",
  "title-suggestion-for",
  "title-suggestion-reason",
  "web-basis"
];
const ABOUT_THE_TEXT_PREFIX = /^(?:living-node-|plain-detail-)/;
const SUMMARY_OF_TAB = /^plain-summary-(.+)$/;

const readable = (content: string): string =>
  decodeCalloutSections(upgradeLegacyAimText(withoutPlanRegions(content))).replace(
    /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,
    ""
  );

export function bareNote(
  content: string,
  title: string,
  language: NoteLanguage,
  /** The section names of a note that has none of its own. */
  headings: NoteHeadings
): string {
  const fm = frontmatter(content);
  const body = readable(content);
  const book = isBookCardFrontmatter(fm);
  const written = section(body, "Current Summary");
  const stored = typeof fm.summary === "string" ? fm.summary : "";
  const summary = written || stored || placeholder(language);
  // A tab of the map shows its own summary, which stays; its two hashes say what it was written from and that nobody changed it since.
  const preview = isPlaceholder(previewSection(body)) ? "" : previewSection(body);
  for (const key of Object.keys(fm)) {
    const tab = SUMMARY_OF_TAB.exec(key)?.[1];
    const plain = tab ? readPlain(content, tab) : undefined;
    if (!plain) continue;
    if (plain.hash === plainTextHash(plain)) fm[`plain-hash-${tab}`] = plainSourceHash(plain.summary, "");
    if (plain.source === plainSourceHash(written, preview)) fm[`plain-source-${tab}`] = plainSourceHash(written, "");
  }
  for (const key of Object.keys(fm))
    if (ABOUT_THE_TEXT.includes(key) || ABOUT_THE_TEXT_PREFIX.test(key)) delete fm[key];
  // `false` says that the summary was never written, which is still so.
  if (fm["preview-initialized"] !== false) delete fm["preview-initialized"];
  if (fm.status !== undefined) fm.status = "idea";
  const bare = noteBody(
    title,
    summary,
    language,
    section(body, "Prompt"),
    section(body, "Rules"),
    placeholder(language),
    "",
    "",
    "",
    "",
    "answer-first",
    book ? "vam-book" : "info"
  );
  return `---\n${stringifyYaml(fm)}---\n${localizeHeadings(withReferenceLinks(bare, fm, language, hasOwnStamp(frontmatter(content)) ? "" : body), writtenHeadingSet(content, headings))}`;
}

const words = (content: string): string =>
  withoutReference(readable(content))
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .trim();
/** Whether taking the text out of `content` (`bare`: with it out) takes anything away: a card without a note has nothing to lose. */
export function hasNoteText(content: string, bare: string): boolean {
  return words(withoutPlaceholders(content)) !== words(withoutPlaceholders(bare)) || !!frontmatter(content).cover;
}
/** An empty Preview is written as a line that says there is nothing yet; with it or without it the note is as empty. */
const withoutPlaceholders = (content: string): string =>
  readable(content)
    .split("\n")
    .filter(line => !isPlaceholder(line.trim()) && !/^## (?:Preview|預覽)\s*$/.test(line))
    .join("\n");
