import { noteIdentity, researchVersion, ResearchGuard } from "./research-guard";
import { ResearchProof } from "./research-proof";
import { ResearchImage } from "./research-image";
import { ResearchCharts } from "./research-charts";
import { isBudgetExhausted } from "../../core/admission";
import { aiWriteGate } from "../../core/ai-write-gate";
import { isAiCard } from "./prompt-run";
import { instructionLanguageOf, noteLanguageOf, t, type ContentLanguage, type UiLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, TaskContext, TreeProposalDraft } from "../../ai/types";
import { steerObserver, type ResearchSteer } from "../../ai/research-observer";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { intakeAiMarkdown } from "../../ai/markdown-intake";
import { plannedUpdateMode } from "../../core/detail-ai-hash";
import { imageKeysIn } from "../../core/image-keys";
import { standardTemplate } from "../../ai/detail-templates";
import { keepDroppedContent } from "../../core/steps/task/merge-check";
import { isLookupOverBudget } from "../../ai/context-builder";
import { retryForOthers, retryOverloaded } from "../../core/overload-retry";
import {
  inLanguage,
  LABEL_ANCHOR_CONTEXT,
  LABEL_USER_TEXT,
  type FragmentPair
} from "../../core/steps/_shared/fragments";
import { LABEL_FINDINGS } from "../../core/steps/task/fragments";
import { failureReason, type Note, type NotePatch } from "../../repository";
import type { RunStyle } from "../../ai/note-style-store";
import { type WritebackMode, type WritebackRecord } from "../../ai/note-writeback";
import { runStyleLabelText } from "../../ai/note-style-label";
import type { MapDocument } from "../../map-model";
import type { AgentTaskHandle, RunOnceModel } from "./modals";
import { withThinkingOrigin } from "./thinking-origin";
import type { CardTree } from "./subtree-plan";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { titleSuggestionToStore } from "../../core/title-suggestion";
import { formatIssuesPatch, summaryForPrompt } from "./note-write-helpers";
import type {
  RunExchanges,
  RunProgressHandle,
  RunRepository,
  StagePorts,
  StagedResearch,
  TopicRunHandle,
  TopicRunKind,
  TopicRunPorts
} from "./topic-run-ports";
import {
  chartGuard,
  composeWrite,
  readOriginal,
  snapshotRaw,
  type RawSnapshot,
  type WritebackHooks,
  type QueuedCharts
} from "./research-write";

/** What a research run needs from the entry that starts it (the view); every function is optional where a run can go on without it. */
export interface ResearchStart extends WritebackHooks {
  /** The caller's identity: the view that started the run keeps its undo, every other view clears its history. */
  origin?: unknown;
  map?: MapDocument;
  /** The map file the run's token usage is counted under. */
  usageMapPath?: string;
  request?: Partial<TaskContext> & { runStyle?: RunStyle };
  runOnce?: RunOnceModel;
  done?: (result: AiResult) => void;
  failed?: (message: string) => void;
  /** Shows a message when `failed` is not given. */
  notify?: (message: string) => void;
  /** Called once the AI accepted the request. */
  accepted?: () => void;
  /** Resolves the note style when `request.runStyle` is not given (the view's version also writes choices and shows notices). */
  resolveStyle?: (language: ContentLanguage) => Promise<RunStyle>;
  ancestors?: (language: ContentLanguage) => Promise<string>;
  /** The root and path titles of `ancestors` (the part the context builder never cuts). */
  ancestorPath?: () => Promise<string>;
  /** The map tree with this card marked, in the output language's instruction language; null for a one-card map. Never read for a picture-book run (`pipeline`). */
  mapTree?: (instruction: "zh" | "en") => CardTree | null;
  /** Called after the result was written, with the reply's proposals to improve the map and the refs of the tree the prompt showed. */
  onTreeProposals?: (drafts: TreeProposalDraft[], refs: Record<string, string>) => void;
  userTexts?: () => string;
  /** The anchors of annotated images that relate to this topic, as a read-only block; "" adds nothing (annotated-image P5b). */
  anchorContext?: (language: ContentLanguage) => string;
  /** Runs after the status was set to running (the view reloads and redraws). */
  onStarted?: () => Promise<void>;
  /** The note before and after the write, for the starting view's undo. */
  onWritten?: (change: { before: Note; after: Note }) => void;
  /** The note before and after the proofread wrote (marks or fixes): its own undo step, after the one of `onWritten`. */
  onProofWritten?: (change: { before: Note; after: Note }) => void;
  /** The note before and after the picture search added its picture: its own undo step, after the one of `onProofWritten`. */
  onImageWritten?: (change: { before: Note; after: Note }) => void;
  /** Queues the background chart step for the note that was just written. */
  queueCharts?: (job: QueuedCharts) => void;
  /** Takes user additions while the main call runs (the topic chat window). Absent: the run is exactly as before. */
  steer?: ResearchSteer;
  /** A card of a batch: see `retryForOthers`. */
  sendAgain?: boolean;
  /** A card of the fast multi-card research. Absent: the run is exactly as before. */
  staged?: StagedResearch;
  /**
   * The picture-book pipeline's author step only; absent: the run is exactly as before. `authorize` is checked inside the
   * write itself (with the file text the run started from), so a stopped or replaced pipeline run, or a note the owner
   * changed after the last read, writes nothing. `onBudgetExhausted` hears the call budget's refusal as its own outcome:
   * the topic gets its old status back and no error is recorded. `onDiscarded` hears that the result was dropped because the
   * topic changed or the guarded write was refused (the failure text still goes to `failed`; callers must not match it).
   */
  pipeline?: {
    authorize: (current?: string) => boolean;
    /** Runs on the file text inside the write itself; null refuses the write (the author's body is never saved unchecked). */
    finalize: (content: string) => string | null;
    /** Why `finalize` refused (a rule code), added to the exchange log line. */
    refusal?: () => string;
    onBudgetExhausted: () => void;
    onDiscarded?: () => void;
    /** The write leaves the note's Summary as it is (a chapter expansion: the answer only describes what it added). */
    keepSummary?: boolean;
    /** A failed call leaves the note's status as it was (an in-place fix of a chapter that keeps its text is never an error card; live v6). */
    keepStatusOnFailure?: boolean;
  };
}

