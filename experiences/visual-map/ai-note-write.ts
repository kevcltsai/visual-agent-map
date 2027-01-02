/**
 * The one way an AI result goes into a card's note. It owns the order (read the note, check it, back it up, write it guarded, read it
 * back, tell the undo step, end the other windows' histories) and says in one word what happened; a feature only says what is written.
 * It sits on the repository and below every feature: it imports neither obsidian nor a view.
 */
import { movedPaths } from "../../core/moved-paths";
import { aiWriteGate, type AiWriteGateInput } from "../../core/ai-write-gate";
import type { DetailTemplate } from "../../ai/detail-templates";
import { composeWriteback, type WritebackMode, type WritebackRecord } from "../../ai/note-writeback";
import { t, type NoteLanguage } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Note, NotePatch } from "../../repository";
import type { RawSnapshot, WritebackHooks } from "./research-write";

/** Why nothing was written. */
export type AiWriteRefusal =
  /** The card is not as the run read it: the user changed it, another note is at its path, or another run is on it. */
  | "edited"
  /** The card is locked against the AI. */
  | "locked"
  /** The note is not there any more, or cannot be read. */
  | "gone"
  /** The run was stopped (or timed out: its caller knows). */
  | "stopped"
  /** The copy of the old text could not be made, so that text was not replaced. */
  | "backup_failed"
  /** The new text itself was refused: nothing new in it, or not what the note may hold. */
  | "refused";

/** Nothing was written: why, and what is known of it. */
export interface AiWriteRefused {
  answer: AiWriteRefusal;
  /** What reading the note failed with ("gone"). */
  error?: unknown;
  /** The words for the user, when making the text (not the check before it) ended the write. */
  message?: string;
  /** The checks had passed; the write itself was turned down on the bytes it was given. */
  late?: true;
}
export type AiWriteAnswer = { answer: "written"; before: Note; after: Note } | AiWriteRefused;

/** Which note the run read: another note at the same path (a different map or topic id) is not the run's topic. */
const noteIdentity = (note: Note): string => `${note.mapId}\n${note.topicId}`;

/** The options of the guarded write that belong to the content. */
export interface AiWriteOptions {
  detailTemplate?: DetailTemplate;
  newVisualReferences?: boolean;
  /** The note structure of an output-only language the AI wrote this in. */
  structure?: NoteLanguage;
}
export interface AiWriteContent {
  patch: NotePatch;
  options?: AiWriteOptions;
}

/** The part of the repository the writer reads and writes. */
export interface GuardedNoteStore {
  readNote(path: string, map?: MapDocument): Promise<Note>;
  readNoteSnapshot?(path: string, map?: MapDocument): Promise<{ note: Note; content: string }>;
  updateNoteGuarded(
    path: string,
    patch: NotePatch,
    options?: AiWriteOptions & {
      rejectAiCard?: boolean;
      expectedContent?: string;
      authorize?: (current?: string) => boolean;
      finalize?: (content: string) => string | null;
    }
  ): Promise<"written" | "discarded">;
}

/** One write of an AI result into one card, without what is written. */
interface AiNoteJob {
  path: string;
  map?: MapDocument;
  /** The view that started the run: it keeps its undo history, every other one forgets its own. */
  origin?: unknown;
  /** The other windows keep their undo histories. */
  keepsOtherHistories?: true;
  /** The note as the run read it. */
  read: Note;
  /** Everything the result was made from, as one text: a different one now means the card changed. */
  version(note: Note): string;
  /** Only `version` is compared, not whether it is the same topic's note. */
  anyTopic?: true;
  /** The run no longer owns the write. */
  stopped(): boolean;
  /** A stop is told only when nothing else keeps the card from being written. */
  stopToldLast?: true;
  /** Another run is on the card. */
  busy?(): boolean;
  /** The caller's own checks inside the write: of the text being replaced, and of the finished file text (null: refused). */
  allows?(current?: string): boolean;
  finalize?: (content: string) => string | null;
  /** Backs the card's file up before anything else is done; false: nothing is written. */
  backup?(): Promise<boolean>;
  /** The caller is in the mutation queue already. */
  inQueue?: true;
  /** The note before and after, for the undo step. Before is the note as it was at the write, not as the run read it. */
  written?(change: { before: Note; after: Note }): void | Promise<void>;
}
export interface AiNoteWrite extends AiNoteJob {
  /** What to write, given the note as it is now and its file text; undefined: nothing after all. */
  content(now: Note, raw: string | undefined): AiWriteContent | undefined;
}

