import { isTimeoutError, untilAborted } from "../../core/abort";
import { isBudgetExhausted } from "../../core/admission";
import type { ProofSkipReason } from "../../core/steps/research-proof/outcome";
import { OVER_BUDGET_MESSAGE } from "../../core/steps/book-pipeline/base";
import type { DetailTemplate } from "../../ai/detail-templates";
import type { NoteLanguage } from "../../i18n";
import { type Note, type NotePatch } from "../../repository";
import { SUMMARY_MANUAL } from "../../core/detail-ai-hash";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import type { MapDocument } from "../../map-model";
import type { AiNoteWrite, AiWriteRefusal } from "./ai-note-write";

/** Everything a research result is written over: a different value at commit means the topic changed while the AI ran. */
export const researchVersion = (note: Note, status: string | undefined): string =>
  JSON.stringify([
    status,
    note.newFindings,
    note.visualReferences,
    note.thinkingOrigin,
    note.title,
    note.prompt,
    note.rules,
    note.detail,
    note.detailLead,
    note.summary,
    note.researchMode,
    note.visualMode,
    note.sourcePaths,
    note.referencePaths
  ]);

/**
 * One Stop-and-time-limit window for a long step after the write (the proofread, the picture search): `signal` ends with Stop or
 * after `limit`; `watch` ends a call with it and keeps the call's own error; `why` names why it ended; `end` releases it.
 */
export function stopWindow(controller: Pick<AbortController, "signal">, limit: number) {
  const own = new AbortController();
  let timedOut = false;
  // `untilAborted` rewraps a rejection that is not an Error of this realm; the reason is read from the call's own error.
  let thrown: unknown;
  const stop = (): void => own.abort();
  if (controller.signal.aborted) own.abort();
  else controller.signal.addEventListener("abort", stop, { once: true });
  const timer = window.setTimeout(() => {
    timedOut = true;
    own.abort();
  }, limit);
  return {
    signal: own.signal,
    watch: <T>(work: Promise<T>): Promise<T> =>
      untilAborted(
        own.signal,
        work.catch(error => {
          thrown = error;
          throw error;
        })
      ),
    error: (caught: unknown): unknown => thrown ?? caught,
    why: (caught: unknown): "failed" | "timeout" | "stopped" | "budget" => {
      const error = thrown ?? caught;
      return controller.signal.aborted
        ? "stopped"
        : timedOut || isTimeoutError(error)
          ? "timeout"
          : isBudgetExhausted(error)
            ? "budget"
            : "failed";
    },
    /** The call is over: what follows is no longer against the time limit; Stop still ends `signal`. */
    disarm: (): void => window.clearTimeout(timer),
    end: (): void => {
      window.clearTimeout(timer);
      controller.signal.removeEventListener("abort", stop);
    }
  };
}

/** A call that ended by itself: an answer nobody can read, a text too long to send, or anything else. */
const endedReason = (error: unknown): ProofSkipReason =>
  !(error instanceof Error) || error.name !== "BookStepError"
    ? "failed"
    : error.message === OVER_BUDGET_MESSAGE
      ? "too_long"
      : "bad_reply";
export function proofReason(own: ReturnType<typeof stopWindow>, caught: unknown): ProofSkipReason {
  const reason = own.why(caught);
  return reason === "failed" ? endedReason(own.error(caught)) : reason;
}
/** The same of a step whose calls have a time limit of their own. */
export const stepReason = (signal: AbortSignal, error: unknown): ProofSkipReason =>
  signal.aborted
    ? "stopped"
    : isTimeoutError(error)
      ? "timeout"
      : isBudgetExhausted(error)
        ? "budget"
        : endedReason(error);

/**
 * What 深摘要 and 用 AI 重寫摘要 write of one card. Of a researched card only the summary is written.
 * Undefined: never the write of an unresearched card for a researched one.
 */
export function outlinePatch(
  saved: Note,
  researched: boolean,
  input: { summary: string | undefined; preview: string; points?: boolean; own?: boolean }
):
  | Pick<NotePatch, "pointsRead" | "summary" | "summaryTextHash" | "autoPreview" | "researchOutline" | "aiDetail">
  | undefined {
  const { summary } = input;
  const marks = {
    // The user's own sentence stays the user's.
    ...(summary === undefined || input.own ? { summaryTextHash: SUMMARY_MANUAL } : {}),
    ...(summary && input.points ? { pointsRead: true as const } : {})
  };
  if (researched) return summary?.trim() ? { summary, aiDetail: "result", ...marks } : undefined;
  return {
    summary: summary ?? saved.summary,
    autoPreview: neutralizeText(input.preview),
    researchOutline: true,
    ...marks,
    aiDetail: "result"
  };
}

/** What a proofread or a picture search writes after a research run. */
export type FollowUpPatch = Pick<
  NotePatch,
  | "pointsRead"
  | "pointsFrom"
  | "summary"
  | "summaryTextHash"
  | "autoPreview"
  | "previewEdits"
  | "previewSection"
  | "previewAutoHash"
  | "letGo"
  | "detail"
  | "researchOutline"
  | "aiDetail"
  | "researchUnsourced"
  | "researchChecked"
>;

/**
 * The write of a program step on AI text (`patch`), while the note is still exactly as the run left it (`saved`). The text stays marked
 * as the AI's, so a later planned run does not take it for the user's.
 */
export function followUpWrite(input: {
  path: string;
  saved: Note;
  patch: FollowUpPatch;
  options: { map?: MapDocument; origin?: unknown };
  signal: AbortSignal;
  template?: DetailTemplate;
  structure?: NoteLanguage;
  /** The preview stays as it is now, also what the user wrote in it since `saved`, and does not follow the summary. */
  keepPreview?: boolean;
  busy?: () => boolean;
  backup?: () => Promise<boolean>;
  written?: AiNoteWrite["written"];
}): AiNoteWrite {
  const { patch, options, signal } = input;
  return {
    path: input.path,
    map: options.map,
    origin: options.origin,
    read: input.saved,
    version: note => researchVersion(note, note.status),
    stopped: () => signal.aborted,
    busy: input.busy,
    backup: input.backup,
    content: now => ({
      patch: { aiDetail: "follow-up", ...patch, ...(input.keepPreview ? { previewSection: now.previewSection } : {}) },
      options: { detailTemplate: input.template, structure: input.structure }
    }),
    written: input.written
  };
}

/** Why a follow-up step has no result when its write was turned down; `why` says what ended a stopped one. */
export function writeSkipped<Why>(
  answer: AiWriteRefusal,
  why: () => Why
): Why | "edited" | "locked" | "gone" | "failed" {
  if (answer === "stopped") return why();
  return answer === "refused" || answer === "backup_failed" ? "failed" : answer;
}

/** The ids of the progress entries of the proofread and the picture search; one counter for both. */
export class FollowUpProgressIds {
  private seq = 0;
  next(kind: "proof" | "image"): string {
    return `${kind}-${++this.seq}`;
  }
}