export interface ResearchPrelude {
  note: Note;
  used: { model: string; reasoning?: ReasoningLevel };
  context: TaskContext;
  styleLabel: string | undefined;
  /** The tree refs (n1 → card id) of the map tree the prompt carries; absent when it carries none. */
  treeRefs?: Record<string, string>;
}

/** What starting a research run needs from {@link TopicRuns}: the run registry, the progress entry and the status stamps stay there. */
export interface StartResearchHost {
  /** The ports of the entry; `running`, `pendingSuggestions` and `stages` are read through them. */
  ports(): TopicRunPorts;
  begin(path: string, kind: TopicRunKind): TopicRunHandle | null;
  controller(path: string): AbortController | undefined;
  disposed(): boolean;
  startProgress(path: string, model: string, label?: string, replace?: boolean): RunProgressHandle;
  settleRunning(repo: RunRepository, path: string, patch: Pick<NotePatch, "status" | "lastError">): Promise<void>;
  /** Marks the topic running (a status stamp: it stays beside the other status writes of the runs). */
  stampRunning(path: string): Promise<void>;
  proof(): ResearchProof;
  image(): ResearchImage;
  charts(): ResearchCharts;
  guard(): ResearchGuard;
}

/** The research run of a topic: the start (read, lock, register), the model call, the write and what follows it. */
export class StartResearch {
  constructor(private readonly host: StartResearchHost) {}