/** What a rewrite makes the new Detail from; the old one is the note's own. */
export interface RewriteText {
  aiDetail: string;
  /** See {@link WritebackInput.planned}. */
  planned?: boolean;
  summary: string;
  /** See {@link WritebackInput.changes}. */
  changes?: string;
  template: DetailTemplate;
  language: NoteLanguage;
}
export type Composed = { ok: true; detail: string; record: WritebackRecord };
/** A write that joins the AI's text with the note's old one, or replaces it after a backup. */
export interface AiNoteRewrite extends AiNoteJob {
  mode: WritebackMode;
  signal: AbortSignal;
  hooks: WritebackHooks;
  /** "fresh" only: the note file as the run found it, and as it was once the run had marked it running. */
  raw: RawSnapshot | null;
  /** The note file to back up before a summary nobody knows the writer of is replaced; null: nothing to back up. */
  unsure: string | null;
  /** The host's composer (a test double); absent: the real one. */
  compose?: typeof composeWriteback;
  text(now: Note): RewriteText;
  content(now: Note, composed: Composed): AiWriteContent;
}

export interface AiNoteWriterHost {
  repository(): GuardedNoteStore | undefined;
  mutate(): (work: () => Promise<void>) => Promise<void>;
  /** Every open view except `origin` forgets its undo history (`note` was changed by an AI run), and so do the maps not open that show `note`. */
  clearOtherHistory(origin: unknown, note: string): void;
}

/**
 * The shared gate as an answer; undefined: the write may go ahead. A stop is told before a lock, a lock before a change;
 * with `stopLast` the stop comes after both.
 */
export function aiWriteRefusal(facts: AiWriteGateInput, stopLast = false): "stopped" | "locked" | "edited" | undefined {
  const { version } = facts;
  // The links into a map's folder are written anew when the map gets another name: that is no change of the card.
  const same = !!version && movedPaths.sameText(version.read, version.now);
  const blocked = aiWriteGate(same ? { ...facts, version: undefined } : facts);
  const stopped = blocked.includes("owner_changed");
  if (stopped && (!stopLast || blocked.length === 1)) return "stopped";
  if (blocked.includes("ai_locked")) return "locked";
  return blocked.length ? "edited" : undefined;
}

export class AiNoteWriter {
  constructor(private readonly host: AiNoteWriterHost) {}

  /** Writes one result, in the mutation queue. An error of the write itself is thrown, never an answer. */
  write(job: AiNoteWrite): Promise<AiWriteAnswer> {
    return this.queued(job, (now, raw) => job.content(now, raw) ?? { answer: "refused" });
  }

  /** Writes a whole new text of a researched card, as one of the three write-back ways, with the backup that way asks for. */
  rewrite(job: AiNoteRewrite): Promise<AiWriteAnswer> {
    return this.queued(
      job,
      async now => {
        const composed = await composeRewrite(job, now);
        if (!composed.ok) return { answer: composed.answer, message: composed.message };
        if (!(await backupUnsure(job.unsure, job.path, job.hooks))) return { answer: "backup_failed" };
        return job.content(now, composed);
      },
      job.raw?.started
    );
  }

  private async queued(job: AiNoteJob, make: Make, expected?: string): Promise<AiWriteAnswer> {
    if (job.backup && !(await job.backup())) return { answer: "backup_failed" };
    if (job.inQueue) return this.writeNow(job, make, expected);
    let answer: AiWriteAnswer = { answer: "stopped" };
    await this.host.mutate()(async () => {
      answer = await this.writeNow(job, make, expected);
    });
    return answer;
  }

