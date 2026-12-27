import { withoutEarlierText } from "../../core/earlier-text";
import { settledTexts, withoutSettled } from "../../core/conclusion-base";
import { type ContentLanguage, type NoteLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import { standardTemplate, type DetailTemplate } from "../../ai/detail-templates";
import { keepDroppedContent, keepDroppedExamples, withoutSentences } from "../../core/steps/task/merge-check";
import { type Note } from "../../repository";
import type { UpdateMode } from "../../ai/note-style-recipe";
import { summaryOwner } from "../../core/detail-ai-hash";
import type { PictureCheck } from "../../core/placeholder-pictures";
import { chartPreserves, type WritebackMode, type WritebackRecord } from "../../ai/note-writeback";

/** The backup and raw-read hooks the "fresh" write-back needs; the view builds them over the vault. */
export interface WritebackHooks {
  /** The text inside the card was not all the AI's, so the note was backed up before it was replaced. */
  onTextReplaced?: () => void;
  /** Copies the note file (its whole text, `content`) to the backup folder; never throws. */
  backupNote?: (path: string, content: string) => Promise<{ ok: true; path: string } | { ok: false }>;
  /** The whole text of the note file as it is on disk now. */
  readRaw?: (path: string) => Promise<string>;
}

/** The note file's text before a run changed anything, and after it marked the topic running. */
export interface RawSnapshot {
  original: string;
  started: string;
}

/** The charts to ask for a note that was just written. */
export interface QueuedCharts {
  path: string;
  saved: Note;
  context: TaskContext;
  detail: string;
  formatIssues?: AiResult["formatIssues"];
  model: string;
  /** The effort of the run that wrote the note: its charts are asked with the same. */
  reasoning?: ReasoningLevel;
  language: ContentLanguage;
  template?: DetailTemplate;
  /** "top": the diagrams may only be applied when `preserve` accepts the diagrammed text. */
  updateMode?: UpdateMode;
  preserve?: (charted: string) => boolean;
}

/** What tells a picture of AI text for the note at `path` from one that is not there (`old`: the Detail the note has). */
export const notePictures = (
  repo: { linkedFileExists?(target: string, fromPath: string): boolean },
  path: string,
  old: string
): PictureCheck => ({
  ...(repo.linkedFileExists ? { exists: target => repo.linkedFileExists!(target, path) } : {}),
  old
});

/** What the chart step needs to keep a "top" write-back's old text: the diagrammed text must still hold it, byte for byte. */
export function chartGuard(
  mode: WritebackMode,
  record: WritebackRecord
): Pick<QueuedCharts, "updateMode" | "preserve"> {
  return { updateMode: mode, preserve: charted => chartPreserves(record, withoutEarlierText(charted)) };
}

/**
 * The note file before a run whose write would replace a summary nobody knows the writer of, or a text (`mode` "merge" writes over
 * what AI wrote; every window says the earlier version is kept); null when there is nothing to back up (or the host has no files).
 * A file that cannot be read throws, so no AI call is spent on it.
 */
export async function readUnsure(
  note: Note,
  path: string,
  hooks: WritebackHooks,
  mode: WritebackMode
): Promise<string | null> {
  const replaced = summaryOwner(note) === "unknown" || (mode === "merge" && !!note.detail.trim());
  return hooks.readRaw && hooks.backupNote && replaced ? hooks.readRaw(path) : null;
}

/** "fresh" only: reads the whole note file before the run changes any field; null when it cannot be read. */
export async function readOriginal(mode: WritebackMode, path: string, hooks: WritebackHooks): Promise<string | null> {
  if (mode !== "fresh" || !hooks.readRaw) return null;
  try {
    return await hooks.readRaw(path);
  } catch {
    return null;
  }
}

/** The file once the run has marked the topic running (the baseline the write-time check compares with). */
export async function snapshotRaw(
  original: string | null,
  path: string,
  hooks: WritebackHooks
): Promise<RawSnapshot | null> {
  if (original === null || !hooks.readRaw) return null;
  try {
    return { original, started: await hooks.readRaw(path) };
  } catch {
    return null;
  }
}

/**
 * What a rewrite of a researched text left out goes back in, with no AI call: numbers and links where the sections are the note's own
 * ("AI suggested"), examples whatever the sections. `quoted` hears how many numbers and links stand in the
 * box of the earlier version.
 */
export function keepOldContent(input: {
  oldDetail: string;
  newDetail: string;
  superseded: readonly string[];
  /** The conclusion is the user's: what the AI says of it settles nothing. */
  own: boolean;
  result: AiResult;
  context: TaskContext;
  language: NoteLanguage;
  references: string;
  quoted: (count: number) => void;
}): string {
  const { context, language } = input;
  const changes = input.result.summaryChanges;
  const oldDetail = withoutSentences(withoutSettled(input.oldDetail, changes, input.own), [
    ...input.superseded,
    ...settledTexts(changes, input.own)
  ]);
  const template = context.detailTemplate ?? standardTemplate(language);
  let detail = input.newDetail;
  if (context.aiSections === "follow" || context.aiSections === "general") {
    const kept = keepDroppedContent({
      oldDetail,
      newDetail: detail,
      summary: input.result.summary,
      references: input.references,
      template,
      language,
      linkOnly: !!context.planBrief
    });
    detail = kept.detail;
    if (kept.quoted > 0) input.quoted(kept.quoted);
  }
  return keepDroppedExamples({
    oldDetail,
    newDetail: detail,
    template,
    language,
    planned: !!context.planBrief
  });
}
