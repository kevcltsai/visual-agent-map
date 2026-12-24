import { Notice } from "obsidian";
import { t, type ContentLanguage } from "../../i18n";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { condenseRequest, sharedSourceFindings, withMapSources } from "../../core/source-gateway";
import { planBatchTrees } from "../../core/research-plan";
import { type ResearchSteer } from "../../ai/research-observer";
import { type PlanBlocks } from "./plan-blocks";
import { type TopicIntegration } from "./topic-integration";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { rereadNote } from "./reread-note";
import { justDoneOf } from "./just-done";
import { cardsOverlapAny } from "../../map-layout";
import { type AiResult, type TaskContext } from "../../ai/types";
import { type RunStyle } from "../../ai/note-style-store";
import { researchTopicTask } from "./steps/fragments";
import { researchContext } from "./ai-mode";
import { CardStopped } from "./expansion-batch";
import { failedCards, failedNext } from "./research-report";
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
import { isCardTaskSentence } from "./chat-card-task";
import { MapLayout } from "./map-layout";
import type VisualAgentMapPlugin from "../../main";
import { sayOnce } from "../../ui/background-run";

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
  planBlocks(): PlanBlocks;
  topicIntegration(): TopicIntegration;
  /** Redraws the map; `step` = for a step of a run, which a map that is slow to draw paces (map-canvas.ts). */
  render(step?: boolean): void;
  closed(): boolean;
}

/** A research plan's points for one card, made or read by the entry once for its batch. */
export interface CardPlan {
  brief: string;
  figureNames: readonly string[];
  userText?: string;
  /** The plan was made with the user's requirements: the card does not get them again. */
  carriesRequirements?: boolean;
}

/**
 * One card's research: the entry names the card and only where it differs. The language, the note style, the task, the
 * stored plan, the reference sources and the web, picture, video and chart switches are decided by
 * {@link ResearchRun.researchCard}.
 */
export interface CardResearch {
  /**
   * The run's switches and words; `choices.signal` is not used (`signal` stops the card). Without `outputLanguage` the
   * card's language is decided here. Without `referenceGroups` the map's sources are read here; a batch hands in the
   * ones it read once, and `[]` sends none.
   */
  choices: TaskOptions;
  signal: AbortSignal;
  /** The AI accepted the request. */
  accepted?: () => void;
  /** With the web off, pictures and videos are switched off too; "asAsked" leaves this run's words on them as given. */
  offlineMedia?: "asAsked";
  /**
   * Failures are told here and the call resolves. Absent: it throws when the research did not start or failed, and
   * {@link CardStopped} when only this card was stopped.
   */
  onFailed?: (message: string) => void;
  /** The run was handed to the run module (also when it refused to start). */
  onLaunched?: () => void;
  /** Takes user additions while the main call runs (the topic chat window). */
  steer?: ResearchSteer;
  /** False: this entry never asks for charts. Otherwise they follow the research depth. */
  charts?: boolean;
  /** The reply, once the note was written. */
  onResult?: (result: AiResult) => void;
  /** The note is written; the card goes on with its proofread and picture. */
  onSaved?: () => void;
  /** The note is saved and proofread; only its picture search is left. */
  onTextFinal?: (result: AiResult) => void;
  /** Shared by the cards of a batch, so an unreadable template block is told once. */
  gate?: { shown: boolean };
  /** The map as it was when the batch started: it decides the language, not the map on screen now. */
  languageSource?: Pick<MapDocument, "title" | "outputLanguage">;
  /**
   * Absent: the card follows the plan stored in its notes (two plan blocks stop it; with 「先做企劃再查」 on and nothing
   * stored, one planning call makes it). A batch hands in its plan; "none": no plan is read or followed.
   */
  plan?: CardPlan | "none";
  /** A card of the fast flow: its brief comes with its stages. */
  staged?: ResearchStart["staged"];
  /** A planned batch with a cross proofread: it hears the saved note and starts the charts. */
  watch?: CardWatch;
  /** 全部研究: its Stop also stops the chart step of this card. */
  chartOwner?: AbortSignal;
  /** Passed in by the picture-book run: its guards, request fields and note template. */
  book?: { pipeline: NonNullable<ResearchStart["pipeline"]>; request: Partial<TaskContext>; template?: string };
}

