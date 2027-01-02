import { movedPaths, PathMap } from "../../core/moved-paths";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import { canonicalDetail } from "../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../ai/markdown-blocks";
import { isLegacyAiCard } from "../../core/legacy-ai-card";
import { frontmatter } from "../../core/repository-frontmatter";
import { noteLanguageOf, outputStructure, t } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import type { AiNoteWriter } from "./ai-note-write";
import type { NoteRuns } from "./card-runs";
import type { CardWatch } from "./research-flow";
import type { QueuedCharts } from "./research-write";

/** Chart steps that may run at once; further jobs wait in a first-in-first-out queue. */
export const CHART_JOB_LIMIT = 12;

/** The part of the AI task service the chart step uses. */
export interface ChartTasks {
  chartEligible(context: TaskContext): boolean;
  chartDetail(request: {
    input: TaskContext;
    detail: string;
    countIssues?: AiResult["formatIssues"];
    model: string;
    reasoning?: ReasoningLevel;
    signal?: AbortSignal;
    onExchange?: (id: string) => void;
  }): Promise<string>;
  failExchange(id: string, reason: string): void;
}

/** The part of the research progress store the chart step uses. */
export interface ChartProgress {
  begin(path: string, attemptId: string, now: number, model?: string): void;
  stage(path: string, attemptId: string, stage: "charts", now: number): void;
  end(path: string, attemptId?: string): void;
}

export interface ChartJob {
  path: string;
  context: TaskContext;
  /** The detail exactly as written to the note. */
  detail: string;
  countIssues?: AiResult["formatIssues"];
  model: string;
  /** The effort the note was written with. */
  reasoning?: ReasoningLevel;
  apply: (detail: string) => Promise<boolean>;
  /** Aborting it aborts this job, running or queued. */
  owner?: AbortSignal;
}

/** Where the charts of a written note go. */
export interface ChartTarget {
  /** The map the note is on. */
  map(): MapDocument | undefined;
  /** The window that keeps the undo step; every other one forgets its own. */
  origin?: unknown;
  /** Keeps the write of the charts as an undo step. */
  record(write: { kind: "charts"; path: string; before: Note; after: Note }): void;
  /** Its stop ends them too, running or queued. */
  owner?: AbortSignal;
  /** The card is still to be proofread against others: its charts start after that, from the note as it is then. */
  hold?: CardWatch["holdCharts"];
}

/** What the charts of one note wait for, and what stops them. */
export type ChartSteps = Pick<ChartTarget, "owner" | "hold">;

/** What "the note is still as written" means for the background diagram step: every field a user or run can change. */
const chartSnapshot = (note: Note): string =>
  JSON.stringify([
    note.title,
    note.summary,
    note.detail,
    note.prompt,
    note.rules,
    note.visualReferences,
    note.newFindings,
    note.researchMode,
    note.visualMode,
    note.status,
    note.sourcePaths,
    note.referencePaths,
    note.thinkingOrigin
  ]);

/** What the background chart step needs from the run registry. */
export interface ResearchChartsHost {
  /** Read on every use, never captured at construction. */
  aiTasks(): ChartTasks;
  progress(): ChartProgress;
  mutate(): (work: () => Promise<void>) => Promise<void>;
  repository():
    | {
        isDisposed?(): boolean;
        hasNote?(path: string): boolean;
        readNote(path: string, map?: MapDocument): Promise<Note>;
      }
    | undefined;
  writer(): AiNoteWriter;
  noteRuns(): NoteRuns;
  wakeIdleWaiters(): void;
}

