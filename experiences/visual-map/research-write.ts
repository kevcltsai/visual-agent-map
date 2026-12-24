import { settledTexts, withoutSettled } from "../../core/conclusion-base";
import { t, type ContentLanguage, type NoteLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import { standardTemplate, type DetailTemplate } from "../../ai/detail-templates";
import { keepDroppedContent, keepDroppedExamples, withoutSentences } from "../../core/steps/task/merge-check";
import { type Note } from "../../repository";
import type { UpdateMode } from "../../ai/note-style-recipe";
import { summaryOwner } from "../../core/detail-ai-hash";
import type { PictureCheck } from "../../core/placeholder-pictures";
import { chartPreserves, composeWriteback, type WritebackMode, type WritebackRecord } from "../../ai/note-writeback";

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

/** The job the view's chart step gets after a write-back. */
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
  /** The run whose Stop also stops this chart step (research all); none: only Stop on the card, a newer run or unload do. */
  owner?: AbortSignal;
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
  return { updateMode: mode, preserve: charted => chartPreserves(record, charted) };
}

/**
 * The note file before a run whose write would replace a summary nobody knows the writer of; null when there is nothing to back up (or the
 * host has no files). A file that cannot be read throws, so no AI call is spent on it.
 */
export async function readUnsure(note: Note, path: string, hooks: WritebackHooks): Promise<string | null> {
  return hooks.readRaw && hooks.backupNote && summaryOwner(note) === "unknown" ? hooks.readRaw(path) : null;
}

/** Backs that file up; false: it failed, so the summary is not replaced. */
export async function backupUnsure(content: string | null, path: string, hooks: WritebackHooks): Promise<boolean> {
  return content === null || (await hooks.backupNote!(path, content).catch(() => ({ ok: false }))).ok;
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
 * Builds the text to save for one of the three write-back ways. Runs inside the mutation queue after the stale fence.
 * `top`: pure insert, blocked when the old text would not come back. `fresh`: the whole note file is backed up first and
 * read again just before the write; anything that fails or differs means nothing is written (`message` says why).
 */
export async function composeWrite(input: {
  mode: WritebackMode;
  path: string;
  oldDetail: string;
  aiDetail: string;
  /** See {@link WritebackInput.planned}. */
  planned?: boolean;
  summary: string;
  /** See {@link WritebackInput.changes}. */
  changes?: string;
  template: DetailTemplate;
  language: NoteLanguage;
  signal: AbortSignal;
  hooks: WritebackHooks;
  /** "fresh" only: the note file as the run found it, and as it was once the run had marked it running. */
  raw?: RawSnapshot | null;
  /** The host's composer (a test double); absent: the real one. */
  compose?: typeof composeWriteback;
}): Promise<{ ok: true; detail: string; record: WritebackRecord } | { ok: false; message: string; discarded?: true }> {
  const { mode, path, signal, hooks, raw } = input;
  const base = {
    mode,
    oldDetail: input.oldDetail,
    aiDetail: input.aiDetail,
    ...(input.planned ? { planned: true } : {}),
    summary: input.summary,
    ...(input.changes ? { changes: input.changes } : {}),
    template: input.template,
    language: input.language
  };
  const compose = input.compose ?? composeWriteback;
  if (mode !== "fresh") {
    const composed = compose({ ...base, now: new Date() });
    if (composed.ok) return composed;
    const nothing = composed.reason === "nothing_added";
    return { ok: false, message: t(nothing ? "ui.writeback_top_nothing_added" : "ui.writeback_top_failed") };
  }
  const stopped = { ok: false as const, message: t("ui.research_stopped_existing_content_was_preserved") };
  const failed = { ok: false as const, message: t("ui.writeback_backup_failed") };
  if (!hooks.backupNote || !hooks.readRaw || !raw) return failed;
  if (signal.aborted) return stopped;
  try {
    // The file must still be as the run left it before a backup is made; otherwise the result is outdated.
    if ((await hooks.readRaw(path)) !== raw.started)
      return {
        ok: false as const,
        message: t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"),
        discarded: true as const
      };
    // The backup is the file from before the run touched anything (status, stamp), byte for byte.
    const backup = await hooks.backupNote(path, raw.original);
    if (!backup.ok) return failed;
    const composed = compose({ ...base, now: new Date(), backupPath: backup.path });
    if (!composed.ok) return failed;
    // The stale fence has shown the topic's content is unchanged; the file itself must also be as the run left it.
    if ((await hooks.readRaw(path)) !== raw.started) return failed;
    if (signal.aborted) return stopped;
    return composed;
  } catch {
    return failed;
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