  async start(path: string, kind: "research", options: ResearchStart): Promise<AgentTaskHandle | null> {
    const host = this.host;
    const ports = host.ports();
    if (host.disposed()) return null;
    const { runStyle: givenStyle, ...overrides } = options.request ?? {};
    const settings = (): ReturnType<TopicRunPorts["settings"]> => ports.settings();
    if (ports.running().has(path)) {
      options.failed?.(t("ui.ai_running_ai"));
      return null;
    }
    // Registered before the first await: a second click on the topic is refused while the note is still being read.
    const handle = host.begin(path, kind);
    if (!handle) return null;
    const controller = host.controller(path)!;
    let prelude: ResearchPrelude | null;
    const repo = ports.repository()!;
    try {
      prelude = await this.prelude(path, options, givenStyle, overrides);
    } catch (error) {
      handle.release();
      throw error;
    }
    if (!prelude) {
      handle.release();
      return null;
    }
    const { note, used, styleLabel, treeRefs } = prelude;
    if (isAiCard(note)) {
      handle.release();
      if (options.failed) options.failed(t("ui.living_node_use_run_card"));
      else options.notify?.(t("ui.living_node_use_run_card"));
      return null;
    }
    // AI lock: a locked topic is refused before anything is written or any AI call is made.
    if (note.aiLocked) {
      handle.release();
      if (options.failed) options.failed(t("ui.ai_locked_notice"));
      else options.notify?.(t("ui.ai_locked_notice"));
      return null;
    }
    const language = settings().language;
    ports.pendingSuggestions().delete(path);
    // A diagram job still running for the previous result of this note must not land on the new run.
    host.charts().abortCharts(path);
    const activeTasks = ports.activeTasks();
    const abortFromTaskModal = (): void => controller.abort();
    if (overrides.signal?.aborted) controller.abort();
    else overrides.signal?.addEventListener("abort", abortFromTaskModal, { once: true });
    activeTasks.set(path, controller);
    // Research replaces any previous progress; other requests leave an existing chart entry alone.
    const progress = host.startProgress(path, used.model, styleLabel, true);
    const releaseRun = (): void => {
      overrides.signal?.removeEventListener("abort", abortFromTaskModal);
      if (activeTasks.get(path) === controller) activeTasks.delete(path);
      handle.release();
    };
    const run = new ResearchRun(
      host,
      { path, options, note, used, controller, repo, language, treeRefs, progress, releaseRun },
      prelude.context
    );
    const fail = run.fail;
    const releaseStartup = (): void => {
      progress.end();
      releaseRun();
    };
    let startupStatusAttempted = false;
    try {
      startupStatusAttempted = true;
      const original = await readOriginal(run.context.updateMode ?? "merge", path, options);
      // A "fresh" write needs the file for its backup: when it cannot be read, stop before any AI call is spent.
      if ((run.context.updateMode ?? "merge") === "fresh" && original === null) {
        fail(t("ui.writeback_backup_failed"));
        releaseStartup();
        return null;
      }
      await host.stampRunning(path);
      await options.onStarted?.();
      run.raw = await snapshotRaw(original, path, options);
      if (controller.signal.aborted) {
        try {
          await host.settleRunning(repo, path, { status: note.status });
        } finally {
          releaseStartup();
        }
        return null;
      }
    } catch (error) {
      try {
        if (startupStatusAttempted) await host.settleRunning(repo, path, { status: note.status });
      } catch {
        /* Keep the startup error; the registered task still must be released. */
      } finally {
        releaseStartup();
      }
      throw error;
    }
    // Leave the mutation queue immediately: independent branches can run concurrently.
    const completion = run.complete(ports.stages && options.staged ? ports.stages() : undefined);
    const accepted = await Promise.race([run.accepted, completion.then(() => false)]);
    if (!accepted) {
      await completion;
      return null;
    }
    return { finished: completion };
  }

