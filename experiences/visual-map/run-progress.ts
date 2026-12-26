import { formatPipelineLog } from "../../core/book-pipeline/log";
import { aiChapterDue, BOOK_PROOF_BUSY, PLAN_EDIT_BUSY, type PipelineStepKind } from "../../core/book-pipeline/machine";
import { bookKindOf } from "../../core/book-pipeline/book-kind";
import {
  blendedSeconds,
  BOOK_TIME_CALIBRATION,
  bookPartSeconds,
  LATE_SHARE,
  leftOf,
  PLAN_TIME_MARGIN,
  sideBySide
} from "../../core/book-pipeline/run-time";
import {
  effectiveOrder,
  type BookPipelineData,
  type PipelineStage,
  type PipelineStep
} from "../../core/book-pipeline/model";
import { BOOK_POOL, BOOK_POST_POOL, stepCounts, type Drive, type BookPipelineProgress } from "./book-run-types";
import type { BookPipelinePorts } from "./book-pipeline-run";

/** What the run's progress and log lines need from the runner's ports: the line sink, the clock and whether the independent AI proofread is there. */
export type RunProgressPorts = Pick<BookPipelinePorts, "log" | "now" | "aiProof" | "aiFix" | "aiBookProof">;
/** What the run's numbers need from the runner. */
export interface RunProgressHost {
  ports(): RunProgressPorts;
}

