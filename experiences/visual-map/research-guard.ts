import { isTimeoutError, untilAborted } from "../../core/abort";
import { isBudgetExhausted } from "../../core/admission";
import type { ProofSkipReason } from "../../core/steps/research-proof/outcome";
import { OVER_BUDGET_MESSAGE } from "../../core/steps/book-pipeline/base";
import { aiWriteGate } from "../../core/ai-write-gate";
import type { DetailTemplate } from "../../ai/detail-templates";
import { isPlaceholder, type Note, type NotePatch } from "../../repository";
import { composeDeepSummary, deepSummaryOf } from "../../core/deep-summary";
import { SUMMARY_MANUAL } from "../../core/detail-ai-hash";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import type { MapDocument } from "../../map-model";

/** Which note the run read: another note at the same path (a different map or topic id) is not the run's topic. */
export const noteIdentity = (note: Note): string => `${note.mapId}\n${note.topicId}`;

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
    note.model,
    note.reasoning,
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

export function proofReason(own: ReturnType<typeof stopWindow>, caught: unknown): ProofSkipReason {
  const reason = own.why(caught);
  const error = own.error(caught);
  if (reason !== "failed" || !(error instanceof Error) || error.name !== "BookStepError") return reason;
  return error.message === OVER_BUDGET_MESSAGE ? "too_long" : "bad_reply";
}

/** The part of the repository the guarded write reads and writes. */
export interface GuardedNoteStore {
  readNote(path: string, map?: MapDocument): Promise<Note>;
  readNoteSnapshot?(path: string, map?: MapDocument): Promise<{ note: Note; content: string }>;
  updateNoteGuarded?(
    path: string,
    patch: NotePatch,
    options?: {
      detailTemplate?: DetailTemplate;
      newVisualReferences?: boolean;
      rejectAiCard?: boolean;
      expectedContent?: string;
      authorize?: (current?: string) => boolean;
      finalize?: (content: string) => string | null;
    }
  ): Promise<"written" | "discarded">;
}

/**
 * What 深摘要 and 用 AI 重寫摘要 write of one card. A researched card only gets the points under the sentence it has, or, with
 * `rewrite` or no summary, the whole new one. Undefined: never the write of an unresearched card for a researched one.
 */
export function outlinePatch(
  saved: Note,
  researched: boolean,
  input: { summary: string | undefined; preview: string; rewrite?: boolean }
): Pick<NotePatch, "summary" | "summaryTextHash" | "autoPreview" | "researchOutline" | "aiDetail"> | undefined {
  const { summary } = input;
  if (researched) {
    const deep = deepSummaryOf(summary ?? "");
    const replace = !!input.rewrite || isPlaceholder(saved.summary);
    return (
      deep && {
        summary: composeDeepSummary(replace ? deep.lead : saved.summary.trim(), deep.points),
        aiDetail: replace ? "result" : "follow-up"
      }
    );
  }
  return {
    summary: summary ?? saved.summary,
    autoPreview: neutralizeText(input.preview),
    researchOutline: true,
    // The user's own summary stays the user's.
    ...(summary === undefined ? { summaryTextHash: SUMMARY_MANUAL } : {}),
    aiDetail: "result"
  };
}

/** What the guarded write of a researched note needs from the run registry. */
export interface ResearchGuardHost {
  repository(): GuardedNoteStore | undefined;
  mutate(): (work: () => Promise<void>) => Promise<void>;
  /** Every open view except `origin` forgets its undo history (the note was changed by an AI run). */
  clearOtherHistory(origin: unknown): void;
}

/** The writes the proofread and the picture search make after a research run, and the ids of their progress entries. */
export class ResearchGuard {
  private progressSeq = 0;
  constructor(private readonly host: ResearchGuardHost) {}
  /** The next id of a proofread's or picture search's progress entry; one counter for both. */
  nextProgressId(kind: "proof" | "image"): string {
    return `${kind}-${++this.progressSeq}`;
  }
  /**
   * The proofread's and the picture search's own write, short and in the mutation queue: the note must be exactly as the run left it
   * (`saved`) and `busy` must not name another run. `patch` is written as it is; `report` gets the note before and after (its own undo step). A reason string: nothing was written.
   */
  async write(
    path: string,
    saved: Note,
    patch: Pick<
      NotePatch,
      "summary" | "summaryTextHash" | "autoPreview" | "previewEdits" | "detail" | "researchOutline" | "aiDetail"
    >,
    input: {
      template: DetailTemplate | undefined;
      options: { map?: MapDocument; origin?: unknown };
      /** The preview stays as it is now, also what the user wrote in it since `saved`, and does not follow the summary. */
      keepPreview?: boolean;
    },
    signal: AbortSignal,
    why: (error: unknown) => ProofSkipReason,
    report: ((change: { before: Note; after: Note }) => void) | undefined,
    busy: () => boolean = () => false
  ): Promise<Note | ProofSkipReason> {
    const repo = this.host.repository()!;
    const { options } = input;
    let outcome: Note | ProofSkipReason = "failed";
    await this.host.mutate()(async () => {
      let snapshot: { note: Note; content: string | undefined };
      try {
        snapshot = repo.readNoteSnapshot
          ? await repo.readNoteSnapshot(path, options.map)
          : { note: await repo.readNote(path, options.map), content: undefined };
      } catch {
        outcome = "gone";
        return;
      }
      const now = snapshot.note;
      const blocked = aiWriteGate({
        owned: !signal.aborted,
        aiLocked: now.aiLocked === true,
        identity: { read: noteIdentity(saved), now: noteIdentity(now) },
        version: { read: researchVersion(saved, saved.status), now: researchVersion(now, now.status) }
      });
      if (!blocked.length && busy()) {
        outcome = "edited";
        return;
      }
      if (blocked.length) {
        outcome = blocked.includes("owner_changed")
          ? why(undefined)
          : blocked.includes("ai_locked")
            ? "locked"
            : "edited";
        return;
      }
      // A program step on AI text: the text stays marked as the AI's, so a later planned run does not take it for the user's.
      const guarded = await repo.updateNoteGuarded?.(
        path,
        { aiDetail: "follow-up", ...patch, ...(input.keepPreview ? { previewSection: now.previewSection } : {}) },
        {
          detailTemplate: input.template,
          expectedContent: snapshot.content,
          rejectAiCard: true,
          authorize: () => !signal.aborted && !busy()
        }
      );
      if (guarded !== "written") {
        outcome = signal.aborted ? why(undefined) : "edited";
        return;
      }
      outcome = await repo.readNote(path, options.map);
      // `now`, not `saved`: what the user wrote while this waited in the queue (a preview) belongs to before.
      report?.({ before: now, after: outcome });
      this.host.clearOtherHistory(options.origin);
    });
    return outcome;
  }
}
