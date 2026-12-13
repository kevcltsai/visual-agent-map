import { formatPipelineLog } from "../../core/book-pipeline/log";
import { type PipelineStepKind } from "../../core/book-pipeline/machine";
import {
  attemptsOf,
  effectiveOrder,
  type BookPipelineData,
  type PipelineStage,
  type PipelineStep
} from "../../core/book-pipeline/model";
import { type ProofCounts } from "../../core/book-pipeline/proof";
import {
  BOOK_POOL,
  BOOK_POST_POOL,
  stepCounts,
  ETA_MIN_CARDS,
  type Drive,
  type BookPipelineProgress
} from "./book-run-types";

/** What the run's progress and log lines need from the runner: the one line sink. */
export interface RunProgressHost {
  log(line: string): void;
}

/** The numbers a run shows (progress, ETA, durations, stage counts) and the one-line log of what it did. */
export class RunProgress {
  constructor(private readonly host: RunProgressHost) {}
  stagesOf(drive: Drive): Record<string, PipelineStage | undefined> {
    return Object.fromEntries(drive.stages);
  }
  /** A card that finished its phase's last step (planned in planning, proofread in writing) adds its wall time to the estimate. */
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
        : phase === "writing" && kind === "proof"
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
    for (const id of effectiveOrder(state)) counts[drive.stages.get(id) ?? "pending"]++;
    const eta = this.etaOf(drive, active);
    const imagesDone = [...drive.imagesDone].filter(id => {
      const stage = drive.stages.get(id);
      return effectiveOrder(state).includes(id) && stage !== "written" && stage !== "checked";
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
      active,
      total: effectiveOrder(state).length,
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
        proofFailed: effectiveOrder(state).filter(
          id => drive.stages.get(id) === "needs-review" && drive.reviewStep.get(id) === "proof"
        ).length
      })
    };
  }
  /** Average wall time of the cards that finished this phase in this drive × cards left ÷ pool; undefined below {@link ETA_MIN_CARDS} finished cards. */
  etaOf(drive: Drive, active: boolean): number | undefined {
    const state = drive.store.state;
    if (!active || state.status !== "running") return undefined;
    const planning = state.phase === "planning";
    if (!planning && state.phase !== "writing") return undefined;
    const list = planning ? drive.durations.plan : drive.durations.write;
    if (list.length < ETA_MIN_CARDS) return undefined;
    const left = effectiveOrder(state).filter(id => {
      const stage = drive.stages.get(id);
      // A needs-review card whose automatic redo is queued is not done yet.
      return planning
        ? stage === undefined
        : (stage !== "checked" && stage !== "needs-review") || drive.fixable.has(id);
    }).length;
    const average = list.reduce((sum, ms) => sum + ms, 0) / list.length;
    // Planning runs BOOK_POOL cards at once; writing has cards in both the write and the post-write places.
    const atOnce = planning ? BOOK_POOL : BOOK_POOL + BOOK_POST_POOL;
    return Math.max(0, Math.round((average * left) / atOnce / 1000));
  }
  /** One line per proofread call: the numbers only (the call has no content log, so this is the trace of what it did). */
  logProofCounts(drive: Drive, runId: string, nodeId: string, counts: ProofCounts, result: string): void {
    this.host.log(
      formatPipelineLog({
        event: "proof_calls",
        runId,
        card: nodeId,
        step: "proof",
        attempt: attemptsOf(drive.store.state, nodeId).proof,
        result,
        ms: 0,
        counts: {
          openedPages: counts.openedPages,
          searches: counts.searches,
          ...(counts.sources
            ? {
                sourcesCited: counts.sources.sourcesCited,
                sourcesMatched: counts.sources.sourcesMatched,
                eventUrls: counts.sources.eventUrls
              }
            : {})
        },
        ...(counts.sources ? { hosts: { name: "unmatchedHosts", list: counts.sources.unmatchedHosts } } : {})
      })
    );
  }
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void {
    this.host.log(
      formatPipelineLog({ event, runId: drive.store?.state.runId ?? "-", card, step, attempt: 0, result, ms: 0 })
    );
  }
}
