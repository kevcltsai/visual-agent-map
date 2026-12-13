import { type CardKind } from "../../core/book-pipeline/structure";
import { bookKindOf } from "../../core/book-pipeline/book-kind";
import { formatPipelineLog } from "../../core/book-pipeline/log";
import {
  applyPlanEditFailure,
  applyPlanEditStopped,
  applyPlanEditSuccess,
  beginPlanEdit,
  isPlanEditCurrent,
  PLAN_EDIT_BUSY,
  type PlanEditToken
} from "../../core/book-pipeline/machine";
import { effectiveOrder, type PipelineStep } from "../../core/book-pipeline/model";
import { parseBookPlanBody, parseBookPlanDecisions } from "../../core/book-pipeline/plan-text";
import { effectiveSettings } from "../../core/book-pipeline/settings";
import { type ReadingUnit } from "../../core/book-pipeline/length-plan";
import type { NotePatch } from "../../repository";
import { planEditCardOf, writePlanEdits } from "../../core/book-pipeline/plan-edit";
import {
  changesBrief,
  planEditFits,
  planEditStep,
  type PlanEditCard,
  type PlanEditRequest
} from "../../core/steps/book-pipeline/plan-edit";
import { ATLAS_POINTS, pointsLimits } from "../../core/steps/book-pipeline/card-plan";
import { untilAborted } from "../../core/abort";
import { bookStepBase } from "./book-picture-search";
import { type Outcome, type Drive, type GuardOptions } from "./book-run-types";
import { structureOf, placeOf } from "./run-place";
import { code } from "./book-run-types";
import type { BookPipelinePorts } from "./book-pipeline-run";

/** What the chief editor's pass over the plans needs from the runner. `dead` is asked again after every wait. */
export interface PlanEditHost {
  dead(drive: Drive): boolean;
  liveJob(drive: Drive, card: string, step: PipelineStep, run: () => Promise<void>): Promise<void>;
  classify(drive: Drive, error: unknown): Outcome;
  childCardsOf(drive: Drive, nodeId: string): { title: string; summary: string }[];
  ceilingsOf(
    drive: Drive,
    order: readonly string[],
    ownerLength?: string
  ): { ceilings: Record<string, number>; unit: ReadingUnit } | undefined;
  stillOnMap(drive: Drive, nodeId: string): Promise<string | undefined>;
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void;
  trace: BookPipelinePorts["log"];
  now: BookPipelinePorts["now"];
  readCard: BookPipelinePorts["readCard"];
  runPlan: BookPipelinePorts["runPlan"];
  /** The AI writer's guarded write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteGuarded(
    path: string,
    patch: NotePatch,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
}

/** The chief editor's pass: one call over every card's brief, then the changes it names are written. */
export class PlanEdit {
  constructor(private readonly host: PlanEditHost) {}