  /** `expected`: the file text the write goes over; absent: the one read here. */
  private async writeNow(job: AiNoteJob, make: Make, expected?: string): Promise<AiWriteAnswer> {
    const { path, map, read } = job;
    const repo = this.host.repository()!;
    let snapshot: { note: Note; content: string | undefined };
    try {
      snapshot = repo.readNoteSnapshot
        ? await repo.readNoteSnapshot(path, map)
        : { note: await repo.readNote(path, map), content: undefined };
    } catch (error) {
      return { answer: "gone", error };
    }
    const now = snapshot.note;
    const refused = aiWriteRefusal(
      {
        owned: !job.stopped(),
        aiLocked: now.aiLocked === true,
        ...(job.anyTopic ? {} : { identity: { read: noteIdentity(read), now: noteIdentity(now) } }),
        version: { read: job.version(read), now: job.version(now) }
      },
      job.stopToldLast
    );
    if (refused) return { answer: refused };
    if (job.busy?.()) return { answer: "edited" };
    const made = await make(now, snapshot.content);
    if ("answer" in made) return made;
    // Checked once more on the bytes being replaced: what the user typed since the read above is never overwritten.
    let textRefused = false;
    const { finalize } = job;
    const stands = movedPaths.sameText(expected ?? "", snapshot.content ?? "");
    const outcome = await repo.updateNoteGuarded(path, made.patch, {
      ...made.options,
      expectedContent: (stands ? undefined : expected) ?? snapshot.content,
      rejectAiCard: true,
      authorize: current => !job.stopped() && !job.busy?.() && (job.allows?.(current) ?? true),
      ...(finalize
        ? {
            finalize: (content: string) => {
              const final = finalize(content);
              if (final === null) textRefused = true;
              return final;
            }
          }
        : {})
    });
    if (outcome !== "written")
      return { answer: textRefused ? "refused" : job.stopped() ? "stopped" : "edited", late: true };
    const after = await repo.readNote(path, map);
    await job.written?.({ before: now, after });
    if (!job.keepsOtherHistories) this.host.clearOtherHistory(job.origin, path);
    return { answer: "written", before: now, after };
  }
}

type Made = AiWriteContent | AiWriteRefused;
type Make = (now: Note, raw: string | undefined) => Made | Promise<Made>;

/** Backs up the file of a summary nobody knows the writer of; false: it failed, so the summary is not replaced. */
async function backupUnsure(content: string | null, path: string, hooks: WritebackHooks): Promise<boolean> {
  return content === null || (await hooks.backupNote!(path, content).catch(() => ({ ok: false }))).ok;
}

/**
 * Builds the text to save for one of the three write-back ways. Runs inside the mutation queue after the stale fence.
 * `top`: pure insert, blocked when the old text would not come back. `fresh`: the whole note file is backed up first and
 * read again just before the write; anything that fails or differs means nothing is written (`message` says why).
 */
async function composeRewrite(
  job: AiNoteRewrite,
  now: Note
): Promise<Composed | { ok: false; answer: AiWriteRefusal; message: string }> {
  const { mode, path, signal, hooks, raw } = job;
  const text = job.text(now);
  const base = {
    mode,
    oldDetail: now.detail,
    aiDetail: text.aiDetail,
    ...(text.planned ? { planned: true } : {}),
    summary: text.summary,
    ...(text.changes ? { changes: text.changes } : {}),
    template: text.template,
    language: text.language
  };
  const compose = job.compose ?? composeWriteback;
  if (mode !== "fresh") {
    const composed = compose({ ...base, now: new Date() });
    if (composed.ok) return composed;
    const nothing = composed.reason === "nothing_added";
    const message = t(nothing ? "ui.writeback_top_nothing_added" : "ui.writeback_top_failed");
    return { ok: false, answer: "refused", message };
  }
  const stopped = {
    ok: false as const,
    answer: "stopped" as const,
    message: t("ui.research_stopped_existing_content_was_preserved")
  };
  const failed = { ok: false as const, answer: "backup_failed" as const, message: t("ui.writeback_backup_failed") };
  if (!hooks.backupNote || !hooks.readRaw || !raw) return failed;
  if (signal.aborted) return stopped;
  try {
    // The file must still be as the run left it before a backup is made; otherwise the result is outdated.
    if (!movedPaths.sameText(await hooks.readRaw(path), raw.started))
      return {
        ok: false,
        answer: "edited",
        message: t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved")
      };
    // The backup is the file from before the run touched anything (status, stamp), byte for byte.
    const backup = await hooks.backupNote(path, raw.original);
    if (!backup.ok) return failed;
    const composed = compose({ ...base, now: new Date() });
    if (!composed.ok) return failed;
    // The stale fence has shown the topic's content is unchanged; the file itself must also be as the run left it.
    if (!movedPaths.sameText(await hooks.readRaw(path), raw.started)) return failed;
    if (signal.aborted) return stopped;
    return composed;
  } catch {
    return failed;
  }
}

