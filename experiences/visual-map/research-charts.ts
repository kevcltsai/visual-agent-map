import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import { t } from "../../i18n";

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

/** What the background chart step needs from the run registry: the AI task service, the progress store, the mutation queue and a wake-up for runs waiting on a note. */
export interface ResearchChartsHost {
  /** Read on every use, never captured at construction. */
  aiTasks(): ChartTasks;
  progress(): ChartProgress;
  mutate(): (work: () => Promise<void>) => Promise<void>;
  repository(): { isDisposed?(): boolean } | undefined;
  wakeIdleWaiters(): void;
}

/** The background chart steps of written notes: one per note path, at most {@link CHART_JOB_LIMIT} at a time, the rest queued. */
export class ResearchCharts {
  constructor(private readonly host: ResearchChartsHost) {}
  /** Background chart steps (running and queued), keyed by note path: one per path, at most {@link CHART_JOB_LIMIT} run at a time. */
  private readonly charts = new Map<string, AbortController>();
  /** The progress entry each background chart job owns (the research run's own entry ends when the note is written). */
  private readonly chartProgressIds = new Map<string, string>();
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
      if (path === undefined || key === path) {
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