/** One start on the run module with a request that is already built (see {@link ResearchRun.runAgent}). */
export interface AgentRun extends Pick<
  ResearchStart,
  "done" | "failed" | "runOnce" | "steer" | "pipeline" | "staged" | "sendAgain" | "superseded"
> {
  request?: Partial<TaskContext> & { runStyle?: RunStyle };
  accepted?: () => void;
  watch?: CardWatch;
  chartOwner?: AbortSignal;
  onSaved?: () => void;
  onTextFinal?: (result: AiResult) => void;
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
  /** The switches of one run: the current settings (or `base`), under what this run alone says. Never saved. */
  switchesFor(
    once: Partial<Pick<TaskOptions, "researchDepth" | "visualMode" | "videoMode">>,
    base: TaskOptions = this.runAvailability.modeOptions()
  ): TaskOptions {
    return { ...base, ...once };
  }
  /** The language a card is written in: the run's own, else the card's as the map was when the run started. */
  cardLanguage(
    chosen: ContentLanguage | undefined,
    languageSource: CardResearch["languageSource"],
    note: Parameters<CardTaskContext["batchCardLanguage"]>[1]
  ): ContentLanguage {
    return chosen ?? this.cardContext.batchCardLanguage(languageSource, note);
  }
  /** The plans stored in the notes, for cards researched without a plan of the run; `pointByPoint` is 「先做企劃再查」. */
  storedPlans(
    nodes: readonly MapNode[],
    languageOf: (node: MapNode) => Promise<ContentLanguage>,
    signal: AbortSignal,
    pointByPoint: boolean
  ): ReturnType<TopicIntegration["storedBriefsFor"]> {
    return this.host.topicIntegration().storedBriefsFor(nodes, languageOf, signal, pointByPoint ? "each" : "omit");
  }
  /**
   * The sources a batch of research children shares: the map's own sources are read once. When they are too large for one request
   * the condensing runs once for the whole batch (`sharedCondense`), not once per child.
   */
  async batchSources(
    own: ReferenceGroup[],
    childCount: number,
    { model, reasoning }: RunOnceModel,
    signal: AbortSignal | undefined,
    /** `own` already holds the map's sources, read just now. */
    read = false
  ): Promise<{ groups: ReferenceGroup[]; sharedCondense: ((signal: AbortSignal) => Promise<string>) | undefined }> {
    let mapGroups: ReferenceGroup[] = [];
    try {
      if (!read) mapGroups = await this.cardContext.readMapSourceGroups(signal ?? new AbortController().signal);
    } catch (error) {
      // A stop leaves the batch to its own signal (the coordinator starts nothing for an aborted one).
      if ((error as { name?: string } | null)?.name !== "AbortError") throw error;
    }
    const groups = withMapSources(mapGroups, own);
    return {
      groups,
      sharedCondense: sharedSourceFindings(childCount, condenseSignal =>
        this.plugin.aiTasks.condenseReferences(
          condenseRequest(this.session.map?.title ?? "", groups, this.cardContext.usageMapField()),
          model,
          reasoning,
          condenseSignal
        )
      )
    };
  }
  /**
   * The plan of a card researched alone: from its notes or, with 「先做企劃再查」 on, from one planning call. `stop`: the
   * research must not start (two plan blocks, a failed planning, or a declined usage notice, which has no message).
   */
  private async ownPlan(
    node: MapNode,
    language: ContentLanguage,
    signal: AbortSignal,
    choices: TaskOptions
  ): Promise<{ plan?: CardPlan } | { stop: string | undefined }> {
    const planBlocks = this.host.planBlocks();
    const twoBlocks = await planBlocks.twoBlocksStop([node.id], signal);
    if (twoBlocks)
      return {
        stop: t("ui.research_plan_two_blocks_0", this.cardContext.describeForReview(twoBlocks)?.title ?? twoBlocks)
      };
    const stored = async (pointByPoint: boolean): Promise<CardPlan | undefined> => {
      const found = (await this.storedPlans([node], async () => language, signal, pointByPoint)).get(node.id);
      return found && { brief: found.text, figureNames: found.figureNames };
    };
    if (!choices.switches?.plan) return { plan: await stored(false) };
    try {
      let plan = await stored(true);
      if (plan) return { plan };
      const { model, reasoning } = choices.runOnce ?? this.runAvailability.runChoice();
      await this.plugin.confirmAiUsage(model, async () => {
        const session = await planBatchTrees(
          this.plugin.researchPlan,
          {
            nodes: this.cardContext.subtreePlanNodes(),
            describe: id => this.cardContext.describeForReview(id),
            modes: new Map([[node.id, "research" as const]]),
            requirements: "",
            userWords: [],
            pointByPoint: true,
            base: this.cardContext.planRequestBase(model, this.cardContext.batchLanguageSource(), reasoning),
            blocks: planBlocks.planBlockPorts(signal)
          },
          signal
        );
        planBlocks.noticePlanUnsaved(session);
        const titleOf = (id: string): string => this.cardContext.describeForReview(id)?.title ?? id;
        plan = { brief: session.brief(node.id, titleOf, language), figureNames: session.figureNamesOf(node.id) };
        session.end();
      });
      return plan ? { plan } : { stop: undefined };
    } catch (error) {
      planBlocks.noticePlanFailure(error, signal);
      return { stop: this.plugin.recordFailure("research-plan", error) };
    }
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
      async (child, batchSignal, accepted, saved) =>
        this.researchCard(child, {
          choices: { ...pendingOptions, sharedReferenceCondense: sources.sharedCondense },
          signal: batchSignal,
          accepted: () => {
            anyAccepted = true;
            accepted();
          },
          plan: "none",
          gate,
          languageSource,
          onSaved: saved
        }),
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
                state.succeeded ? t("ui.shallow_research_done_0", state.succeeded) : "",
                failedCards(
                  state.failedPaths.map(path => titles.get(path) ?? path),
                  state.failures.length
                ),
                state.stoppedPaths.length ? t("ui.research_cards_stopped_0", state.stoppedPaths.length) : "",
                self ? "" : t("ui.shallow_research_top_left_0", top),
                self ? failedNext(state.failures.length) : t("ui.shallow_research_retry_0", top)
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
  /**
   * Researches one card and resolves when it has ended. "written": the note was written. How a failure comes back:
   * see {@link CardResearch.onFailed}.
   */
  async researchCard(child: MapNode, research: CardResearch): Promise<"written" | undefined> {
    const { choices, signal, accepted, charts = true, onResult, onFailed, gate, languageSource, book } = research;
    const note = await this.plugin.repo.readNote(child.path, this.session.map ?? undefined);
    const outputLanguage = this.cardLanguage(choices.outputLanguage, languageSource, note);
    const referenceGroups = choices.referenceGroups ?? (await this.cardContext.readMapSourceGroups(signal));
    const handed = typeof research.plan === "object" ? research.plan : undefined;
    let plan = handed;
    if (research.plan === undefined) {
      const own = await this.ownPlan(child, outputLanguage, signal, choices);
      if ("stop" in own) {
        if (own.stop === undefined) return undefined;
        if (!onFailed) throw new Error(own.stop);
        onFailed(own.stop);
        return undefined;
      }
      plan = own.plan;
    }
    const clearMedia = choices.switches?.web === false && research.offlineMedia !== "asAsked";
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
    const handle = await this.runAgent(child, {
      done: result => {
        written = true;
        onResult?.(result);
      },
      failed: (message, byUser) => {
        failure = message;
        stopped = !!byUser;
        onFailed?.(message);
      },
      request: {
        runStyle,
        rules: "",
        referenceGroups,
        referenceDelivery: "direct",
        ...(choices.preparedReferenceFindings !== undefined
          ? { preparedReferenceFindings: choices.preparedReferenceFindings }
          : {}),
        ...(choices.sharedReferenceCondense ? { sharedReferenceCondense: choices.sharedReferenceCondense } : {}),
        signal,
        outputLanguage,
        // With the web switched off nothing is looked for, whatever a one-time word asked.
        ...researchContext(
          clearMedia ? { ...choices, visualMode: "off", videoMode: choices.videoMode && "off" } : choices,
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
        // A picture book's requirements are its own settings; the sentence of the chat's button is not the user's own.
        ...(!book &&
        !choices.noOwnRequest &&
        choices.requirements?.trim() &&
        !isCardTaskSentence("research", choices.requirements)
          ? { extraRequest: true as const }
          : {}),
        task: [
          note.prompt || researchTopicTask(outputLanguage, note.title),
          plan?.carriesRequirements ? "" : choices.requirements
        ]
          .filter(Boolean)
          .join("\n\n")
      },
      accepted: () => {
        started = true;
        accepted?.();
      },
      runOnce: choices.runOnce,
      superseded: choices.superseded,
      pipeline: book?.pipeline,
      staged: research.staged,
      watch: research.watch,
      steer: research.steer,
      // A card of a batch that was handed its plan.
      sendAgain: !!handed,
      chartOwner: research.chartOwner,
      onSaved: research.onSaved,
      onTextFinal: research.onTextFinal
    });
    research.onLaunched?.();
    if (!onFailed && (!started || !handle)) throw new Error(failure ?? t("ui.shallow_research_did_not_start"));
    if (handle) await handle.finished;
    if (onFailed) return written ? "written" : undefined;
    // Stopped from the card itself while the batch goes on: neither written nor failed.
    if (stopped && !written && !signal.aborted) throw new CardStopped(failure);
    if (failure && !signal.aborted) throw new Error(failure);
    // A card whose note was written counts as done even when Stop came during its proofread.
    return written ? "written" : undefined;
  }
  /**
   * Starts a research on one topic through the plugin's run module. The module owns registration, progress, the stale
   * check and the write; this supplies what only the view knows: the map, the ancestors, the style notices, the redraw
   * and the undo step.
   */
  runAgent(node: MapNode, run: AgentRun = {}): Promise<AgentTaskHandle | null> {
    const { request, runOnce, failed, steer, pipeline, staged, watch, sendAgain, chartOwner } = run;
    const { onSaved, onTextFinal } = run;
    // A card tied to anchors on a picture: the research reads the picture's note and the anchor notes, never the picture itself.
    // Told with the result, in the list of what is left, so nobody takes it for a research that looked at the picture.
    const noImage = !pipeline && !!this.anchorContextText(node.id, "en");
    const startMapId = this.session.map?.id;
    // The web was on: a text without anything from it is told once for the whole run, in the list of what is left (never a notice per card).
    // A chapter of a picture book is written from its cards, and the book checks its own sources.
    const webMap = !pipeline && request?.switches?.web ? startMapId : undefined;
    const done = webMap
      ? (...args: Parameters<NonNullable<AgentRun["done"]>>): void => {
          const { retrievals } = args[0];
          if (retrievals !== undefined) justDoneOf(this.plugin).searched(webMap, node.id, retrievals > 0);
          run.done?.(...args);
        }
      : run.done;
    /** Old numbers and links this run's text had left out. */
    let putBack = 0;
    // The cards as the prompt's tree showed them: a proposal's basis (titles, parents) is what the model saw.
    let shown: PlanNode[] = [];
    // The notes of the cards above, shared by the two texts made of them.
    let above: Promise<Note[]> | undefined;
    // The file as the run found it, read before the run marks the card running: undo puts these bytes back.
    const hooks = this.noteRecord.writebackHooks();
    const fileBefore = Promise.resolve(hooks.readRaw?.(node.path)).catch(() => undefined);
    return this.plugin.topicRuns.start(node.path, "research", {
      ...hooks,
      ...(steer ? { steer } : {}),
      ...(pipeline ? { pipeline } : {}),
      ...(staged ? { staged } : {}),
      ...(sendAgain ? { sendAgain } : {}),
      ...(run.superseded ? { superseded: run.superseded } : {}),
      ...(onTextFinal ? { textFinal: onTextFinal } : {}),
      origin: this.host.owner(),
      map: this.session.map ?? undefined,
      usageMapPath: this.session.path || undefined,
      request,
      runOnce,
      done,
      failed,
      // Off the header: the button that stops the run is there.
      notify: sayOnce,
      accepted: run.accepted,
      putBack: count => (putBack = count),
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
        this.host.render(true);
      },
      onWritten: ({ before, after }) => {
        const written = Promise.resolve(hooks.readRaw?.(node.path)).catch(() => undefined);
        if (startMapId && !pipeline) {
          justDoneOf(this.plugin).lookedAt(startMapId, node.id, !noImage, before);
          justDoneOf(this.plugin).putBack(startMapId, node.id, putBack);
        }
        // The note must be recorded at once (the batch and its undo step wait for it); the bytes join the step when read.
        this.noteRecord.recordNoteWrite(node.path, before, after, t("ui.research_task"), true, {
          bytes: Promise.all([fileBefore, written]).then(([from, to]) =>
            from && to ? { before: from, after: to } : undefined
          )
        });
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