/** The part of the repository a change of a note's own text goes through. */
export interface NoteTextStore {
  hasNote(path: string): boolean;
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options?: { expectedContent?: string; authorize?: () => boolean; byAi?: boolean }
  ): Promise<"written" | "discarded">;
}
export interface NoteTextWriterHost {
  repository(): NoteTextStore;
  /** The whole text of the note file as it is on disk now. */
  readRaw(path: string): Promise<string>;
  /** Copies `content` to the backup folder. */
  backupNote(path: string, content: string): Promise<{ ok: boolean }>;
  /** The AI lock as the file text has it. */
  isLocked(raw: string): boolean;
}

/** One change of a note's own text: a part of it that has no field of its own (the texts of a tab). */
export interface NoteTextChange {
  path: string;
  /** What the undo step calls the card. */
  name: string;
  /** The user's own change: neither a stop nor the card's lock against the AI holds it back. */
  byUser?: true;
  /** What it is for is gone: nothing more is written. */
  stopped?(): boolean;
  /** The new file text; the same text: nothing to write. Asked again when the file changed meanwhile. */
  build(raw: string): string;
  /** This text of the note is replaced or removed, so the file is backed up first. */
  replaces(raw: string): boolean;
  /**
   * The undo of a note that was written again since by something else: `now` with only this change's part put back from `from` to
   * `to`, or null when that part is no longer the one written (the user's words stay).
   */
  putBack(now: string, from: string, to: string): string | null;
}
export type NoteTextAnswer =
  | { answer: "written"; undo: { name: string; undo: () => Promise<void>; redo: () => Promise<void> } }
  | { answer: "unchanged" | Exclude<AiWriteRefusal, "refused"> };

/** How often a change is built again on a file that keeps changing under it. */
const TEXT_ATTEMPTS = 3;

/** Changes a part of a note's file text, in the same order as {@link AiNoteWriter}: read, check, back up, write guarded, undo. */
export class NoteTextWriter {
  constructor(private readonly host: NoteTextWriterHost) {}

  /** Backs the note up as it is now; false (never a throw): it was not, and its text may not be replaced. */
  async backup(path: string): Promise<boolean> {
    try {
      return await this.copied(path, await this.host.readRaw(path));
    } catch {
      return false;
    }
  }

  async change(job: NoteTextChange): Promise<NoteTextAnswer> {
    const { path } = job;
    const repo = this.host.repository();
    const stopped = (): boolean => !job.byUser && !!job.stopped?.();
    for (let attempt = 0; attempt < TEXT_ATTEMPTS; attempt++) {
      if (!repo.hasNote(path)) return { answer: "gone" };
      const raw = await this.host.readRaw(path);
      const refused = aiWriteRefusal({ owned: !stopped(), aiLocked: !job.byUser && this.host.isLocked(raw) });
      if (refused) return { answer: refused };
      const next = job.build(raw);
      if (next === raw) return { answer: "unchanged" };
      if (job.replaces(raw) && !(await this.copied(path, raw))) return { answer: "backup_failed" };
      if (!repo.hasNote(path)) return { answer: "gone" };
      const outcome = await repo.updateNoteRawGuarded(path, () => next, {
        expectedContent: raw,
        authorize: () => !stopped(),
        byAi: !job.byUser
      });
      if (outcome === "written")
        return {
          answer: "written",
          undo: {
            name: job.name,
            undo: () => this.restore(path, now => (now === next ? raw : job.putBack(now, next, raw))),
            redo: () => this.restore(path, now => (now === raw ? next : job.putBack(now, raw, next)))
          }
        };
    }
    return { answer: "edited" };
  }

  /** The user's own way back over the note as it is at the write; throws, and leaves the note alone, when `back` has none (null). */
  async restore(path: string, back: (now: string) => string | null): Promise<void> {
    const repo = this.host.repository();
    if (!repo.hasNote(path)) throw new Error(path);
    let done = false;
    await repo.updateNoteRawGuarded(path, now => {
      const text = back(now);
      done = text !== null;
      return text ?? now;
    });
    if (!done) throw new Error(path);
  }

  private async copied(path: string, raw: string): Promise<boolean> {
    try {
      return (await this.host.backupNote(path, raw)).ok;
    } catch {
      return false;
    }
  }
}
