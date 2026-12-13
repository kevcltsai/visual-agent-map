/**
 * The plugin-level registry of topic AI runs: which topics have a run in flight and the controller that stops each.
 * It imports neither obsidian nor the view; everything it needs from the plugin comes through lazy ports, because the
 * plugin replaces some of those objects after construction.
 */
import { StartResearch, type ResearchStart } from "./start-research";
import { chartGuard, composeWrite, readOriginal, snapshotRaw, type WritebackHooks } from "./research-write";
import type {
  RunProgress,
  RunProgressHandle,
  RunRepository,
  StagePorts,
  TopicRunHandle,
  TopicRunKind,
  TopicRunPorts
} from "./topic-run-ports";
export type {
  RunExchanges,
  RunProgress,
  RunRepository,
  StagePorts,
  StagedResearch,
  TopicRunHandle,
  TopicRunKind,
  TopicRunPorts
} from "./topic-run-ports";
export type { QueuedCharts, WritebackHooks } from "./research-write";
export type { ResearchStart } from "./start-research";
import { TopicSyntheses, type SelectionSynthesisTask, type TopicSynthesisTask } from "./topic-synthesis";
import { noteIdentity, ResearchGuard } from "./research-guard";
import { ResearchProof } from "./research-proof";
import { ResearchImage } from "./research-image";
import { ResearchCharts } from "./research-charts";
import type { LookupFact } from "../../core/steps/research-lookup/step";
import { type TreeFound } from "../../core/steps/tree-proof/step";
import { aiLockedError, isAiLockedError } from "../../core/ai-lock";
import { aiWriteGate } from "../../core/ai-write-gate";
import { isAiCard } from "./prompt-run";
import { noteLanguageOf, t, type ContentLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, Suggestion, TaskContext } from "../../ai/types";
import type { DetailTemplate } from "../../ai/detail-templates";
import { documentsSnapshot, type ReferenceGroup } from "../../ai/reference-materials";
import { steerObserver, type ResearchObserver, type ResearchSteer } from "../../ai/research-observer";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { intakeAiMarkdown } from "../../ai/markdown-intake";
import { imageKeysIn } from "../../core/image-keys";
import { checkCounts } from "../../ai/detail-templates";
import { carryForwardSources } from "../../core/steps/task/carry-sources";
import { retryForOthers, retryOverloaded } from "../../core/overload-retry";
import { failureReason, type Note, type NotePatch } from "../../repository";
import type { UpdateMode } from "../../ai/note-style-recipe";
import { type WritebackMode, type WritebackRecord } from "../../ai/note-writeback";
import type { MapDocument, MapNode } from "../../map-model";
import type { ModelChoice } from "../../ai/model-resolution";
import type { AgentTaskHandle, RunOnceModel, SynthesisObserver, TaskOptions } from "./modals";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import { formatIssuesPatch, originBaseline } from "./note-write-helpers";

/** The i18n key of the Stop button on a card: expanding (proposing subtopics) is not research. */
export function stopLabelKey(
  kind: TopicRunKind | undefined,
  quickExpandPending: boolean,
  startingExpand = false
): "ui.stop_expand" | "ui.stop_research" {
  return startingExpand || quickExpandPending || kind === "proposeChildren" ? "ui.stop_expand" : "ui.stop_research";
}

/** What a child-topic proposal run needs from the entry that starts it (the view). */
export interface ProposeStart {
  map?: MapDocument;
  runOnce?: RunOnceModel;
  /** The dialog's Stop signal: aborting it stops the run. */
  signal?: AbortSignal;
  outputLanguage?: ContentLanguage;
  /** Builds the request from the note and the output language (the view knows the map, ancestors and tone). */
  buildContext: (note: Note, outputLanguage: ContentLanguage) => Promise<TaskContext>;
  /** Called once the AI accepted the request (not after Stop). */
  accepted?: () => void;
  /** Runs right after the topic was registered (the view marks it pending and redraws). */
  onStarted?: () => void;
  /** Runs once the topic was freed, before the run settles. */
  onReleased?: () => void;
  /** Called with the pending suggestions once they are stored; the entry shows them. */
  offer: (items: Suggestion[]) => void;
  failed?: (message: string, retryable?: boolean) => void;
  /** Shows a message when `failed` is not given. */
  notify?: (message: string) => void;
  /** Tells a failure the entry knows: "partial" (some children were created) or "stopped" (the batch was stopped). */
  classifyError?: (error: unknown) => "partial" | "stopped" | undefined;
  /** Runs when the suggestions are stored, before they are offered (the view saves the research choices). */
  onStored?: () => void;
}

/** What an integration-directions run needs from the entry that starts it (the view). */
export interface IntegrateDirectionStart {
  /** Read on every use: the view replaces its map object when it reloads. */
  map: () => MapDocument | undefined;
  runOnce?: RunOnceModel;
  /** The dialog's Stop signal: it is the only way to stop this run. */
  signal?: AbortSignal;
  /** Returns a message when the run must not start (no sources); checked after the running guard. */
  precheck?: () => string | undefined;
  /** Runs right after the topic was registered (the view redraws). */
  onStarted?: () => void;
  /** Builds the request, or returns a message when the sources hold nothing to synthesize. */
  buildContext: (note: Note) => Promise<TaskContext | string>;
  /** Called once the AI accepted the request. */
  accepted?: () => void;
  found: (items: Suggestion[]) => void;
  failed: (message: string) => void;
  /** Runs after the topic was freed, before the run settles (the view reloads and redraws). */
  onSettled?: () => Promise<void>;
}

/** The view-side checks an integrate-children run makes again before it writes. */
export interface IntegratePrepared {
  detailTemplate: DetailTemplate;
  /** How the result is written back; absent means merge. */
  updateMode?: UpdateMode;
  /** True when the map, its open view or the topic's children are no longer what the run started with. */
  viewChanged: () => boolean;
  /** True when the child sources read now differ from the ones the run started with. */
  sourcesChanged: () => Promise<boolean>;
}

/** Writes the result (or lets a review step hold it): `save` re-checks everything and throws without writing when the topic changed. */
export type IntegrateWrite = (
  result: AiResult,
  save: (summary: string, detail: string) => Promise<void>,
  summary: string,
  detail: string,
  note: Note
) => void | Promise<void>;

/** What an integrate-children run needs from the entry that starts it (the view). */
export interface IntegrateChildrenStart extends WritebackHooks {
  map: () => MapDocument | undefined;
  runOnce?: RunOnceModel;
  signal?: AbortSignal;
  outputLanguage?: ContentLanguage;
  /** A card of a planned run: see `retryForOthers`. */
  sendAgain?: boolean;
  /** Checks sources and reads the note style before anything is registered; a string is the message to show instead. `signal` ends when the run is stopped. */
  prepare: (note: Note, signal: AbortSignal) => Promise<IntegratePrepared | string>;
  /** Runs after the status was set to running (the view reloads and redraws). */
  onStarted?: () => Promise<void>;
  buildContext: (note: Note) => Promise<TaskContext>;
  /** Runs around the call (its overload retry included), before anything is settled or written; an AbortError it throws leaves the topic as it was. */
  around?: (ask: () => Promise<AiResult>, signal: AbortSignal) => Promise<AiResult>;
  /** True only when the whole of the parent's Working Findings was in the prompt. */
  findingsSent: () => boolean;
  accepted?: () => void;
  drafted: IntegrateWrite;
  /** The note before and after the write: the view records undo, reloads and redraws. */
  onWritten: (change: { before: Note; after: Note }) => Promise<void>;
  queueCharts?: ResearchStart["queueCharts"];
  failed?: (message: string) => void;
  notify?: (message: string) => void;
  /** Runs after the topic was freed, before the run settles (the view reloads and redraws). */
  onSettled?: () => Promise<void>;
  /** Takes user additions while the main call runs. Absent: the run is exactly as before. */
  steer?: ResearchSteer;
}

