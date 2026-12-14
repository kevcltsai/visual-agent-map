import { type MapDocument, type MapNode } from "../../map-model";
import { type History } from "../../map-history";
import { type Note, type Repository } from "../../repository";
import { t } from "../../i18n";
import { Notice, type App } from "obsidian";
import { randomUUID } from "node:crypto";
import { cardOutputLanguage } from "../../core/content-language";
import type { ResearchSwitches, TaskContext } from "../../ai/types";
import {
  isAiCard,
  type AiCardStatus,
  type PromptBatchState,
  type PromptNoteRef,
  type PromptOutcome,
  type PromptRunEntry
} from "./prompt-run";
import { LivingBusyError, type LivingRun, type LivingRunEvent } from "./living-node-coordinator";
import { addLivingCharts } from "./living-node-charts";
import { livingCoordinator, runLivingRound, type LivingRoundPort } from "./living-node-runtime";
import { livingShownValidity, type LivingValidity } from "./living-node-freshness";
import { type LivingDependencyGraph } from "./living-node-map";
import { livingRestoreSnapshot, livingWithoutFence } from "./living-node-markdown";
import { livingCardState, livingRoundStats } from "./living-node-state";
import type { LivingSettlement } from "./living-node-execution";
import { livingRunSummary } from "./chat-action-start";
import type VisualAgentMapPlugin from "../../main";
import type { Action, MapSession } from "./session/map-session";
import type { RunAvailability } from "./run-availability";
import type { CardTaskContext } from "./card-task-context";
import type { CardRuns } from "./card-runs";

/** What the AI card rounds need from the map view. */
export interface LivingRunHost {
  app(): App;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  cardRuns(): CardRuns;
  closed(): boolean;
  notesLoading(): boolean;
  presentation(): object | null;
  render(): void;
  hydrate(): Promise<unknown>;
  mapNodeById(id: string | undefined): MapNode | undefined;
  captureMapSession(): () => boolean;
  updateHistoryButtons(): void;
}

/** The values of one round that its ports read. */
interface LivingRoundJob {
  map: MapDocument;
  mapPath: string;
  mapId: MapDocument["id"];
  coordinator: ReturnType<typeof livingCoordinator>;
  run: LivingRun;
  session: () => boolean;
}

/** The AI card rounds of one view (Run All / Run Card): starting, following and stopping them, and each card's status. */
export class LivingRunControl {
  /** Prompt topics run from this view, by map path: memory only, so a reopened view starts blank (V1). */
  promptRuns = new Map<string, Map<string, PromptRunEntry>>();
  /** The latest AI card batch of this view (running, or ended and not yet dismissed). */
  promptBatch: PromptBatchState | null = null;
  /** Every batch of this view still going: the run it follows and the cards that run reported. Rounds without shared cards run side by side. */
  readonly livingBatches = new Map<PromptBatchState, { run: LivingRun; cards: Set<string> }>();

