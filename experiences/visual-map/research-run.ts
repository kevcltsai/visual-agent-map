import { Notice } from "obsidian";
import { t, type ContentLanguage } from "../../i18n";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { rereadNote } from "./reread-note";
import { cardsOverlapAny } from "../../map-layout";
import { type AiResult, type TaskContext } from "../../ai/types";
import { type RunStyle } from "../../ai/note-style-store";
import { type ResearchSteer } from "../../ai/research-observer";
import { researchTopicTask } from "./steps/fragments";
import { researchContext } from "./ai-mode";
import { CardStopped } from "./expansion-batch";
import { failedCards } from "./research-report";
import { type AgentTaskHandle, type RunOnceModel, type TaskOptions } from "./modals";
import { type ResearchStart } from "./topic-run";
import { type CardWatch } from "./research-flow";
import { buildCardTree, type PlanNode } from "./subtree-plan";
import { MapSession } from "./session/map-session";
import { NoteWriteRecord } from "./note-write-record";
import { CardTaskContext } from "./card-task-context";
import { StructureReviewControl } from "./structure-review-control";
import { MapWrite } from "./map-write";
import { RunAvailability } from "./run-availability";
import { MapLayout } from "./map-layout";
import type VisualAgentMapPlugin from "../../main";

/** What running a research needs from the map view. */
export interface ResearchRunHost {
  /** The view a run belongs to (its undo history). */
  owner(): object;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  noteRecord(): NoteWriteRecord;
  cardContext(): CardTaskContext;
  reviewControl(): StructureReviewControl;
  mapWrite(): MapWrite;
  runAvailability(): RunAvailability;
  mapLayout(): MapLayout;
  anchorContextText(nodeId: string, language: ContentLanguage): string;
  batchSources(
    own: ReferenceGroup[],
    childCount: number,
    choice: RunOnceModel,
    signal: AbortSignal | undefined
  ): Promise<{ groups: ReferenceGroup[]; sharedCondense: ((signal: AbortSignal) => Promise<string>) | undefined }>;
  render(): void;
  closed(): boolean;
}

