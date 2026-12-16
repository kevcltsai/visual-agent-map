import { errorMessage } from "../../core/error-message";
import { ResearchRun } from "./research-run";
import { StructureReviewControl } from "./structure-review-control";
import { CardTaskContext } from "./card-task-context";
import { TreeAlignment } from "./tree-alignment";
import { researchMediaLine } from "./topic-chat-work";
import { PlanBlocks } from "./plan-blocks";
import { researchWebLines, type ResearchWebTally } from "./chat-research-run";
import { NoteWriteRecord } from "./note-write-record";
import { RunAvailability } from "./run-availability";
import { TopicIntegration } from "./topic-integration";
import { TopicSelection } from "./topic-selection";
import { instructionLanguageOf, t } from "../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { knowledgeBrief } from "../../core/steps/task/fragments";
import { condenseRequest, sharedSourceFindings, withMapSources } from "../../core/source-gateway";
import { MapSession } from "./session/map-session";
import { type MapNode } from "../../map-model";
import { buildKnowledgeOutline, type PlanNode } from "./subtree-plan";
import { errorNotice } from "./note-style-picker";
import { type ChatResearchOutcome, type ChatWorkTopic } from "./map-chat-chain-run";
import { type ResearchRequestWithReferences } from "./chat-research-sources";
import { batchPlanModes, groupByRoot, planBatchTrees, type ResearchPlanSession } from "../../core/research-plan";
import {
  KnowledgeChecks,
  ResearchFlow,
  citedWaits,
  lightResearch,
  type CrossPorts,
  type StagedParent
} from "./research-flow";
import type { ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import { MAX_BATCH_CONCURRENCY, type CardRun } from "./expansion-batch";
import { TaskOptions } from "./modals";
import type VisualAgentMapPlugin from "../../main";

/** What the research of several topics needs from the map view. */
export interface MultiResearchHost {
  /** The view a run belongs to (its undo history). */
  owner(): object;
  selection(): TopicSelection;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  reviewControl(): StructureReviewControl;
  topicIntegration(): TopicIntegration;
  planBlocks(): PlanBlocks;
  researchRun(): ResearchRun;
  treeAlignment(): TreeAlignment;
  noteRecord(): NoteWriteRecord;
  render(): void;
  closed(): boolean;
}

/** Research on several topics at once: the batch's order and planning, its stop, the shared sources and the proofread between cards. */
export class MultiResearch {
  constructor(private readonly host: MultiResearchHost) {}
  /** What each batch was started with (by coordinator key), so "retry with another provider" can repeat it with another model. */
  readonly batchRequests = new Map<string, ResearchRequestWithReferences & { userWords?: readonly string[] }>();
  /** The coordinator keys of the batches whose research plan is being made now (the status bar says so; closing the view stops them). */
  readonly planningBatches = new Set<string>();
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get session(): MapSession {
    return this.host.session();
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
  private get reviewControl(): StructureReviewControl {
    return this.host.reviewControl();
  }
  private get topicIntegration(): TopicIntegration {
    return this.host.topicIntegration();
  }
  private get planBlocks(): PlanBlocks {
    return this.host.planBlocks();
  }
  private get researchRun(): ResearchRun {
    return this.host.researchRun();
  }
  private get treeAlignment(): TreeAlignment {
    return this.host.treeAlignment();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private render(): void {
    this.host.render();
  }
  stopMultiResearch(): void {
    this.plugin.expansionCoordinator.stop(this.runAvailability.multiResearchKey());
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
    plan?: {
      userWords?: readonly string[];
      session?: ResearchPlanSession;
      outline?: readonly PlanNode[];
      /** 全部研究 on knowledge trees with 「先做企劃再查」 on: the tree a batch outside the fast flow is proofread against. */
      proofTree?: readonly PlanNode[];
      /** 全部研究: aborting it also stops the chart steps of the cards this batch wrote. */
      chartOwner?: AbortSignal;
    }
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
  private async runMultiResearch(
    request: ResearchRequestWithReferences,
    retryBatchKey: string | undefined,
    onSettled: ((web: ResearchWebTally, summaryOnly: number) => void) | undefined,
    tell: (outcome: ChatResearchOutcome) => void,
    signal: AbortSignal | undefined,
    markStarted: () => void,
    onTopic?: (topic: ChatWorkTopic) => void,
    explicitIds?: readonly string[],
    batchKey?: string,
    plan?: {
      userWords?: readonly string[];
      session?: ResearchPlanSession;
      outline?: readonly PlanNode[];
      /** 全部研究 on knowledge trees with 「先做企劃再查」 on: the tree a batch outside the fast flow is proofread against. */
      proofTree?: readonly PlanNode[];
      /** 全部研究: aborting it also stops the chart steps of the cards this batch wrote. */
      chartOwner?: AbortSignal;
    }
  ): Promise<void> {
    // The final question is worked out from what the research finds, never looked up itself (the program integrates it last).
    const wanted = (explicitIds ?? [...this.selection.state.multiSelected]).filter(
      id => !this.cardContext.isFinalQuestionId(id)
    );
    if (!this.session.map || !wanted.length) return;
    // What the batch is about, fixed now: another map on this screen later must not change which cards wait for which, what they
    // are called, or which map a parent is written to.
    const batchMap = { path: this.session.path, id: this.session.map.id };
    const batchPaths = new Map(this.session.map.nodes.map(item => [item.id, item.path]));
    const batchTitles = new Map(
      this.session.map.nodes.map(item => [item.id, this.session.notes.get(item.id)?.title ?? item.path])
    );
    const languageSource = this.cardContext.batchLanguageSource();
    const key = batchKey ?? this.runAvailability.multiResearchKey();
    if (this.plugin.expansionCoordinator.isRunning(key)) {
      new Notice(t("ui.multi_research_already_running"));
      return;
    }
    const selected = wanted
      .map(id => this.session.map!.nodes.find(node => node.id === id))
      .filter((node): node is MapNode => !!node);
    // 淺研究: each card looks up on the look-up model, then writes.
    const light = request.settled?.researchDepth === "fast";
    // Cards researched together are written as one work: each replaces its old text (backup first), so no old figure or second
    // conclusion stays beside the new ones. A card retried from a batch does what that batch did.
    const rewrite =
      request.rewrite ??
      (selected.length >= 2 ||
        (retryBatchKey !== undefined && this.batchRequests.get(retryBatchKey)?.rewrite === true));
    try {
      // The model of the batch is taken once, here: a switch while it runs changes the next batch only (the reasoning level is
      // still read when each card runs, as for any run-once model). A topic with its own
      // model keeps it; every other one runs this model once (never written to the topic, D4).
      const current = {
        model: request.model ?? request.batchModel ?? this.runAvailability.currentModelId(),
        ...(request.model ? {} : { followsCurrent: true })
      };
      const resolved = request.model
        ? []
        : await Promise.all(
            selected.map(async node => ({
              path: node.path,
              ...(await this.plugin.repo.resolveTopicModel(node.path, this.session.map ?? undefined))
            }))
          );
      const ownModel = new Set(resolved.filter(item => item.origin === "override").map(item => item.path));
      // The usage notice of every model the batch will really use, once each, in order; a refusal starts nothing.
      const models = request.model
        ? [request.model]
        : [...new Set(resolved.map(item => (item.origin === "override" ? item.model : current.model)))];
      if (!models.length) models.push(this.plugin.settings.cliModel);
      const confirmEach = async (index: number, run: () => Promise<void>): Promise<boolean> =>
        index >= models.length
          ? (await run(), true)
          : this.plugin.confirmAiUsage(models[index], async () => {
              await confirmEach(index + 1, run);
            });
      await confirmEach(0, async () => {
        const reportProposals = this.reviewControl.treeProposalsReporter();
        if (this.plugin.expansionCoordinator.isRunning(key)) {
          new Notice(t("ui.multi_research_already_running"));
          return;
        }
        // Stop pressed on the continuation while the usage notice was open: nothing is started.
        if (signal?.aborted) return;
        const busy = (node: MapNode): boolean =>
          this.plugin.topicRuns.isBusy(node.path) ||
          this.plugin.quickExpandPending.has(node.path) ||
          this.plugin.topicRuns.hasTask(node.path);
        // A locked topic is skipped before any AI call (AI lock), and counted apart from the busy ones.
        const unlocked = selected.filter(node => !this.runAvailability.aiLockReason("write", [node.id]));
        if (unlocked.length < selected.length)
          new Notice(t("ui.ai_locked_skipped_0", selected.length - unlocked.length));
        const nodes = unlocked.filter(node => !busy(node));
        if (!nodes.length) {
          if (unlocked.length) new Notice(t("ui.multi_research_all_skipped"));
          return;
        }
        if (nodes.length < unlocked.length) new Notice(t("ui.multi_research_skipped", unlocked.length - nodes.length));
        // The batch runs in the background: leave selection mode so the selection bar gets out of the way.
        this.selection.exitMultiSelect("backgroundRun");
        if (!this.closed) this.render();
        // Too large for one request: condensed once for the whole batch, by the first topic that runs, and shared.
        const sources = await this.batchSources(request.referenceGroups ?? [], nodes.length, current.model, signal);
        const shared = {
          referenceGroups: sources.groups,
          requirements: request.requirements,
          ...(request.noteStyle ? { noteStyle: request.noteStyle } : {}),
          ...(rewrite ? { rewrite: true } : {})
        };
        // Kept for "retry with another provider" (D4): the retry changes the model only.
        this.batchRequests.set(key, {
          requirements: request.requirements,
          ...(request.noteStyle ? { noteStyle: request.noteStyle } : {}),
          ...(rewrite ? { rewrite: true } : {}),
          ...(request.referenceGroups?.length ? { referenceGroups: request.referenceGroups } : {}),
          // A brief (全部研究預覽) tried again stays a brief.
          ...(light ? { settled: request.settled } : {}),
          // The conversation's words, so a retry with another provider plans again with them.
          ...(plan?.userWords?.length ? { userWords: plan.userWords } : {})
        });
        // The dialog, 全部研究 and "retry with another provider" take the quality settings; only the map chat adds its
        // "this time" words (images, videos, depth), which win for this batch and are never saved.
        const choicesFor = (): TaskOptions => ({
          ...(request.settled ?? this.runAvailability.modeOptions()),
          ...(request.researchDepth ? { researchDepth: request.researchDepth } : {}),
          ...(request.imagesRequired ? { visualMode: "on" as const } : {}),
          ...(request.imagesOff && !request.imagesRequired ? { visualMode: "off" as const } : {}),
          ...(request.videosRequired ? { videoMode: "on" as const } : {}),
          ...(request.videosOff && !request.videosRequired ? { videoMode: "off" as const } : {}),
          ...shared
        });
        // A retry replaces the failure state of the batch it came from (a running batch is never touched).
        if (retryBatchKey && this.plugin.expansionBatches.get(retryBatchKey)?.status !== "running")
          this.plugin.expansionBatches.delete(retryBatchKey);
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
        // 「先做企劃再查」 of this run: off, only the division of labour of two or more cards is planned.
        const pointByPoint = (): boolean => !!choicesFor().switches?.plan;
        const tooFew = (): boolean => nodes.length < (pointByPoint() ? 1 : 2);
        const fillSingles = async (ids: readonly string[], planSignal: AbortSignal): Promise<void> => {
          const found = await this.topicIntegration.storedBriefsFor(
            nodes.filter(node => ids.includes(node.id)),
            async node =>
              choicesFor().outputLanguage ??
              this.cardContext.batchCardLanguage(
                languageSource,
                await this.plugin.repo.readNote(node.path, this.session.map ?? undefined)
              ),
            planSignal,
            pointByPoint() ? "each" : "omit"
          );
          for (const [id, brief] of found) singles.set(id, brief);
        };
        const aloneIds = (): string[] =>
          [...groupByRoot(this.cardContext.subtreePlanNodes(), batchIds).values()]
            .filter(group => group.length === 1)
            .map(group => group[0]);
        // Two plan blocks in any card of the batch or in its roots stop it before any planning or AI call (research all checked already).
        const stopOnTwoBlocks = async (planSignal: AbortSignal): Promise<void> => {
          if (await this.planBlocks.twoBlocksStop(batchIds, planSignal))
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
          this.plugin.topicRuns.proof.proofreads(choicesFor().researchDepth)
            ? this.crossPorts(model, batchPaths, outcome => (web.proof ??= []).push(outcome))
            : undefined;
        // A parent also starts after the cards of the batch it cites, whatever the order is.
        let cited: ReadonlyMap<string, readonly string[]> = new Map();
        const startFlow = (planSignal: AbortSignal): void => {
          cited = citedWaits(
            batchIds,
            id => session?.prerequisitesOf(id) ?? [],
            id => (session?.modeOf(id) === "integrate" ? this.cardContext.basisNodes(id).map(node => node.id) : [])
          );
          const ports = this.plugin.topicRuns.stagePorts();
          if (
            !ports ||
            // The look-ups of the flow are the point-by-point research: only with the switch on.
            !pointByPoint() ||
            !rewrite ||
            !session ||
            nodes.length < 2 ||
            // A card of the flow holds a slot while it waits for the others' look-ups: every card needs one.
            nodes.length > MAX_BATCH_CONCURRENCY ||
            sources.groups.some(group => group.documents.length)
          )
            return;
          const base = this.cardContext.planRequestBase(
            models.includes(current.model) ? current.model : models[0],
            languageSource
          );
          flow = new ResearchFlow({
            session,
            batchIds,
            tree: this.cardContext.subtreePlanNodes(),
            basisOf: id => this.cardContext.basisNodes(id).map(node => node.id),
            cited,
            titleOf,
            ports,
            base,
            signal: planSignal,
            waitForEnds: (id, others, ended, cardSignal) =>
              this.plugin.topicRuns.waitForEnds(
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
              this.cardContext.batchCardLanguage(
                languageSource,
                await this.plugin.repo.readNote(node.path, this.session.map ?? undefined)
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
          const base = this.cardContext.planRequestBase(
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
                if (tooFew()) return fillSingles(batchIds, planSignal);
                // The map changed since the batch began (the usage notice was open): no plan, so no card runs unplanned.
                if (this.closed || this.session.path !== batchMap.path || this.session.map?.id !== batchMap.id)
                  throw Object.assign(new Error(t("ui.research_plan_map_changed")), { code: "stopped" });
                this.planningBatches.add(key);
                if (!this.closed) this.render();
                // A card alone with a stored plan follows it; with 「先做企劃再查」 on, one without is planned.
                await fillSingles(aloneIds(), planSignal);
                const alone = aloneIds().filter(id => !pointByPoint() || singles.has(id));
                try {
                  const tree = this.cardContext.subtreePlanNodes();
                  const modelId = request.model ?? (models.includes(current.model) ? current.model : models[0]);
                  const modes = new Map([
                    ...batchPlanModes(
                      tree,
                      batchIds,
                      new Set(tree.filter(item => item.researched).map(item => item.id))
                    ),
                    // A card alone in its tree is researched itself, whatever is already written below it.
                    ...aloneIds().map(id => [id, "research" as const] as const)
                  ]);
                  for (const id of alone) modes.delete(id);
                  session = await planBatchTrees(
                    this.plugin.researchPlan,
                    {
                      nodes: tree,
                      describe: id => this.cardContext.describeForReview(id),
                      modes,
                      pointByPoint: pointByPoint(),
                      requirements: request.requirements,
                      userWords: plan?.userWords ?? [],
                      base: this.cardContext.planRequestBase(modelId, languageSource),
                      blocks: this.planBlocks.planBlockPorts(planSignal)
                    },
                    planSignal
                  );
                  this.planBlocks.noticePlanUnsaved(session);
                } catch (error) {
                  this.planBlocks.noticePlanFailure(error, planSignal);
                  throw error;
                } finally {
                  this.planningBatches.delete(key);
                  if (!this.closed) this.render();
                }
                startFlow(planSignal);
                const proofTree = plan?.proofTree;
                if (flow || !proofTree) return;
                const base = this.cardContext.planRequestBase(
                  models.includes(current.model) ? current.model : models[0],
                  languageSource
                );
                const ports = crossOf(base.model);
                if (ports)
                  checks = new KnowledgeChecks(batchIds, { tree: proofTree, titleOf, base, signal: planSignal }, ports);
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
            async (child, batchSignal, accepted, saved, ready) => {
              const textFinal = (): void => {
                flow?.textFinal(child.id);
                ready();
              };
              try {
                return await run(child, batchSignal, accepted, saved, textFinal);
              } finally {
                (flow ?? checks)?.end(child.id);
              }
            };
          await this.plugin.expansionCoordinator.start(
            key,
            nodes,
            heard(async (child, batchSignal, accepted, saved, ready) => {
              if (busy(child)) {
                skipped++;
                session?.settle(child.id, "skipped");
                accepted();
                return "skipped";
              }
              const note = await this.plugin.repo.readNote(child.path, this.session.map ?? undefined);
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
                const outputLanguage =
                  choices.outputLanguage ?? this.cardContext.batchCardLanguage(languageSource, note);
                // Called when the cards this one waits for have ended: only then have they reported.
                const presentBrief = (): string => {
                  if (planned) this.topicIntegration.settleUnran(session!, child.id);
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
                  ): ReturnType<typeof this.topicIntegration.integrateSubtree> =>
                    this.topicIntegration.integrateSubtree(child, batchSignal, sources.groups, {
                      planBrief,
                      planUserText,
                      outputLanguage,
                      keepUpdateMode: true,
                      ...(rewrite ? { rewrite: true } : {}),
                      ...(request.noteStyle ? { noteStyle: request.noteStyle } : {}),
                      ...(choices.runOnce ? { runOnce: choices.runOnce } : {}),
                      scope: {
                        ...this.topicIntegration.integrationScopeOf(
                          session!,
                          child,
                          batchMap,
                          count => (summaryOnly += count)
                        ),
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
                  outcome = await this.researchRun.researchChild(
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
                      if (!choices.switches?.web || result.retrievals === undefined) return;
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
                    inFlow
                      ? flow!.research(child.id, outputLanguage, presentBrief)
                      : light && choices.switches?.web
                        ? lightResearch(brief || (singles.get(child.id)?.text ?? ""))
                        : undefined,
                    (flow ?? checks)?.watch(child.id),
                    plan?.chartOwner,
                    saved,
                    result => {
                      // Its dependants start now: they need its figures and its outcome.
                      if (planned) {
                        session!.report(child.id, result.figures);
                        session!.settle(child.id, "written");
                      }
                      ready();
                    }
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
              const state = this.plugin.expansionBatches.get(key);
              if (state && state.status !== "running" && !reported)
                this.treeAlignment.queueSupportLines(session, batchMap, batchPaths);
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
                      title: this.session.notes.get(node.id)?.title ?? node.path,
                      status: "stopped"
                    });
                  // A plan that failed ends every card without starting one: each is told as failed.
                  const failure = state.failures.find(line => line.startsWith(`${node.path}: `));
                  if (!stopped && !topics.has(node.id) && failure)
                    topics.set(node.id, {
                      id: node.id,
                      title: this.session.notes.get(node.id)?.title ?? node.path,
                      status: "failed",
                      error: failure.slice(node.path.length + 2)
                    });
                }
                // 全部研究 (it passes a batch key) marks its own cards when it ends.
                const shown = !this.closed && this.session.map?.id === batchMap.id;
                if (!batchKey && !(shown && this.runAvailability.treeRunActive()))
                  void this.treeAlignment.markAligned(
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
              if (!this.closed) this.render();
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
  /**
   * The sources a batch of research children shares: the map's own sources are read once. When they are too large for one request
   * the condensing runs once for the whole batch (`sharedCondense`), not once per child.
   */
  async batchSources(
    own: ReferenceGroup[],
    childCount: number,
    model: string,
    signal: AbortSignal | undefined
  ): Promise<{ groups: ReferenceGroup[]; sharedCondense: ((signal: AbortSignal) => Promise<string>) | undefined }> {
    let mapGroups: ReferenceGroup[] = [];
    try {
      mapGroups = await this.cardContext.readMapSourceGroups(signal ?? new AbortController().signal);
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
          undefined,
          condenseSignal
        )
      )
    };
  }
  /** The proofread between the notes of a planned batch, over the run module; each fix is its own undo step. */
  private crossPorts(
    model: string,
    paths: ReadonlyMap<string, string>,
    report: (outcome: ResearchProofOutcome) => void
  ): CrossPorts {
    const runs = this.plugin.topicRuns;
    const map = this.session.map ?? undefined;
    return {
      ask: (request, signal) => runs.proof.crossProof(request, signal),
      apply: (id, saved, issue, known, signal) => {
        const path = paths.get(id)!;
        return runs.proof.applyCrossFix({
          path,
          saved,
          issue,
          known,
          map,
          origin: this.host.owner(),
          signal,
          onWritten: ({ before, after }) => this.noteRecord.recordProofFix(path, before, after)
        });
      },
      show: ids =>
        runs.proof.showProofreading(
          ids.map(id => paths.get(id)!),
          model
        ),
      report
    };
  }
}