/** The numbers a run shows (progress, ETA, durations, stage counts) and the one-line log of what it did. */
export class RunProgress {
  constructor(private readonly host: RunProgressHost) {}
  stagesOf(drive: Drive): Record<string, PipelineStage | undefined> {
    return Object.fromEntries(drive.stages);
  }
  /** A card that finished its plan, or its text up to its own check (the trial's cards too), adds its wall time to the estimate. */
  recordDuration(
    drive: Drive,
    kind: PipelineStepKind,
    nodeId: string | undefined,
    now: number,
    phase: BookPipelineData["phase"]
  ): void {
    const begun = nodeId ? drive.started.get(nodeId) : undefined;
    if (begun === undefined || !nodeId) return;
    const list =
      phase === "planning" && kind === "plan"
        ? drive.durations.plan
        : (phase === "writing" || phase === "planning") && kind === "proof"
          ? drive.durations.write
          : undefined;
    if (!list) return;
    list.push(Math.max(0, now - begun));
    drive.started.delete(nodeId);
  }
  progressOf(drive: Drive, active: boolean): BookPipelineProgress {
    const state = drive.store.state;
    const counts: BookPipelineProgress["counts"] = {
      pending: 0,
      planned: 0,
      written: 0,
      checked: 0,
      "needs-review": 0
    };
    const order = effectiveOrder(state);
    const inBook = new Set(order);
    for (const id of order) counts[drive.stages.get(id) ?? "pending"]++;
    const eta = this.etaOf(drive, active);
    const imagesDone = [...drive.imagesDone].filter(id => {
      const stage = drive.stages.get(id);
      return inBook.has(id) && stage !== "written" && stage !== "checked";
    }).length;
    return {
      runId: state.runId,
      phase: state.phase,
      status: state.status,
      ...(state.pauseReason ? { pauseReason: state.pauseReason } : {}),
      ...(state.pauseReason === "map" && state.changed
        ? { mapChange: { added: state.changed.added.length, missing: state.changed.missing.length } }
        : {}),
      ...(state.failureCode ? { failureCode: state.failureCode } : {}),
      active: active && !drive.quiet,
      total: order.length,
      counts,
      budget: { ...state.budget },
      startedAt: state.startedAt,
      phaseStartedAt: state.phaseStartedAt,
      busyCards: [...drive.busy].filter(id => id !== "global"),
      ...(eta === undefined ? {} : { etaSeconds: eta }),
      ...(active && drive.rerun ? { rerun: { ...drive.rerun } } : {}),
      ...(active && drive.again ? { again: { ...drive.again } } : {}),
      ...(active && drive.sub.size
        ? { current: [...drive.sub].map(([nodeId, sub]) => ({ nodeId, step: sub.step, startedAt: sub.startedAt })) }
        : {}),
      steps: stepCounts(counts, imagesDone, {
        settled: state.phase === "gate2" || state.phase === "done",
        proofFailed: order.filter(id => drive.stages.get(id) === "needs-review" && drive.reviewStep.get(id) === "proof")
          .length
      })
    };
  }
  /**
   * About how many seconds until the running stretch ends: the planning stops for the owner (plan review or trial; a run that stops once: the trial), the writing ends the
   * book. Shown from the first second: the expected time of the start card, giving way to this run's own speed as its cards finish
   * (`blendedSeconds`). A card in work counts only what it still needs, so the number goes down between two finished cards too.
   */
  etaOf(drive: Drive, active: boolean): number | undefined {
    const state = drive.store.state;
    if (!active || drive.job || state.status !== "running") return undefined;
    if (state.phase !== "planning" && state.phase !== "writing") return undefined;
    const order = effectiveOrder(state);
    const now = Date.parse(this.host.ports().now());
    const since = (startedAt: number | undefined): number | undefined =>
      startedAt === undefined ? undefined : (now - startedAt) / 1000;
    const job = (key: string): number | undefined => since(drive.sub.get(key)?.startedAt);
    const card = (id: string): number | undefined => (drive.busy.has(id) ? since(drive.started.get(id)) : undefined);
    const { planModel, authorModel, imageModel, proofModel } = drive.config;
    const part = bookPartSeconds(
      order.length,
      { plan: planModel, write: authorModel, images: imageModel, proof: proofModel },
      state.lengthPlan?.minutes,
      bookKindOf(state.kind)
    );
    for (const key of ["bookPlan", "plan", "planEdit"] as const) part[key] *= PLAN_TIME_MARGIN / BOOK_TIME_CALIBRATION;
    const unplanned = order.filter(id => drive.stages.get(id) === undefined);
    let left = state.globalPlanned ? 0 : leftOf(part.bookPlan, job("global"));
    const plan = blendedSeconds(part.plan, drive.durations.plan);
    left += sideBySide(
      unplanned.map(id => leftOf(plan, card(id))),
      BOOK_POOL
    );
    if (state.phase === "planning" && !state.planEdited && (state.planReview || !state.trial?.length))
      left += part.planEdit && leftOf(part.planEdit, job(PLAN_EDIT_BUSY));
    const trial = state.phase === "planning" && (!state.planReview || state.oneStop) ? (state.trial ?? []) : [];
    const cards = state.phase === "writing" ? order : order.filter(id => trial.includes(id));
    const write = blendedSeconds(part.write, drive.durations.write);
    // The AI proofread follows a card's own check; it is counted only when this run does it.
    const { aiProof, aiFix, aiBookProof } = this.host.ports();
    const check = aiProof && aiFix && aiBookProof ? part.check : 0;
    left += sideBySide(
      cards.flatMap(id => {
        const stage = drive.stages.get(id);
        const settled = stage === "checked" || stage === "needs-review";
        // A written card needs only its check, whose time is its own: it may have waited long for a place.
        // A needs-review card whose automatic redo is queued is not done yet.
        if (!settled || drive.fixable.has(id))
          return [
            (drive.stages.get(id) === "written" ? leftOf(write * LATE_SHARE, job(id)) : leftOf(write, card(id))) + check
          ];
        return check && stage === "checked" && aiChapterDue(state, id) ? [leftOf(check, job(id))] : [];
      }),
      BOOK_POOL + BOOK_POST_POOL
    );
    if (check && state.phase === "writing" && !state.bookProof?.done)
      left += part.bookProof && leftOf(part.bookProof, job(BOOK_PROOF_BUSY));
    return Math.max(0, Math.round(left));
  }
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void {
    this.host
      .ports()
      .log(formatPipelineLog({ event, runId: drive.store?.state.runId ?? "-", card, step, attempt: 0, result, ms: 0 }));
  }
}