  /** Reads the note, resolves the model and style and builds the request; null (after telling the entry) when the topic has no task. */
  async prelude(
    path: string,
    options: ResearchStart,
    givenStyle: RunStyle | undefined,
    overrides: Partial<TaskContext>
  ): Promise<ResearchPrelude | null> {
    const repo = this.host.ports().repository()!;
    const note = await repo.readNote(path, options.map);
    const used = options.runOnce?.model.trim()
      ? await this.host.ports().resolveModel(path, options.map, options.runOnce)
      : { model: note.model, reasoning: note.reasoning };
    if (!(overrides.task ?? note.prompt)) {
      const message = t("ui.enter_a_question_or_task_for_ai_first");
      if (options.failed) options.failed(message);
      else options.notify?.(message);
      return null;
    }
    const outputLanguage = overrides.outputLanguage ?? this.host.ports().settings().language;
    let runStyle =
      givenStyle ??
      (options.resolveStyle
        ? await options.resolveStyle(outputLanguage)
        : this.host.ports().runStyle({ note, outputLanguage }));
    // The note's sections decide an "AI suggested" run, and the Detail can change between the caller's resolution and
    // here: resolve again from the Detail this run sends. A whole rewrite ("fresh" is set only by it) is not held to the
    // note's sections: the AI decides them again.
    const rewrite = overrides.updateMode === "fresh";
    if (
      runStyle.aiSections &&
      (runStyle.aiSections.forDetail !== note.detail || (rewrite && runStyle.aiSections.mode !== "decide"))
    )
      runStyle = this.host.ports().runStyle({ note, outputLanguage, ...(rewrite ? { rewrite } : {}) });
    const detailTemplate = runStyle.template;
    const anchorText = options.anchorContext?.(outputLanguage) || undefined;
    const mapTree = options.pipeline ? null : options.mapTree?.(instructionLanguageOf(outputLanguage));
    const context: TaskContext = withThinkingOrigin(
      {
        title: note.title,
        summary: summaryForPrompt(note.summary, outputLanguage),
        rules: "",
        detail: note.detail,
        task: note.prompt,
        ancestors: (await options.ancestors?.(outputLanguage)) ?? "",
        ...(options.ancestorPath ? { ancestorPath: await options.ancestorPath() } : {}),
        userTexts: options.userTexts?.() ?? "",
        // Only when there is text: a topic without anchors keeps the exact request it had before.
        ...(anchorText ? { anchorContext: anchorText } : {}),
        ...(mapTree ? { mapTree: mapTree.text } : {}),
        workingFindings: note.newFindings,
        sourceContext: "",
        mode: "task",
        researchMode: note.researchMode,
        researchDepth: "normal",
        visualMode: note.visualMode,
        ...(runStyle.toneText ? { toneText: runStyle.toneText } : {}),
        ...(options.usageMapPath ? { usageMapPath: options.usageMapPath } : {}),
        // Only a normal research asks for the preview: the picture-book pipeline writes its own text.
        ...(options.pipeline ? {} : { notePreview: true as const }),
        ...overrides,
        detailTemplate,
        ...runStyle.contextFields,
        // A run that asks for its own update mode (a whole rewrite from the map chat) wins over the style's.
        updateMode: plannedUpdateMode(overrides.updateMode ?? runStyle.updateMode, !!overrides.planBrief, note),
        addCharts: overrides.addCharts ?? true,
        // A plain research run may report that the card's claim-title does not hold (never the picture-book pipeline).
        ...(options.pipeline || (options.map && readBookPipeline(options.map).kind !== "absent")
          ? {}
          : { titleCheck: true as const })
      },
      note
    );
    const styleLabel =
      runStyle.recipe.source !== "kind" || runStyle.recipe.ref !== "builtin:general"
        ? runStyleLabelText(runStyle.label, this.host.ports().settings().language)
        : undefined;
    return { note, used, context, styleLabel, ...(mapTree ? { treeRefs: mapTree.refs } : {}) };
  }
}

/** What one research run holds between its steps. */
interface RunState {
  path: string;
  options: ResearchStart;
  note: Note;
  used: { model: string; reasoning?: ReasoningLevel };
  controller: AbortController;
  repo: RunRepository;
  language: UiLanguage;
  treeRefs?: Record<string, string>;
  progress: RunProgressHandle;
  releaseRun: () => void;
}

/** One research run after it started: the model call, the write, and the steps that follow the write (in that order). */
class ResearchRun {
  raw: RawSnapshot | null = null;
  exchangeId = "";
  afterWrite: (() => Promise<void>) | undefined;
  private requestAccepted = false;
  private resolveAccepted!: (accepted: boolean) => void;
  /** Resolves true once the AI accepted the request. */
  readonly accepted = new Promise<boolean>(resolve => {
    this.resolveAccepted = resolve;
  });
  private readonly path: string;
  private readonly options: ResearchStart;
  private readonly note: Note;
  private readonly used: { model: string; reasoning?: ReasoningLevel };
  private readonly controller: AbortController;
  private readonly repo: RunRepository;
  private readonly language: UiLanguage;
  private readonly treeRefs?: Record<string, string>;
  private readonly progress: RunProgressHandle;
  private readonly releaseRun: () => void;

  constructor(
    private readonly host: StartResearchHost,
    state: RunState,
    public context: TaskContext
  ) {
    ({
      path: this.path,
      options: this.options,
      note: this.note,
      used: this.used,
      controller: this.controller,
      repo: this.repo,
      language: this.language,
      treeRefs: this.treeRefs,
      progress: this.progress,
      releaseRun: this.releaseRun
    } = state);
  }

  readonly fail = (message: string): void => {
    if (this.options.failed) this.options.failed(message);
    else this.options.notify?.(message);
  };

  private readonly markAccepted = (): void => {
    if (this.requestAccepted) return;
    this.requestAccepted = true;
    this.resolveAccepted(true);
    this.options.accepted?.();
  };