  constructor(private readonly host: LivingRunHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get presentation(): object | null {
    return this.host.presentation();
  }
  private notesLoading(): boolean {
    return this.host.notesLoading();
  }
  private render(): void {
    this.host.render();
  }
  private hydrate(): Promise<unknown> {
    return this.host.hydrate();
  }
  private mapNodeById(id: string | undefined): MapNode | undefined {
    return this.host.mapNodeById(id);
  }
  private captureMapSession(): () => boolean {
    return this.host.captureMapSession();
  }
  private updateHistoryButtons(): void {
    this.host.updateHistoryButtons();
  }
  promptNoteOf(id: string): PromptNoteRef | undefined {
    const note = this.notes.get(id);
    return note
      ? {
          prompt: note.prompt,
          ...(note.aiCard ? { aiCard: true } : {}),
          ...(note.aiLocked ? { aiLocked: true } : {})
        }
      : undefined;
  }
  /** The run state of an AI card as this view knows it; undefined for a card not run or queued here. */
  promptEntryOf(id: string): PromptRunEntry | undefined {
    return this.promptRuns.get(this.path)?.get(id);
  }
  /** True when the map has an AI card and the entry points may show "Run all". */
  canRunPrompts(): boolean {
    return (
      !!this.map &&
      !this.notesLoading() &&
      !this.runAvailability.bookLock().ai &&
      this.map.nodes.some(node => isAiCard(this.promptNoteOf(node.id)) && !this.promptNoteOf(node.id)?.aiLocked)
    );
  }
  /** The batch the Run All button shows and stops: the Run All one still going on this map, else the latest one. */
  shownPromptBatch(): PromptBatchState | null {
    const live = [this.promptBatch, ...[...this.livingBatches.keys()].reverse()].filter(
      (state): state is PromptBatchState => !!state && !state.outcome && state.mapPath === this.path
    );
    return live.find(state => state.all) ?? live[0] ?? null;
  }
  leavePromptBatches(): void {
    this.promptBatch?.leave?.();
    for (const state of [...this.livingBatches.keys()]) state.leave?.();
  }
  /** Both explicit commands share the same round, dependency plan and write fence. */
  startPromptRun(requested?: readonly string[]): void {
    const map = this.map;
    if (!map || !this.path || this.notesLoading() || this.runAvailability.bookLock().ai || this.presentation) return;
    // Run All waits for this view's batch; a Run Card starts beside it unless it needs the same cards (runLivingBatch).
    if (!requested && this.runAvailability.promptRunning()) {
      new Notice(t("ui.prompt_run_already"));
      return;
    }
    if (requested?.some(id => this.notes.get(id)?.aiLocked)) {
      new Notice(t("ui.ai_locked_notice"));
      return;
    }
    if (!this.canRunPrompts()) {
      new Notice(t("ui.prompt_run_nothing"));
      return;
    }
    void this.runLivingBatch(requested);
  }
  private setPromptStatus(
    mapPath: string,
    id: string,
    status: PromptRunEntry["status"],
    reason?: string,
    settled?: Pick<PromptRunEntry, "settlement" | "aborted">
  ): void {
    let entries = this.promptRuns.get(mapPath);
    if (!entries) this.promptRuns.set(mapPath, (entries = new Map<string, PromptRunEntry>()));
    entries.set(id, { status, ...(reason === undefined ? {} : { reason }), ...settled });
    // A batch resets every queued topic in one synchronous loop; paint once for all of them.
    if (this.promptRenderQueued) return;
    this.promptRenderQueued = true;
    void Promise.resolve().then(() => {
      this.promptRenderQueued = false;
      if (!this.closed && this.path === mapPath) this.render();
    });
  }
  private promptRenderQueued = false;
  async runLivingBatch(requested?: readonly string[], stop?: AbortSignal): Promise<PromptBatchState["outcome"]> {
    const map = this.map;
    if (!map || !this.path || stop?.aborted || (!requested && this.runAvailability.promptRunning())) return undefined;
    const mapPath = this.path;
    // This view may open another map while the round goes on for the others; the round keeps its own map.
    const mapId = map.id;
    const busyKey = `multi-research:${mapPath}`;
    const coordinator = livingCoordinator(this.plugin);
    // A card being tried out is an execution boundary: it cannot be run on its own.
    if (requested?.some(id => coordinator.trialBusy(this.mapNodeById(id)?.path ?? ""))) {
      new Notice(t("ui.living_node_trial_run_refused"));
      return undefined;
    }
    const session = this.captureMapSession();
    // Run All follows a round already going on the map. Run Card follows the round that holds one of its cards, and
    // otherwise starts its own round beside the others (a round that needs a held card finds out while planning, below).
    const runs = coordinator.runsOf(mapPath);
    const existing = requested
      ? coordinator.runHolding(requested.map(id => this.mapNodeById(id)?.path ?? ""))
      : runs[runs.length - 1];
    const follows = (target: LivingRun): boolean =>
      [...this.livingBatches].some(([other, entry]) => !other.outcome && entry.run === target);
    if (existing && follows(existing)) {
      new Notice(t("ui.prompt_run_already"));
      return undefined;
    }
    const run = existing ?? coordinator.beginRun(mapPath);
    if (!run) return undefined;
    if (existing) new Notice(t("ui.living_node_run_joined"));
    let followed = run;
    const stopRound = (): void => run.cancel();
    stop?.addEventListener("abort", stopRound, { once: true });
    const state: PromptBatchState = {
      mapPath,
      controller: run.controller,
      total: 0,
      finished: 0,
      ...(requested ? {} : { all: true })
    };
    const previous = this.promptBatch;
    const cards = new Set<string>();
    this.promptBatch = state;
    this.livingBatches.set(state, { run, cards });
    const failureReasons = new Map<string, string>();
    const trialSkipped = new Set<string>();
    let trialNoticed = false;
    // Every card's result this round, for the last count; `excluded` settle at once and are not progress.
    const results = new Map<string, LivingSettlement>();
    let excluded = new Set<string>();
    const outcomeOf = (stopped: boolean): PromptOutcome => {
      // Whether a not-run card counts as cancelled was decided when it settled (same as its face), not by the round's end.
      const { success, ...rest } = livingRoundStats(results.values());
      return { done: success, ...rest, stopped };
    };
    const viewCurrent = (): boolean => session() && !this.plugin.repo.isDisposed();
    const current = (): boolean => viewCurrent() && !followed.signal.aborted;
    let finish!: (outcome: PromptBatchState["outcome"]) => void;
    const ended = new Promise<PromptBatchState["outcome"]>(resolve => (finish = resolve));
    const onEvent = (event: LivingRunEvent): void => {
      switch (event.kind) {
        case "start": {
          state.total = event.total;
          state.planned = true;
          excluded = new Set(event.excluded);
          for (const id of [...event.excluded, ...event.queued]) cards.add(id);
          // Another round of this view still going keeps its cards' states; the rest of an earlier round's are cleared.
          const kept = new Set<string>();
          for (const [other, entry] of this.livingBatches)
            if (other !== state && !other.outcome && other.mapPath === mapPath)
              for (const id of entry.cards) kept.add(id);
          const entries = this.promptRuns.get(mapPath);
          if (entries) for (const id of [...entries.keys()]) if (!kept.has(id)) entries.delete(id);
          // A card of this round not reached yet waits, whatever an earlier round left on it.
          for (const id of event.queued) this.setPromptStatus(mapPath, id, "waiting");
          for (const id of trialSkipped) this.setPromptStatus(mapPath, id, "idle", failureReasons.get(id));
          if (current()) this.render();
          break;
        }
        case "running":
          cards.add(event.id);
          state.current = this.notes.get(event.id)?.title ?? event.id;
          this.setPromptStatus(mapPath, event.id, "running");
          break;
        case "failure":
          failureReasons.set(event.id, event.reason);
          break;
        case "trial":
          for (const id of event.skipped) {
            failureReasons.set(id, t("ui.living_node_trial_skipped"));
            trialSkipped.add(id);
            this.setPromptStatus(mapPath, id, "idle", failureReasons.get(id));
          }
          for (const id of event.blocked) failureReasons.set(id, t("ui.living_node_upstream_trial"));
          if (event.skipped.length && viewCurrent() && !trialNoticed) {
            trialNoticed = true;
            new Notice(t("ui.living_node_trial_boundary"));
          }
          break;
        case "settled": {
          const result = event.result as LivingSettlement;
          results.set(event.id, result === "not-run" && followed.signal.aborted ? "cancelled" : result);
          if (!excluded.has(event.id)) state.finished = Math.min(state.total, state.finished + 1);
          const usable = result === "changed" || result === "no-change" || result === "reused";
          this.setPromptStatus(
            mapPath,
            event.id,
            usable ? "done" : result === "failed" || result === "blocked" ? "blocked" : "idle",
            failureReasons.get(event.id),
            { settlement: result, aborted: followed.signal.aborted }
          );
          break;
        }
        case "done":
          // The skip line belongs to the batch only; the trial card is not stamped, so nothing else clears it.
          for (const id of trialSkipped) this.promptRuns.get(mapPath)?.delete(id);
          state.outcome = outcomeOf(followed.signal.aborted || event.error === true);
          if (session()) {
            // Stopped before any card ran (while planning or confirming): still say the run stopped.
            const summary =
              livingRunSummary(state.outcome) ||
              (followed.signal.aborted ? t("ui.ai_run_summary_stopped_0", t("ui.ai_run_summary_none")) : "");
            if (summary) new Notice(summary);
          }
          finish(state.outcome);
          break;
      }
    };
    let unsubscribe = run.subscribe(onEvent);
    // Leaving only unsubscribes (the last view to leave cancels the run); this view's own batch then ends.
    state.leave = () => {
      unsubscribe();
      for (const id of trialSkipped) this.promptRuns.get(mapPath)?.delete(id);
      state.outcome ??= outcomeOf(true);
      finish(state.outcome);
    };
    if (existing) {
      stop?.removeEventListener("abort", stopRound);
      // A caller that only follows the round stops following; the round itself goes on for the other views.
      if (stop?.aborted) state.leave();
      else stop?.addEventListener("abort", state.leave, { once: true });
    } else {
      let error = false;
      let holder: LivingRun | undefined;
      try {
        await runLivingRound(
          this.roundPorts({ map, mapPath, mapId, busyKey, coordinator, run, session, current }),
          requested
        );
      } catch (cause) {
        // Planning found a card another round holds: this Run Card follows that round instead (unless stopped meanwhile).
        // Run All does not shrink to that round: it ends as busy, so the cards it did not run are not reported as finished.
        holder = requested && cause instanceof LivingBusyError && !run.signal.aborted ? cause.holder : undefined;
        if (!holder) {
          error = true;
          if (current())
            new Notice(
              cause instanceof LivingBusyError
                ? t("ui.prompt_run_busy")
                : this.plugin.recordFailure(t("ui.ai_card"), cause)
            );
        }
      } finally {
        stop?.removeEventListener("abort", stopRound);
        if (holder) {
          // The own round never started: it ends without a word, and this batch follows the holder.
          unsubscribe();
          run.emit({ kind: "done" });
        } else {
          run.emit({ kind: "done", error });
          state.leave();
        }
      }
      if (holder && follows(holder)) {
        // This view already follows that round: nothing new, as when the card was already held at the click.
        this.livingBatches.delete(state);
        if (this.promptBatch === state) this.promptBatch = previous;
        new Notice(t("ui.prompt_run_already"));
        return undefined;
      }
      if (holder) {
        if (session()) new Notice(t("ui.living_node_run_joined"));
        followed = holder;
        state.controller = holder.controller;
        this.livingBatches.set(state, { run: holder, cards });
        unsubscribe = holder.subscribe(onEvent);
        if (stop?.aborted) state.leave();
        else stop?.addEventListener("abort", state.leave, { once: true });
      }
    }
    const outcome = await ended;
    stop?.removeEventListener("abort", state.leave);
    this.livingBatches.delete(state);
    if (session()) {
      await this.hydrate();
      this.render();
    }
    return outcome;
  }
  /** What one card round asks of this view: the plugin services, this map and the notices. */
  private roundPorts({
    map,
    mapPath,
    mapId,
    busyKey,
    coordinator,
    run,
    session,
    current
  }: LivingRoundJob & { busyKey: string; current: () => boolean }): LivingRoundPort {
    let warnedOptionalSources = false;
    const { webResearch, addDiagramsAfterResearch } = this.plugin.settings;
    const switches = { web: webResearch !== false, charts: addDiagramsAfterResearch !== false };
    return {
      webAllowed: switches.web,
      app: this.app,
      repo: this.plugin.repo,
      calls: this.plugin.aiCalls,
      coordinator,
      run,
      mapPath,
      viewSession: randomUUID(),
      signal: run.signal,
      current: () => !run.signal.aborted && !this.plugin.repo.isDisposed(),
      busy: path =>
        this.plugin.expansionCoordinator.isRunning(busyKey) ||
        this.plugin.topicRuns.isBusy(path) ||
        this.plugin.quickExpandPending.has(path) ||
        this.plugin.topicRuns.hasTask(path),
      language: (live, note) => cardOutputLanguage(live, this.plugin.settings.language, note.title),
      mapSources: signal => this.cardContext.readLivingMapSourceReport(signal, mapPath, mapId),
      onOptionalSourcesUnavailable: () => {
        if (!current() || warnedOptionalSources) return;
        warnedOptionalSources = true;
        new Notice(t("ui.living_node_optional_source_unavailable"));
      },
      onOmittedEditsSkipped: () => {
        if (current()) new Notice(t("ui.living_node_omitted_edits_skipped"));
      },
      log: (level, message) => this.plugin.logs.appendLog(level, message),
      onSuppressedDropped: (_id, count) => {
        if (current()) new Notice(t("ui.living_node_suppressed_dropped_0", count));
      },
      onAiLatestDropped: (_id, reason) => {
        if (current())
          new Notice(
            t(
              reason === "ai-latest-deleted"
                ? "ui.living_node_ai_latest_deleted"
                : "ui.living_node_ai_latest_user_edited"
            )
          );
      },
      confirm: (model, work) => this.plugin.confirmAiUsage(model, work),
      onStart: (total, excluded, queued) => run.emit({ kind: "start", total, excluded, queued }),
      onTrialBoundary: boundary => run.emit({ kind: "trial", ...boundary }),
      onRunning: id => run.emit({ kind: "running", id }),
      onSettled: (id, result) => run.emit({ kind: "settled", id, result }),
      onFailure: (id, cause) =>
        run.emit({ kind: "failure", id, reason: this.plugin.recordFailure(t("ui.ai_card"), cause) }),
      onCommit: (path, before, after) => {
        if (this.path === mapPath) this.recordLivingCommit(path, before, after);
      },
      onCharts: job => this.chartJob(job, { map, mapPath, mapId, coordinator, run, session }, switches)
    };
  }
  /** Adds the diagrams of a card the round just wrote, in the background. */
  private chartJob(
    job: Parameters<NonNullable<LivingRoundPort["onCharts"]>>[0],
    { map, mapPath, mapId, coordinator, run, session }: LivingRoundJob,
    switches: ResearchSwitches
  ): void {
    const context: TaskContext = {
      title: job.title,
      summary: "",
      rules: "",
      detail: "",
      task: "",
      ancestors: "",
      mode: "task",
      addCharts: true,
      switches,
      outputLanguage: cardOutputLanguage(map, this.plugin.settings.language, job.title),
      usageMapPath: mapPath
    };
    void addLivingCharts(
      {
        coordinator,
        mapId,
        viewSession: randomUUID(),
        repo: this.plugin.repo,
        signal: run.signal,
        current: () => session() && !this.plugin.repo.isDisposed(),
        busy: path =>
          this.plugin.topicRuns.isBusy(path) ||
          this.plugin.quickExpandPending.has(path) ||
          this.plugin.topicRuns.hasTask(path),
        eligible: () => this.plugin.aiTasks.chartEligible(context),
        chart: (detail, signal, onExchange) =>
          this.plugin.aiTasks.chartDetail({ input: context, detail, model: job.model, signal, onExchange }),
        failExchange: (id, reason) => this.plugin.aiTasks.failExchange(id, reason),
        onCommit: (path, before, after) => {
          if (this.path === mapPath) this.recordLivingCommit(path, before, after, t("ui.add_charts_history"));
        }
      },
      job
    );
  }
  recordLivingCommit(path: string, before: string, after: string, label = t("ui.living_node_run_card")): void {
    if (before === after || this.closed) return;
    // Each restore moves the replay fence, so the guard compares the note with the fence keys removed: any other edit refuses.
    const restore = async (expected: string, replacement: string, scope?: Repository): Promise<void> => {
      const repo = scope ?? this.plugin.repo;
      let written = false;
      const result = await repo.updateNoteRawGuarded(
        path,
        current => {
          if (livingWithoutFence(current) !== livingWithoutFence(expected)) return current;
          written = true;
          return livingRestoreSnapshot(current, replacement);
        },
        { authorize: () => !repo.isDisposed() && !livingCoordinator(this.plugin).busy(path) }
      );
      if (result !== "written" || !written)
        throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    };
    this.history.push({
      label,
      undo: scope => restore(after, before, scope),
      redo: scope => restore(before, after, scope)
    });
    this.updateHistoryButtons();
  }

  /** Stops the round working on card `id`, or the one the Run All button shows; any other round goes on. */
  stopPromptBatch(id?: string): void {
    const owner = id
      ? [...this.livingBatches].find(([state, { cards }]) => !state.outcome && cards.has(id))?.[0]
      : undefined;
    (owner ?? this.shownPromptBatch() ?? this.promptBatch)?.controller.abort();
  }
  aiStatusMemo = new Map<string, AiCardStatus>();
  livingValidity = new Map<string, LivingValidity>();
  /** What each runnable AI card depends on, from the same validity pass; absent while unknown. */
  livingGraph: LivingDependencyGraph | undefined;
  /** Latest outcome and validity are independent. Old knowledge stays readable after a failure. */
  aiStatusOf(id: string): AiCardStatus | undefined {
    const note = this.notes.get(id);
    const node = this.mapNodeById(id);
    if (!node || !note || !isAiCard(note)) return undefined;
    const known = this.aiStatusMemo.get(id);
    if (known) return known;
    const running = this.runAvailability.promptRunning();
    const entry = this.promptEntryOf(id);
    // After the round only a stop is taken from it: a cancelled attempt is not stamped on the card, the rest is.
    const settled =
      running || entry?.settlement === "cancelled" || (entry?.settlement === "not-run" && entry.aborted)
        ? entry
        : undefined;
    const validity = this.livingValidity.get(id) ?? "none";
    const state = livingCardState({
      runtime: this.cardRuns.holds(node, "aiCard")
        ? "running"
        : running && entry?.status === "waiting"
          ? "waiting"
          : "idle",
      settlement: settled?.settlement,
      aborted: settled?.aborted,
      latestOutcome: note.livingNode?.outcome ?? "never",
      validity
    });
    // A locked card the round passed over says so (a stopped round says "stopped" instead).
    const skipped = note.aiLocked === true && entry?.settlement === "not-run" && entry.aborted !== true;
    const status: AiCardStatus = skipped
      ? "skipped"
      : state !== "suggested"
        ? state
        : livingShownValidity(validity, note.livingNode?.damaged) === "stale"
          ? "stale"
          : "pending";
    this.aiStatusMemo.set(id, status);
    return status;
  }
}