/** The background chart steps of written notes: one per note path, at most {@link CHART_JOB_LIMIT} at a time, the rest queued. */
export class ResearchCharts {
  constructor(private readonly host: ResearchChartsHost) {}
  /** Background chart steps (running and queued), keyed by note path: one per path, at most {@link CHART_JOB_LIMIT} run at a time. */
  private readonly charts = new PathMap<AbortController>();
  /** The progress entry each background chart job owns (the research run's own entry ends when the note is written). */
  private readonly chartProgressIds = new PathMap<string>();
  private chartProgressSeq = 0;
  /** Jobs waiting for a free slot, first in first out. */
  private readonly chartQueue: Array<{ controller: AbortController; start: () => void }> = [];
  private chartRunning = 0;
  /** The notes with a chart step running or queued. */
  get chartJobs(): ReadonlyMap<string, AbortController> {
    return this.charts;
  }
  /** Aborts the background chart step of one note (a new run on that note replaces it), or of every note. */
  abortCharts(path?: string): void {
    for (const [key, controller] of [...this.charts])
      if (path === undefined || movedPaths.same(key, path)) {
        controller.abort();
        this.charts.delete(key);
        this.host.wakeIdleWaiters();
        this.endChartProgress(key);
        // A queued job never starts; a running one frees its slot when it settles.
        const queued = this.chartQueue.findIndex(item => item.controller === controller);
        if (queued >= 0) this.chartQueue.splice(queued, 1);
      }
  }
  private endChartProgress(path: string): void {
    const id = this.chartProgressIds.get(path);
    if (id === undefined) return;
    this.chartProgressIds.delete(path);
    this.host.progress().end(path, id);
  }
  private pumpChartQueue(): void {
    while (this.chartRunning < CHART_JOB_LIMIT && this.chartQueue.length) {
      this.chartRunning++;
      this.chartQueue.shift()!.start();
    }
  }
  /**
   * Starts the diagram step in the background for a note that was just written and returns at once. The diagrams are
   * applied (as their own undoable entry) only when the note still equals what was written and no run is active on
   * it; otherwise they are dropped and the note stays as written.
   */
  queue(job: QueuedCharts, target: ChartTarget): void {
    if (target.hold)
      target.hold((saved, signal) => this.startHeld({ ...job, saved, detail: saved.detail }, target, signal));
    else this.ask(job, target);
  }
  /** Charts that waited for the rest of the batch: none are asked for a note that changed, was locked or has another run on it since. */
  private async startHeld(job: QueuedCharts, target: ChartTarget, signal: AbortSignal): Promise<void> {
    const latest = await this.host.repository()?.readNote(job.path, target.map());
    if (!latest || signal.aborted || latest.aiLocked || this.host.noteRuns().holds(job.path, "running")) return;
    if (chartSnapshot(latest) === chartSnapshot(job.saved)) this.ask(job, target);
  }
  private ask(job: QueuedCharts, target: ChartTarget): void {
    const { path } = job;
    // AI lock: no diagrams are asked for a locked topic, and a result that lands after a lock is not written.
    if (job.saved.aiLocked) return;
    const map = target.map();
    const read = { ...job.saved };
    this.addChartsAfterWrite({
      path,
      context: job.context,
      detail: job.detail,
      countIssues: job.formatIssues,
      model: job.model,
      reasoning: job.reasoning,
      owner: target.owner,
      apply: async charted => {
        // A later undo may have parked the note (an undone AI card goes to Unassigned): the diagrams are stale, not an error.
        if (this.host.noteRuns().holds(path, "running") || this.host.repository()?.hasNote?.(path) === false)
          return false;
        const outcome = await this.host.writer().write({
          path,
          map,
          origin: target.origin,
          inQueue: true,
          read,
          anyTopic: true,
          version: chartSnapshot,
          // The caller (the chart queue) has just looked, and nothing here waits for an AI.
          stopped: () => false,
          content: (_latest, raw) => {
            // A legacy AI card (a marked region kept after the flag was cleared, or its metadata) refuses this writer at
            // commit; the write is guarded on these same bytes, so the refusal is a stale chart, not an error.
            if (raw !== undefined && isLegacyAiCard(raw, frontmatter(raw))) return undefined;
            // "Add new findings on top": the diagrams may only touch the new text. The whole Detail is not normalized (that
            // would move the old text); the diagrammed text must still hold every old piece, or the diagrams are dropped.
            const top = job.updateMode === "top";
            if (top && !job.preserve?.(charted)) return undefined;
            return {
              patch: {
                detail: top
                  ? charted
                  : canonicalDetail(guardInlineHtmlLinks(charted), noteLanguageOf(job.language), job.template),
                aiDetail: "follow-up"
              },
              options: { detailTemplate: job.template, structure: outputStructure(job.language) }
            };
          },
          written: ({ before, after }) => target.record({ kind: "charts", path, before, after })
        });
        if (outcome.answer === "gone") throw outcome.error;
        return outcome.answer === "written";
      }
    });
  }
  /**
   * Runs the chart step in the background for a note that was just written. It never blocks or fails the research:
   * a failure, Stop, a stale note or unload leaves the note as written (the chart exchange is marked failed with the
   * reason). `apply` runs in the mutation queue and returns false when the note no longer equals its snapshot at
   * write time or is running again; only then are the diagrams not applied.
   */
  addChartsAfterWrite(job: ChartJob): void {
    // After unload the repository is released: no chart job may start.
    if (this.host.repository()?.isDisposed?.() || job.owner?.aborted) return;
    if (!this.host.aiTasks().chartEligible(job.context) || !job.detail.trim()) return;
    this.abortCharts(job.path);
    const controller = new AbortController();
    this.charts.set(job.path, controller);
    job.owner?.addEventListener(
      "abort",
      () => {
        // A newer job on this note is not this run's.
        if (this.charts.get(job.path) === controller) this.abortCharts(job.path);
      },
      { once: true }
    );
    const progressId = `charts-${++this.chartProgressSeq}`;
    this.chartProgressIds.set(job.path, progressId);
    this.host.progress().begin(job.path, progressId, Date.now(), job.model);
    this.host.progress().stage(job.path, progressId, "charts", Date.now());
    let exchangeId = "";
    const run = async (): Promise<void> => {
      try {
        const detail = await this.host.aiTasks().chartDetail({
          input: job.context,
          detail: job.detail,
          countIssues: job.countIssues,
          model: job.model,
          reasoning: job.reasoning,
          signal: controller.signal,
          onExchange: id => {
            exchangeId = id;
          }
        });
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
        if (detail === job.detail) return;
        let applied = false;
        await this.host.mutate()(async () => {
          applied = !controller.signal.aborted && (await job.apply(detail));
        });
        if (!applied) this.host.aiTasks().failExchange(exchangeId, t("log.chart_stale_not_applied"));
      } catch (error) {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError"))
          this.host.aiTasks().failExchange(exchangeId, t("log.chart_stopped_not_applied"));
        else {
          console.warn("Visual Agent Map chart step", error);
          this.host.aiTasks().failExchange(exchangeId, t("log.chart_not_added_0", "apply_error"));
        }
      } finally {
        if (this.charts.get(job.path) === controller) {
          this.charts.delete(job.path);
          this.host.wakeIdleWaiters();
        }
        if (this.chartProgressIds.get(job.path) === progressId) this.endChartProgress(job.path);
        this.chartRunning--;
        this.pumpChartQueue();
      }
    };
    this.chartQueue.push({
      controller,
      start: () => {
        void run();
      }
    });
    this.pumpChartQueue();
  }
}
