import type { DetailTemplate } from "../ai/detail-templates";
import type { NoteLanguage } from "../i18n";
import type { HypothesisLeaning, HypothesisStrength, TopicKind } from "../note-values";
import type { CardWords } from "./ai-patch-text";
import { programStampRaw } from "./book-pipeline/body-integrity";
import { readSummaryHashes, summaryWhoseTagsStay, type newSummaryFields } from "./detail-ai-hash";
import { inertCode } from "./inert-code";
import { readableNote } from "./moved-footnotes";
import { readResearchMarks } from "./research-marks";
import type { TagWriter } from "./note-tags";
import type { WordsOptions } from "./note-user-words";
import { frontmatter } from "./repository-frontmatter";
import {
  decodeCalloutSections,
  noteTitle,
  isAutoPreview,
  previewSection,
  readPreviewAutoHash,
  section,
  type AiWords
} from "./repository-note-body";
import type { Note, NotePatch } from "./repository-note-types";
import { baseName } from "./repository-paths";

/** What a new card's note starts with (see `Repository.createNote`). */
export type NewNoteInitial = Parameters<typeof newSummaryFields>[1] & {
  topicKind?: TopicKind;
  /** Deprecated alias of `topicKind: "hypothesis"`, kept per decision #30. */
  hypothesis?: true;
  /** A hypothesis's starting leaning and strength (default undecided and none); ignored for other kinds. */
  hypothesisLeaning?: HypothesisLeaning;
  hypothesisStrength?: HypothesisStrength;
  /** The id of the card (the node id written into the note); default a new one. A card shown before its note is written keeps it. */
  nodeId?: string;
  /**
   * A generated card's finished content (summary, body, source notes, status), applied to the new note's text before
   * its single write: a crash can never leave an empty shell that startup adoption would list as a half card.
   */
  complete?: {
    patch: NotePatch;
    options?: Pick<
      NoteWriteOptions,
      "detailTemplate" | "newVisualReferences" | "structure" | "words" | "byAi" | "stood"
    >;
  };
};

/** How a note is written, apart from what. */
export type NoteWriteOptions = WordsOptions & {
  contentLanguage?: NoteLanguage;
  structure?: NoteLanguage;
  detailTemplate?: DetailTemplate;
  /** New AI content: a visual reference whose image the Detail already has keeps its text, without the image line. */
  newVisualReferences?: boolean;
  /** The state of a run, not the note's content: `updated` stays. */
  keepUpdated?: boolean;
  /** Whose words are written (see {@link writeTags}); the user's own, unless said otherwise. */
  words?: TagWriter;
  /** An AI or the program writes this: nothing in it that a plugin would run is saved as such (see {@link aiPatchAsText}). `aiDetail` and `words: "ai"` say so too. */
  byAi?: boolean;
  /** With an AI write: a text the writer read or puts back. Code that stands there word for word stays as it is. */
  stood?: string;
};

/** The finished text of an AI's write with nothing in it that runs; a chapter that was as the program left it still is. */
export const inertNote = (text: string, old: string): string => {
  const plain = inertCode(text, old);
  return plain === text ? text : programStampRaw(text, plain);
};
export const writtenByAi = (patch: NotePatch, options: NoteWriteOptions): boolean =>
  !!patch.aiDetail || !!options.byAi || options.words === "ai";

/** The texts of the note `content`, each as a field of a patch holds it; `detail` is read by the caller. */
export function cardWordsIn(path: string, content: string, detail: string): CardWords {
  const body = decodeCalloutSections(readableNote(content));
  const fm = frontmatter(content);
  const title = noteTitle(content, fm, baseName(path).replace(/\.md$/, ""));
  const summary = section(body, "Current Summary");
  const preview = previewSection(body);
  const own = summaryWhoseTagsStay({
    ...readSummaryHashes(fm),
    ...readResearchMarks(fm),
    status: fm.status as Note["status"],
    title,
    summary
  });
  return {
    ...(own === undefined ? {} : { keptSummary: own }),
    // A preview typed into the file keeps its old hash: it no longer matches, so it is not the AI's.
    ...(isAutoPreview(preview, readPreviewAutoHash(fm["preview-auto-hash"])) ? {} : { keptPreview: preview }),
    title,
    summary,
    detail,
    prompt: section(body, "Prompt"),
    rules: section(body, "Rules"),
    preview,
    newFindings: section(body, "Working Findings")
  };
}
/** The summary and preview of a note that are still as the AI wrote them. */
export function aiWordsIn(path: string, content: string): AiWords {
  const words = cardWordsIn(path, content, "");
  return {
    ...(words.keptSummary === undefined ? { summary: words.summary } : {}),
    ...(words.keptPreview === undefined ? { preview: words.preview } : {})
  };
}