  private readonly exchanges = (): RunExchanges | null | undefined =>
    this.host.ports().settings().aiExchangeLoggingEnabled ? this.host.ports().exchanges() : undefined;

  /** The model call, the write and the steps after it; settles when the run is over. */
  complete(stagePorts: StagePorts | undefined): Promise<void> {
    const { options, controller, progress } = this;
    // The book counts its calls and has its own retries.
    return (
      options.pipeline
        ? this.ask()
        : options.staged && stagePorts
          ? this.askStaged(options.staged, stagePorts)
          : (options.sendAgain ? retryForOthers : retryOverloaded)(controller.signal, () => this.ask())
    )
      .then(result => this.host.ports().mutate()(() => this.write(result)))
      .then(() => this.afterWrite?.())
      .catch(error => this.host.ports().mutate()(() => this.failed(error)))
      .finally(() => {
        progress.end();
        this.releaseRun();
        this.host.ports().refreshViews();
      })
      .catch(() => {});
  }

  private ask(request = this.context): Promise<AiResult> {
    const { used, controller, options, progress } = this;
    const observer = progress.observer ?? {};
    return this.host.ports().askModel(
      request,
      used.model,
      used.reasoning,
      controller.signal,
      id => {
        this.exchangeId = id;
      },
      this.markAccepted,
      undefined,
      steerObserver(observer, options.steer)
    );
  }

  // The fast flow: each of its calls has its own overload retry, so a busy server never repeats a look-up that is done.
  private async askStaged(staged: StagedResearch, ports: StagePorts): Promise<AiResult> {
    const { used, controller, progress } = this;
    const observer = progress.observer ?? {};
    const { markAccepted } = this;
    const settings = (): ReturnType<TopicRunPorts["settings"]> => this.host.ports().settings();
    const { signal } = controller;
    const write = (parts: Partial<TaskContext>): Promise<AiResult> => {
      // What follows the write (proofread, charts) reads the request without the looked-up material.
      this.context = { ...this.context, ...parts, lookup: undefined };
      return retryForOthers(signal, () => this.ask({ ...this.context, lookup: parts.lookup }));
    };
    const labelled = (label: FragmentPair, text: string | undefined): string =>
      text ? `${inLanguage(label, this.context.outputLanguage ?? settings().language)}:\n${text}` : "";
    const settled = await staged.look(
      (about, lookSignal) =>
        retryOverloaded(lookSignal, () =>
          ports.lookUp(
            {
              title: this.context.title,
              scope: [
                this.context.task,
                about.scope,
                labelled(LABEL_USER_TEXT, this.context.userTexts),
                labelled(LABEL_ANCHOR_CONTEXT, this.context.anchorContext),
                labelled(LABEL_FINDINGS, this.context.workingFindings)
              ]
                .filter(Boolean)
                .join("\n\n"),
              known: about.known,
              language: settings().language,
              ...(this.context.outputLanguage ? { contentLanguage: this.context.outputLanguage } : {}),
              ...(this.context.usageMapPath ? { usageMapPath: this.context.usageMapPath } : {}),
              researchDepth: this.context.researchDepth,
              pictures: this.context.visualMode === "on",
              videos: this.context.videoMode === "on"
            },
            used.model,
            used.reasoning,
            lookSignal,
            markAccepted,
            observer
          )
        ),
      signal
    );
    if (settled) {
      let draft: AiResult | undefined;
      try {
        draft = await write(settled);
      } catch (error) {
        // Too much was found for one writing request: this card goes the present way, nothing is cut.
        if (!isLookupOverBudget(error)) throw error;
      }
      let save = false;
      try {
        save = !!draft && (await staged.maySave(signal));
      } finally {
        if (draft && !save && this.exchangeId)
          this.exchanges()?.failed(
            this.exchangeId,
            t(signal.aborted ? "log.stopped_result_not_written" : "log.stale_result_not_written")
          );
      }
      if (draft && save) return draft;
    }
    return write(await staged.present(signal));
  }

