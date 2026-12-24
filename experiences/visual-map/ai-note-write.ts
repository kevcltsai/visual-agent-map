/**
 * The one way an AI result goes into a card's note. It owns the order (read the note, check it, write it guarded, read it back, tell
 * the undo step, end the other windows' histories) and says in one word what happened; a feature only says what is written.
 * It sits on the repository and below every feature: it imports neither obsidian nor a view.
 */
import { aiWriteGate, type AiWriteGateInput } from "../../core/ai-write-gate";
import type { DetailTemplate } from "../../ai/detail-templates";
import type { NoteLanguage } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Note, NotePatch } from "../../repository";

/** Why nothing was written. */
export type AiWriteRefusal =
  /** The card is not as the run read it: the user changed it, another note is at its path, or another run is on it. */
  | "edited"
  /** The card is locked against the AI. */
  | "locked"
  /** The note cannot be read: it is not there any more. */
  | "gone"
  /** The run was stopped (or timed out: its caller knows). */
  | "stopped";

export type AiWriteAnswer =
  | { answer: "written"; before: Note; after: Note }
  /** `error`: what reading the note failed with ("gone"). */
  | { answer: AiWriteRefusal; error?: unknown };

/** Which note the run read: another note at the same path (a different map or topic id) is not the run's topic. */
export const noteIdentity = (note: Note): string => `${note.mapId}\n${note.topicId}`;

/** The options of the guarded write that belong to the content. */
export interface AiWriteOptions {
  detailTemplate?: DetailTemplate;
  newVisualReferences?: boolean;
  /** The note structure of an output-only language the AI wrote this in. */
  structure?: NoteLanguage;
}

/** The part of the repository the writer reads and writes. */
export interface GuardedNoteStore {
  readNote(path: string, map?: MapDocument): Promise<Note>;
  readNoteSnapshot?(path: string, map?: MapDocument): Promise<{ note: Note; content: string }>;
  updateNoteGuarded?(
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

/** One write of an AI result into one card. */
export interface AiNoteWrite {
  path: string;
  map?: MapDocument;
  /** The view that started the run: it keeps its undo history, every other one forgets its own. */
  origin?: unknown;
  /** The note as the run read it. */
  read: Note;
  /** Everything the result was made from, as one text: a different one now means the card changed. */
  version(note: Note): string;
  /** The run no longer owns the write. */
  stopped(): boolean;
  /** Another run is on the card. */
  busy?(): boolean;
  /** What to write, given the note as it is now. */
  content(now: Note): { patch: NotePatch; options?: AiWriteOptions };
  /** The note before and after, for the undo step. Before is the note as it was at the write, not as the run read it. */
  written?(change: { before: Note; after: Note }): void;
}

export interface AiNoteWriterHost {
  repository(): GuardedNoteStore | undefined;
  mutate(): (work: () => Promise<void>) => Promise<void>;
  /** Every open view except `origin` forgets its undo history (the note was changed by an AI run). */
  clearOtherHistory(origin: unknown): void;
}

/** The shared gate as an answer; undefined: the write may go ahead. A stop is told before a lock, a lock before a change. */
export function aiWriteRefusal(facts: AiWriteGateInput): "stopped" | "locked" | "edited" | undefined {
  const blocked = aiWriteGate(facts);
  if (!blocked.length) return undefined;
  return blocked.includes("owner_changed") ? "stopped" : blocked.includes("ai_locked") ? "locked" : "edited";
}

export class AiNoteWriter {
  constructor(private readonly host: AiNoteWriterHost) {}

  /** Writes one result, in the mutation queue. An error of the write itself is thrown, never an answer. */
  async write(job: AiNoteWrite): Promise<AiWriteAnswer> {
    let answer: AiWriteAnswer = { answer: "stopped" };
    await this.host.mutate()(async () => {
      answer = await this.writeNow(job);
    });
    return answer;
  }

  private async writeNow(job: AiNoteWrite): Promise<AiWriteAnswer> {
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
    const refused = aiWriteRefusal({
      owned: !job.stopped(),
      aiLocked: now.aiLocked === true,
      identity: { read: noteIdentity(read), now: noteIdentity(now) },
      version: { read: job.version(read), now: job.version(now) }
    });
    if (refused) return { answer: refused };
    if (job.busy?.()) return { answer: "edited" };
    const { patch, options } = job.content(now);
    // Checked once more on the bytes being replaced: what the user typed since the read above is never overwritten.
    const outcome = await repo.updateNoteGuarded?.(path, patch, {
      ...options,
      expectedContent: snapshot.content,
      rejectAiCard: true,
      authorize: () => !job.stopped() && !job.busy?.()
    });
    if (outcome !== "written") return { answer: job.stopped() ? "stopped" : "edited" };
    const after = await repo.readNote(path, map);
    job.written?.({ before: now, after });
    this.host.clearOtherHistory(job.origin);
    return { answer: "written", before: now, after };
  }
}