/**
 * What a selection-synthesis run needs from the entry that starts it (the view). The run belongs to a map, not to one
 * topic: it is registered under the map's path like any other run, so Stop, stopAll and dispose reach it through
 * `stop`. The state it shows lives in {@link TopicRuns.startSelectionSynthesis} (per owning view).
 */
export interface SynthesizeSelectionStart {
  /** "directions" asks for suggested directions; "draft" writes the new topic. */
  step: "directions" | "draft";
  /** The stop signal of the view's waiting task. */
  signal: AbortSignal;
  /** Aborts the view's waiting task (its controller); called when the registered run is stopped. */
  stop: () => void;
  /** Called when the map already has a run, instead of starting; none of the other callbacks run. */
  refused: () => void;
  /** The model for the selected topics. */
  model: () => Promise<{ model: string; reasoning?: ReasoningLevel }>;
  /** The selected topics' notes as one reference group; read again before anything is saved to compare. */
  readSources: () => Promise<ReferenceGroup>;
  /** Registers the waiting task for the sources just read and redraws. */
  begin: (sources: ReferenceGroup) => void;
  startProgress: (model: string) => { observer?: ResearchObserver; end: () => void };
  buildContext: (sources: ReferenceGroup) => Promise<TaskContext>;
  /** Called once the AI accepted the request. */
  accepted: () => void;
  /** False when the waiting task was discarded or replaced meanwhile. */
  current: () => boolean;
  /** True when the open map is no longer the one the run started with. */
  mapChanged: () => boolean;
  /** The sources as the waiting task recorded them (compared with a fresh read). */
  recordedSources: () => string;
  /** Directions step: the found directions (at most 2) are stored and offered; null suggestions go to `noDirections`. */
  found: (items: Suggestion[]) => void;
  noDirections: () => void;
  /** Draft step: true when the view was closed. */
  closed: () => boolean;
  /** Draft step: marks the task as applying and returns the undo mark taken before the write. */
  applying: () => unknown;
  /** Draft step: creates the topic; throws without writing when the sources or the map changed. */
  write: (result: AiResult) => Promise<void>;
  written: (undoMark: unknown) => void;
  /** Draft step: an error after the task existed; may rethrow (the view decides which errors reach `fail`). */
  draftFailed: (error: unknown) => void;
  /** Draft step: the run ended without throwing. */
  finished: () => void;
  fail: (error: unknown) => void;
  /** Runs last, whatever happened. */
  settled: () => void;
}

/** What a single-topic integration needs from the entry that starts it (the view); the state transitions live in TopicRuns. */
export interface TopicSynthesisStart {
  mapPath: string;
  mapId: string;
  options: TaskOptions;
  /** null: ask for directions first; otherwise write the draft. */
  direction: string | null;
  failed: (message: string) => void;
  accepted: () => void;
  observer?: SynthesisObserver & { onWritten?: () => void };
  /** The view redraws. */
  changed: () => void;
  directions: (
    runOptions: TaskOptions,
    found: (items: Suggestion[]) => void,
    fail: (message: string) => void,
    accepted: () => void
  ) => Promise<void>;
  draft: (
    runOptions: TaskOptions,
    direction: string,
    drafted: (
      result: AiResult,
      save: (summary: string, detail: string) => Promise<void>,
      summary: string,
      detail: string
    ) => Promise<void>,
    fail: (message: string) => void,
    accepted: () => void
  ) => Promise<void>;
  /** The undo mark taken just before the write. */
  undoMark: () => unknown;
  /** Runs after the write (the view shows its undo notice). */
  written: (undoMark: unknown) => void;
}

/** What a multi-select synthesis needs from the entry that starts it (the view); the state transitions live in TopicRuns. */
export interface SelectionSynthesisStart {
  sources: MapNode[];
  options: TaskOptions;
  /** null: ask for directions first; otherwise write the draft. */
  direction: string | null;
  failed: (message: string) => void;
  accepted: () => void;
  observer?: SynthesisObserver;
  /** The thin entry's own sink: it rethrows the original error to its caller. */
  errorSink?: (error: unknown) => void;
  /** The open map when the run started. */
  mapPath: string;
  mapId: string;
  /** The view redraws. */
  changed: () => void;
  model: () => Promise<ModelChoice>;
  readSources: (mode: "strong" | "summary", language: TaskOptions["outputLanguage"]) => Promise<ReferenceGroup>;
  startProgress: (model: string) => { observer?: ResearchObserver; end: () => void };
  /** `progress` is the draft step's progress sink (it ignores a replaced task); the directions step uses `runOptions.onProgress`. */
  buildContext: (
    group: ReferenceGroup,
    task: SelectionSynthesisTask,
    runOptions: TaskOptions,
    progress: (message: string) => void
  ) => Promise<TaskContext>;
  /** Creates the topic (the view's write port); throws without writing when the sources or the map changed. */
  write: (result: AiResult, task: SelectionSynthesisTask, model: string) => Promise<void>;
  /** Runs after the write (the view shows its undo notice). */
  written: (undoMark: unknown, task: SelectionSynthesisTask) => void;
  /** The directions are ready but their dialog is closed: the view tells the user and can reopen it. */
  offerDirections: (waiting: SelectionSynthesisTask) => void;
  mapChanged: (mapPath: string, mapId: string) => boolean;
  closed: () => boolean;
  /** The undo mark taken just before the write. */
  undoMark: () => unknown;
}

export class TopicRuns {
  /** Topics with a run in flight: the Set the plugin holds as `running`, read through the port. */
  get running(): Set<string> {
    return this.ports.running();
  }
  private readonly controllers = new Map<string, AbortController>();
  private readonly kinds = new Map<string, TopicRunKind>();
  private disposed = false;
  /** The guarded writes of the proofread and the picture search, and their progress ids. */
  private readonly guard = new ResearchGuard({
    repository: () => this.ports.repository(),
    mutate: () => this.ports.mutate(),
    clearOtherHistory: origin => this.ports.clearOtherHistory(origin)
  });
  /** The proofread of researched notes and of a tree. */
  readonly proof = new ResearchProof({
    proof: () => this.ports.proof?.(),
    repository: () => this.ports.repository(),
    progress: () => this.ports.progress(),
    isBusy: path => this.isBusy(path),
    hasTask: path => this.hasTask(path),
    guard: () => this.guard
  });
  /** The one picture search of a researched card. */
  private readonly image = new ResearchImage({
    repository: () => this.ports.repository(),
    guard: () => this.guard
  });
  /** The research run of a topic: its start, model call, write and what follows. */
  private readonly research = new StartResearch({
    ports: () => this.ports,
    begin: (path, kind) => this.begin(path, kind),
    controller: path => this.controllers.get(path),
    disposed: () => this.disposed,
    startProgress: (path, model, label, replace) => this.startProgress(path, model, label, replace),
    settleRunning: (repo, path, patch) => this.settleRunning(repo, path, patch),
    stampRunning: path => this.ports.repository()!.updateNote(path, { status: "running" }),
    proof: () => this.proof,
    image: () => this.image,
    charts: () => this.charts,
    guard: () => this.guard
  });
  /** The background chart steps of written notes. */
  readonly charts = new ResearchCharts({
    aiTasks: () => this.ports.aiTasks(),
    progress: () => this.ports.progress(),
    mutate: () => this.ports.mutate(),
    repository: () => this.ports.repository(),
    wakeIdleWaiters: () => this.wakeIdleWaiters()
  });
  /** What each open view has in flight for synthesis. */
  readonly synthesis = new TopicSyntheses();