  private async write(result: AiResult): Promise<void> {
    const { path, options, note, controller, repo, language, treeRefs, progress } = this;
    const settings = (): ReturnType<TopicRunPorts["settings"]> => this.host.ports().settings();
    // The answer is final (or about to be dropped): the unsaved preview goes away before anything is written.
    progress.end();
    const { note: latest, content: expectedContent } = repo.readNoteSnapshot
      ? await repo.readNoteSnapshot(path, options.map)
      : { note: await repo.readNote(path, options.map), content: undefined };
    // The late-result fence (the shared AI write gate): a topic locked while the AI ran gets nothing but its status back.
    const blocked = aiWriteGate({
      owned: !controller.signal.aborted,
      aiLocked: latest.aiLocked === true,
      readOnly: isAiCard(latest),
      identity: { read: noteIdentity(note), now: noteIdentity(latest) },
      version: { read: researchVersion(note, "running"), now: researchVersion(latest, latest.status) }
    });
    const locked = blocked.includes("ai_locked");
    const stale = blocked.includes("stale") || blocked.includes("identity_changed");
    if (blocked.length) {
      await this.host.settleRunning(repo, path, { status: note.status });
      if (this.exchangeId)
        this.exchanges()?.failed(
          this.exchangeId,
          t(stale && !locked ? "log.stale_result_not_written" : "log.stopped_result_not_written")
        );
      if (locked) this.fail(t("ui.ai_locked_notice"));
      else if (blocked.includes("read_only")) this.fail(t("ui.living_node_use_run_card"));
      else if (stale) {
        options.pipeline?.onDiscarded?.();
        this.fail(t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"));
      }
      return;
    }
    // "AI suggested" first research: the sections the AI wrote are the template of everything written below (the
    // canonical detail, the note update, the chart job). Without the flag this is the run's own context.
    const effective = result.decidedTemplate ?? this.context.detailTemplate;
    const writeContext: TaskContext =
      this.context.aiSections === "decide"
        ? { ...this.context, detailTemplate: effective, aiSections: undefined }
        : this.context;
    if (result.aiSectionsFallback) options.notify?.(t("ui.note_style_ai_sections_invalid"));
    // Write-back comes after the stale fence: the old Detail is `latest.detail`, which equals the one the run started with.
    const mode: WritebackMode = writeContext.updateMode ?? "merge";
    const writeLanguage = noteLanguageOf(this.context.outputLanguage ?? settings().language);
    // top gets the raw reply (new findings only); merge and fresh get the canonical Detail.
    // Images: "top" keeps the old Detail, so its images count as seen; a full rewrite replaces it, so only repeats
    // inside the new Detail are dropped.
    const aiDetail = intakeAiMarkdown(result.detail, {
      kind: "task-detail",
      seenImages: mode === "top" ? imageKeysIn(latest.detail) : undefined,
      compose: fresh => {
        let composed = mode === "top" ? fresh : canonicalDetail(fresh, writeLanguage, writeContext.detailTemplate);
        // "AI suggested" later research (or a note whose sections cannot be followed): the numbers and links the rewrite
        // dropped are put back from the Detail this run started from; the write is never refused for it.
        if (
          (this.context.aiSections === "follow" || this.context.aiSections === "general") &&
          mode === "merge" &&
          latest.detail.trim()
        ) {
          const kept = keepDroppedContent({
            oldDetail: latest.detail,
            newDetail: composed,
            summary: result.summary,
            references: visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language)),
            template: writeContext.detailTemplate ?? standardTemplate(writeLanguage),
            language: writeLanguage,
            linkOnly: !!writeContext.planBrief
          });
          composed = kept.detail;
          if (kept.restored > 0) options.notify?.(t("ui.note_style_restored_0", kept.restored));
        }
        return composed;
      }
    });
    const composed = await composeWrite({
      compose: this.host.ports().composeWriteback,
      mode,
      path,
      oldDetail: latest.detail,
      aiDetail,
      planned: !!writeContext.planBrief,
      summary: result.summary,
      template: writeContext.detailTemplate ?? standardTemplate(writeLanguage),
      language: writeLanguage,
      signal: controller.signal,
      hooks: options,
      raw: this.raw
    });
    if (!composed.ok) {
      await this.host.settleRunning(repo, path, { status: note.status });
      if (this.exchangeId) this.exchanges()?.failed(this.exchangeId, composed.message);
      if (composed.discarded) options.pipeline?.onDiscarded?.();
      this.fail(composed.message);
      return;
    }
    // Model text never makes a hidden callout (the stylesheet hides that type vault-wide); the pipeline writes its own after this.
    const patch: NotePatch = {
      ...(options.pipeline?.keepSummary ? {} : { summary: neutralizeText(result.summary) }),
      ...(result.preview && !options.pipeline ? { autoPreview: neutralizeText(result.preview) } : {}),
      detail: neutralizeText(composed.detail),
      aiDetail: mode === "fresh" ? "rewrite" : "result",
      visualReferences: neutralizeText(visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language))),
      newFindings: "",
      status: "completed",
      // The topic remembers the mode of its latest research (Quick is stored as local).
      ...(this.context.researchMode ? { researchMode: this.context.researchMode } : {}),
      // A brief (overview) research marks its note; a standard one removes the mark, in this same write.
      researchOverview: this.context.researchDepth === "fast",
      // A Standard research that retrieved from the web records when (only that key; the URLs are not stored).
      ...(result.retrievals ? { researchRetrievedAt: new Date().toISOString() } : {}),
      ...(mode === "top" ? { detailFormatIssues: [] } : formatIssuesPatch(result.formatIssues, language)),
      // A title-check run replaces the old suggestion, or removes it when this run has none; the title is the one just read
      // (the write is guarded, so a title edited meanwhile means nothing is written at all).
      ...(this.context.titleCheck
        ? { titleSuggestion: titleSuggestionToStore(result.titleSuggestion, latest.title) }
        : {})
    };
    const writeOptions = { detailTemplate: writeContext.detailTemplate, newVisualReferences: true };
    const guard = options.pipeline;
    // A refusal by the pipeline's own `finalize` (no chapter text, unsafe body) is not a stale topic: it is logged as what it is.
    let refused = false;
    const markDiscarded = (message: string) => {
      if (this.exchangeId) this.exchanges()?.failed(this.exchangeId, message);
    };
    if (guard) {
      // The pipeline's write: the file must still be the text the run left, the run must still be current, and the text
      // is cleaned inside the write. Without the guarded write nothing is saved (never the unguarded path).
      const outcome = repo.updateNoteGuarded
        ? await repo.updateNoteGuarded(path, patch, {
            ...writeOptions,
            rejectAiCard: true,
            expectedContent: this.raw?.started ?? expectedContent,
            authorize: current => !controller.signal.aborted && guard.authorize(current),
            finalize: guard.finalize
              ? (content: string) => {
                  const final = guard.finalize(content);
                  if (final === null) refused = true;
                  return final;
                }
              : guard.finalize
          })
        : "discarded";
      if (outcome === "discarded") {
        await this.host.settleRunning(repo, path, { status: note.status });
        const rule = refused ? guard.refusal?.() : "";
        markDiscarded(
          t(refused ? "log.result_refused_not_written" : "log.stale_result_not_written") + (rule ? ` (${rule})` : "")
        );
        options.pipeline?.onDiscarded?.();
        this.fail(t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"));
        return;
      }
    } else {
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (repo.updateNoteGuarded) {
        const outcome = await repo.updateNoteGuarded(path, patch, {
          ...writeOptions,
          rejectAiCard: true,
          expectedContent: this.raw?.started ?? expectedContent,
          authorize: () => !controller.signal.aborted
        });
        if (outcome === "discarded") {
          await this.host.settleRunning(repo, path, { status: note.status });
          const stopped = controller.signal.aborted;
          markDiscarded(t(stopped ? "log.stopped_result_not_written" : "log.stale_result_not_written"));
          this.fail(
            t(
              stopped
                ? "ui.research_stopped_existing_content_was_preserved"
                : "ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"
            )
          );
          return;
        }
      } else await repo.updateNote(path, patch, { ...writeOptions, rejectAiCard: true });
    }
    const saved = await repo.readNote(path, options.map);
    // First: the cross proofread that `onWritten` may start must not be given a figure this note does not hold.
    const absent = options.staged?.saved(saved) ?? [];
    if (absent.length) result.figures = result.figures?.filter(figure => !absent.includes(figure.name.trim()));
    options.onWritten?.({ before: { ...latest, status: note.status }, after: saved });
    // Only a result that was really written leaves proposals; a failure to keep them never fails the research.
    if (treeRefs && result.treeProposals?.length)
      try {
        options.onTreeProposals?.(result.treeProposals, treeRefs);
      } catch (error) {
        console.error("Visual Agent Map tree proposals", error);
      }
    if (this.exchangeId) this.exchanges()?.completed(this.exchangeId);
    this.host.ports().clearOtherHistory(options.origin);
    // What follows the written note runs outside the mutation queue: the proofread's calls are long.
    this.afterWrite = () => this.finish({ saved, result, composed, mode, writeContext });
  }

  /** After the write: the proofread, the picture search, then the charts, in that order. */
  private async finish(input: {
    saved: Note;
    result: AiResult;
    composed: { record: WritebackRecord };
    mode: WritebackMode;
    writeContext: TaskContext;
  }): Promise<void> {
    const { path, options, used, controller } = this;
    const { saved, result, composed, mode, writeContext } = input;
    const settings = (): ReturnType<TopicRunPorts["settings"]> => this.host.ports().settings();
    let written = saved;
    // The book (`pipeline`), Quick and a host without the port run no proofread.
    const proofPorts = this.host.ports().proof?.();
    if (!options.pipeline && proofPorts && this.context.mode === "task" && this.context.researchDepth !== "fast") {
      // 校對中: the note is already written and readable; the entry ends with the proofread, on success, failure and Stop.
      const proofId = this.host.guard().nextProgressId("proof");
      const shown = this.host.ports().progress();
      shown?.begin(path, proofId, Date.now(), used.model);
      shown?.stage(path, proofId, "proof", Date.now());
      try {
        result.proof = await this.host.proof().proofread({
          path,
          saved,
          result,
          context: this.context,
          model: used.model,
          reasoning: used.reasoning ?? "auto",
          language: this.context.outputLanguage ?? settings().language,
          template: writeContext.detailTemplate,
          record: mode === "top" ? composed.record : undefined,
          options,
          controller,
          ports: proofPorts,
          written: after => {
            written = after;
          }
        });
      } finally {
        shown?.end(path, proofId);
      }
    }
    // The picture search: only when the setting is on for this run (a "no images" this time makes it off), the book never, and
    // only when the saved note has no working picture. One search, no retry; every depth, Brief included.
    const imagePorts = this.host.ports().image?.();
    if (
      !options.pipeline &&
      imagePorts &&
      this.context.visualMode === "on" &&
      !this.host.image().picturesIn(written.detail, path).local
    ) {
      const imageId = this.host.guard().nextProgressId("image");
      const shown = this.host.ports().progress();
      shown?.begin(path, imageId, Date.now(), used.model);
      shown?.stage(path, imageId, "image", Date.now());
      try {
        result.image = await this.host.image().findImage({
          path,
          saved: written,
          model: used.model,
          template: writeContext.detailTemplate,
          options,
          controller,
          ports: imagePorts,
          admission: this.context.admission,
          written: after => {
            written = after;
          }
        });
      } finally {
        shown?.end(path, imageId);
      }
    }
    // Stop during the proofread or the picture search ends this card's AI work: no chart call starts after it.
    if (!controller.signal.aborted)
      options.queueCharts?.({
        path,
        saved: written,
        context: writeContext,
        detail: written.detail,
        formatIssues: mode === "top" ? [] : result.formatIssues,
        model: used.model,
        language: this.context.outputLanguage ?? settings().language,
        template: writeContext.detailTemplate,
        ...(mode === "top" ? chartGuard(mode, composed.record) : {})
      });
    options.done?.(result);
  }

  /** The run failed or was stopped: the note gets its status back and the entry hears of it. */
  private async failed(error: unknown): Promise<void> {
    const { path, options, note, controller, repo, progress } = this;
    progress.end();
    if (options.pipeline && isBudgetExhausted(error)) {
      // Not a failure of the note: it keeps its old status and gets no error text.
      await this.host.settleRunning(repo, path, { status: note.status });
      options.pipeline.onBudgetExhausted();
      return;
    }
    if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
      await this.host.settleRunning(repo, path, { status: note.status });
      this.fail(t("ui.research_stopped_existing_content_was_preserved"));
      return;
    }
    console.error("Visual Agent Map AI task", error);
    if (
      this.exchangeId &&
      this.exchanges()
        ?.getEntries()
        .find(item => item.id === this.exchangeId)?.status === "parsed"
    )
      this.exchanges()?.failed(
        this.exchangeId,
        t("log.topic_write_failed_0", error instanceof Error ? error.message : String(error))
      );
    await this.host.settleRunning(repo, path, {
      status: options.pipeline?.keepStatusOnFailure ? note.status : "error",
      lastError: failureReason(error)
    });
    this.fail(this.host.ports().recordFailure(t("log.ai_task_failed"), error));
  }
}