/** Research on the map's topics: one topic's run, and the brief research of newly added subtopics. */
export class ResearchRun {
  constructor(private readonly host: ResearchRunHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get reviewControl(): StructureReviewControl {
    return this.host.reviewControl();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private render(): void {
    this.host.render();
  }
  private anchorContextText(...args: Parameters<ResearchRunHost["anchorContextText"]>) {
    return this.host.anchorContextText(...args);
  }
  private batchSources(...args: Parameters<ResearchRunHost["batchSources"]>) {
    return this.host.batchSources(...args);
  }
  /**
   * Quick research grows the cards after they were placed with estimated heights. Once the batch ends, the cards the
   * user has not moved are laid out again against the measured heights (one Map.md write, no undo step, no AI call).
   * When that would put one over a card that stays, nothing moves: the cards already got their room as they grew.
   */
  private async respaceBatch(parent: MapNode, placed: Map<string, { x: number; y: number }>): Promise<void> {
    if (this.closed) return;
    // Everything runs inside one queued mutation: a drag queued before it has already landed in this.session.map, so the
    // "untouched" check, the layout and the write all see the same positions and a dragged card is never overwritten.
    await this.plugin.mutate(
      async () => {
        if (this.closed || !this.session.map) return;
        const untouched = new Set(
          this.session.map.nodes.filter(n => placed.get(n.id)?.x === n.x && placed.get(n.id)?.y === n.y).map(n => n.id)
        );
        if (!untouched.size) return;
        const current = this.session.map.nodes;
        const arranged = this.mapLayout.arrangeBranchNodes(parent.id, current, untouched);
        const { cardHeightOf, cardWidthOf } = this.mapLayout;
        if (cardsOverlapAny(arranged, untouched, cardHeightOf, cardWidthOf)) return;
        const target = new Map<string, { x: number; y: number }>();
        arranged.forEach((n, index) => {
          if (untouched.has(n.id) && (n.x !== current[index].x || n.y !== current[index].y))
            target.set(n.id, { x: n.x, y: n.y });
        });
        if (!target.size) return;
        await this.plugin.repo.updateMap(this.session.path, map => {
          for (const node of map.nodes) {
            const point = target.get(node.id);
            if (point) Object.assign(node, point);
          }
        });
        for (const node of this.session.map.nodes) {
          const point = target.get(node.id);
          if (point) Object.assign(node, point);
        }
      },
      { sync: false }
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
    // A topic researched alone is its own batch: its path stays free for the research itself.
    const self = children.includes(parent);
    const key = self ? `brief:${this.session.path}:${parent.id}` : parent.path;
    // Everything that depends on the map or the model as they are when the batch starts is taken before the sources are read.
    const now = this.runAvailability.runChoice();
    const runOnce = options.runOnce ? { reasoning: now.reasoning, ...options.runOnce } : now;
    const languageSource = this.cardContext.batchLanguageSource();
    const placed = new Map<string, { x: number; y: number }>();
    for (const child of children) {
      const node = this.session.map?.nodes.find(item => item.id === child.id);
      if (node) placed.set(node.id, { x: node.x, y: node.y });
    }
    this.mapWrite.batchPlaces.add(placed);
    let respaced = false;
    // Taken now: the map can be another one when the batch ends.
    const titleOf = (node: MapNode): string =>
      this.session.notes.get(node.id)?.title ?? node.path.slice(node.path.lastIndexOf("/") + 1).replace(/\.md$/, "");
    const top = titleOf(parent);
    const titles = new Map(children.map(child => [child.path, titleOf(child)]));
    let anyAccepted = false;
    const gate = noticeGate ?? { shown: false };
    if (!self) this.plugin.quickExpandPending.add(parent.path);
    // The map's sources are read once before the batch starts and go to every child; too large for one request, they are condensed once.
    const sources = await this.batchSources(options.referenceGroups ?? [], children.length, runOnce, signal);
    // The overview of a newly expanded card is always the brief research (its note gets `research-overview`).
    const pendingOptions = this.runAvailability.researchChoices({
      ...options,
      runOnce,
      researchDepth: "fast",
      referenceGroups: sources.groups
    });
    return this.plugin.expansionCoordinator.start(
      key,
      children,
      // Charts follow the research depth like every research entry (see researchChild): "fast" adds none.
      async (child, batchSignal, accepted, saved) =>
        this.researchChild(
          child,
          batchSignal,
          () => {
            anyAccepted = true;
            accepted();
          },
          { ...pendingOptions, sharedReferenceCondense: sources.sharedCondense },
          true,
          undefined,
          gate,
          languageSource,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          saved
        ),
      () => {
        const state = this.plugin.expansionBatches.get(key);
        if (!self && state?.status === "running") this.plugin.quickExpandPending.add(parent.path);
        else this.plugin.quickExpandPending.delete(parent.path);
        if (state && state.status !== "running" && !respaced) {
          respaced = true;
          // A batch that never started is told by the rejection of this call.
          if (state.status === "completed" && state.failures.length && anyAccepted)
            new Notice(
              [
                t("ui.shallow_research_failed_0_1_2", state.total, state.succeeded, state.failures.length),
                failedCards(
                  state.failedPaths.map(path => titles.get(path) ?? path),
                  state.failures.length
                ),
                self ? "" : t("ui.shallow_research_top_left_0", top)
              ]
                .filter(Boolean)
                .join(" ")
            );
          void this.respaceBatch(parent, placed)
            .catch(() => undefined)
            .then(() => {
              this.mapWrite.batchPlaces.delete(placed);
              if (!this.closed) this.render();
            });
          return;
        }
        this.render();
      },
      signal
    );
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
    watch?: CardWatch,
    /** 全部研究: its Stop also stops the chart step of this card. */
    chartOwner?: AbortSignal,
    /** The note is written; the card goes on with its proofread and picture. */
    onSaved?: () => void,
    /** The note is saved and proofread; only its picture search is left. */
    onTextFinal?: (result: AiResult) => void
  ): Promise<"written" | undefined> {
    const note = await this.plugin.repo.readNote(child.path, this.session.map ?? undefined);
    const outputLanguage = choices.outputLanguage ?? this.cardContext.batchCardLanguage(languageSource, note);
    const runStyle = await this.cardContext.detailTemplateFor(
      child,
      choices.noteStyle,
      gate,
      outputLanguage,
      book?.template
    );
    let started = false;
    let failure: string | undefined;
    let stopped = false;
    let written = false;
    const handle = await this.runAgent(
      child,
      result => {
        written = true;
        onResult?.(result);
      },
      (message, byUser) => {
        failure = message;
        stopped = !!byUser;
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
        // With the web switched off nothing is looked for, whatever a one-time word asked.
        ...researchContext(
          choices.switches?.web === false
            ? { ...choices, visualMode: "off", videoMode: choices.videoMode && "off" }
            : choices,
          charts
        ),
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
      !!plan,
      chartOwner,
      onSaved,
      onTextFinal
    );
    if (!started || !handle) throw new Error(failure ?? t("ui.shallow_research_did_not_start"));
    await handle.finished;
    // Stopped from the card itself while the batch goes on: neither written nor failed.
    if (stopped && !written && !batchSignal.aborted) throw new CardStopped(failure);
    if (failure && !batchSignal.aborted) throw new Error(failure);
    // A card whose note was written counts as done even when Stop came during its proofread.
    return written ? "written" : undefined;
  }
  /**
   * Starts a research on one topic through the plugin's run module. The module owns registration, progress, the stale
   * check and the write; this supplies what only the view knows: the map, the ancestors, the style notices, the redraw
   * and the undo step.
   */
  runAgent(
    node: MapNode,
    done?: (result: AiResult) => void,
    failed?: (message: string, stopped?: boolean) => void,
    request?: Partial<TaskContext> & { runStyle?: RunStyle },
    onLaunchAccepted?: () => void,
    runOnce?: RunOnceModel,
    steer?: ResearchSteer,
    pipeline?: ResearchStart["pipeline"],
    staged?: ResearchStart["staged"],
    watch?: CardWatch,
    sendAgain = false,
    chartOwner?: AbortSignal,
    onSaved?: () => void,
    onTextFinal?: (result: AiResult) => void
  ): Promise<AgentTaskHandle | null> {
    // The cards as the prompt's tree showed them: a proposal's basis (titles, parents) is what the model saw.
    let shown: PlanNode[] = [];
    const startMapId = this.session.map?.id;
    // The notes of the cards above, shared by the two texts made of them.
    let above: Promise<Note[]> | undefined;
    return this.plugin.topicRuns.start(node.path, "research", {
      ...this.noteRecord.writebackHooks(),
      ...(steer ? { steer } : {}),
      ...(pipeline ? { pipeline } : {}),
      ...(staged ? { staged } : {}),
      ...(sendAgain ? { sendAgain } : {}),
      ...(onTextFinal ? { textFinal: onTextFinal } : {}),
      origin: this.host.owner(),
      map: this.session.map ?? undefined,
      usageMapPath: this.session.path || undefined,
      request,
      runOnce,
      done,
      failed,
      notify: message => new Notice(message),
      accepted: onLaunchAccepted,
      resolveStyle: language => this.cardContext.detailTemplateFor(node, undefined, undefined, language),
      ancestors: language =>
        this.cardContext.ancestorContext(node, language, (above = this.cardContext.ancestorNotes(node))),
      ancestorPath: () => this.cardContext.ancestorPathContext(node, above),
      mapTree: instruction => buildCardTree((shown = this.cardContext.subtreePlanNodes()), node.id, instruction),
      onTreeProposals: (drafts, refs) => this.reviewControl.keepTreeProposals(drafts, refs, shown, startMapId),
      userTexts: () => this.cardContext.userTextContext(node.id),
      anchorContext: language => this.anchorContextText(node.id, language),
      onStarted: async () => {
        await rereadNote(this.session, this.plugin.repo, node);
        this.render();
      },
      onWritten: ({ before, after }) => {
        this.noteRecord.recordNoteWrite(node.path, before, after, t("ui.research_task"), true);
        watch?.saved(after);
        onSaved?.();
      },
      onProofWritten: ({ before, after }) => {
        this.noteRecord.recordProofFix(node.path, before, after);
        watch?.changed(after);
      },
      onImageWritten: ({ before, after }) => {
        this.noteRecord.recordNoteWrite(node.path, before, after, t("ui.research_image_undo"));
        watch?.changed(after);
      },
      queueCharts: job => this.noteRecord.queueBatchCharts(job, watch, chartOwner)
    });
  }
}