  constructor(readonly ports: TopicRunPorts) {}

  /**
   * Registers a run for the topic. Returns null when the topic already has one or the module is disposed. Every run
   * calls this synchronously, before its first await, so a second click on the same topic is refused.
   */
  begin(path: string, kind: TopicRunKind): TopicRunHandle | null {
    if (this.disposed || this.controllers.has(path)) return null;
    const controller = new AbortController();
    this.controllers.set(path, controller);
    this.kinds.set(path, kind);
    this.running.add(path);
    return {
      path,
      kind,
      signal: controller.signal,
      release: () => {
        if (this.controllers.get(path) !== controller) return;
        this.controllers.delete(path);
        this.kinds.delete(path);
        this.running.delete(path);
        this.wentAhead.delete(path);
        for (const ahead of this.wentAhead.values()) ahead.delete(path);
        this.wakeIdleWaiters();
      }
    };
  }

  /** Callers waiting in {@link whenIdle}; woken whenever a run or chart step ends. */
  private readonly idleWaiters = new Set<() => void>();
  private wakeIdleWaiters(): void {
    for (const wake of [...this.idleWaiters]) wake();
  }

  /**
   * Resolves once none of the topics has a run or a background chart step in flight (or `signal` aborts). A run that
   * reads other topics as its sources calls this first: a child's research writing back during the read-to-save
   * window would otherwise look like an edit and fail the sources check, though the user touched nothing.
   * `waiter` is the topic of the run that waits: a topic that itself waits for it (they cite each other) is not waited
   * for, or neither would ever start. That one then waits for the waiter, also when a card between them is stopped.
   */
  async whenIdle(paths: readonly string[], signal?: AbortSignal, waiter?: string): Promise<void> {
    const runs = (): string[] =>
      [...paths, ...((waiter && this.wentAhead.get(waiter)) || [])].filter(
        path => this.running.has(path) && !(waiter && this.waitsFor(path, waiter))
      );
    const charts = (): boolean => paths.some(path => this.charts.chartJobs.has(path));
    try {
      for (let left = runs(); (left.length || charts()) && !signal?.aborted && !this.disposed; left = runs()) {
        // Runs only: a chart step waits for nothing, so it cannot be part of a circle.
        if (waiter) this.waitingFor.set(waiter, left);
        await new Promise<void>(resolve => {
          const wake = (): void => {
            this.idleWaiters.delete(wake);
            signal?.removeEventListener("abort", wake);
            resolve();
          };
          this.idleWaiters.add(wake);
          signal?.addEventListener("abort", wake, { once: true });
        });
      }
      // What still runs here was left out: it stays behind this run until the run ends.
      if (waiter)
        for (const path of paths)
          if (this.running.has(path))
            this.wentAhead.set(path, (this.wentAhead.get(path) ?? new Set<string>()).add(waiter));
    } finally {
      if (waiter) this.waitingFor.delete(waiter);
    }
  }

  /**
   * The topic waits for `ended`, the end of the other topics: none of them waits for it meanwhile. After that it still
   * waits for the runs that went ahead of it.
   */
  async waitForEnds(
    path: string,
    others: readonly string[],
    ended: Promise<unknown>,
    signal: AbortSignal
  ): Promise<void> {
    this.waitingFor.set(path, others);
    this.wakeIdleWaiters();
    try {
      await ended;
      await this.whenIdle([], signal, path);
    } finally {
      if (this.waitingFor.get(path) === others) this.waitingFor.delete(path);
    }
  }

  /** The topics each waiting run still waits for. */
  private readonly waitingFor = new Map<string, readonly string[]>();
  /** The runs that went on before a topic they cite, because it waited for them. */
  private readonly wentAhead = new Map<string, Set<string>>();
  private waitsFor(path: string, target: string, seen = new Set<string>()): boolean {
    if (seen.has(path)) return false;
    seen.add(path);
    return (this.waitingFor.get(path) ?? []).some(next => next === target || this.waitsFor(next, target, seen));
  }

  /**
   * Runs a research on one topic: reads the note, resolves model and style, registers (the topic is `running`), asks
   * the model, then checks the note against what the run started from and writes the answer in one mutate. Resolves
   * with null when the run did not start, otherwise with a handle whose `finished` settles when the run is over.
   * The caller says what the run should look like; this decides when each step happens.
   */
  start(path: string, kind: "research", options: ResearchStart): Promise<AgentTaskHandle | null>;
  /**
   * Proposes child topics: registers the run, asks the model, stores the suggestions that await a decision and offers
   * them. Resolves when the run is over. Creating the topics from a suggestion stays with the entry.
   */
  start(path: string, kind: "proposeChildren", options: ProposeStart): Promise<void>;
  /** Asks for synthesis directions over the child topics and the chosen sources. Resolves when the run is over. */
  start(path: string, kind: "integrateDirection", options: IntegrateDirectionStart): Promise<void>;
  /** Rewrites a topic from its children and the chosen sources, unless it changed meanwhile. Resolves when the run is over. */
  start(path: string, kind: "integrateChildren", options: IntegrateChildrenStart): Promise<void>;
  /** Synthesizes the selected topics into a new topic: directions first, then the draft. `path` is the map's. Resolves when the run is over. */
  start(path: string, kind: "synthesizeSelection", options: SynthesizeSelectionStart): Promise<void>;
  async start(
    path: string,
    kind: TopicRunKind,
    options: ResearchStart | ProposeStart | IntegrateDirectionStart | IntegrateChildrenStart | SynthesizeSelectionStart
  ): Promise<AgentTaskHandle | null | void> {
    if (kind === "synthesizeSelection") return this.runSelection(path, options as SynthesizeSelectionStart);
    if (kind === "proposeChildren") return this.runProposal(path, options as ProposeStart);
    if (kind === "integrateDirection") return this.runDirections(path, options as IntegrateDirectionStart);
    if (kind === "integrateChildren") return this.runIntegration(path, options as IntegrateChildrenStart);
    return this.research.start(path, kind, options as ResearchStart);
  }

