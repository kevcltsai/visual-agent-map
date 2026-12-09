import { errorMessage } from "../../../core/error-message";

import { instructionLanguageOf, t } from "../../../i18n";
import { Notice, setIcon } from "obsidian";
import { type ReferenceGroup } from "../../../ai/reference-materials";
import { livingShownValidity } from "../living-node-freshness";
import {
  planResearchAll,
  splitResearchAll,
  hasResearchedBasis,
  joinChains,
  joinKnowledge,
  researchAllMenu,
  runResearchAll,
  type ResearchAllLeafOutcome,
  type ResearchAllPlanOutcome,
  type ResearchAllPorts,
  type ResearchAllResult
} from "../research-all";
import { supportOf } from "../question-plan";
import { knowledgeBrief } from "../../../core/steps/task/fragments";
import { type MapDocument, type MapNode } from "../../../map-model";
import { researchTopicTask } from "../steps/fragments";
import { type ResearchStart } from "../topic-run";
import { buildKnowledgeOutline, type PlanNode } from "../subtree-plan";
import { errorNotice } from "../note-style-picker";
import type { AiResult, TaskContext } from "../../../ai/types";
import { researchBatchCalls, researchCardCalls, type ResearchCallBasis } from "../../../core/research-calls";
import { type ChatResearchOutcome, type ChatWorkTopic } from "../map-chat-chain-run";
import { MapChatTurnRecord } from "../map-chat-turn-record";
import { MultiResearchModal } from "../multi-research-modal";
import { isAiCard } from "../prompt-run";
import { type ResearchRequestWithReferences } from "../chat-research-sources";
import {
  batchPlanModes,
  groupByRoot,
  planBatchTrees,
  plannedCardCount,
  type ResearchPlanSession
} from "../../../core/research-plan";
import { openTreePicker, pickedFirst, pickableTrees } from "../tree-picker";
import type { ResearchProgress } from "../research-progress";
import {
  KnowledgeChecks,
  ResearchFlow,
  citedWaits,
  type CardWatch,
  type CrossPorts,
  type StagedParent
} from "../research-flow";
import { MAX_BATCH_CONCURRENCY, type CardRun } from "../expansion-batch";
import { TaskOptions } from "../modals";
import { researchWebLines, ResearchWebTally } from "../view-shared";
import { researchMediaLine } from "../view-shared";
import { TASK_PROGRESS_PREFIX } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** Research from the map: shallow and multi research, research all, its progress and stage display. Moved out of view.ts (PR #276). */
export class ResearchController {
  constructor(private readonly view: VisualAgentMapView) {}

  /**
   * This conversation has started web research (a `research_standard` that really began, the first card of a batch included);
   * only a new conversation clears it, and a restored record sets it again. Any turn of it may read web text (decision #17).
   */
  chatStartedResearch = false;
  /** The record conversation whose file already carries the `research_started` mark (kept apart from the flag: the record may have been off when research began). */
  chatResearchMarkedIn: string | null = null;
  /** Speaks a stage (or the slow notice) once, when it changes. The streaming preview never goes through here. */
  announceResearchStage(path: string): void {
    const node = this.view.map?.nodes.find(item => item.path === path);
    this.view.announceStage(path, (node && this.view.notes.get(node.id)?.title) ?? path);
  }
  researchSig(progress: ResearchProgress | undefined): string {
    return progress
      ? [progress.stage, progress.query ?? "", progress.slow ? 1 : 0, progress.resend ? 1 : 0].join("|")
      : "";
  }
  researchStageText(progress: ResearchProgress, withQuery = true): string {
    const stage = this.researchStageName(progress, withQuery);
    const withModel = progress.model
      ? t("ui.progress_stage_with_model_0_1", stage, this.view.plugin.modelLabel(progress.model))
      : stage;
    return progress.style ? `${withModel} · ${progress.style}` : withModel;
  }
  researchStageName(progress: ResearchProgress, withQuery = true): string {
    switch (progress.stage) {
      case "searching":
        return progress.query && withQuery
          ? t("ui.research_stage_searching_0", progress.query)
          : t("ui.research_stage_searching");
      case "reading":
        return t("ui.research_stage_reading");
      case "writing":
        return t("ui.research_stage_writing");
      case "charts":
        return t("ui.research_stage_charts");
      case "proof":
        return t("ui.research_stage_proof");
      case "image":
        return t("ui.research_stage_image");
      default:
        return t("ui.research_stage_waiting");
    }
  }
  researchElapsedText(startedAt: number): string {
    const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    // The stage is a separate element (the screen-reader announcement), so only the separator and the clock are here.
    return t("ui.aim_stage_with_elapsed_0_1", "", clock);
  }
  trackResearchElapsed(element: HTMLElement, startedAt: number): void {
    this.view.researchElapsed.set(element, startedAt);
    if (this.view.researchTick === null) this.view.researchTick = window.setInterval(() => this.tickResearch(), 1000);
  }
  /** One-second tick: rewrite only the elapsed texts, never the cards; stops when none is left on screen. */
  tickResearch(): void {
    for (const [element, startedAt] of [...this.view.researchElapsed]) {
      if (this.view.closed || !element.isConnected) this.view.researchElapsed.delete(element);
      else element.setText(this.researchElapsedText(startedAt));
    }
    if (!this.view.researchElapsed.size && this.view.researchTick !== null) {
      window.clearInterval(this.view.researchTick);
      this.view.researchTick = null;
    }
  }
  onResearchProgress(path: string): void {
    if (this.view.closed || !this.view.map || !this.view.stageEl) return;
    if (path.startsWith(TASK_PROGRESS_PREFIX)) {
      const kind =
        path === this.view.taskProgressKey("integration")
          ? "integration"
          : path === this.view.taskProgressKey("merge")
            ? "merge"
            : null;
      if (!kind) return;
      this.view.paintTaskPreview(path);
      // The labels end in punctuation ("Merging:", "…") that the "{0}: {1}" announcement would double.
      this.view.announceStage(
        path,
        t(kind === "integration" ? "ui.integration_running" : "ui.merge_bar_title").replace(/\s*[:：…]+\s*$/u, "")
      );
      if (this.researchSig(this.view.plugin.researchProgress.get(path)) !== (this.view.researchSigs.get(path) ?? ""))
        this.scheduleResearchRender();
      return;
    }
    if (!this.view.map.nodes.some(node => node.path === path)) return;
    this.paintHoverResearch();
    this.view.paintCardPreview(path);
    this.view.paintCardSources(path);
    this.announceResearchStage(path);
    const progress = this.view.plugin.researchProgress.get(path);
    const sig = this.researchSig(progress);
    const drawn = this.view.researchSigs.get(path) ?? "";
    if (sig !== drawn && !this.view.paintCardStage(path, progress, drawn, sig)) this.scheduleResearchRender();
  }
  scheduleResearchRender(): void {
    if (this.view.researchRenderTimer !== null) return;
    this.view.researchRenderTimer = window.setTimeout(() => {
      this.view.researchRenderTimer = null;
      if (this.view.closed) return;
      // Like AIM progress: never interrupt a drag or an open input; try again shortly instead.
      const typing = this.view.typingInField();
      if (this.view.dragging || typing) this.scheduleResearchRender();
      else this.view.renderPreservingFocus();
    }, 150);
  }
  /** Plain text only (never Markdown): the answer being written, which nothing has saved yet. */
  paintHoverResearch(): void {
    const hover = this.view.hoverResearch;
    if (!hover || !this.view.hoverCard) return;
    const preview = this.view.plugin.researchProgress?.get(hover.path)?.preview;
    hover.block.hidden = !preview;
    hover.summary.setText(preview?.summary ?? "");
    hover.detail.setText(preview?.detailTail ?? "");
    hover.detail.hidden = !preview?.detailTail;
  }
  /** Researched topics, plus Living Node cards whose result is current and valid; a card that needs a rerun does not count. */
  researchedCount(): number {
    return (this.view.map?.nodes ?? []).filter(node => {
      const note = this.view.notes.get(node.id);
      if (note?.status === "completed") return true;
      return (
        !!note &&
        isAiCard(note) &&
        livingShownValidity(this.view.livingValidity.get(node.id), note.livingNode?.damaged) === "valid"
      );
    }).length;
  }
  renderResearchProgress(parent: HTMLElement): void {
    const nodes = this.view.map?.nodes ?? [];
    const done = this.researchedCount();
    const progress = parent.createDiv("vam-research-progress");
    progress.setAttr("role", "progressbar");
    progress.setAttr("aria-valuemin", "0");
    progress.setAttr("aria-valuemax", String(nodes.length));
    progress.setAttr("aria-valuenow", String(done));
    progress.setAttr("aria-label", t("ui.research_progress_0_of_1", done, nodes.length));
    progress.createSpan({
      cls: "vam-research-progress-label",
      text: t("ui.research_progress_0_of_1", done, nodes.length)
    });
    const fill = progress.createDiv("vam-research-progress-track").createDiv("vam-research-progress-fill");
    fill.style.width = `${nodes.length ? (done / nodes.length) * 100 : 0}%`;
    const running = nodes.filter(
      node => this.view.plugin.topicRuns.isBusy(node.path) || this.view.plugin.quickExpandPending?.has(node.path)
    ).length;
    if (running) progress.createSpan({ cls: "vam-status vam-status-running", text: t("ui.researching_0", running) });
  }
  /**
   * The toolbar's 「⚗ 全部研究」 beside 全部執行 (owner 2026-12-03, moved out of ⋯): it starts the run at once (no web choice: the AI
   * decides); while it runs it is 「■ 停止全部研究」.
   */
  renderResearchAllButton(parent: HTMLElement): void {
    if (!this.view.map) return;
    const proofing = this.view.proofRuns.isRunning(this.view.treeProofCtl.treeProofKey());
    const running = proofing || this.view.researchAllRuns.isRunning(this.researchAllKey());
    const button = parent.createEl("button", { cls: "vam-research-all vam-header-wide", attr: { type: "button" } });
    // While 全部校對 runs this key is its progress, and a press stops it.
    const label = proofing
      ? this.view.proof?.total
        ? t("ui.tree_proof_running_0_1", this.view.proof.done, this.view.proof.total)
        : t("ui.tree_proof_running")
      : t(running ? "ui.research_all_stop" : "ui.research_all");
    setIcon(button.createSpan("vam-run-all-icon"), running ? "square" : "flask-conical");
    // The word hides in a pane under 900px (only the icon stays, the toolbar keeps one row); the name stays for the tooltip.
    button.createSpan({ cls: "vam-research-all-label", text: label });
    button.setAttr("aria-label", label);
    button.setAttr("title", label);
    if (running) button.addClass("is-running");
    if (!running && this.view.zonesAllowed()) {
      // The arrow beside it opens 全部校對 (with the number of cards the user changed).
      const more = this.view.iconButton(parent, "chevron-down", t("ui.tree_proof_more"), event =>
        this.view.treeProofCtl.openTreeProofMenu(event, more)
      );
      more.addClass("vam-research-all-more");
      more.addClass("vam-header-wide");
    }
    button.addEventListener("click", () => {
      if (this.view.proofRuns.isRunning(this.view.treeProofCtl.treeProofKey())) {
        this.view.treeProofCtl.stopTreeProof();
        return;
      }
      // Looked at again on the press: the run may have ended since the header was drawn.
      if (researchAllMenu(this.view.researchAllRuns.isRunning(this.researchAllKey()))[0]?.kind === "stop") {
        this.stopResearchAll();
        return;
      }
      this.pressResearchAll(button);
    });
  }
  /**
   * 全部研究 pressed: one tree (or none to choose from) starts at once; two or more open the picker under `anchor`. `proof`: the same
   * steps for 全部校對 (it is not offered where the trees get no areas).
   */
  pressResearchAll(anchor: HTMLElement, proof = false): void {
    if (!this.view.map || (proof && (!this.view.zonesAllowed() || this.view.treeProofCtl.treeProofBlocked()))) return;
    this.view.treePicker?.pop.close();
    const trees = pickableTrees(
      this.view.subtreePlanNodes(),
      id => this.view.isQuestionRootId(id),
      id => this.view.isFinalQuestionId(id)
    );
    const start = (roots?: readonly string[]): void =>
      void (proof ? this.view.treeProofCtl.startTreeProof(roots) : this.startResearchAll(roots));
    if (trees.length < 2) {
      start();
      return;
    }
    const host = this.view.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.view.contentEl;
    const mapId = this.view.map.id;
    const { selected, multiSelected } = this.view.selection.state;
    const picked = pickedFirst(
      this.view.subtreePlanNodes(),
      trees,
      multiSelected.size ? multiSelected : selected ? [selected] : []
    );
    const pop = openTreePicker(host, anchor, {
      title: t(proof ? "ui.tree_proof_pick_title" : "ui.research_all_pick_title"),
      buttonText: t(proof ? "ui.tree_proof_pick_start" : "ui.research_all_pick_start"),
      trees,
      picked,
      onStart: roots => start(roots),
      onPick: roots => {
        if (this.view.treePicker?.pop !== pop) return;
        this.view.treePicker = { mapId, pop, picked: new Set(roots) };
        this.view.markPickedZones();
      },
      onClose: () => {
        if (this.view.treePicker?.pop !== pop) return;
        this.view.treePicker = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
        this.view.markPickedZones();
      }
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (
        target &&
        !pop.el.contains(target) &&
        !anchor.contains(target) &&
        !this.researchAllButtons().some(b => b.contains(target))
      )
        pop.close();
    };
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.view.treePicker = { mapId, pop, picked: new Set(picked) };
    this.view.markPickedZones();
    this.view.placeTreePicker();
  }
  /** The toolbar's 全部研究 button and ⋯ (a click on them is not "outside" the picker). */
  researchAllButtons(): HTMLElement[] {
    const found: HTMLElement[] = [];
    this.view.contentEl
      .querySelectorAll?.<HTMLElement>(".vam-research-all, .vam-research-all-more, .vam-map-actions-button")
      .forEach(el => found.push(el));
    return found;
  }
  /** A topic waiting in a batch (multi-topic or shallow research) for a free slot; it is not running yet. */
  isResearchQueued(node: MapNode): boolean {
    return (
      !this.view.plugin.topicRuns.isBusy(node.path) && !!this.view.plugin.expansionCoordinator?.isQueued(node.path)
    );
  }
  /** `noticeGate` is the caller's gate when it already told the user about an unreadable template block. */
  async startShallowResearch(
    parent: MapNode,
    children: MapNode[],
    options: TaskOptions,
    noticeGate?: { shown: boolean }
  ): Promise<void> {
    const signal = options.signal;
    // Everything that depends on the map as it is when the batch starts is taken before the sources are read.
    const languageSource = this.view.batchLanguageSource();
    const placed = new Map<string, { x: number; y: number }>();
    for (const child of children) {
      const node = this.view.map?.nodes.find(item => item.id === child.id);
      if (node) placed.set(node.id, { x: node.x, y: node.y });
    }
    let respaced = false;
    const gate = noticeGate ?? { shown: false };
    this.view.plugin.quickExpandPending.add(parent.path);
    // The map's sources are read once before the batch starts and go to every child; too large for one request, they are condensed once.
    const sources = await this.view.batchSources(
      options.referenceGroups ?? [],
      children.length,
      options.runOnce?.model ?? this.view.currentModelId(),
      signal
    );
    // The overview of a newly expanded card is always the brief research (its note gets `research-overview`).
    const pendingOptions = this.researchChoices({ ...options, researchDepth: "fast", referenceGroups: sources.groups });
    return this.view.plugin.expansionCoordinator.start(
      parent.path,
      children,
      // Charts follow the research depth like every research entry (see researchChild): "fast" adds none.
      async (child, batchSignal, accepted) =>
        this.researchChild(
          child,
          batchSignal,
          accepted,
          { ...pendingOptions, sharedReferenceCondense: sources.sharedCondense },
          true,
          undefined,
          gate,
          languageSource
        ),
      () => {
        const state = this.view.plugin.expansionBatches.get(parent.path);
        if (state?.status === "running") this.view.plugin.quickExpandPending.add(parent.path);
        else this.view.plugin.quickExpandPending.delete(parent.path);
        if (state && state.status !== "running" && !respaced) {
          respaced = true;
          void this.view
            .respaceBatch(parent, placed)
            .catch(() => undefined)
            .then(() => {
              if (!this.view.closed) this.view.render();
            });
          return;
        }
        this.view.render();
      },
      signal
    );
  }
  /** What decides the AI calls of a researched card as the settings are now (`once`: this request's own words for pictures win). */
  researchCallBasis(once: Partial<Pick<TaskOptions, "visualMode">> = {}, ids?: Iterable<string>): ResearchCallBasis {
    const { addDiagramsAfterResearch } = this.view.plugin.settings;
    return {
      depth: "normal",
      diagrams: addDiagramsAfterResearch,
      images: (once.visualMode ?? this.view.modeOptions().visualMode) === "on",
      countRepair: this.view.stylesMayRepairCounts(ids)
    };
  }
  async researchChild(
    child: MapNode,
    batchSignal: AbortSignal,
    accepted: () => void,
    choices: TaskOptions,
    charts = true,
    onResult?: (result: AiResult) => void,
    gate?: { shown: boolean },
    languageSource?: Pick<MapDocument, "title" | "outputLanguage">,
    book?: { pipeline: NonNullable<ResearchStart["pipeline"]>; request: Partial<TaskContext>; template?: string },
    /** The research plan's text for this card and the figure names it owns (a planned batch only). */
    plan?: { brief: string; figureNames: readonly string[]; userText?: string },
    /** A card of the fast flow: its brief comes with its stages. */
    staged?: ResearchStart["staged"],
    /** A planned batch with a cross proofread: it hears the saved note and starts the charts. */
    watch?: CardWatch
  ): Promise<"written" | undefined> {
    const note = await this.view.plugin.repo.readNote(child.path, this.view.map ?? undefined);
    const outputLanguage = choices.outputLanguage ?? this.view.batchCardLanguage(languageSource, note);
    const runStyle = await this.view.detailTemplateFor(child, choices.noteStyle, gate, outputLanguage, book?.template);
    let started = false;
    let failure: string | undefined;
    let written = false;
    const handle = await this.view.runAgent(
      child,
      result => {
        written = true;
        onResult?.(result);
      },
      message => {
        failure = message;
      },
      {
        runStyle,
        rules: "",
        referenceGroups: choices.referenceGroups ?? [],
        referenceDelivery: "direct",
        ...(choices.preparedReferenceFindings !== undefined
          ? { preparedReferenceFindings: choices.preparedReferenceFindings }
          : {}),
        ...(choices.sharedReferenceCondense ? { sharedReferenceCondense: choices.sharedReferenceCondense } : {}),
        signal: batchSignal,
        outputLanguage,
        researchMode: choices.researchMode,
        researchDepth: choices.researchDepth,
        visualMode: choices.visualMode,
        ...(choices.videoMode ? { videoMode: choices.videoMode } : {}),
        mapAiMode: choices.mapAiMode,
        ...(choices.searchOptional ? { searchOptional: true } : {}),
        // Every research entry: depth "fast" adds no charts; "normal" and "deep" follow the diagrams setting (chartEligible).
        addCharts: charts && choices.researchDepth !== "fast",
        // A whole rewrite the user asked for: this run replaces the note (backup first) instead of the style's update mode.
        ...(choices.updateMode
          ? { updateMode: choices.updateMode }
          : choices.rewrite
            ? { updateMode: "fresh" as const }
            : {}),
        ...(plan?.brief ? { planBrief: plan.brief } : {}),
        ...(plan?.userText ? { planUserText: plan.userText } : {}),
        ...(plan?.figureNames.length ? { planFigureNames: [...plan.figureNames] } : {}),
        ...(book?.request ?? {}),
        task: [note.prompt || researchTopicTask(outputLanguage, note.title), choices.requirements]
          .filter(Boolean)
          .join("\n\n")
      },
      () => {
        started = true;
        accepted();
      },
      choices.runOnce,
      undefined,
      book?.pipeline,
      staged,
      watch,
      !!plan
    );
    if (!started || !handle) throw new Error(failure ?? t("ui.shallow_research_did_not_start"));
    await handle.finished;
    if (failure && !batchSignal.aborted) throw new Error(failure);
    // A card whose note was written counts as done even when Stop came during its proofread.
    return written ? "written" : undefined;
  }
  multiResearchKey(): string {
    return `multi-research:${this.view.path}`;
  }
  researchAllKey(): string {
    return `research-all:${this.view.path}`;
  }
  /** The coordinator key of 全部研究's leaf batch: its own, so stopping it never touches the user's own multi-research batch. */
  researchAllLeafKey(after = false): string {
    return `research-all-leaves${after ? "-after" : ""}:${this.view.path}`;
  }
  /** The coordinator key of 全部研究's knowledge-tree batch: its own, beside the leaf batch of the question trees. */
  researchAllKnowledgeKey(): string {
    return `research-all-knowledge:${this.view.path}`;
  }
  /** The batches of 全部研究: the question trees that run at once, those that start after the knowledge trees, and the knowledge trees. */
  researchAllBatchKeys(): string[] {
    return [this.researchAllLeafKey(), this.researchAllLeafKey(true), this.researchAllKnowledgeKey()];
  }
  /** Stops 全部研究 on this map: the chain's controller, and its own leaf batch through the coordinator (processes killed, nothing written after). */
  stopResearchAll(): void {
    this.view.researchAllRuns.stop(this.researchAllKey());
    for (const key of this.researchAllBatchKeys()) this.view.plugin.expansionCoordinator?.stop(key);
  }
  /** 全部研究 (map level): unresearched leaves of every tree through multi-research, then each parent bottom-up, each root last. */
  async startResearchAll(roots?: readonly string[]): Promise<void> {
    if (!this.view.map || this.view.closed) return;
    if (this.view.proofRuns.isRunning(this.view.treeProofCtl.treeProofKey())) {
      new Notice(t("ui.research_all_blocked_by_proof"));
      return;
    }
    const key = this.researchAllKey();
    const controller = this.view.researchAllRuns.begin(key);
    if (!controller) {
      new Notice(t("ui.research_all_already_running"));
      return;
    }
    // The toolbar key turns into 「■ 停止全部研究」 now, and back when the run ends.
    this.view.render();
    const mapPath = this.view.path;
    const mapId = this.view.map.id;
    const languageSource = this.view.batchLanguageSource();
    const live = (): boolean => !this.view.closed && this.view.path === mapPath && this.view.map?.id === mapId;
    // Older notes the planned parents' integrations read as summaries only.
    let summaryOnly = 0;
    // Two flows: the question trees keep the chain below; every card of a knowledge tree is written at once from one outline.
    const split = splitResearchAll(
      this.view.subtreePlanNodes(),
      this.view.basisRelations(),
      id => this.view.isQuestionRootId(id),
      roots
    );
    // One usage notice per model for the leaves; with no leaf to research, the parents' model asks once.
    const run = async (): Promise<void> => {
      const reportProposals = this.view.treeProposalsReporter();
      // The leaf batches' web tally, added up: research all posts the one notice, so the web lines belong in it.
      const web: ResearchWebTally = { searches: 0 };
      const addWeb = (settled: ResearchWebTally): void => {
        web.searches += settled.searches;
        if (settled.media) web.media = settled.media;
        if (settled.proof) (web.proof ??= []).push(...settled.proof);
        if (settled.image) (web.image ??= []).push(...settled.image);
      };
      let referenceGroups: ReferenceGroup[] = [];
      try {
        referenceGroups = await this.view.readMapSourceGroups(controller.signal);
      } catch {
        // A stop (or a read failure) while the sources are read: no sources; the chain halts on the signal below.
      }
      if (controller.signal.aborted) return void new Notice(t("ui.research_all_stopped_0_1_2", 0, 0, 0));
      // The cards this run wrote on the cards below them; they are marked when it ends.
      const writtenIds = new Set<string>();
      const settledIds = (outcome: ChatResearchOutcome): string[] =>
        outcome.kind === "settled"
          ? (outcome.topics ?? []).filter(topic => topic.status === "succeeded").map(topic => topic.id)
          : [];
      // The knowledge trees' cards, from one outline taken now; the cards that cannot be written are counted skipped.
      const outline = this.view.subtreePlanNodes();
      const blockedCards = split.knowledgeIds.filter(id => {
        const node = this.view.map?.nodes.find(item => item.id === id);
        return !node || !!this.view.aiLockReason("write", [id]) || this.view.topicChat.topicChatBusy(node);
      }).length;
      const knowledge: Promise<ResearchAllLeafOutcome> = split.knowledgeIds.length
        ? new Promise<ResearchAllLeafOutcome>(resolve => {
            void this.startMultiResearch(
              {
                requirements: "",
                ...(split.knowledgeIds.length >= 2 ? { rewrite: true } : {}),
                ...(referenceGroups.length ? { referenceGroups } : {})
              },
              undefined,
              addWeb,
              outcome => {
                for (const id of settledIds(outcome)) writtenIds.add(id);
                resolve(
                  outcome.kind === "settled"
                    ? {
                        kind: "settled",
                        succeeded: outcome.succeeded,
                        failed: outcome.failed,
                        stopped: outcome.stopped
                      }
                    : { kind: "not_started" }
                );
              },
              controller.signal,
              undefined,
              split.knowledgeIds,
              this.researchAllKnowledgeKey(),
              { outline }
            );
          })
        : Promise.resolve({ kind: "not_started" });
      // One chain of question trees, with its own plan and leaf batch.
      const chain = async (chainRoots: string[], after: boolean): Promise<ResearchAllResult> => {
        // The research plan of this run: made once by the plan port, shared by the leaf batches and the parents' integrations, and
        // ended however the run ends.
        let session: ResearchPlanSession | undefined;
        // Two or more cards in the run replace their old text, leaves and parents alike (see runMultiResearch).
        let rewrite = false;
        // Two plan blocks in any card of the run (research or integrate) or in its root stop it before any planning or AI call.
        const preflight = async (
          cards: { research: string[]; integrate: string[] },
          planSignal: AbortSignal
        ): Promise<ResearchAllPlanOutcome> => {
          const ids = [...cards.research, ...cards.integrate];
          rewrite = ids.length >= 2;
          return (await this.view.twoBlocksStop(ids, planSignal))
            ? { kind: "failed", cards: ids.length }
            : { kind: "planned" };
        };
        const ports: ResearchAllPorts = {
          roots: chainRoots,
          preflight,
          plan: async (cards, planSignal) => {
            let outcome: ResearchAllPlanOutcome = { kind: "planned" };
            // The usage notice comes first (once per model: the batches after it do not ask again).
            const confirmed = await this.view.plugin.confirmAiUsage(this.view.currentModelId(), async () => {
              const tree = this.view.subtreePlanNodes();
              const ids = [...cards.research, ...cards.integrate];
              const stopped = await preflight(cards, planSignal);
              if (stopped.kind === "failed") {
                outcome = { kind: "failed", cards: plannedCardCount(tree, ids) };
                return;
              }
              try {
                session = await planBatchTrees(
                  this.view.plugin.researchPlan,
                  {
                    nodes: tree,
                    describe: id => this.view.describeForReview(id),
                    modes: batchPlanModes(
                      tree,
                      ids,
                      new Set(tree.filter(item => item.researched).map(item => item.id))
                    ),
                    requirements: "",
                    userWords: [],
                    base: this.view.planRequestBase(this.view.currentModelId(), this.view.batchLanguageSource()),
                    blocks: this.view.planBlockPorts(planSignal)
                  },
                  planSignal
                );
                this.view.noticePlanUnsaved(session);
              } catch (error) {
                this.view.noticePlanFailure(error, planSignal);
                const code = (error as { code?: unknown } | null)?.code;
                outcome =
                  code === "stopped" || planSignal.aborted
                    ? { kind: "stopped" }
                    : { kind: "failed", cards: plannedCardCount(tree, ids) };
              }
            });
            return confirmed ? outcome : { kind: "not_started" };
          },
          nodes: () => this.view.subtreePlanNodes(),
          relations: () => this.view.basisRelations(),
          isFinalQuestion: id => this.view.isFinalQuestionId(id),
          live,
          research: async (leafIds, signal, parentIds) => {
            // A tree with one card in the run has no plan: its parent comes one by one after the batch, and so does all that rests on it.
            const planned = (id: string): boolean => session?.modeOf(id) === "integrate";
            const parents = parentIds.filter(
              id =>
                planned(id) &&
                supportOf(this.view.subtreePlanNodes(), this.view.basisRelations(), id).every(
                  other => !parentIds.includes(other) || planned(other)
                )
            );
            const batch = async (ids: string[]): Promise<ResearchAllLeafOutcome> => {
              const outcome = await new Promise<ChatResearchOutcome>(resolve => {
                void this.startMultiResearch(
                  {
                    requirements: "",
                    ...(rewrite ? { rewrite: true } : {}),
                    ...(referenceGroups.length ? { referenceGroups } : {})
                  },
                  undefined,
                  (settledWeb, older) => {
                    summaryOnly += older;
                    addWeb(settledWeb);
                  },
                  resolve,
                  signal,
                  undefined,
                  ids,
                  this.researchAllLeafKey(after),
                  session ? { session } : undefined
                );
              });
              for (const id of settledIds(outcome)) writtenIds.add(id);
              if (outcome.kind !== "settled") return { kind: "not_started" };
              const ran = (outcome.topics ?? []).filter(topic => parents.includes(topic.id));
              if (live() && !signal.aborted) await this.view.hydrate();
              // A parent with nothing to be written from, or locked meanwhile, did not fail: the one by one step counts it as skipped.
              const unran = ran.filter(
                topic =>
                  topic.status === "failed" &&
                  live() &&
                  (ports.state(topic.id) === "locked" ||
                    !hasResearchedBasis(this.view.subtreePlanNodes(), this.view.basisRelations(), topic.id))
              );
              return {
                kind: "settled",
                succeeded: outcome.succeeded,
                failed: outcome.failed - unran.length,
                stopped: outcome.stopped,
                parents: ran.filter(topic => !unran.includes(topic)).map(topic => topic.id)
              };
            };
            // One batch, so the parents are written with the leaves from one set of figures. A tree where only the leaves fit the fast flow
            // has its parents in a batch of their own.
            if (!leafIds.length && !parents.length) return { kind: "settled", succeeded: 0, failed: 0, stopped: 0 };
            if (
              !leafIds.length ||
              leafIds.length > MAX_BATCH_CONCURRENCY ||
              leafIds.length + parents.length <= MAX_BATCH_CONCURRENCY
            )
              return batch([...leafIds, ...parents]);
            const leaves = await batch(leafIds);
            if (leaves.kind === "not_started" || signal.aborted || !live()) return leaves;
            // Bottom-up: a parent with nothing researched below it is left to the one by one step, which counts it as skipped.
            const now = this.view.subtreePlanNodes();
            const known = new Set(now.filter(item => item.researched).map(item => item.id));
            const above = parents.filter(
              id => now.some(item => item.parentId === id && known.has(item.id)) && !!known.add(id)
            );
            const rest = above.length ? await batch(above) : undefined;
            return rest?.kind === "settled"
              ? {
                  kind: "settled",
                  succeeded: leaves.succeeded + rest.succeeded,
                  failed: leaves.failed + rest.failed,
                  stopped: leaves.stopped + rest.stopped,
                  parents: rest.parents
                }
              : leaves;
          },
          refresh: async () => {
            if (live()) await this.view.hydrate();
          },
          state: id => {
            const node = this.view.map?.nodes.find(item => item.id === id);
            if (!node) return "missing";
            if (this.view.aiLockReason("write", [id])) return "locked";
            return this.view.topicChat.topicChatBusy(node) ? "busy" : "ready";
          },
          integrate: async (id, signal) => {
            const outcome = await this.view.integrateOne(id, signal, referenceGroups, live, {
              session,
              languageSource,
              map: { path: mapPath, id: mapId },
              onSummaryOnly: count => {
                summaryOnly += count;
              },
              rewrite
            });
            if (outcome === "written") writtenIds.add(id);
            return outcome;
          }
        };
        // The question trees are judged by what the knowledge batch wrote, not by the notes as they were while it ran.
        if (after) await ports.refresh();
        try {
          return await runResearchAll(ports, controller.signal);
        } finally {
          session?.end();
        }
      };
      // The question trees that rest on a card of the knowledge trees start after them (not after a stop); all others at once.
      const free = split.questionRoots.filter(id => !split.waiting.includes(id));
      const [first, second] = await Promise.all([
        chain(free, false),
        split.waiting.length
          ? knowledge.then(() => chain(controller.signal.aborted ? [] : split.waiting, true))
          : undefined
      ]);
      let result = second ? joinChains(free.length ? first : undefined, second) : first;
      result = joinKnowledge(result, await knowledge, {
        cards: split.knowledgeIds.length,
        blocked: blockedCards,
        alone: !split.questionRoots.length,
        aborted: controller.signal.aborted
      });
      if (result.notStarted) new Notice(t("ui.research_all_not_started"));
      else
        new Notice(
          [
            t(
              result.stopped ? "ui.research_all_stopped_0_1_2" : "ui.research_all_finished_0_1_2",
              result.done,
              result.skipped,
              result.failed
            ),
            ...researchWebLines(web).map(line => line.text),
            ...(summaryOnly ? [t("ui.research_plan_summary_only_0", summaryOnly)] : [])
          ].join(" ")
        );
      reportProposals();
      if (live()) {
        await this.view.hydrate();
        // The run is over (it marks nothing while it runs): the cards it wrote have now seen what is below them.
        if (writtenIds.size) await this.view.markAligned([...writtenIds]);
        this.view.render();
      } else if (writtenIds.size) await this.view.markAligned([...writtenIds], { path: mapPath, id: mapId });
    };
    try {
      const plan = planResearchAll(
        this.view.subtreePlanNodes(),
        this.view.basisRelations(),
        id => this.view.isFinalQuestionId(id),
        split.questionRoots
      );
      // Leaves are confirmed by the batch itself (once per model); a plan with parents only, or both flows at once, asks for the current model here.
      if (!split.knowledgeIds.length && !split.questionRoots.length) {
        // Trees that are all researched have nothing to research: the way on is 全部校對.
        const treeAsked = pickableTrees(
          this.view.subtreePlanNodes(),
          id => this.view.isQuestionRootId(id),
          id => this.view.isFinalQuestionId(id)
        ).some(tree => !roots || roots.includes(tree.rootId));
        new Notice(
          treeAsked && this.view.zonesAllowed()
            ? t("ui.research_all_use_proof")
            : t("ui.research_all_finished_0_1_2", 0, 0, 0)
        );
      } else if (plan.leafIds.length && !split.knowledgeIds.length) await run();
      else await this.view.plugin.confirmAiUsage(this.view.currentModelId(), run);
    } catch (error) {
      errorNotice(error);
    } finally {
      this.view.researchAllRuns.end(key, controller);
      if (!this.view.closed) this.view.render();
    }
  }
  openMultiResearch(retryBatchKey?: string): void {
    if (!this.view.map || !this.view.selection.state.multiSelected.size) return;
    const names = [...this.view.selection.state.multiSelected].flatMap(id => {
      const note = this.view.notes.get(id);
      return note ? [note.title] : [];
    });
    const dialog = new MultiResearchModal(
      this.view.app,
      names,
      // At most: every topic's worst case on the settings as they are now.
      researchBatchCalls(
        names.length,
        names.length * researchCardCalls(this.researchCallBasis({}, this.view.selection.state.multiSelected))
      ),
      this.view.modelChoices(),
      request =>
        void (async () => {
          // The dialog is closed while the map is written: keep the batch the dialog listed.
          const ids = [...this.view.selection.state.multiSelected];
          this.view.selection.replaceMulti(ids);
          // The map's own source files go in as for research all and the chat; a stop or a read failure gives none.
          let referenceGroups: ReferenceGroup[] = [];
          try {
            referenceGroups = await this.view.readMapSourceGroups(new AbortController().signal);
          } catch {
            // No sources: the batch runs on the topics alone.
          }
          await this.startMultiResearch(
            { ...request, ...(referenceGroups.length ? { referenceGroups } : {}) },
            retryBatchKey
          );
        })(),
      this.view.fieldLinks(),
      names.length >= 2 || (retryBatchKey !== undefined && this.view.batchRequests.get(retryBatchKey)?.rewrite === true)
    );
    this.view.openMapModal(dialog);
  }
  stopMultiResearch(): void {
    this.view.plugin.expansionCoordinator.stop(this.multiResearchKey());
  }
  /**
   * `onSettled` (the chat's research) hears once how the batch's web activity came out, when the batch has ended: searches made,
   * topics that were counted, and how many of those made none.
   *
   * `onOutcome` (a continuation waiting for the research) hears exactly once, on every path: `not_started` (the usage notice was
   * refused, nothing was left to run, a batch was already running, `signal` was aborted before the start, or the start failed) or
   * `settled` when the batch has ended. Without it nothing changes. `signal` stops a batch that has not started yet (a batch that
   * runs is stopped through its key, see `stopMultiResearch`).
   */
  async startMultiResearch(
    request: ResearchRequestWithReferences,
    retryBatchKey?: string,
    onSettled?: (web: ResearchWebTally, summaryOnly: number) => void,
    onOutcome?: (outcome: ChatResearchOutcome) => void,
    signal?: AbortSignal,
    /** Hears each card as it comes out (succeeded, failed or stopped); a throw here never touches the batch. */
    onTopic?: (topic: ChatWorkTopic) => void,
    /** The topics to research; undefined takes the multi-selection (every caller but 全部研究). */
    explicitIds?: readonly string[],
    /** The coordinator key of the batch; undefined is this map's multi-research key (every caller but 全部研究). */
    batchKey?: string,
    /** The conversation's words for the research plan, and a plan already made for this batch (research all): then this batch plans nothing and never ends the session. */
    plan?: { userWords?: readonly string[]; session?: ResearchPlanSession; outline?: readonly PlanNode[] }
  ): Promise<void> {
    let told = false;
    const tell = (outcome: ChatResearchOutcome): void => {
      if (told) return;
      told = true;
      try {
        onOutcome?.(outcome);
      } catch (error) {
        errorNotice(error);
      }
    };
    let batchStarted = false;
    try {
      await this.runMultiResearch(
        request,
        retryBatchKey,
        onSettled,
        tell,
        signal,
        () => {
          batchStarted = true;
        },
        onTopic,
        explicitIds,
        batchKey,
        plan
      );
    } finally {
      // Every way out that never started a batch tells it; a started one tells itself when it ends.
      if (!batchStarted) tell({ kind: "not_started" });
    }
  }
  async runMultiResearch(
    request: ResearchRequestWithReferences,
    retryBatchKey: string | undefined,
    onSettled: ((web: ResearchWebTally, summaryOnly: number) => void) | undefined,
    tell: (outcome: ChatResearchOutcome) => void,
    signal: AbortSignal | undefined,
    markStarted: () => void,
    onTopic?: (topic: ChatWorkTopic) => void,
    explicitIds?: readonly string[],
    batchKey?: string,
    plan?: { userWords?: readonly string[]; session?: ResearchPlanSession; outline?: readonly PlanNode[] }
  ): Promise<void> {
    const wanted = explicitIds ?? [...this.view.selection.state.multiSelected];
    if (!this.view.map || !wanted.length) return;
    // What the batch is about, fixed now: another map on this screen later must not change which cards wait for which, what they
    // are called, or which map a parent is written to.
    const batchMap = { path: this.view.path, id: this.view.map.id };
    const batchPaths = new Map(this.view.map.nodes.map(item => [item.id, item.path]));
    const batchTitles = new Map(
      this.view.map.nodes.map(item => [item.id, this.view.notes.get(item.id)?.title ?? item.path])
    );
    const languageSource = this.view.batchLanguageSource();
    const key = batchKey ?? this.multiResearchKey();
    if (this.view.plugin.expansionCoordinator.isRunning(key)) {
      new Notice(t("ui.multi_research_already_running"));
      return;
    }
    const selected = wanted
      .map(id => this.view.map!.nodes.find(node => node.id === id))
      .filter((node): node is MapNode => !!node);
    // Cards researched together are written as one work: each replaces its old text (backup first), so no old figure or second
    // conclusion stays beside the new ones. A card retried from a batch does what that batch did.
    const rewrite =
      request.rewrite ??
      (selected.length >= 2 ||
        (retryBatchKey !== undefined && this.view.batchRequests.get(retryBatchKey)?.rewrite === true));
    try {
      // The model of the batch is taken once, here: a switch while it runs changes the next batch only (the reasoning level is
      // still read when each card runs, as for any run-once model). A topic with its own
      // model keeps it; every other one runs this model once (never written to the topic, D4).
      const current = { model: request.model ?? request.batchModel ?? this.view.currentModelId() };
      const resolved = request.model
        ? []
        : await Promise.all(
            selected.map(async node => ({
              path: node.path,
              ...(await this.view.plugin.repo.resolveTopicModel(node.path, this.view.map ?? undefined))
            }))
          );
      const ownModel = new Set(resolved.filter(item => item.origin === "override").map(item => item.path));
      // The usage notice of every model the batch will really use, once each, in order; a refusal starts nothing.
      const models = request.model
        ? [request.model]
        : [...new Set(resolved.map(item => (item.origin === "override" ? item.model : current.model)))];
      if (!models.length) models.push(this.view.plugin.settings.cliModel);
      const confirmEach = async (index: number, run: () => Promise<void>): Promise<boolean> =>
        index >= models.length
          ? (await run(), true)
          : this.view.plugin.confirmAiUsage(models[index], async () => {
              await confirmEach(index + 1, run);
            });
      await confirmEach(0, async () => {
        const reportProposals = this.view.treeProposalsReporter();
        if (this.view.plugin.expansionCoordinator.isRunning(key)) {
          new Notice(t("ui.multi_research_already_running"));
          return;
        }
        // Stop pressed on the continuation while the usage notice was open: nothing is started.
        if (signal?.aborted) return;
        const busy = (node: MapNode): boolean =>
          this.view.plugin.topicRuns.isBusy(node.path) ||
          this.view.plugin.quickExpandPending.has(node.path) ||
          this.view.plugin.topicRuns.hasTask(node.path);
        // A locked topic is skipped before any AI call (AI lock), and counted apart from the busy ones.
        const unlocked = selected.filter(node => !this.view.aiLockReason("write", [node.id]));
        if (unlocked.length < selected.length)
          new Notice(t("ui.ai_locked_skipped_0", selected.length - unlocked.length));
        const nodes = unlocked.filter(node => !busy(node));
        if (!nodes.length) {
          if (unlocked.length) new Notice(t("ui.multi_research_all_skipped"));
          return;
        }
        if (nodes.length < unlocked.length) new Notice(t("ui.multi_research_skipped", unlocked.length - nodes.length));
        // The batch runs in the background: leave selection mode so the selection bar gets out of the way.
        this.view.selection.exitMultiSelect("backgroundRun");
        if (!this.view.closed) this.view.render();
        // Too large for one request: condensed once for the whole batch, by the first topic that runs, and shared.
        const sources = await this.view.batchSources(
          request.referenceGroups ?? [],
          nodes.length,
          current.model,
          signal
        );
        const shared = {
          referenceGroups: sources.groups,
          requirements: request.requirements,
          ...(request.noteStyle ? { noteStyle: request.noteStyle } : {}),
          ...(rewrite ? { rewrite: true } : {})
        };
        // Kept for "retry with another provider" (D4): the retry changes the model only.
        this.view.batchRequests.set(key, {
          requirements: request.requirements,
          ...(request.noteStyle ? { noteStyle: request.noteStyle } : {}),
          ...(rewrite ? { rewrite: true } : {}),
          ...(request.referenceGroups?.length ? { referenceGroups: request.referenceGroups } : {}),
          // The conversation's words, so a retry with another provider plans again with them.
          ...(plan?.userWords?.length ? { userWords: plan.userWords } : {})
        });
        // The dialog, 全部研究 and "retry with another provider" take the quality settings; only the map chat adds its
        // "this time" words (images, videos, depth), which win for this batch and are never saved.
        const choicesFor = (): TaskOptions => ({
          ...this.view.modeOptions(),
          ...(request.researchDepth ? { researchDepth: request.researchDepth } : {}),
          ...(request.imagesRequired ? { visualMode: "on" as const } : {}),
          ...(request.imagesOff && !request.imagesRequired ? { visualMode: "off" as const } : {}),
          ...(request.videosRequired ? { videoMode: "on" as const } : {}),
          ...(request.videosOff && !request.videosRequired ? { videoMode: "off" as const } : {}),
          ...shared
        });
        // A retry replaces the failure state of the batch it came from (a running batch is never touched).
        if (retryBatchKey && this.view.plugin.expansionBatches.get(retryBatchKey)?.status !== "running")
          this.view.plugin.expansionBatches.delete(retryBatchKey);
        let reported = false;
        let skipped = 0;
        // Older notes the parents' integrations read as summaries only (the planned batch's parents).
        let summaryOnly = 0;
        // How each card of the batch came out (the cards that never ran when the batch was stopped are filled in at the end).
        const topics = new Map<string, ChatWorkTopic>();
        const come = (topic: ChatWorkTopic): void => {
          topics.set(topic.id, topic);
          try {
            onTopic?.(topic);
          } catch (error) {
            errorNotice(error);
          }
        };
        // Web searches of the topics that finished, counted for the summary line (the AI decides whether to search, so zero is normal).
        const web: ResearchWebTally = { searches: 0 };
        {
          const choices = choicesFor();
          web.media = researchMediaLine(choices, {
            images: !!(request.imagesRequired || request.imagesOff),
            videos: !!(request.videosRequired || request.videosOff)
          });
        }
        // The research plan of this batch (research editor): made once before any card starts, one per tree of two or more cards,
        // held by this run only and dropped when the run ends however it ends. A plan handed in (research all) is not ours to end.
        let session: ResearchPlanSession | undefined = plan?.session;
        const ownsSession = !plan?.session;
        const endSession = (): void => {
          if (ownsSession) session?.end();
        };
        const batchIds = nodes.map(node => node.id);
        // A card alone in its tree is never planned: it follows the plan stored in its notes (decided per tree, not per batch).
        const singles = new Map<string, { text: string; figureNames: readonly string[] }>();
        const fillSingles = async (ids: readonly string[], planSignal: AbortSignal): Promise<void> => {
          const found = await this.view.storedBriefsFor(
            nodes.filter(node => ids.includes(node.id)),
            async node =>
              choicesFor().outputLanguage ??
              this.view.batchCardLanguage(
                languageSource,
                await this.view.plugin.repo.readNote(node.path, this.view.map ?? undefined)
              ),
            planSignal
          );
          for (const [id, brief] of found) singles.set(id, brief);
        };
        const aloneIds = (): string[] =>
          [...groupByRoot(this.view.subtreePlanNodes(), batchIds).values()]
            .filter(group => group.length === 1)
            .map(group => group[0]);
        // Two plan blocks in any card of the batch or in its roots stop it before any planning or AI call (research all checked already).
        const stopOnTwoBlocks = async (planSignal: AbortSignal): Promise<void> => {
          if (await this.view.twoBlocksStop(batchIds, planSignal))
            throw Object.assign(new Error("ambiguous"), { code: "ambiguous" });
        };
        // Research all planned before this batch: the cards it left out follow what is stored.
        const unplanned = (): string[] => batchIds.filter(id => !session!.has(id));
        const titleOf = (id: string): string => batchTitles.get(id) ?? batchPaths.get(id) ?? id;
        // The fast flow (look up, settle the figures, write at the same time): a planned whole rewrite of 2 to 12 cards without
        // sources, on a host with its calls. Every other batch, and every card outside it, runs in the present order.
        let flow: ResearchFlow | undefined;
        let checks: KnowledgeChecks | undefined;
        const crossOf = (model: string): CrossPorts | undefined =>
          this.view.plugin.topicRuns.proofreads(choicesFor().researchDepth)
            ? this.view.crossPorts(model, batchPaths, outcome => (web.proof ??= []).push(outcome))
            : undefined;
        // A parent also starts after the cards of the batch it cites, whatever the order is.
        let cited: ReadonlyMap<string, readonly string[]> = new Map();
        const startFlow = (planSignal: AbortSignal): void => {
          cited = citedWaits(
            batchIds,
            id => session?.prerequisitesOf(id) ?? [],
            id => (session?.modeOf(id) === "integrate" ? this.view.basisNodes(id).map(node => node.id) : [])
          );
          const ports = this.view.plugin.topicRuns.stagePorts();
          if (
            !ports ||
            !rewrite ||
            !session ||
            nodes.length < 2 ||
            // A card of the flow holds a slot while it waits for the others' look-ups: every card needs one.
            nodes.length > MAX_BATCH_CONCURRENCY ||
            sources.groups.some(group => group.documents.length) ||
            choicesFor().researchMode !== "research"
          )
            return;
          const base = this.view.planRequestBase(
            models.includes(current.model) ? current.model : models[0],
            languageSource
          );
          flow = new ResearchFlow({
            session,
            batchIds,
            tree: this.view.subtreePlanNodes(),
            basisOf: id => this.view.basisNodes(id).map(node => node.id),
            cited,
            titleOf,
            ports,
            base,
            signal: planSignal,
            waitForEnds: (id, others, ended, cardSignal) =>
              this.view.plugin.topicRuns.waitForEnds(
                batchPaths.get(id) ?? id,
                others.flatMap(other => batchPaths.get(other) ?? []),
                ended,
                cardSignal
              ),
            cross: crossOf(base.model)
          });
        };
        // Knowledge trees (research all): each card gets the same outline as its brief, with the user's stored premise as for a single card.
        const fillOutline = async (planSignal: AbortSignal, tree: readonly PlanNode[]): Promise<void> => {
          await fillSingles(batchIds, planSignal);
          for (const node of nodes) {
            const language =
              choicesFor().outputLanguage ??
              this.view.batchCardLanguage(
                languageSource,
                await this.view.plugin.repo.readNote(node.path, this.view.map ?? undefined)
              );
            const outline = buildKnowledgeOutline(tree, node.id, instructionLanguageOf(language));
            const stored = singles.get(node.id);
            singles.set(node.id, {
              text: [knowledgeBrief(language, outline), stored?.text].filter(Boolean).join("\n\n"),
              figureNames: stored?.figureNames ?? []
            });
          }
        };
        const prepareOutline = async (planSignal: AbortSignal): Promise<void> => {
          await stopOnTwoBlocks(planSignal);
          await fillOutline(planSignal, plan!.outline!);
          const base = this.view.planRequestBase(
            models.includes(current.model) ? current.model : models[0],
            languageSource
          );
          const ports = crossOf(base.model);
          if (ports)
            checks = new KnowledgeChecks(batchIds, { tree: plan!.outline!, titleOf, base, signal: planSignal }, ports);
        };
        const planExtras = nodes.length
          ? {
              prepare: async (planSignal: AbortSignal): Promise<void> => {
                if (session) return fillSingles(unplanned(), planSignal).then(() => startFlow(planSignal));
                await stopOnTwoBlocks(planSignal);
                if (nodes.length < 2) return fillSingles(batchIds, planSignal);
                // The map changed since the batch began (the usage notice was open): no plan, so no card runs unplanned.
                if (this.view.closed || this.view.path !== batchMap.path || this.view.map?.id !== batchMap.id)
                  throw Object.assign(new Error(t("ui.research_plan_map_changed")), { code: "stopped" });
                this.view.planningBatches.add(key);
                if (!this.view.closed) this.view.render();
                const alone = aloneIds();
                try {
                  const tree = this.view.subtreePlanNodes();
                  const modelId = request.model ?? (models.includes(current.model) ? current.model : models[0]);
                  session = await planBatchTrees(
                    this.view.plugin.researchPlan,
                    {
                      nodes: tree,
                      describe: id => this.view.describeForReview(id),
                      modes: batchPlanModes(
                        tree,
                        batchIds,
                        new Set(tree.filter(item => item.researched).map(item => item.id))
                      ),
                      requirements: request.requirements,
                      userWords: plan?.userWords ?? [],
                      base: this.view.planRequestBase(modelId, languageSource),
                      blocks: this.view.planBlockPorts(planSignal)
                    },
                    planSignal
                  );
                  this.view.noticePlanUnsaved(session);
                } catch (error) {
                  this.view.noticePlanFailure(error, planSignal);
                  throw error;
                } finally {
                  this.view.planningBatches.delete(key);
                  if (!this.view.closed) this.view.render();
                }
                await fillSingles(alone, planSignal);
                startFlow(planSignal);
              },
              ...(session || nodes.length >= 2
                ? {
                    after: (child: MapNode): string[] =>
                      (flow?.has(child.id)
                        ? []
                        : [...(session?.prerequisitesOf(child.id) ?? []), ...(cited.get(child.id) ?? [])]
                      ).flatMap(id => {
                        const path = batchPaths.get(id);
                        return path ? [path] : [];
                      }),
                    gate: (child: MapNode) => flow?.gate(child.id),
                    finish: async () => (flow ?? checks)?.finish()
                  }
                : {})
            }
          : undefined;
        try {
          const gate = { shown: false };
          markStarted();
          // However a card ends, the cards that wait for it hear it.
          const heard =
            (run: CardRun): CardRun =>
            async (child, batchSignal, accepted) => {
              try {
                return await run(child, batchSignal, accepted);
              } finally {
                (flow ?? checks)?.end(child.id);
              }
            };
          await this.view.plugin.expansionCoordinator.start(
            key,
            nodes,
            heard(async (child, batchSignal, accepted) => {
              if (busy(child)) {
                skipped++;
                session?.settle(child.id, "skipped");
                accepted();
                return "skipped";
              }
              const note = await this.view.plugin.repo.readNote(child.path, this.view.map ?? undefined);
              let outcome: "written" | undefined;
              try {
                const planned = session?.has(child.id) === true;
                const choices = {
                  ...choicesFor(),
                  sharedReferenceCondense: sources.sharedCondense,
                  // A planned card never gets the raw requirements: the plan carries them.
                  ...(planned ? { requirements: "" } : {}),
                  // The picked model, or the one current when the batch started (D4: never a topic's own model).
                  ...(request.model || !ownModel.has(child.path) ? { runOnce: current } : {})
                };
                const outputLanguage = choices.outputLanguage ?? this.view.batchCardLanguage(languageSource, note);
                // Called when the cards this one waits for have ended: only then have they reported.
                const presentBrief = (): string => {
                  if (planned) this.view.settleUnran(session!, child.id);
                  return planned ? session!.brief(child.id, titleOf, outputLanguage) : "";
                };
                // A card of the fast flow starts before them and gets its brief from its stages.
                const inFlow = flow?.has(child.id) === true;
                const brief = inFlow ? "" : presentBrief();
                // Only the links the plan gave this card (and the lines beside them) vouch for a pasted video, a source and a full-text request.
                const planUserText = planned ? session!.userTextOf(child.id) : "";
                if (planned && session!.modeOf(child.id) === "integrate") {
                  accepted();
                  const integrate = (
                    planBrief: string,
                    staged?: StagedParent
                  ): ReturnType<VisualAgentMapView["integrateSubtree"]> =>
                    this.view.integrateSubtree(child, batchSignal, sources.groups, {
                      planBrief,
                      planUserText,
                      outputLanguage,
                      keepUpdateMode: true,
                      ...(rewrite ? { rewrite: true } : {}),
                      ...(request.noteStyle ? { noteStyle: request.noteStyle } : {}),
                      ...(choices.runOnce ? { runOnce: choices.runOnce } : {}),
                      scope: {
                        ...this.view.integrationScopeOf(session!, child, batchMap, count => (summaryOnly += count)),
                        ...(staged ? { staged } : {}),
                        onSaved: saved => flow?.watch(child.id)?.saved(saved)
                      }
                    });
                  const staged = inFlow ? await flow!.parent(child.id, outputLanguage, batchSignal) : undefined;
                  let integrated = staged ? await integrate(staged.planBrief, staged) : undefined;
                  if (!integrated || staged?.redo) integrated = await integrate(inFlow ? presentBrief() : brief);
                  if (integrated.outcome !== "written")
                    throw new Error(integrated.message || t("ui.research_plan_parent_not_written"));
                  outcome = "written";
                } else
                  outcome = await this.researchChild(
                    child,
                    batchSignal,
                    accepted,
                    choices,
                    true,
                    result => {
                      // Only reached once the note is written: a failed card reports nothing and its dependants see the gap.
                      if (planned) session!.report(child.id, result.figures);
                      if (result.proof) (web.proof ??= []).push(result.proof);
                      if (result.image) (web.image ??= []).push(result.image);
                      if (choices.researchMode !== "research" || result.retrievals === undefined) return;
                      web.searches += result.retrievals;
                    },
                    gate,
                    languageSource,
                    undefined,
                    planned
                      ? { brief, figureNames: session!.figureNamesOf(child.id), userText: planUserText }
                      : singles.has(child.id)
                        ? { brief: singles.get(child.id)!.text, figureNames: singles.get(child.id)!.figureNames }
                        : undefined,
                    inFlow ? flow!.research(child.id, outputLanguage, presentBrief) : undefined,
                    (flow ?? checks)?.watch(child.id)
                  );
              } catch (error) {
                session?.settle(child.id, batchSignal.aborted ? "stopped" : "failed");
                come({
                  id: child.id,
                  title: note.title,
                  status: batchSignal.aborted ? "stopped" : "failed",
                  error: errorMessage(error)
                });
                throw error;
              }
              session?.settle(child.id, batchSignal.aborted && !outcome ? "stopped" : "written");
              come({
                id: child.id,
                title: note.title,
                status: batchSignal.aborted && !outcome ? "stopped" : "succeeded"
              });
              return outcome;
            }),
            () => {
              const state = this.view.plugin.expansionBatches.get(key);
              if (state && state.status !== "running" && !reported)
                this.view.queueSupportLines(session, batchMap, batchPaths);
              if (state && state.status !== "running") endSession();
              if (state && state.status !== "running" && !reported) {
                reported = true;
                // Research all (it passes a batch key) tells the outcome once, in its own notice; only a research the user started
                // on a selection reports here.
                if (!batchKey)
                  new Notice(
                    [
                      t(
                        state.status === "stopped" ? "ui.multi_research_stopped" : "ui.multi_research_finished",
                        state.succeeded,
                        state.total,
                        state.failures.length,
                        skipped
                      ),
                      ...researchWebLines(web).map(line => line.text),
                      ...(summaryOnly ? [t("ui.research_plan_summary_only_0", summaryOnly)] : [])
                    ].join(" ")
                  );
                if (!batchKey) reportProposals();
                onSettled?.(web, summaryOnly);
                const stopped = state.status === "stopped";
                for (const node of nodes) {
                  if (stopped && !topics.has(node.id))
                    topics.set(node.id, {
                      id: node.id,
                      title: this.view.notes.get(node.id)?.title ?? node.path,
                      status: "stopped"
                    });
                  // A plan that failed ends every card without starting one: each is told as failed.
                  const failure = state.failures.find(line => line.startsWith(`${node.path}: `));
                  if (!stopped && !topics.has(node.id) && failure)
                    topics.set(node.id, {
                      id: node.id,
                      title: this.view.notes.get(node.id)?.title ?? node.path,
                      status: "failed",
                      error: failure.slice(node.path.length + 2)
                    });
                }
                // 全部研究 (it passes a batch key) marks its own cards when it ends.
                const shown = !this.view.closed && this.view.map?.id === batchMap.id;
                if (!batchKey && !(shown && this.view.treeRunActive()))
                  void this.view.markAligned(
                    [...topics.values()].filter(topic => topic.status === "succeeded").map(topic => topic.id),
                    batchMap
                  );
                tell({
                  kind: "settled",
                  succeeded: state.succeeded,
                  failed: state.failures.length,
                  stopped: stopped ? Math.max(0, state.total - state.succeeded - state.failures.length - skipped) : 0,
                  topics: [...topics.values()]
                });
              }
              if (!this.view.closed) this.view.render();
            },
            signal,
            planExtras && plan?.outline ? { ...planExtras, prepare: prepareOutline } : planExtras
          );
        } catch {
          endSession();
          // Launch rejection from the coordinator (stopped or all failed) is reported by the summary Notice. A start that failed
          // before the batch existed has not told its outcome yet (a batch that ran has: telling twice changes nothing).
          tell({ kind: "not_started" });
        }
      });
    } catch (error) {
      errorNotice(error);
    }
  }
  /** Status bar under the toolbar (same place and look as the AIM status bar) with progress, Stop, and Retry/Dismiss after failures. */
  renderMultiResearchStatus(parent: HTMLElement): void {
    const key = this.multiResearchKey();
    const state = this.view.plugin.expansionBatches.get(key);
    if (!state) return;
    const running = state.status === "running";
    if (!running && !state.failures.length) return;
    const bar = parent.createDiv(`vam-aim-statusbar vam-multi-research-statusbar${running ? " is-active" : ""}`);
    bar.setAttr("aria-live", "polite");
    // Several topics run at once: the bar counts them and names the first two, which change as topics finish
    // (owner pick, mockup 甲, 2026-11-15). One running topic is named alone, as before.
    const names = state.runningPaths
      .map(path => this.view.map?.nodes.find(node => node.path === path))
      .map(node => (node ? this.view.notes.get(node.id)?.title : undefined))
      .filter((name): name is string => !!name);
    const runningLabel = this.view.planningBatches.has(key)
      ? t("ui.research_plan_running")
      : names.length > 1
        ? t(
            state.runningPaths.length > 2 ? "ui.multi_research_running_names_more" : "ui.multi_research_running_names",
            state.runningPaths.length,
            names.slice(0, 2).join(t("ui.list_separator"))
          )
        : names[0];
    bar.createSpan({ cls: "vam-aim-status-title", text: t("ui.multi_research") });
    bar.createSpan({
      cls: `vam-aim-status-value ${running ? "vam-status-running" : "vam-status-error"}`,
      text: this.view.batchProgressLabel(
        t(running ? "ui.multi_research_progress" : "ui.multi_research_ended", state.succeeded, state.total),
        state,
        runningLabel
      )
    });
    if (running) this.view.button(bar, t("ui.stop_research"), () => this.stopMultiResearch());
    else {
      this.view.renderRetryFailedButton(bar, key, state);
      const dismiss = this.view.button(bar, "×", () => {
        this.view.plugin.expansionBatches.delete(key);
        if (!this.view.closed) this.view.render();
      });
      dismiss.setAttr("aria-label", t("ui.dismiss"));
    }
  }
  /** The dialog's choices for each child's research; the data sources the user picked go to every child. */
  researchChoices(options: TaskOptions): TaskOptions {
    const { signal: _signal, onProgress: _onProgress, ...choices } = options;
    return { ...choices, signal: undefined, onProgress: undefined, referenceGroups: options.referenceGroups ?? [] };
  }
  /** Writes the `research_started` mark once per record conversation, and only while the record is on (otherwise the next turn writes it). */
  markResearchRecorded(record: MapChatTurnRecord | null): void {
    const writer = this.view.chatRecordsCtl.chatRecords;
    if (!this.chatStartedResearch || !record || !writer || this.view.plugin.settings.mapChatRecords !== true) return;
    if (writer.conversationId !== record.conversationId || this.chatResearchMarkedIn === record.conversationId) return;
    this.chatResearchMarkedIn = record.conversationId;
    record.event("research_started");
  }
}
