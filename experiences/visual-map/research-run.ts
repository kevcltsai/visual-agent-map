import { Notice } from "obsidian";
import { t, type ContentLanguage } from "../../i18n";
import { claudeModelChoice } from "../../ai/providers/provider";
import { groupsForCard, type ReferenceGroup } from "../../ai/reference-materials";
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
import { cardQuestion } from "../../core/steps/card-question";
import { researchTopicTask } from "./steps/fragments";
import { researchContext } from "./ai-mode";
import { CardStopped } from "./expansion-batch";
import { failedCards, failedNext, keptAsDraft } from "./research-report";
import { type RunOnceModel, type TaskOptions } from "./modals";
import {
  type CardWrite,
  type ResearchDraft,
  type ResearchOutcome,
  type ResearchStage,
  type ResearchStart
} from "./card-research";
import { type ChartSteps } from "./research-charts";
import { buildCardTree, type PlanNode } from "./subtree-plan";
import { MapSession } from "./session/map-session";
import { NoteWriteRecord } from "./note-write-record";
import { CardTaskContext, type SourceFocus } from "./card-task-context";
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
  /** Hears each step of the run, in the order of {@link ResearchStage}. */
  onStage?: (stage: ResearchStage) => void;
  /** With the web off, pictures and videos are switched off too; "asAsked" leaves this run's words on them as given. */
  offlineMedia?: "asAsked";
  /** Takes user additions while the main call runs (the topic chat window). */
  steer?: ResearchSteer;
  /** False: this entry never asks for charts. Otherwise they follow the research depth. */
  charts?: boolean;
  /** What the charts of the written note wait for and what stops them; absent: at once, on their own. */
  chartSteps?: ChartSteps;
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
  /** Passed in by the picture-book run: its guards, request fields and note template. */
  book?: { pipeline: NonNullable<ResearchStart["pipeline"]>; request: Partial<TaskContext>; template?: string };
}

/**
 * What a card's research came to for the batch it ran in: it throws when the research did not start or failed, and
 * {@link CardStopped} when only this card was stopped. A stop of the whole batch (`signal`) is neither written nor failed.
 */