  private async runProposal(path: string, options: ProposeStart): Promise<void> {
    const fail = (message: string, retryable?: boolean): void => {
      if (options.failed) options.failed(message, retryable);
      else options.notify?.(message);
    };
    if (this.running.has(path)) {
      options.failed?.(t("ui.ai_running_ai"));
      return;
    }
    const handle = this.begin(path, "proposeChildren");
    if (!handle) return;
    const controller = this.controllers.get(path)!;
    const modalSignal = options.signal;
    const abortBeforeAcceptance = (): void => controller.abort();
    if (modalSignal?.aborted) controller.abort();
    else modalSignal?.addEventListener("abort", abortBeforeAcceptance, { once: true });
    let accepted = false;
    const acceptDispatch = (): void => {
      if (accepted || controller.signal.aborted) return;
      accepted = true;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      options.accepted?.();
    };
    const activeTasks = this.ports.activeTasks();
    activeTasks.set(path, controller);
    options.onStarted?.();
    const aborted = (): DOMException => new DOMException("Aborted", "AbortError");
    try {
      const repo = this.ports.repository()!;
      const note = await repo.readNote(path, options.map);
      // AI lock: no subtopics are proposed for a locked topic (no AI call).
      if (note.aiLocked) {
        fail(t("ui.ai_locked_notice"), false);
        return;
      }
      // Proposing subtopics draws the tree: a run-once choice, then the topic's own model, then the tree model.
      const tree = this.ports.treeModel();
      const used =
        options.runOnce?.model.trim() || note.modelOverride
          ? await this.ports.resolveModel(path, options.map, options.runOnce ?? null, tree)
          : tree;
      if (controller.signal.aborted) throw aborted();
      const outputLanguage = options.outputLanguage ?? this.ports.settings().language;
      const result = await this.ports.askModel(
        await options.buildContext(note, outputLanguage),
        used.model,
        used.reasoning,
        controller.signal,
        undefined,
        acceptDispatch
      );
      if (!accepted) acceptDispatch();
      if (controller.signal.aborted) throw aborted();
      const suggestions = result.suggestions.filter(item => !item.parentTitle).slice(0, 7);
      if (suggestions.length === 0) {
        fail(result.detail.trim() || t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to"));
        return;
      }
      const latest = await repo.readNote(path, options.map);
      if (controller.signal.aborted) throw aborted();
      // The late-result fence: suggestions for a topic locked meanwhile are not kept.
      if (latest.aiLocked) {
        fail(t("ui.ai_locked_notice"), false);
        return;
      }
      if (latest.thinkingOrigin !== note.thinkingOrigin)
        throw new Error(t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"));
      const pendingItems = suggestions.map(item => ({
        ...item,
        thinkingOriginBaseline: originBaseline(note.thinkingOrigin)
      }));
      const flush = async (): Promise<void> => {
        await (this.pendingSuggestions as { flush?: () => Promise<void> }).flush?.();
      };
      this.pendingSuggestions.set(path, pendingItems);
      await flush();
      if (controller.signal.aborted) {
        this.pendingSuggestions.delete(path);
        await flush();
        throw aborted();
      }
      options.onStored?.();
      options.offer(pendingItems);
    } catch (error) {
      const kind = options.classifyError?.(error);
      const cancelled = kind !== "partial" && (controller.signal.aborted || kind === "stopped");
      if (!cancelled) {
        console.error("Visual Agent Map AI split", error);
        fail(this.ports.recordFailure(t("log.ai_split_failed"), error), kind !== "partial");
      }
    } finally {
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      if (activeTasks.get(path) === controller) activeTasks.delete(path);
      handle.release();
      options.onReleased?.();
    }
  }

  /** One signal that aborts when the registered run is stopped (Stop, stopAll, dispose) or the entry's own signal aborts. */
  private linked(handle: TopicRunHandle, external?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    if (handle.signal.aborted || external?.aborted) controller.abort();
    handle.signal.addEventListener("abort", abort, { once: true });
    external?.addEventListener("abort", abort, { once: true });
    return {
      signal: controller.signal,
      dispose: () => {
        handle.signal.removeEventListener("abort", abort);
        external?.removeEventListener("abort", abort);
      }
    };
  }

  /** One progress entry, owned by this request until it ends or another job replaces it. */
  private startProgress(path: string, model: string, style?: string, replace = false): RunProgressHandle {
    const progress = this.ports.progress() as (RunProgress & { get?(path: string): unknown }) | undefined;
    if (!progress || (!replace && progress.get?.(path))) return { end: () => {} };
    let attempt = "starting";
    let ended = false;
    progress.begin(path, attempt, Date.now(), model, style);
    const entry = progress.get?.(path);
    const owns = (): boolean => !ended && (!progress.get || (entry !== undefined && progress.get(path) === entry));
    const observer: ResearchObserver = {
      onAttempt: id => {
        if (!owns()) return;
        attempt = id;
        progress.newAttempt(path, id, Date.now());
      },
      onStage: (id, stage, query) => {
        if (owns()) progress.stage(path, id, stage, Date.now(), query);
      },
      onPreview: (id, fields) => {
        if (owns()) progress.preview(path, id, fields ?? {});
      },
      onSource: (id, source) => {
        if (owns()) progress.source?.(path, id, source);
      }
    };
    if (replace)
      observer.onSlow = (id, slow, resend) => {
        if (owns()) progress.markSlow(path, id, slow, resend);
      };
    return {
      observer,
      end: () => {
        if (!owns()) return;
        ended = true;
        progress.end(path, attempt);
      }
    };
  }

  private async modelOf(
    path: string,
    note: Note,
    map: MapDocument | undefined,
    runOnce?: RunOnceModel
  ): Promise<{ model: string; reasoning?: ReasoningLevel }> {
    return runOnce?.model.trim()
      ? await this.ports.resolveModel(path, map, runOnce)
      : { model: note.model, reasoning: note.reasoning };
  }

  private async runDirections(path: string, options: IntegrateDirectionStart): Promise<void> {
    if (this.running.has(path)) {
      options.failed(t("ui.ai_running_ai"));
      return;
    }
    const handle = this.begin(path, "integrateDirection");
    if (!handle) return;
    const link = this.linked(handle, options.signal);
    const free = (): void => {
      link.dispose();
      handle.release();
    };
    try {
      const blocked = options.precheck?.();
      if (blocked) {
        options.failed(blocked);
        return;
      }
      const repo = this.ports.repository()!;
      const note = await repo.readNote(path, options.map());
      // AI lock: the directions lead to a rewrite of this topic, so a locked topic is refused before any AI call.
      if (note.aiLocked) {
        options.failed(t("ui.ai_locked_notice"));
        return;
      }
      const used = await this.modelOf(path, note, options.map(), options.runOnce);
      options.onStarted?.();
      const progress = this.startProgress(path, used.model);
      try {
        const context = await options.buildContext(note);
        if (typeof context === "string") {
          options.failed(context);
          return;
        }
        const result = await this.ports.askModel(
          context,
          used.model,
          used.reasoning,
          link.signal,
          undefined,
          options.accepted,
          undefined,
          progress.observer
        );
        progress.end();
        options.accepted?.();
        if (link.signal.aborted) throw new DOMException("Aborted", "AbortError");
        const angles = result.suggestions.slice(0, 2);
        if (!angles.length) {
          options.failed(t("ui.ai_did_not_suggest_a_synthesis_direction_please_retry"));
          return;
        }
        options.found(angles);
      } catch (error) {
        if (link.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          options.failed(t("ui.research_stopped_existing_content_was_preserved"));
          return;
        }
        console.error("Visual Agent Map integration directions", error);
        options.failed(this.ports.recordFailure(t("log.integration_directions_failed"), error));
      } finally {
        progress.end();
        free();
        await options.onSettled?.();
      }
    } finally {
      free();
    }
  }

  private async runIntegration(path: string, options: IntegrateChildrenStart): Promise<void> {
    if (this.running.has(path)) {
      options.failed?.(t("ui.ai_running_ai"));
      return;
    }
    const handle = this.begin(path, "integrateChildren");
    if (!handle) return;
    const link = this.linked(handle, options.signal);
    const free = (): void => {
      link.dispose();
      handle.release();
    };
    try {
      await this.integrate(path, options, link.signal, free);
    } finally {
      free();
    }
  }

  private async integrate(
    path: string,
    options: IntegrateChildrenStart,
    signal: AbortSignal,
    free: () => void
  ): Promise<void> {
    const fail = (message: string): void => {
      if (options.failed) options.failed(message);
      else options.notify?.(message);
    };
    const repo = this.ports.repository()!;
    const note = await repo.readNote(path, options.map());
    if (isAiCard(note)) {
      fail(t("ui.living_node_use_run_card"));
      return;
    }
    // AI lock: a locked topic is refused before anything is written or any AI call is made.
    if (note.aiLocked) {
      fail(t("ui.ai_locked_notice"));
      return;
    }
    const used = await this.modelOf(path, note, options.map(), options.runOnce);
    const noteSnapshot = (item: Note): string =>
      JSON.stringify([
        item.title,
        item.summary,
        item.detail,
        item.prompt,
        item.rules,
        item.model,
        item.reasoning,
        item.sourcePaths,
        item.referencePaths,
        item.thinkingOrigin,
        item.newFindings
      ]);
    const snapshot = noteSnapshot(note);
    const prepared = await options.prepare(note, signal);
    if (typeof prepared === "string") {
      fail(prepared);
      return;
    }
    const language = this.ports.settings().language;
    const outputLanguage = options.outputLanguage ?? language;
    const detailTemplate = prepared.detailTemplate;
    this.charts.abortCharts(path);
    let original: string | null = null;
    try {
      original = await readOriginal(prepared.updateMode ?? "merge", path, options);
      // A "fresh" write needs the file for its backup: when it cannot be read, stop before any AI call is spent.
      if ((prepared.updateMode ?? "merge") === "fresh" && original === null) {
        fail(t("ui.writeback_backup_failed"));
        return;
      }
      await repo.updateNote(path, { status: "running" });
      await options.onStarted?.();
    } catch (error) {
      try {
        await this.settleRunning(repo, path, { status: note.status });
      } catch {
        /* Keep the startup error; the registered run still must be released. */
      }
      throw error;
    }
    const progress = this.startProgress(path, used.model);
    const changed = (): Error => new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    try {
      const context = await options.buildContext(note);
      const ask = (): Promise<AiResult> =>
        (options.sendAgain ? retryForOthers : retryOverloaded)(signal, () =>
          this.ports.askModel(
            context,
            used.model,
            used.reasoning,
            signal,
            undefined,
            options.accepted,
            undefined,
            // No progress entry, no observer: one is not made up for the steer, it would change the stream mode.
            steerObserver(progress.observer, options.steer)
          )
        );
      const result = await (options.around ? options.around(ask, signal) : ask());
      // The answer is final (or about to be dropped): the unsaved preview goes away before anything is written.
      progress.end();
      options.accepted?.();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      await this.settleRunning(repo, path, { status: note.status });
      // The status is back; this is the file the write-time check compares with (the backup is `original`).
      const raw = await snapshotRaw(original, path, options);
      const save = async (summary: string, draft: string): Promise<void> =>
        this.ports.mutate()(async () => {
          if (signal.aborted || prepared.viewChanged()) throw changed();
          if (await prepared.sourcesChanged()) throw changed();
          const { note: latest, content: expectedContent } = repo.readNoteSnapshot
            ? await repo.readNoteSnapshot(path, options.map())
            : { note: await repo.readNote(path, options.map()), content: undefined };
          // The late-result fence (the shared AI write gate): a topic locked while the AI ran gets nothing (its status is
          // already back); a Living Node card is read-only here; another note at the path or a changed topic is stale.
          const blocked = aiWriteGate({
            owned: true,
            aiLocked: latest.aiLocked === true,
            readOnly: isAiCard(latest),
            identity: { read: noteIdentity(note), now: noteIdentity(latest) },
            version: { read: `${note.status}\n${snapshot}`, now: `${latest.status}\n${noteSnapshot(latest)}` }
          });
          if (blocked.includes("ai_locked")) throw aiLockedError();
          if (blocked.includes("read_only")) throw new Error(t("ui.living_node_use_run_card"));
          if (blocked.length) throw changed();
          const mode: WritebackMode = prepared.updateMode ?? "merge";
          const noteLanguage = noteLanguageOf(outputLanguage);
          const references = visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language));
          let written: string;
          let issues: AiResult["formatIssues"];
          let record: WritebackRecord | undefined;
          if (mode === "top") {
            // New findings only; the old Detail stays as it is. No count check was made, so there is nothing to mark.
            issues = [];
            const composed = await composeWrite({
              compose: this.ports.composeWriteback,
              mode,
              path,
              oldDetail: latest.detail,
              // Appended on top: the old Detail stays, so an image it has is not embedded again.
              aiDetail: intakeAiMarkdown(draft, { kind: "task-detail", seenImages: imageKeysIn(latest.detail) }),
              planned: !!context.planBrief,
              summary,
              template: detailTemplate,
              language: noteLanguage,
              signal,
              hooks: options,
              raw
            });
            if (!composed.ok) throw new Error(composed.message);
            written = composed.detail;
            record = composed.record;
          } else {
            // "AI suggested" later research does not add a sources section to a note that has none (the section list stays).
            const keepsSections =
              (context.aiSections === "follow" || context.aiSections === "general") &&
              !detailTemplate.sections.some(section => section.role === "sources");
            let canonicalOnly = "";
            // New AI text only (a line it starts with an inline tag would stop Obsidian's editor from parsing the note);
            // a full rewrite: only a repeat inside the new Detail is dropped.
            const aiDetail = intakeAiMarkdown(draft, {
              kind: "task-detail",
              compose: guarded => {
                canonicalOnly = canonicalDetail(guarded, noteLanguage, detailTemplate);
                // Links the parent's earlier research had and the rewrite dropped are kept (no AI call; part of the saved detail).
                // A note whose section list stays (no sources section) has nowhere to carry them: nothing is carried.
                return keepsSections
                  ? canonicalOnly
                  : carryForwardSources(
                      canonicalOnly,
                      [latest.summary, latest.detail, latest.newFindings, latest.visualReferences],
                      [summary, canonicalOnly, references],
                      outputLanguage,
                      detailTemplate,
                      // A planned run: the link only; the old sentence would bring its old figure beside the new one.
                      { linkOnly: !!context.planBrief }
                    );
              }
            });
            // An edited draft is checked again so the topic's format mark matches what is saved.
            issues =
              result.formatIssues && draft !== result.detail
                ? checkCounts(canonicalOnly, detailTemplate)
                : result.formatIssues;
            const composed = await composeWrite({
              compose: this.ports.composeWriteback,
              mode,
              path,
              oldDetail: latest.detail,
              aiDetail,
              planned: !!context.planBrief,
              summary,
              template: detailTemplate,
              language: noteLanguage,
              signal,
              hooks: options,
              raw
            });
            if (!composed.ok) throw new Error(composed.message);
            written = composed.detail;
            record = composed.record;
          }
          const patch: NotePatch = {
            summary: neutralizeText(summary),
            // The AI's preview only goes with the AI's own text: an edited summary or draft carries none.
            ...(result.preview && summary === result.summary && draft === result.detail
              ? { autoPreview: neutralizeText(result.preview) }
              : {}),
            detail: neutralizeText(written),
            aiDetail: mode === "fresh" ? "rewrite" : "result",
            visualReferences: neutralizeText(references),
            // The findings are cleared only when the model saw them (the rewrite folds them in); unsent ones stay.
            ...(options.findingsSent() ? { newFindings: "" } : {}),
            status: "completed",
            // An integrated card is the card's real text, no longer a quick overview.
            researchOverview: false,
            ...formatIssuesPatch(issues, language)
          };
          const writeOptions = { detailTemplate, newVisualReferences: true };
          if (signal.aborted || prepared.viewChanged()) throw changed();
          if (repo.updateNoteGuarded) {
            const outcome = await repo.updateNoteGuarded(path, patch, {
              ...writeOptions,
              expectedContent: raw?.started ?? expectedContent,
              authorize: () => !signal.aborted && !prepared.viewChanged()
            });
            if (outcome === "discarded") throw changed();
          } else await repo.updateNote(path, patch, writeOptions);
          const saved = await repo.readNote(path, options.map());
          await options.onWritten({ before: { ...latest, status: note.status }, after: saved });
          options.queueCharts?.({
            path,
            saved,
            context,
            detail: saved.detail,
            formatIssues: issues,
            model: used.model,
            language: outputLanguage,
            template: detailTemplate,
            ...(mode === "top" && record ? chartGuard(mode, record) : {})
          });
        });
      // The result is written directly (no draft review); a write that fails or finds the topic changed writes
      // nothing and is reported, without marking the parent topic as failed.
      try {
        await options.drafted(result, save, result.summary, result.detail, note);
      } catch (error) {
        if (isAiLockedError(error)) fail(t("ui.ai_locked_notice"));
        else if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          fail(t("ui.research_stopped_existing_content_was_preserved"));
        } else {
          console.error("VAM synthesis write", error);
          fail(this.ports.recordFailure(t("log.child_integration_failed"), error));
        }
      }
    } catch (error) {
      if (signal.aborted || (error as Error | null)?.name === "AbortError") {
        await this.settleRunning(repo, path, { status: note.status });
        fail(t("ui.research_stopped_existing_content_was_preserved"));
      } else {
        console.error("Visual Agent Map child integration", error);
        await this.settleRunning(repo, path, { status: "error", lastError: failureReason(error) });
        fail(this.ports.recordFailure(t("log.child_integration_failed"), error));
      }
    } finally {
      progress.end();
      free();
      await options.onSettled?.();
    }
  }

  private async runSelection(path: string, options: SynthesizeSelectionStart): Promise<void> {
    const handle = this.begin(path, "synthesizeSelection");
    if (!handle) {
      options.refused();
      return;
    }
    const onStop = (): void => options.stop();
    handle.signal.addEventListener("abort", onStop, { once: true });
    const free = (): void => {
      handle.signal.removeEventListener("abort", onStop);
      handle.release();
    };
    try {
      await this.synthesizeSelection(options, free);
    } finally {
      free();
    }
  }

  private async synthesizeSelection(options: SynthesizeSelectionStart, free: () => void): Promise<void> {
    const aborted = (): DOMException => new DOMException("Aborted", "AbortError");
    const changed = (): Error => new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    let progress: { end: () => void } | undefined;
    try {
      const chosen = await options.model();
      const sources = await options.readSources();
      options.begin(sources);
      const taskProgress = options.startProgress(chosen.model);
      const context = await options.buildContext(sources);
      const ask = (): Promise<AiResult> =>
        this.ports.askModel(
          context,
          chosen.model,
          chosen.reasoning,
          options.signal,
          undefined,
          options.accepted,
          undefined,
          taskProgress.observer
        );
      if (options.step === "draft") {
        const draft = async (): Promise<void> => {
          try {
            const result = await ask();
            // The answer is final (or about to be dropped): the unsaved preview goes away before anything is written.
            taskProgress.end();
            if (!options.current()) return;
            if (options.signal.aborted || options.mapChanged())
              throw new Error(t("ui.the_map_or_parent_topic_changed_while_ai_was_running_no_subt"));
            const latest = await options.readSources();
            // The shared AI write gate: changed sources, then Stop pressed while they were re-read; nothing is written.
            const blocked = aiWriteGate({
              owned: !options.signal.aborted,
              version: { read: options.recordedSources(), now: documentsSnapshot(latest.documents) }
            });
            if (blocked.includes("stale")) throw changed();
            if (blocked.includes("owner_changed")) throw aborted();
            if (options.closed()) throw changed();
            const mark = options.applying();
            await this.ports.mutate()(() => options.write(result));
            options.written(mark);
          } catch (error) {
            if (!options.current()) return;
            options.draftFailed(error);
          } finally {
            taskProgress.end();
          }
        };
        await draft();
        options.finished();
        return;
      }
      progress = taskProgress;
      const result = await ask();
      taskProgress.end();
      options.accepted();
      if (!options.current()) return;
      if (options.signal.aborted || options.mapChanged()) throw aborted();
      const latest = await options.readSources();
      if (documentsSnapshot(latest.documents) !== options.recordedSources()) throw changed();
      const angles = result.suggestions.slice(0, 2);
      if (!angles.length) options.noDirections();
      else options.found(angles);
    } catch (error) {
      options.fail(error);
    } finally {
      progress?.end();
      free();
      options.settled();
    }
  }

  private async settleRunning(
    repo: RunRepository,
    path: string,
    patch: Pick<NotePatch, "status" | "lastError">
  ): Promise<void> {
    if (repo.settleRunningNote) await repo.settleRunningNote(path, patch);
    else await repo.updateNote(path, patch);
  }

  /**
   * One web look-up for the questions of a family (the existing look-up call). A fact is `opened` only when the web events of the
   * call show its page was opened: the model's own claim never counts (the call's text is built from the events).
   */
  async lookUpTree(
    input: {
      about: ReadonlyArray<{ card: string; question: string }>;
      title: string;
      model: string;
      reasoning: ReasoningLevel | undefined;
      language: ContentLanguage;
      usageMapPath?: string;
    },
    signal: AbortSignal
  ): Promise<TreeFound[]> {
    const ports = this.stagePorts();
    if (!ports) throw new Error("This host has no look-up call.");
    const result = await ports.lookUp(
      {
        title: input.title,
        scope: input.about.map(item => item.question).join("\n"),
        language: input.language,
        ...(input.usageMapPath ? { usageMapPath: input.usageMapPath } : {})
      },
      input.model,
      input.reasoning,
      signal,
      () => undefined,
      {}
    );
    return treeFoundFrom(result.text, input.about);
  }

  /** The current store of suggestions awaiting a decision (onload swaps the plugin's for the persisted one). */
  get pendingSuggestions(): Map<string, Suggestion[]> {
    return this.ports.pendingSuggestions();
  }

  /** The calls of the fast multi-card research; undefined on a host without them. */
  stagePorts(): StagePorts | undefined {
    return this.ports.stages?.();
  }

  isRunning(path: string): boolean {
    return this.controllers.has(path);
  }

  /** The kind of the run in flight on the topic, if this module started one. */
  runKind(path: string): TopicRunKind | undefined {
    return this.kinds.get(path);
  }

  /** Whether the topic has a run in flight, or another path (chat expansion, a reload leftover) holds it in the running set. */
  isBusy(path: string): boolean {
    return this.running.has(path);
  }

  /** Whether any stoppable AI task (shared registry: AiCalls, shallow expansion, selection synthesis) is registered for the path. */
  hasTask(path: string): boolean {
    return this.ports.activeTasks().has(path);
  }

  taskController(path: string): AbortController | undefined {
    return this.ports.activeTasks().get(path);
  }

  /** Aborts the registered task of the path, if any. */
  stopTask(path: string): void {
    this.ports.activeTasks().get(path)?.abort();
  }

  /** Registers the stop handle of a single topic's integration (startTopicSynthesis); it is released only when still the same one. */
  registerTask(path: string, controller: AbortController): void {
    this.ports.activeTasks().set(path, controller);
  }

  /** Releases the stop handle, only when it is still the one registered. */
  releaseTask(path: string, controller: AbortController): void {
    const tasks = this.ports.activeTasks();
    if (tasks.get(path) === controller) tasks.delete(path);
  }

  /**
   * One step of a single topic's integration: the AI's suggested directions (`direction === null`), then the draft.
   * The task is kept for the card until it is written or discarded; the stop handle is registered for the topic.
   */
  async startTopicSynthesis(owner: object, path: string, input: TopicSynthesisStart): Promise<void> {
    const { options, direction, failed, accepted, observer } = input;
    const topics = this.synthesis.syntheses(owner).topics;
    const existing = topics.get(path);
    const step = direction === null ? "directions" : "draft";
    if (this.isBusy(path) || this.hasTask(path) || existing?.state === "running") {
      failed(t("ui.ai_running_ai"));
      return;
    }
    if (step === "directions" && existing?.state === "directions") {
      failed(t("ui.synthesis_pending_review_first"));
      return;
    }
    if (step === "draft") {
      // A draft follows chosen directions, or starts fresh when the suggestions were skipped; it never overwrites
      // a draft that is still waiting for review.
      if (existing && (existing.mapPath !== input.mapPath || existing.mapId !== input.mapId)) {
        failed(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
        return;
      }
    }
    const controller = new AbortController();
    const modalSignal = options.signal;
    const abortBeforeAcceptance = (): void => controller.abort();
    if (modalSignal?.aborted) controller.abort();
    else modalSignal?.addEventListener("abort", abortBeforeAcceptance, { once: true });
    // `steer` belongs to this run only: a task kept for the next step must not carry it (and the next step brings its own).
    const stored = { ...options, signal: undefined, onProgress: undefined, steer: undefined };
    const task: TopicSynthesisTask =
      step === "draft" &&
      existing?.directions.length &&
      (existing.state === "directions" || options.continuesDirections)
        ? existing
        : {
            mapPath: input.mapPath,
            mapId: input.mapId,
            state: "running",
            step,
            controller,
            progress: "",
            options: stored,
            directions: [],
            direction: ""
          };
    task.state = "running";
    task.step = step;
    task.controller = controller;
    task.progress = "";
    task.direction = direction ?? "";
    topics.set(path, task);
    this.registerTask(path, controller);
    const runOptions: TaskOptions = {
      ...(step === "draft"
        ? { ...task.options, requirements: options.requirements || task.options.requirements }
        : options),
      // The model of this step is the dialog's choice now, not the one the first step was started with.
      runOnce: options.runOnce,
      steer: options.steer,
      signal: controller.signal,
      onProgress: message => {
        task.progress = message;
        options.onProgress?.(message);
        if (topics.get(path) === task) input.changed();
      }
    };
    let launched = false;
    let outcome: "found" | "written" | "failed" | null = null;
    const markAccepted = (): void => {
      if (launched || controller.signal.aborted) return;
      launched = true;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      observer?.accepted?.(() => controller.abort());
      accepted();
    };
    const fail = (message: string): void => {
      if (outcome) return;
      outcome = "failed";
      if (topics.get(path) === task) {
        if (controller.signal.aborted && observer?.isOpen()) {
          // Stopped from the open dialog: nothing was produced, so leave no badge behind. A draft that was stopped
          // returns to its directions; a directions request that was stopped just goes away.
          if (step === "draft" && task.directions.length) task.state = "directions";
          else topics.delete(path);
        } else if (!launched && step === "draft" && task.directions.length) task.state = "directions";
        else {
          task.state = controller.signal.aborted ? "cancelled" : "failed";
          task.progress = message;
        }
      }
      failed(message);
    };
    try {
      if (step === "directions")
        await input.directions(
          runOptions,
          items => {
            // A result that arrives after Stop or after the task was replaced is dropped.
            if (controller.signal.aborted || topics.get(path) !== task) return;
            outcome = "found";
            task.state = "directions";
            task.directions = items;
            // Shown in the dialog that started the step.
            if (observer?.isOpen() && observer.directions) observer.directions(items);
          },
          fail,
          markAccepted
        );
      else
        await input.draft(
          runOptions,
          direction ?? "",
          async (_result, save, summary, detail) => {
            // Stop, close or a replaced task before the write: nothing is written.
            if (controller.signal.aborted || topics.get(path) !== task) return;
            const previous = input.undoMark();
            await save(summary, detail);
            outcome = "written";
            if (topics.get(path) === task) topics.delete(path);
            input.written(previous);
            if (observer?.isOpen()) observer.written?.();
            observer?.onWritten?.();
          },
          fail,
          markAccepted
        );
      if (!outcome) fail(t("ui.ai_task_cancelled"));
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    } finally {
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      this.releaseTask(path, controller);
      input.changed();
    }
  }

  /**
   * One step of multi-select synthesis: the AI's suggested directions (`direction === null`), then the draft. Both
   * report to the open dialog through `observer`; once it is closed the run carries on and the selection bar shows it.
   * The view has already checked the map, the selection size and the AI lock.
   */
  async startSelectionSynthesis(owner: object, input: SelectionSynthesisStart): Promise<void> {
    const { sources, options, direction, failed, accepted, observer, errorSink } = input;
    const state = this.synthesis.syntheses(owner);
    this.synthesis.watchSelection(owner, input.changed);
    const existing = state.selection && state.selection.mapPath === input.mapPath ? state.selection : null;
    const step = direction === null ? "directions" : "draft";
    if (existing?.state === "running" || state.selectionStarting) {
      failed(t("ui.ai_running_ai"));
      return;
    }
    if ((step === "directions" && existing?.state === "directions") || existing?.state === "applying") {
      failed(t("ui.synthesis_pending_review_first"));
      return;
    }
    // A draft continues the waiting directions; after a failed draft only the dialog's own retry does (a fresh run does not).
    const continuing =
      step === "draft" &&
      !!existing?.directions.length &&
      (existing.state === "directions" || !!options.continuesDirections);
    const base: TaskOptions = continuing && existing ? existing.options : options;
    const title = (continuing && existing ? existing.title : options.synthesisTitle?.trim()) || existing?.title || "";
    // Held across the awaits below, so two requests for the same selection cannot both start.
    state.selectionStarting = true;
    const controller = new AbortController();
    const modalSignal = options.signal;
    const abortBeforeAcceptance = (): void => controller.abort();
    if (modalSignal?.aborted) controller.abort();
    else modalSignal?.addEventListener("abort", abortBeforeAcceptance, { once: true });
    // Shared by settled and refused, so a start the registry refuses does not keep this view blocked or leak the listener.
    const releaseStarting = (): void => {
      state.selectionStarting = false;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      input.changed();
    };
    let own: SelectionSynthesisTask | undefined;
    const runOptions: TaskOptions = {
      ...base,
      requirements: options.requirements || base.requirements,
      signal: controller.signal,
      onProgress: message => {
        if (state.selection) state.selection.progress = message;
        options.onProgress?.(message);
        input.changed();
      }
    };
    let launched = false;
    const markAccepted = (): void => {
      if (launched || controller.signal.aborted) return;
      launched = true;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      observer?.accepted?.(() => controller.abort());
      accepted();
    };
    const fail = (error: unknown): void => {
      const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      const task = state.selection;
      if (aborted && observer?.isOpen()) {
        // Stopped from the open dialog: nothing was produced, so no badge stays behind.
        if (own && state.selection === own) state.selection = null;
        input.changed();
        failed(t("ui.research_stopped_existing_content_was_preserved"));
        return;
      }
      if (task) {
        task.state = aborted ? "cancelled" : "failed";
        task.progress = aborted
          ? t("ui.research_stopped_existing_content_was_preserved")
          : error instanceof Error
            ? error.message
            : String(error);
        input.changed();
      }
      if (errorSink && !aborted) {
        // The thin entry rethrows the original error to its caller instead of logging a user message.
        errorSink(error);
        failed(error instanceof Error ? error.message : String(error));
        return;
      }
      failed(
        aborted
          ? t("ui.research_stopped_existing_content_was_preserved")
          : this.ports.recordFailure(
              t(step === "draft" ? "log.child_integration_failed" : "log.integration_directions_failed"),
              error
            )
      );
    };
    let task: SelectionSynthesisTask | undefined;
    let modelChoice: ModelChoice | undefined;
    const mapPath = input.mapPath,
      mapId = input.mapId;
    const summaryMode = base.synthesisContent === "summary" ? "summary" : "strong";
    const isDraft = step === "draft";
    await this.start(mapPath, "synthesizeSelection", {
      step,
      signal: controller.signal,
      stop: () => controller.abort(),
      refused: () => {
        releaseStarting();
        failed(t("ui.ai_running_ai"));
      },
      model: async () => {
        // Sources still being researched write back after the read and would fail the sources check: wait for them.
        await this.whenIdle(
          sources.map(source => source.path),
          controller.signal
        );
        return (modelChoice = await input.model());
      },
      readSources: () => input.readSources(summaryMode, runOptions.outputLanguage),
      begin: group => {
        task = {
          title,
          goal: isDraft ? (direction ?? "") : "",
          rules: "",
          sources,
          options: { ...runOptions, signal: undefined, onProgress: undefined },
          mapPath,
          mapId,
          sourceContent: documentsSnapshot(group.documents),
          controller,
          state: "running",
          step: isDraft ? "draft" : "directions",
          directions: isDraft && continuing && existing ? existing.directions : [],
          progress: "",
          model: modelChoice!.model,
          reasoning: modelChoice!.reasoning
        };
        state.selection = task;
        if (!isDraft) own = task;
        input.changed();
      },
      startProgress: model => input.startProgress(model),
      buildContext: group => {
        const current = task!;
        return input.buildContext(group, current, runOptions, message => {
          if (state.selection !== current) return;
          current.progress = message;
          runOptions.onProgress?.(message);
          input.changed();
        });
      },
      accepted: markAccepted,
      current: () => state.selection === task,
      mapChanged: () => input.mapChanged(mapPath, mapId),
      recordedSources: () => task!.sourceContent,
      found: angles => {
        const waiting = task!;
        waiting.state = "directions";
        waiting.directions = angles;
        input.changed();
        if (observer?.isOpen() && observer.directions) observer.directions(angles);
        else input.offerDirections(waiting);
      },
      noDirections: () => {
        state.selection = null;
        input.changed();
        failed(t("ui.ai_did_not_suggest_a_synthesis_direction_please_retry"));
      },
      closed: () => input.closed(),
      applying: () => {
        task!.state = "applying";
        input.changed();
        return input.undoMark();
      },
      write: result => input.write(result, task!, modelChoice!.model),
      written: previous => {
        input.written(previous, task!);
        if (observer?.isOpen()) observer.written?.();
      },
      draftFailed: error => {
        const draftTask = task!;
        if (controller.signal.aborted && observer?.isOpen()) {
          // Stopped from the open dialog: nothing was produced, so no badge stays behind.
          if (draftTask.directions.length) draftTask.state = "directions";
          else state.selection = null;
          input.changed();
          throw error;
        }
        draftTask.state = controller.signal.aborted ? "cancelled" : "failed";
        draftTask.progress = controller.signal.aborted
          ? t("ui.research_stopped_existing_content_was_preserved")
          : error instanceof Error
            ? error.message
            : String(error);
        input.changed();
        if (!controller.signal.aborted) throw error;
      },
      finished: markAccepted,
      fail,
      settled: releaseStarting
    });
  }

  pending(path: string): Suggestion[] | undefined {
    return this.pendingSuggestions.get(path);
  }

  dropPending(path: string): void {
    this.pendingSuggestions.delete(path);
  }

  /** Persists the pending store when it is the persisted one (a plain Map has nothing to flush). */
  async flushPending(): Promise<void> {
    await (this.pendingSuggestions as { flush?: () => Promise<void> }).flush?.();
  }

  stop(path: string): void {
    this.controllers.get(path)?.abort();
  }

  stopAll(): void {
    for (const controller of this.controllers.values()) controller.abort();
    this.charts.abortCharts();
  }

  /** Stops every run and refuses new ones. */
  dispose(): void {
    this.disposed = true;
    this.stopAll();
  }
}

