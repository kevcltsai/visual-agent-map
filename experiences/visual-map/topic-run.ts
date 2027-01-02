/**
 * The plugin-level registry of topic AI runs: which topics have a run in flight and the controller that stops each.
 * It imports neither obsidian nor the view; everything it needs from the plugin comes through lazy ports, because the
 * plugin replaces some of those objects after construction.
 */
import { movedPaths, PathMap } from "../../core/moved-paths";
import { type WritebackHooks } from "./research-write";
import type {
  RunProgress,
  RunProgressHandle,
  RunRepository,
  StagePorts,
  TopicRunHandle,
  TopicRunKind,
  TopicRunPorts,
  IntegratePrepared,
  IntegrateWrite,
  OutlineWrite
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
export type { WritebackHooks } from "./research-write";
import { TopicSyntheses, type SelectionSynthesisTask, type TopicSynthesisTask } from "./topic-synthesis";
import { lookUpResearchOutline, runResearchOutline } from "../../core/research-outline-service";
import type { ResearchOutlineReply, ResearchOutlineRequest } from "../../core/steps/research-outline/step";
import { AiNoteWriter } from "./ai-note-write";
import { followUpWrite, outlinePatch } from "./research-guard";
import { ResearchProof, type ProofPorts } from "./research-proof";
import { ResearchImage } from "./research-image";
import { ResearchCharts, type ChartTarget } from "./research-charts";
import { CardResearchRun, type ResearchOutcome, type ResearchStart } from "./card-research";
import { treeFoundFrom, type TreeFound } from "../../core/steps/tree-proof/step";
import { outputStructure, t, type ContentLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, Suggestion, TaskContext } from "../../ai/types";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { type ResearchObserver, type ResearchSteer } from "../../ai/research-observer";
import { RunFailures } from "./run-failures";
import { type Note } from "../../repository";
import type { MapDocument, MapNode } from "../../map-model";
import type { ModelChoice } from "../../ai/model-resolution";
import { mediaModelFor } from "./model-choices";
import type { RunOnceModel, SynthesisObserver, TaskOptions } from "./modals";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import { dropPlaceholderPictures } from "../../core/placeholder-pictures";
import { SelectionSynthesis } from "./selection-synthesis-run";
import { IntegrateChildren, type IntegrationDraft } from "./integrate-children";
import { TopicWaits } from "./topic-waits";
import { NoteRuns } from "./card-runs";
import { type ResearchSteps } from "./research-progress";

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
  /** Whether everything the text is made from was looked up on the web (可信度: see `basisLookedUp`). Absent: not known, so no. */
  basisLookedUp?: () => boolean;
  accepted?: () => void;
  drafted: IntegrateWrite;
  /** The note before and after the write: the view records undo, reloads and redraws. */
  onWritten: (change: { before: Note; after: Note; checkAnswer?: string }) => Promise<void>;
  /** Where the charts of the written note go; absent: none are asked for. */
  charts?: ChartTarget;
  /** `kept`: the answer waits as a draft, so there is nothing to try again. */
  failed?: (message: string, kept?: boolean) => void;
  /** Takes the answer when the topic or its subtopics changed meanwhile; absent: it is not written and gone. */
  keep?: (draft: IntegrationDraft) => void;
  notify?: (message: string) => void;
  /** The text inside the card was not all the AI's, so the note was backed up before it was replaced. */
  onTextReplaced?: () => void;
  /** One card of a run over several: that run tells at its end how many summaries of unknown writers were backed up. */
  batched?: boolean;
  /** Part of a full research: the text counts as one (core/card-depth.ts). */
  inFullResearch?: boolean;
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
  direction: string;
  failed: (message: string, stopped?: boolean) => void;
  accepted: () => void;
  observer?: SynthesisObserver & { onWritten?: () => void };
  /** The view redraws. */
  changed: () => void;
  draft: (
    runOptions: TaskOptions,
    direction: string,
    drafted: (
      result: AiResult,
      save: (summary: string, detail: string) => Promise<void>,
      summary: string,
      detail: string
    ) => Promise<void>,
    fail: (message: string, kept?: boolean) => void,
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
  model: () => ModelChoice;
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
  private readonly controllers = new PathMap<AbortController>();
  private readonly kinds = new PathMap<TopicRunKind>();
  readonly failures = new RunFailures();
  /** What the plugin runs on each note, for whoever asks whether it may be written, moved or run. */
  readonly noteRuns: NoteRuns = new NoteRuns({
    running: () => this.running,
    tasks: () => this.ports.activeTasks(),
    charts: () => this.charts.chartJobs,
    expanding: () => this.ports.expanding?.(),
    batches: () => this.ports.batches?.()
  });
  private disposed = false;
  /** The way every result of these runs, and a press in the result of a 核對, goes into a note. */
  get noteWriter(): AiNoteWriter {
    return this.writer;
  }
  /** The AI, the page transport and the time limit of whatever compares a note with pages. */
  proofPorts(): ProofPorts | undefined {
    return this.ports.proof?.();
  }
  private readonly writer = new AiNoteWriter({
    repository: () => this.ports.repository(),
    mutate: () => this.ports.mutate(),
    clearOtherHistory: (origin, note) => this.ports.clearOtherHistory(origin, note)
  });
  /** The proofread of researched notes and of a tree. */
  readonly proof = new ResearchProof({
    proof: () => this.ports.proof?.(),
    repository: () => this.ports.repository(),
    progress: () => this.ports.progress(),
    noteRuns: this.noteRuns,
    writer: () => this.writer
  });
  /** The one picture search of a researched card. */
  private readonly image = new ResearchImage({
    repository: () => this.ports.repository(),
    writer: () => this.writer
  });
  /** The background chart steps of written notes. */
  readonly charts = new ResearchCharts({
    aiTasks: () => this.ports.aiTasks(),
    progress: () => this.ports.progress(),
    mutate: () => this.ports.mutate(),
    repository: () => this.ports.repository(),
    writer: () => this.writer,
    noteRuns: () => this.noteRuns,
    wakeIdleWaiters: () => this.waits.wake()
  });
  /** Which runs wait for which topics, and which topic writes its picture after whom. */
  private readonly waits = new TopicWaits({
    running: path => this.running.has(path),
    charting: path => this.charts.chartJobs.has(path),
    disposed: () => this.disposed
  });
  /** The research of one card, from its start to its last write. */
  private readonly research = new CardResearchRun({
    ports: () => this.ports,
    disposed: () => this.disposed,
    begin: path => {
      const handle = this.begin(path, "research");
      return handle && { handle, controller: this.controllers.get(path)! };
    },
    startProgress: (...args) => this.startProgress(...args),
    failures: () => this.failures,
    writer: () => this.writer,
    proof: () => this.proof,
    image: () => this.image,
    charts: () => this.charts,
    waits: () => this.waits
  });
  /** What each open view has in flight for synthesis. */
  readonly synthesis = new TopicSyntheses();

  private readonly selection = new SelectionSynthesis({
    begin: (path, kind) => this.begin(path, kind),
    askModel: (...args) => this.ports.askModel(...args),
    mutate: () => this.ports.mutate(),
    recordFailure: (label, error) => this.ports.recordFailure(label, error),
    start: (path, kind, options) => this.start(path, kind, options),
    syntheses: owner => this.synthesis.syntheses(owner),
    watchSelection: (owner, changed) => this.synthesis.watchSelection(owner, changed),
    whenIdle: (paths, signal) => this.whenIdle(paths, signal)
  });
  private readonly integration = new IntegrateChildren({
    repository: () => this.ports.repository(),
    settings: () => this.ports.settings(),
    modelOf: (note, runOnce) => this.modelOf(note, runOnce),
    charts: () => this.charts,
    settleRunning: (repo, path, patch) => this.failures.settle(repo, path, patch),
    startProgress: (path, model) => this.startProgress(path, model),
    askModel: (...args) => this.ports.askModel(...args),
    mutate: () => this.ports.mutate(),
    writer: () => this.writer,
    composeWriteback: () => this.ports.composeWriteback,
    begin: path => this.begin(path, "integrateChildren") ?? undefined,
    markRunning: (repo, path) => this.markRunning(repo, path),
    recordFailure: (label, error) => this.ports.recordFailure(label, error)
  });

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
    this.failures.clear(path);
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
        this.waits.released(path);
      }
    };
  }

  /** See {@link TopicWaits.whenIdle}. */
  whenIdle(paths: readonly string[], signal?: AbortSignal, waiter?: string): Promise<void> {
    return this.waits.whenIdle(paths, signal, waiter);
  }

  /** See {@link TopicWaits.waitForEnds}. */
  waitForEnds(path: string, others: readonly string[], ended: Promise<unknown>, signal: AbortSignal): Promise<void> {
    return this.waits.waitForEnds(path, others, ended, signal);
  }

  /** Researches one card, from its start to its last write; see {@link CardResearchRun.run}. Resolves when the run is over. */
  start(path: string, kind: "research", options: ResearchStart): Promise<ResearchOutcome>;
  /** Rewrites a topic from its children and the chosen sources, unless it changed meanwhile. Resolves when the run is over. */
  start(path: string, kind: "integrateChildren", options: IntegrateChildrenStart): Promise<void>;
  /** Synthesizes the selected topics into a new topic: directions first, then the draft. `path` is the map's. Resolves when the run is over. */
  start(path: string, kind: "synthesizeSelection", options: SynthesizeSelectionStart): Promise<void>;
  async start(
    path: string,
    kind: "research" | "integrateChildren" | "synthesizeSelection",
    options: ResearchStart | IntegrateChildrenStart | SynthesizeSelectionStart
  ): Promise<ResearchOutcome | void> {
    if (kind === "synthesizeSelection") return this.selection.runSelection(path, options as SynthesizeSelectionStart);
    if (kind === "integrateChildren") return this.runIntegration(path, options as IntegrateChildrenStart);
    return this.research.run(path, options as ResearchStart);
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
  private startProgress(path: string, model: string, style?: string, steps?: ResearchSteps): RunProgressHandle {
    const progress = this.ports.progress() as (RunProgress & { get?(path: string): unknown }) | undefined;
    if (!progress || (!steps && progress.get?.(path))) return { end: () => {} };
    let attempt = "starting";
    let ended = false;
    progress.begin(path, attempt, Date.now(), model, style, steps);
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
    if (steps)
      observer.onSlow = (id, slow, resend) => {
        if (owns()) progress.markSlow(path, id, slow, resend);
      };
    return {
      observer,
      setModel: next => {
        if (owns()) progress.setModel?.(path, next);
      },
      end: () => {
        if (!owns()) return;
        ended = true;
        progress.end(path, attempt);
      }
    };
  }

  private modelOf(note: Note, runOnce?: RunOnceModel): { model: string; reasoning?: ReasoningLevel } {
    return runOnce?.model.trim() ? this.ports.resolveModel(runOnce) : { model: note.model, reasoning: note.reasoning };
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
      await this.integration.integrate(path, options, link.signal, free);
    } finally {
      free();
    }
  }

  private async markRunning(repo: RunRepository, path: string): Promise<void> {
    await repo.updateNote(path, { status: "running" }, { keepUpdated: true });
  }

  /** What the deep summary of one tree looks up first; see {@link lookUpResearchOutline}. */
  outlineLookup(request: Parameters<typeof lookUpResearchOutline>[1], signal: AbortSignal): Promise<string> {
    const ports = this.ports.proof?.();
    if (!ports) throw new Error("This host has no outline call.");
    return lookUpResearchOutline(ports.aiCalls(), request, signal);
  }

  /** One call of 全部研究深摘要: a tree or a part of it, never sent again. */
  outline(request: ResearchOutlineRequest, signal: AbortSignal): Promise<ResearchOutlineReply> {
    const ports = this.ports.proof?.();
    if (!ports) throw new Error("This host has no outline call.");
    return runResearchOutline(ports.aiCalls(), request, signal);
  }

  /** 全部研究深摘要's write of one card, only while the note is as the call read it (`saved`). The status stays; a
   * card written from its note only gets the new summary, its preview and all else stay. */
  async writeOutline(input: OutlineWrite): Promise<"written" | "edited" | "skipped" | "backup_failed"> {
    const { path, summary, saved, researched, map, origin } = input;
    const patch = outlinePatch(saved, researched, {
      ...input,
      summary: summary && neutralizeText(summary),
      preview: dropPlaceholderPictures(input.preview)
    });
    if (!patch) return "skipped";
    const { answer } = await this.writer.write(
      followUpWrite({
        path,
        saved,
        patch,
        options: { map, origin },
        structure: outputStructure(input.language),
        keepPreview: researched,
        signal: input.signal,
        busy: () => this.noteRuns.holds(path, "followUp"),
        backup: input.backup,
        written: input.onWritten
      })
    );
    return answer === "written" || answer === "edited" || answer === "backup_failed" ? answer : "skipped";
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
    // Web switched off: nothing is looked up, so the figures come from the written notes or stay assumptions.
    if (this.ports.settings().webResearch === false) return [];
    const ports = this.stagePorts();
    if (!ports) throw new Error("This host has no look-up call.");
    const result = await ports.lookUp(
      {
        title: input.title,
        scope: input.about.map(item => item.question).join("\n"),
        language: input.language,
        ...(input.usageMapPath ? { usageMapPath: input.usageMapPath } : {})
      },
      mediaModelFor("research", { model: input.model }),
      input.reasoning,
      signal,
      () => undefined,
      {}
    );
    return treeFoundFrom(result.text, input.about);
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

  taskController(path: string): AbortController | undefined {
    return this.ports.activeTasks().get(path);
  }

  /** Aborts the registered task of the path, if any; says which kind of run it ended. */
  stopTask(path: string): TopicRunKind | undefined {
    const ended = this.taskController(path)?.signal.aborted === false ? this.kinds.get(path) : undefined;
    this.taskController(path)?.abort();
    return ended;
  }

  /**
   * The user changed the words of the card. A research or an integration whose answer can wait as a draft goes on; every other run ends, as with
   * {@link stopTask}.
   */
  textChanged(path: string): TopicRunKind | undefined {
    return this.research.keepsAnswer(path) || this.integration.keepsAnswer(path) ? undefined : this.stopTask(path);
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
   * A single topic's integration. The task is kept for the card until it is written or discarded; the stop handle is
   * registered for the topic.
   */
  async startTopicSynthesis(owner: object, path: string, input: TopicSynthesisStart): Promise<void> {
    const { options, direction, failed, accepted, observer } = input;
    const topics = this.synthesis.syntheses(owner).topics;
    const existing = topics.get(path);
    if (this.noteRuns.holds(path, "followUp") || existing?.state === "running") {
      failed(t("ui.ai_running_ai"));
      return;
    }
    // A waiting task of another map is never overwritten.
    if (existing && (!movedPaths.same(existing.mapPath, input.mapPath) || existing.mapId !== input.mapId)) {
      failed(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
      return;
    }
    const controller = new AbortController();
    const modalSignal = options.signal;
    const abortBeforeAcceptance = (): void => controller.abort();
    if (modalSignal?.aborted) controller.abort();
    else modalSignal?.addEventListener("abort", abortBeforeAcceptance, { once: true });
    // `steer` belongs to this run only: the kept task must not carry it (a retry brings its own).
    const stored = { ...options, signal: undefined, onProgress: undefined, steer: undefined };
    const task: TopicSynthesisTask = {
      mapPath: input.mapPath,
      mapId: input.mapId,
      state: "running",
      controller,
      progress: "",
      options: stored,
      direction
    };
    topics.set(path, task);
    this.registerTask(path, controller);
    const runOptions: TaskOptions = {
      ...options,
      signal: controller.signal,
      onProgress: message => {
        task.progress = message;
        options.onProgress?.(message);
        if (topics.get(path) === task) input.changed();
      }
    };
    let launched = false;
    let outcome: "written" | "failed" | null = null;
    const markAccepted = (): void => {
      if (launched || controller.signal.aborted) return;
      launched = true;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      observer?.accepted?.(() => controller.abort());
      accepted();
    };
    const fail = (message: string, kept = false): void => {
      if (outcome) return;
      outcome = "failed";
      if (topics.get(path) === task) {
        // Stopped from the open dialog or a chat, which say so themselves: leave no badge behind.
        if (controller.signal.aborted && (observer?.isOpen() || observer?.chatTells)) topics.delete(path);
        // The draft in 「N 件要看」 is what there is to look at, not a failure with a second run to start.
        else if (kept) topics.delete(path);
        else {
          task.state = controller.signal.aborted ? "cancelled" : "failed";
          task.progress = message;
        }
      }
      failed(message, controller.signal.aborted);
    };
    try {
      await input.draft(
        runOptions,
        direction,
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

  /** One step of multi-select synthesis for an owning view. */
  startSelectionSynthesis(owner: object, input: SelectionSynthesisStart): Promise<void> {
    return this.selection.startSelectionSynthesis(owner, input);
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