  // ---- the chief editor's pass over the plans ----------------------------------------------------------------------------------
  /**
   * One call over every card's brief, then the changes it names are written. A failure, a stop or a late result never blocks the book:
   * a stop gives the attempt back (the pass runs again after a resume), the third failure lets the run go on without the pass.
   */
  /** The chief editor's pass, shown as a live whole-book job (PLAN_EDIT_BUSY) while it works. */
  async planEditPass(drive: Drive): Promise<void> {
    return this.host.liveJob(drive, PLAN_EDIT_BUSY, "plan", () => this.planEditPassWork(drive));
  }
  private async planEditPassWork(drive: Drive): Promise<void> {
    const begun = await drive.store.commit(state => {
      const dispatched = beginPlanEdit(state);
      return dispatched
        ? { state: dispatched.state, accepted: true, token: dispatched.token }
        : { state, accepted: false as const, token: undefined };
    });
    if (!begun?.accepted || !begun.token) return;
    const token = begun.token;
    const startedAt = Date.parse(this.host.now());
    const counts = { changes: 0, written: 0, rejected: 0 };
    const out: { opening?: string } = {};
    let outcome: Outcome;
    try {
      outcome = await this.execPlanEdit(drive, token, counts, out);
    } catch (error) {
      outcome = this.host.classify(drive, error);
    }
    if (this.host.dead(drive)) return;
    const report = (result: string): void =>
      this.host.trace(
        formatPipelineLog({
          event: "plan_edit",
          runId: token.runId,
          card: "book",
          step: "plan",
          attempt: drive.store.state.planEditAttempts ?? 0,
          result,
          ms: Math.max(0, Date.parse(this.host.now()) - startedAt || 0),
          counts
        })
      );
    const stopped = (budget: boolean): Promise<unknown> =>
      drive.store.commit(state => applyPlanEditStopped(state, token, budget));
    if (outcome.kind === "ok") {
      const done = await drive.store.commit(state => applyPlanEditSuccess(state, token, out.opening));
      if (!done) return;
      if (!done.accepted) {
        await stopped(false);
        return report("dropped");
      }
      return report("ok");
    }
    if (outcome.kind === "cancelled") {
      await stopped(false);
      return report("cancelled");
    }
    if (outcome.kind === "budget") {
      await stopped(true);
      drive.controller.abort();
      return report("budget");
    }
    const failed = await drive.store.commit(state => applyPlanEditFailure(state, token));
    if (!failed) return;
    if (!failed.accepted) {
      await stopped(false);
      return report("dropped");
    }
    drive.reasons.set("plan-edit", outcome.reason);
    report(`failed:${code(outcome.reason)}`);
  }
  private async execPlanEdit(
    drive: Drive,
    token: PlanEditToken,
    counts: { changes: number; written: number; rejected: number },
    out: { opening?: string }
  ): Promise<Outcome> {
    const signal = drive.controller.signal;
    const rootInfo = drive.cards.get(drive.rootId);
    if (!rootInfo) return { kind: "failed", reason: "missing" };
    const order = effectiveOrder(drive.store.state);
    const structure = structureOf(drive, order);
    const root = await this.host.readCard(rootInfo.path);
    const book = parseBookPlanBody(root.raw);
    const seen = new Map<string, { prompt: string; kind: CardKind; title: string }>();
    const cards: PlanEditCard[] = [];
    const atlas = bookKindOf(drive.store.state.kind) === "atlas";
    // The structure changes of this run that still stand: the chief editor's opening says why the book is shaped as it is.
    const edit = drive.store.state.structureEdit;
    const structureChanges =
      edit && edit.runId === token.runId
        ? edit.applied
            .filter(a => !edit.undone?.includes(a.id))
            .map(a => ({
              kind: a.op.kind,
              title: "title" in a.op ? a.op.title : a.before.title,
              reason: a.op.reason
            }))
        : [];
    const lengths = this.host.ceilingsOf(
      drive,
      order,
      effectiveSettings(root.settings, parseBookPlanDecisions(root.raw)).length
    );
    for (const id of order) {
      const info = drive.cards.get(id);
      if (!info) return { kind: "failed", reason: "missing" };
      const card = await this.host.readCard(info.path);
      seen.set(id, { prompt: card.prompt, kind: structure.placeOf(id)?.kind ?? "chapter", title: card.title });
      // A card the program may not rewrite, or one with no plan written by the planner, is not the editor's to change.
      cards.push(
        planEditCardOf(id, placeOf(drive, structure, id), info.role, card.title, card.prompt, drive.planSkipped.has(id))
      );
      // With a length plan every card plans as many points as its size carries (the same count its own plan was asked for).
      const own = lengths?.ceilings[id];
      if (atlas) cards[cards.length - 1].pointsRange = ATLAS_POINTS;
      else if (lengths && own !== undefined)
        cards[cards.length - 1].pointsRange = pointsLimits(
          { n: own, unit: lengths.unit },
          structure.placeOf(id)?.kind ?? "chapter",
          this.host.childCardsOf(drive, id).length > 0
        );
    }
    const request: PlanEditRequest = {
      ...bookStepBase(drive, drive.config.planModel),
      bookTitle: root.title,
      thread: book.thread,
      settings: effectiveSettings(root.settings, parseBookPlanDecisions(root.raw)),
      cards,
      ...(atlas ? { atlas } : {}),
      ...(structureChanges.length ? { structureChanges } : {})
    };
    if (!planEditFits(request)) {
      this.host.log(drive, "plan_refused", "-", "plan", "plans_too_long");
      return { kind: "failed", reason: "plans_too_long" };
    }
    const result = await untilAborted(
      signal,
      this.host.runPlan(planEditStep, request, { signal, admission: drive.admission })
    );
    const changes = result.changes;
    counts.changes = changes.length;
    const authorize = (): boolean =>
      !this.host.dead(drive) && !signal.aborted && isPlanEditCurrent(drive.store.state, token);
    const locked = new Set(cards.filter(card => card.locked).map(card => card.id));
    // A change to covers, points or previous without the checklist written for it would leave the old ideas checked. Changes can move a
    // subject from one card to another, so one such change makes the whole reply unusable: nothing is written and the attempt counts.
    counts.rejected = changes.filter(
      change => !locked.has(change.id) && changesBrief(change) && !change.checklist
    ).length;
    if (counts.rejected) return { kind: "failed", reason: "checklist_missing" };
    const done = await writePlanEdits(
      {
        mapPathOf: id => this.host.stillOnMap(drive, id),
        cardPathOf: id => drive.cards.get(id)?.path,
        readCard: path => this.host.readCard(path),
        updateNoteGuarded: (path, patch, options) =>
          this.host.updateNoteGuarded(path, patch, { ...options, rejectAiCard: true })
      },
      { changes, seen, locked, structure, ownSummary: drive.ownSummary, language: drive.config.language, authorize }
    );
    counts.written = done.written.length;
    if (done.cancelled) return { kind: "cancelled" };
    out.opening = result.opening;
    return { kind: "ok" };
  }
}