/**
 * What a look-up's text holds, as the tree proofread reads it: the facts whose page was opened (with the opened address), the
 * leads (not opened, no address) and the lines not found. The text is made by `lookupText` from the web events, so a fact is
 * `opened` only where an event shows it. The facts of one call are shared by its questions: they are on the first one.
 */
export function treeFoundFrom(text: string, about: ReadonlyArray<{ card: string; question: string }>): TreeFound[] {
  const facts: LookupFact[] = [];
  const notFound: string[] = [];
  const split = (line: string): [string, string, string] | null => {
    const match = /^- (.*?): (.*?)(?: \(([^()]*)\))?$/.exec(line);
    return match ? [match[1], match[2], match[3] ?? ""] : null;
  };
  for (const section of text.split("\n\n")) {
    const [heading, ...lines] = section.split("\n");
    if (/事實|Checked facts/.test(heading)) {
      for (const line of lines) {
        const link = /^(- .*) \[(.*)\]\(<(.+)>\)$/.exec(line);
        const parts = link && split(link[1]);
        if (link && parts)
          facts.push({ fact: parts[0], value: parts[1], date: parts[2], url: link[3], title: link[2], opened: true });
      }
    } else if (/線索|Leads/.test(heading)) {
      for (const line of lines) {
        const parts = split(line);
        if (parts) facts.push({ fact: parts[0], value: parts[1], date: parts[2], url: "", title: "", opened: false });
      }
    } else if (/沒查到|Not found/.test(heading)) {
      for (const line of lines) if (line.startsWith("- ")) notFound.push(line.slice(2));
    }
  }
  return about.map((item, index) => ({
    card: item.card,
    question: item.question,
    facts: index === 0 ? facts : [],
    notFound: index === 0 ? notFound : []
  }));
}