export function cardOfBatch(outcome: ResearchOutcome, signal: AbortSignal): "written" | undefined {
  if (outcome.kind === "written") return "written";
  const { kind, message } = outcome;
  if (kind === "not_started") throw new Error(message ?? t("ui.shallow_research_did_not_start"));
  if (signal.aborted || message === undefined) return undefined;
  throw kind === "stopped" ? new CardStopped(message) : new Error(message);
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
    { check, ...once }: Partial<Pick<TaskOptions, "researchDepth" | "visualMode" | "videoMode">> & { check?: boolean },
    base: TaskOptions = this.runAvailability.modeOptions()
  ): TaskOptions {
    const { switches } = base;
    // Compared with its pages once it is written: only when the user asked for that.
    return { ...base, ...once, ...(check && switches ? { switches: { ...switches, check: true as const } } : {}) };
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
    /** The cards of the batch: each gets its own notes of a folder outside the vault. */
    each: readonly string[],
    { model, reasoning }: RunOnceModel,
    signal: AbortSignal | undefined,
    /** `own` already holds the map's sources, read just now. */
    read = false
  ): Promise<{ groups: ReferenceGroup[]; sharedCondense: ((signal: AbortSignal) => Promise<string>) | undefined }> {
    let mapGroups: ReferenceGroup[] = [];
    try {
      if (!read)
        mapGroups = await this.cardContext.readMapSourceGroups(signal ?? new AbortController().signal, { each });
    } catch (error) {
      // A stop leaves the batch to its own signal (the coordinator starts nothing for an aborted one).
      if ((error as { name?: string } | null)?.name !== "AbortError") throw error;
    }
    const groups = withMapSources(mapGroups, own);
    return {
      groups,
      sharedCondense: sharedSourceFindings(each.length, condenseSignal =>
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
    const sources = await this.batchSources(
      options.referenceGroups ?? [],
      children.map(child => child.id),
      runOnce,
      signal
    );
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
        cardOfBatch(
          await this.researchCard(child, {
            choices: { ...pendingOptions, sharedReferenceCondense: sources.sharedCondense },
            signal: batchSignal,
            onStage: ({ step }) => {
              if (step === "accepted") {
                anyAccepted = true;
                accepted();
              } else if (step === "written") saved();
            },
            plan: "none",
            gate,
            languageSource
          }),
          batchSignal
        ),
      () => {
        const state = this.plugin.expansionBatches.get(key);
        if (!self && state?.status === "running") this.plugin.quickExpandPending.add(parent.path);
        else this.plugin.quickExpandPending.delete(parent.path);
        if (state && state.status !== "running" && !respaced) {
          respaced = true;
          // A batch that never started is told by the rejection of this call.
          if (state.status === "completed" && state.failures.length && anyAccepted) {
            // A card the user changed meanwhile did not fail: what AI wrote waits as a draft.
            const failed = state.failedPaths.filter((_, at) => !keptAsDraft(state.failures[at]));
            const left = state.failures.length - (state.failedPaths.length - failed.length);
            new Notice(
              [
                state.succeeded ? t("ui.shallow_research_done_0", state.succeeded) : "",
                failed.length < state.failedPaths.length ? t("ui.run_left_draft") : "",
                failedCards(
                  failed.map(path => titles.get(path) ?? path),
                  left
                ),
                state.stoppedPaths.length ? t("ui.research_cards_stopped_0", state.stoppedPaths.length) : "",
                self ? "" : t("ui.shallow_research_top_left_0", top),
                self ? failedNext(left) : left ? t("ui.shallow_research_retry_0", top) : ""
              ]
                .filter(Boolean)
                .join(" ")
            );
          }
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
   * Researches one card and resolves when it has ended, with how it came out. This builds the request from what only the view
   * knows (the map, the ancestors, the style notices); the run module does the research and says what to undo.
   */
  async researchCard(node: MapNode, research: CardResearch): Promise<ResearchOutcome> {
    const { choices, signal, charts = true, gate, languageSource, book, onStage } = research;
    const note = await this.plugin.repo.readNote(node.path, this.session.map ?? undefined);
    const outputLanguage = this.cardLanguage(choices.outputLanguage, languageSource, note);
    const room = (): SourceFocus["room"] =>
      claudeModelChoice(choices.runOnce?.model ?? this.runAvailability.runChoice().model) ? "claude" : undefined;
    const referenceGroups = choices.referenceGroups
      ? groupsForCard(choices.referenceGroups, node.id)
      : await this.cardContext.readMapSourceGroups(signal, { cards: [node.id], room: room() });
    const handed = typeof research.plan === "object" ? research.plan : undefined;
    let plan = handed;
    if (research.plan === undefined) {
      const own = await this.ownPlan(node, outputLanguage, signal, choices);
      if ("stop" in own) return { kind: "not_started", ...(own.stop === undefined ? {} : { message: own.stop }) };
      plan = own.plan;
    }
    const clearMedia = choices.switches?.web === false && research.offlineMedia !== "asAsked";
    const runStyle = await this.cardContext.detailTemplateFor(
      node,
      choices.noteStyle,
      gate,
      outputLanguage,
      book?.template
    );
    // A chapter is written for its book, from the book's own instructions.
    const followSummary = !book && this.plugin.settings.followSummary === true;
    // The sentence the button put in the field is not the user's own, and the card's question says more.
    const asked =
      plan?.carriesRequirements || (followSummary && isCardTaskSentence("research", choices.requirements ?? ""))
        ? ""
        : choices.requirements;
    const request: ResearchStart["request"] = {
      runStyle,
      rules: "",
      referenceGroups,
      referenceDelivery: "direct",
      ...(choices.preparedReferenceFindings !== undefined
        ? { preparedReferenceFindings: choices.preparedReferenceFindings }
        : {}),
      // The shared findings are of the sources all cards have; notes picked for this card alone are its own.
      ...(choices.sharedReferenceCondense && referenceGroups.some(group => !group.picked)
        ? { sharedReferenceCondense: choices.sharedReferenceCondense }
        : {}),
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
      // A chapter is written for its book: no question of a research depth.
      ...(book && choices.switches?.depthQuestions
        ? { switches: { ...choices.switches, depthQuestions: undefined } }
        : {}),
      // A picture book's requirements are its own settings; the sentence of the chat's button is not the user's own.
      ...(!book &&
      !choices.noOwnRequest &&
      choices.requirements?.trim() &&
      !isCardTaskSentence("research", choices.requirements)
        ? { extraRequest: true as const }
        : {}),
      ...(followSummary ? { followSummary: true as const } : {}),
      task: (followSummary
        ? [
            note.prompt,
            asked,
            cardQuestion(outputLanguage, {
              title: note.title,
              depth: choices.researchDepth === "fast" ? "shallow" : "deep",
              planned: !!plan?.brief
            })
          ]
        : [note.prompt || researchTopicTask(outputLanguage, note.title), asked]
      )
        .filter(Boolean)
        .join("\n\n")
    };
    // A card tied to anchors on a picture: the research reads the picture's note and the anchor notes, never the picture itself.
    // Told with the result, in the list of what is left, so nobody takes it for a research that looked at the picture.
    const noImage = !book && !!this.anchorContextText(node.id, "en");
    const mapId = this.session.map?.id;
    /** Old numbers and links this run's text had left out. */
    let putBack = 0;
    // The cards as the prompt's tree showed them: a proposal's basis (titles, parents) is what the model saw.
    let shown: PlanNode[] = [];
    // The notes of the cards above, shared by the two texts made of them.
    let above: Promise<Note[]> | undefined;
    const recordIn =
      (noteRecord: NoteWriteRecord) =>
      (write: CardWrite): void => {
        if (write.kind === "text" && mapId && !book) {
          justDoneOf(this.plugin).lookedAt(mapId, node.id, !noImage, write.before);
          justDoneOf(this.plugin).putBack(mapId, node.id, putBack);
        }
        noteRecord.record(write);
      };
    // The web was on: a text without anything from it is told once for the whole run, in the list of what is left (never a notice
    // per card). A chapter of a picture book is written from its cards, and the book checks its own sources.
    const tellSearched = ({ retrievals }: AiResult): void => {
      if (!book && request.switches?.web && mapId && retrievals !== undefined)
        justDoneOf(this.plugin).searched(mapId, node.id, retrievals > 0);
    };
    const keep = (draft: ResearchDraft): void =>
      justDoneOf(this.plugin).keepDraft(mapId!, {
        ids: [node.id],
        title: note.title,
        about: t("ui.research_draft_about"),
        text: `${draft.result.summary}\n\n${draft.result.detail}`.trim(),
        use: async ({ map, noteRecord, origin }) => {
          const path = map?.nodes.find(item => item.id === node.id)?.path;
          if (!map || !path) return t("ui.draft_card_gone");
          const outcome = await draft.use({
            ...noteRecord.writebackHooks(),
            record: recordIn(noteRecord),
            path,
            map,
            origin
          });
          if (outcome.kind !== "written") return outcome.message ?? t("ui.draft_not_used");
          tellSearched(outcome.result);
          return undefined;
        }
      });
    const outcome = await this.plugin.topicRuns.start(node.path, "research", {
      ...this.noteRecord.writebackHooks(),
      record: recordIn(this.noteRecord),
      ...(mapId && !book ? { keep } : {}),
      putBack: count => (putBack = count),
      charts: this.noteRecord.charts(research.chartSteps),
      onStage: stage => {
        if (stage.step === "proposals") this.reviewControl.keepTreeProposals(stage.drafts, stage.refs, shown, mapId);
        onStage?.(stage);
      },
      steer: research.steer,
      pipeline: book?.pipeline,
      staged: research.staged,
      // A card of a batch that was handed its plan.
      sendAgain: !!handed,
      superseded: choices.superseded,
      origin: this.host.owner(),
      map: this.session.map ?? undefined,
      usageMapPath: this.session.path || undefined,
      request,
      runOnce: choices.runOnce,
      // Off the header: the button that stops the run is there.
      notify: sayOnce,
      resolveStyle: language => this.cardContext.detailTemplateFor(node, undefined, undefined, language),
      ancestors: language =>
        this.cardContext.ancestorContext(node, language, (above = this.cardContext.ancestorNotes(node))),
      ancestorPath: () => this.cardContext.ancestorPathContext(node, above),
      mapTree: instruction => buildCardTree((shown = this.cardContext.subtreePlanNodes()), node.id, instruction),
      userTexts: () => this.cardContext.userTextContext(node.id),
      anchorContext: language => this.anchorContextText(node.id, language),
      onStarted: async () => {
        await rereadNote(this.session, this.plugin.repo, node);
        this.host.render(true);
      }
    });
    if (outcome.kind === "written") tellSearched(outcome.result);
    return outcome;
  }
}
