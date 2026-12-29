import { type MultiResearch, type ResearchBatch, type ResearchBatchResult } from "./multi-research";
import { briefKey, onceRequest, type OnceWords } from "./multi-research-request";
import { type ResearchStatus } from "./research-status";
import { StructureReviewControl } from "./structure-review-control";
import { quickOptions } from "./ai-mode";
import { CardTaskContext } from "./card-task-context";
import { TreeAlignment } from "./tree-alignment";
import { MapWrite } from "./map-write";
import { PlanBlocks } from "./plan-blocks";
import { stoppedAlone, type SkipReason } from "./research-report";
import { noWebSource } from "../../core/card-trust";
import { summaryOwner } from "../../core/detail-ai-hash";
import { RunAvailability } from "./run-availability";
import { TopicIntegration } from "./topic-integration";
import { CardRuns } from "./card-runs";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../ai/reference-materials";
import {
  asPicked,
  planPicked,
  planResearchAll,
  splitResearchAll,
  hasResearchedBasis,
  joinChains,
  joinKnowledge,
  ResearchAllRuns,
  runResearchAll,
  type ResearchAllLeafOutcome,
  type ResearchAllPlanOutcome,
  type ResearchAllPorts,
  type ResearchAllResult
} from "./research-all";
import { supportOf } from "./question-plan";
import { MapSession } from "./session/map-session";
import { type MapDocument, treeKindOf, type MapNode } from "../../map-model";
import { treesNamed } from "./tree-zones";
import { errorNotice } from "./note-style-picker";
import { type ChatResearchOutcome, type ChatWorkTopic } from "./map-chat-chain-run";
import { batchPlanModes, planBatchTrees, plannedCards, type ResearchPlanSession } from "../../core/research-plan";
import { pickableTrees } from "./tree-picker";
import { MAX_BATCH_CONCURRENCY } from "./expansion-batch";
import type VisualAgentMapPlugin from "../../main";
import { justDoneOf, type ResearchRest } from "./just-done";
import type { ResearchMeter } from "./research-paint";

/** What 全部研究 needs from the map view. */
export interface ResearchAllControlHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  reviewControl(): StructureReviewControl;
  cardRuns(): CardRuns;
  /** The several-topic research this run goes through, and the 可信度 its cards came to. */
  researchStatus(): ResearchStatus;
  planBlocks(): PlanBlocks;
  mapWrite(): MapWrite;
  topicIntegration(): TopicIntegration;
  treeAlignment(): TreeAlignment;
  researchAllRuns(): ResearchAllRuns;
  render(): void;
  closed(): boolean;
}

/** What one 快速研究 does its own way; what is absent follows the settings. `choice`: the model and level it was asked with. */
export interface BriefOwn extends OnceWords {
  choice?: ReturnType<RunAvailability["runChoice"]>;
  /** The user said not to use their notes: the map's sources stay out. */
  noSources?: boolean;
  /** Read for this request already: these go along and nothing more is read. */
  referenceGroups?: ReferenceGroup[];
  /** The note style chosen for this run only. */
  noteStyle?: string;
  /** Tried again with another provider: what it was asked for before, all of it; only the model is another. */
  again?: ResearchBatch["request"] & Pick<ResearchBatch, "userWords">;
  /** The batch it tries again, whose failures it replaces. */
  retryOf?: string;
  /** The caller's gate when it already told the user about an unreadable template block. */
  gate?: { shown: boolean };
}
/** What the user said for this run only, in 全部研究's window. */
export interface ResearchOwnWords extends OnceWords {
  requirements?: string;
  noteStyle?: string;
  /** The text is compared with its pages once it is written: the research tried again was asked to. */
  check?: true;
}
/** 全部研究 on this map: which trees it can run, the chain from the leaves up, and its stop. */
export class ResearchAllControl {
  /** The run that holds {@link treeProofKey} fits a moved branch (branch-refit.ts), it does not proofread. */
  refitting = false;
  constructor(private readonly host: ResearchAllControlHost) {}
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
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get multiResearch(): MultiResearch {
    return this.host.researchStatus().multiResearch;
  }
  private get planBlocks(): PlanBlocks {
    return this.host.planBlocks();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get topicIntegration(): TopicIntegration {
    return this.host.topicIntegration();
  }
  private get treeAlignment(): TreeAlignment {
    return this.host.treeAlignment();
  }
  private get researchAllRuns(): ResearchAllRuns {
    return this.host.researchAllRuns();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private render(): void {
    this.host.render();
  }
  /** The run of 全部研究 in work: the cards it takes on, and those it wrote. */
  private inWork: { path: string; wanted: ReadonlySet<string>; written: ReadonlySet<string> } | null = null;
  /**
   * How far 全部研究 (or 快速研究 of the whole map) of the open map is, for the header; null when none runs. `done` counts only the
   * cards this run wrote: never a card written before it, and never one that failed or was left alone.
   */
  progress(): { done: number; total: number } | null {
    if (!this.researchAllRuns.isRunning(this.runAvailability.researchAllKey())) return null;
    // A batch tells its cards one by one while it runs, and all of them to `written` when it ends.
    const batches = this.runAvailability
      .researchAllBatchKeys()
      .flatMap(key => this.plugin.expansionBatches?.get(key) ?? [])
      .filter(batch => batch.status === "running");
    const succeeded = batches.reduce((sum, batch) => sum + batch.succeeded, 0);
    const run = this.inWork?.path === this.session.path ? this.inWork : null;
    const total = run ? run.wanted.size : batches.reduce((sum, batch) => sum + batch.total, 0);
    return total ? { done: Math.min(total, (run?.written.size ?? 0) + succeeded), total } : null;
  }
  /** The research that runs on this map, whichever way it was started: 全部研究 or a research of picked cards. */
  meter(): ResearchMeter | null {
    const all = this.progress();
    if (all) return all;
    const batch = this.plugin.expansionBatches?.get(this.runAvailability.multiResearchKey());
    return batch?.status === "running"
      ? { done: batch.succeeded, total: batch.total, stop: () => this.multiResearch.stopMultiResearch() }
      : null;
  }
  /**
   * 全部研究 (map level): unresearched leaves of every tree through multi-research, then each parent bottom-up, each root last.
   * `onlyNew` (全部研究筆記): researched cards are left alone, parents included.
   * `picked` (the cards ticked in 全部研究's window): these and no others, researched or not. Two or more are written whole, as one
   * work; one alone follows its note style, as on every entry that researches one card. `own`: what the user said for this run only.
   * Resolves true when nothing was left to research on trees that get areas: the notice says how to do them again.
   */
  async startResearchAll(
    roots?: readonly string[],
    onlyNew = false,
    picked?: ReadonlySet<string>,
    own: ResearchOwnWords = {}
  ): Promise<boolean | void> {
    if (!this.session.map || this.closed) return;
    if (this.blockedByProof()) return;
    const key = this.runAvailability.researchAllKey();
    const controller = this.researchAllRuns.begin(key);
    if (!controller) {
      new Notice(t("ui.research_all_already_running"));
      return;
    }
    // Every card the run writes is a step of its own while it runs; at its end they are one step (one undo, not one per card).
    const history = this.session.history;
    const mark = history.mark();
    try {
      // The toolbar key turns into 「■ 停止全部研究」 now, and back when the run ends.
      this.render();
      return await this.runTrees(this.session.map, controller, roots, onlyNew, picked, own);
    } catch (error) {
      errorNotice(error);
    } finally {
      history.collapseSince(mark, t(onlyNew || picked ? "ui.research_all_notes" : "ui.research_all"));
      this.inWork = null;
      this.researchAllRuns.end(key, controller);
      if (!this.closed) this.render();
    }
  }
  private async runTrees(
    { id: mapId }: MapDocument,
    controller: AbortController,
    roots: readonly string[] | undefined,
    onlyNew: boolean,
    picked: ReadonlySet<string> | undefined,
    own: ResearchOwnWords
  ): Promise<boolean> {
    const mapPath = this.session.path;
    const languageSource = this.cardContext.batchLanguageSource();
    const live = (): boolean => !this.closed && this.session.path === mapPath && this.session.map?.id === mapId;
    // The research switches of this whole run: a change while it runs applies from the next one.
    const settled = this.runAvailability.modeOptions();
    // So are its model and level: every batch, plan and integration of the run uses these.
    const choice = this.runAvailability.runChoice();
    const batchChoice = { batchModel: choice.model, batchReasoning: choice.reasoning };
    // Several picked cards are written whole: a researched one is only here because it was asked for again.
    const whole = !!picked && picked.size > 1;
    const requirements = own.requirements ?? "";
    const ownWords = {
      requirements,
      ...(own.noteStyle ? { noteStyle: own.noteStyle } : {}),
      ...(own.check ? { check: true as const } : {}),
      ...onceRequest(own)
    };
    let nothingLeft = false;
    // Older notes the planned parents' integrations read as summaries only.
    let summaryOnly = 0;
    // Two flows: the question trees keep the chain below; every card of a knowledge tree is written at once from one outline.
    const nodesNow = this.cardContext.subtreePlanNodes();
    const split = splitResearchAll(
      picked ? asPicked(nodesNow, picked) : nodesNow,
      this.cardContext.basisRelations(),
      id => this.isQuestionRootId(id),
      roots
    );
    // Every card of the trees this run is for, the ones it has nothing to do with included: what the last notice counts.
    const treeRoots = pickableTrees(
      nodesNow,
      id => this.isQuestionRootId(id),
      id => this.cardContext.isFinalQuestionId(id)
    )
      .map(tree => tree.rootId)
      .filter(id => !roots || roots.includes(id));
    const cardsOf = (id: string): string[] => [
      id,
      ...nodesNow.filter(node => node.parentId === id).flatMap(node => cardsOf(node.id))
    ];
    const treeCards = treeRoots.flatMap(cardsOf).filter(id => !picked || picked.has(id));
    const isFinal = (id: string): boolean => this.cardContext.isFinalQuestionId(id);
    const plan = picked
      ? planPicked(nodesNow, this.cardContext.basisRelations(), isFinal, split.questionRoots, picked)
      : planResearchAll(nodesNow, this.cardContext.basisRelations(), isFinal, split.questionRoots, onlyNew);
    const wanted = new Set([...split.knowledgeIds, ...plan.leafIds, ...plan.parentIds]);
    // Why a card was left alone, as far as it is known.
    const leftAlone = new Map<string, SkipReason>();
    for (const id of treeCards)
      if (!wanted.has(id))
        leftAlone.set(
          id,
          this.cardContext.isFinalQuestionId(id)
            ? "final"
            : noWebSource(this.session.notes.get(id))
              ? "filled"
              : "researched"
        );
    // The cards this run wrote on the cards below them; they are marked when it ends.
    const writtenIds = new Set<string>();
    const done = justDoneOf(this.plugin);
    const noteFailedIds = (ids: readonly string[]): void => {
      for (const id of ids) done.failed(mapId, id);
    };
    this.inWork = { path: mapPath, wanted, written: writtenIds };
    // How each card this run wrote or tried came out, for the 可信度 it reached. A card the user stopped is in the report already.
    const cameOut = new Map<string, ChatWorkTopic>();
    const pathsNow = new Map((this.session.map?.nodes ?? []).map(node => [node.id, node.path]));
    const noteFailed = (outcome: ChatResearchOutcome, except: readonly string[] = []): void => {
      if (outcome.kind !== "settled") return;
      for (const topic of outcome.topics ?? [])
        if (topic.status !== "stopped" && !except.includes(topic.id)) cameOut.set(topic.id, topic);
      for (const id of stoppedAlone(outcome)) leftAlone.set(id, "stopped");
    };
    // One usage notice per model for the leaves; with no leaf to research, the parents' model asks once.
    const run = async (): Promise<void> => {
      const reportProposals = this.reviewControl.treeProposalsReporter();
      // The header says at once that it runs and how far it is; nothing else is said.
      // Words given for this run only are not kept, so it is not one to go on with later.
      const all: ResearchRest = { depth: "full", ids: [...wanted] };
      done.begin(mapId, requirements || own.noteStyle ? undefined : all, all);
      if (live()) this.render();
      let referenceGroups: ReferenceGroup[] = [];
      let sourcesRead = false;
      try {
        referenceGroups = await this.cardContext.readMapSourceGroups(controller.signal, { each: [...wanted] });
        sourcesRead = true;
      } catch {
        // A stop (or a read failure) while the sources are read: no sources; the chain halts on the signal below.
      }
      if (controller.signal.aborted) return;
      const settledIds = (outcome: ChatResearchOutcome): string[] =>
        outcome.kind === "settled"
          ? (outcome.topics ?? []).filter(topic => topic.status === "succeeded").map(topic => topic.id)
          : [];
      // The knowledge trees' cards, from one outline taken now; the cards that cannot be written are counted skipped.
      const outline = this.cardContext.subtreePlanNodes();
      const blockedCards = split.knowledgeIds.filter(id => {
        const node = this.session.map?.nodes.find(item => item.id === id);
        const locked = !!this.runAvailability.aiLockReason("write", [id]);
        const blocked = !node || locked || this.cardRuns.holds(node, "chat");
        if (blocked) leftAlone.set(id, locked ? "locked" : "busy");
        return blocked;
      }).length;
      const knowledge: Promise<ResearchAllLeafOutcome> = split.knowledgeIds.length
        ? this.multiResearch
            .startMultiResearch({
              request: {
                ...ownWords,
                settled,
                ...batchChoice,
                ...(whole || split.knowledgeIds.length >= 2 ? { rewrite: true } : {}),
                ...(referenceGroups.length ? { referenceGroups } : {})
              },
              signal: controller.signal,
              ids: split.knowledgeIds,
              key: this.runAvailability.researchAllKnowledgeKey(),
              // With 「先做企劃再查」 on, these cards are planned and looked up like any batch; the outline still proofreads them.
              ...(settled.switches?.plan ? { proofTree: outline } : { outline }),
              chartOwner: controller.signal,
              sourcesRead
            })
            .then(outcome => {
              for (const id of settledIds(outcome)) writtenIds.add(id);
              noteFailed(outcome);
              if (outcome.kind !== "settled") return { kind: "not_started" };
              const { succeeded, failed, stopped } = outcome;
              return { kind: "settled", succeeded, failed, stopped };
            })
        : Promise.resolve({ kind: "not_started" });
      // One chain of question trees, with its own plan and leaf batch.
      const chain = async (chainRoots: string[], after: boolean): Promise<ResearchAllResult> => {
        // The research plan of this run: made once by the plan port, shared by the leaf batches and the parents' integrations, and
        // ended however the run ends.
        let session: ResearchPlanSession | undefined;
        // Two or more cards in the run replace their old text, leaves and parents alike (see runMultiResearch).
        let rewrite = whole;
        const planFailed = (ids: string[]): ResearchAllPlanOutcome => {
          noteFailedIds(ids);
          return { kind: "failed", cards: ids.length };
        };
        // Two plan blocks in any card of the run (research or integrate) or in its root stop it before any planning or AI call.
        const preflight = async (
          cards: { research: string[]; integrate: string[] },
          planSignal: AbortSignal
        ): Promise<ResearchAllPlanOutcome> => {
          const ids = [...cards.research, ...cards.integrate];
          rewrite = whole || ids.length >= 2;
          return (await this.planBlocks.twoBlocksStop(ids, planSignal)) ? planFailed(ids) : { kind: "planned" };
        };
        const ports: ResearchAllPorts = {
          roots: chainRoots,
          onlyNew,
          ...(picked ? { picked } : {}),
          preflight,
          plan: async (cards, planSignal) => {
            let outcome: ResearchAllPlanOutcome = { kind: "planned" };
            // The usage notice comes first (once per model: the batches after it do not ask again).
            const confirmed = await this.plugin.confirmAiUsage(choice.model, async () => {
              const tree = this.cardContext.subtreePlanNodes();
              const ids = [...cards.research, ...cards.integrate];
              const covered = plannedCards(tree, ids, settled.switches?.plan ? 1 : 2);
              rewrite = whole || ids.length >= 2;
              if (await this.planBlocks.twoBlocksStop(ids, planSignal)) {
                outcome = planFailed(covered);
                return;
              }
              try {
                session = await planBatchTrees(
                  this.plugin.researchPlan,
                  {
                    nodes: tree,
                    describe: id => this.cardContext.describeForReview(id),
                    modes: batchPlanModes(
                      tree,
                      ids,
                      new Set(tree.filter(item => item.researched).map(item => item.id))
                    ),
                    requirements,
                    userWords: [],
                    pointByPoint: !!settled.switches?.plan,
                    base: this.cardContext.planRequestBase(
                      choice.model,
                      this.cardContext.batchLanguageSource(),
                      choice.reasoning
                    ),
                    blocks: this.planBlocks.planBlockPorts(planSignal)
                  },
                  planSignal
                );
                this.planBlocks.noticePlanUnsaved(session);
              } catch (error) {
                this.planBlocks.noticePlanFailure(error, planSignal);
                const code = (error as { code?: unknown } | null)?.code;
                outcome = code === "stopped" || planSignal.aborted ? { kind: "stopped" } : planFailed(covered);
              }
            });
            return confirmed ? outcome : { kind: "not_started" };
          },
          nodes: () => this.cardContext.subtreePlanNodes(),
          relations: () => this.cardContext.basisRelations(),
          isFinalQuestion: id => this.cardContext.isFinalQuestionId(id),
          live,
          research: async (leafIds, signal, parentIds) => {
            // A tree with one card in the run has no plan: its parent comes one by one after the batch, and so does all that rests on it.
            const planned = (id: string): boolean => session?.modeOf(id) === "integrate";
            const parents = parentIds.filter(
              id =>
                planned(id) &&
                supportOf(this.cardContext.subtreePlanNodes(), this.cardContext.basisRelations(), id).every(
                  other => !parentIds.includes(other) || planned(other)
                )
            );
            const batch = async (ids: string[]): Promise<ResearchAllLeafOutcome> => {
              const outcome = await this.multiResearch.startMultiResearch({
                request: {
                  ...ownWords,
                  settled,
                  ...batchChoice,
                  ...(rewrite ? { rewrite: true } : {}),
                  ...(referenceGroups.length ? { referenceGroups } : {})
                },
                signal,
                ids,
                key: this.runAvailability.researchAllLeafKey(after),
                ...(session ? { session } : {}),
                chartOwner: controller.signal
              });
              if (outcome.kind === "settled") summaryOnly += outcome.summaryOnly;
              for (const id of settledIds(outcome)) writtenIds.add(id);
              if (outcome.kind !== "settled") return { kind: "not_started" };
              const ran = (outcome.topics ?? []).filter(topic => parents.includes(topic.id));
              if (live() && !signal.aborted) await this.mapWrite.hydrate();
              // A parent with nothing to be written from, or locked meanwhile, did not fail: the one by one step counts it as skipped.
              const unran = ran.filter(
                topic =>
                  topic.status === "failed" &&
                  live() &&
                  (ports.state(topic.id) === "locked" ||
                    !hasResearchedBasis(
                      this.cardContext.subtreePlanNodes(),
                      this.cardContext.basisRelations(),
                      topic.id
                    ))
              );
              noteFailed(
                outcome,
                unran.map(topic => topic.id)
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
            const now = this.cardContext.subtreePlanNodes();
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
            if (live()) await this.mapWrite.hydrate();
          },
          onSkip: (id, reason) => void leftAlone.set(id, reason),
          state: id => {
            const node = this.session.map?.nodes.find(item => item.id === id);
            if (!node) return "missing";
            if (this.runAvailability.aiLockReason("write", [id])) return "locked";
            return this.cardRuns.holds(node, "chat") ? "busy" : "ready";
          },
          integrate: async (id, signal) => {
            const unsure = summaryOwner(this.session.notes.get(id) ?? {}) === "unknown";
            const basePath = pathsNow.get(id);
            let step: object | undefined;
            const unwatch = basePath && this.session.history.watchWrites(basePath, entry => (step = entry));
            const outcome = await this.topicIntegration
              .integrateOne(id, signal, referenceGroups, live, {
                session,
                languageSource,
                map: { path: mapPath, id: mapId },
                onSummaryOnly: count => {
                  summaryOnly += count;
                },
                rewrite,
                runOnce: choice,
                ...ownWords
              })
              .catch((error: unknown) => {
                noteFailedIds([id]);
                throw error;
              })
              .finally(() => unwatch && unwatch());
            if (outcome === "written" || outcome === "failed")
              cameOut.set(id, {
                id,
                title: this.cardContext.describeForReview(id)?.title ?? "",
                status: outcome === "written" ? "succeeded" : "failed"
              });
            if (outcome === "written") {
              writtenIds.add(id);
              done.written(mapId, id, step);
              if (unsure && basePath) done.unsure(mapId, id, basePath);
            } else if (outcome === "failed") noteFailedIds([id]);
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
      // Closed on the way, the cards that never came out stay to be finished.
      if (live() && !controller.signal.aborted) done.dropRest(mapId);
      if (result.notStarted) done.notStarted(mapId, leftAlone);
      else {
        for (const [id, reason] of leftAlone) {
          if (writtenIds.has(id)) continue;
          // The cards below it failed and are listed themselves.
          if (reason === "nothing" && result.failed) done.forget(mapId, id);
          else done.skipped(mapId, id, reason);
        }
        // Nothing the user can act on, so it is told in the log only.
        if (summaryOnly)
          this.plugin.logs?.appendLog("info", `research-all older notes read as summaries: ${summaryOnly}`);
        await this.host.researchStatus().trust.keepRun(mapPath, [...cameOut.values()], pathsNow);
      }
      reportProposals();
      if (live()) {
        await this.mapWrite.hydrate();
        // The run is over (it marks nothing while it runs): the cards it wrote have now seen what is below them.
        if (writtenIds.size) await this.treeAlignment.markAligned([...writtenIds]);
        this.render();
      } else if (writtenIds.size) await this.treeAlignment.markAligned([...writtenIds], { path: mapPath, id: mapId });
    };
    // Leaves are confirmed by the batch itself (once per model); a plan with parents only, or both flows at once, asks for the current model here.
    if (!wanted.size) {
      // Every card is researched, or there is no tree: said at once, with what to choose to do them again where that is offered.
      const offered = !!treeCards.length && this.zonesAllowed();
      // At the top: the menu beside 全部研究 opens below the header and would cover it there.
      new Notice(
        treeCards.length
          ? [
              t("ui.research_all_nothing_left_0", treeCards.length),
              ...([...leftAlone.values()].includes("filled") ? [t("ui.research_filled_next")] : []),
              ...(offered
                ? [t("ui.research_all_redo_0_1", t("ui.research_all"), t("ui.research_pick_again_short"))]
                : [])
            ].join(" ")
          : t("ui.research_all_no_tree"),
        12000
      );
      nothingLeft = offered;
    } else if (plan.leafIds.length && !split.knowledgeIds.length) await run();
    else await this.plugin.confirmAiUsage(choice.model, run);
    return nothingLeft && live();
  }
  /** The user stops it: nothing is offered to be finished. */
  stopByUser(): void {
    if (this.session.map) justDoneOf(this.plugin).dropRest(this.session.map.id);
    this.stopResearchAll();
  }
  /** Stops 全部研究 on this map: the chain's controller, and its own leaf batch through the coordinator (processes killed, nothing written after). */
  stopResearchAll(): void {
    this.researchAllRuns.stop(this.runAvailability.researchAllKey());
    for (const key of this.runAvailability.researchAllBatchKeys()) this.plugin.expansionCoordinator?.stop(key);
  }
  /** A research plan still being made stops with the view: no card starts after it. */
  stopPlanning(): void {
    for (const planning of this.multiResearch.planningBatches) this.plugin.expansionCoordinator?.stop(planning);
  }
  /** The batch of 快速研究: each card researched briefly once, from the outline of its tree, then its charts, and what the user turned on (`quickOptions`); no plan. `key`: one card's own batch. */
  runBriefs(
    ids: readonly string[],
    signal: AbortSignal,
    key = this.runAvailability.researchAllKnowledgeKey(),
    /** The user's own words for the research, sent with every card. */
    requirements = "",
    { choice, noSources, referenceGroups, noteStyle, again, retryOf, gate, ...once }: BriefOwn = {}
  ): Promise<ResearchBatchResult> {
    const { userWords, ...before } = again ?? {};
    return this.multiResearch.startMultiResearch({
      request: {
        requirements,
        settled: quickOptions(this.plugin.settings, once.pictures === "none"),
        // A card that holds the user's own text keeps it.
        rewrite: false,
        ...onceRequest(once),
        ...(referenceGroups ? { referenceGroups } : {}),
        ...(choice ? { batchModel: choice.model, batchReasoning: choice.reasoning } : {}),
        ...(noteStyle ? { noteStyle } : {}),
        ...before
      },
      ...(userWords ? { userWords } : {}),
      signal,
      ids,
      key,
      ...(gate ? { gate } : {}),
      ...(retryOf ? { retryOf } : {}),
      ...(noSources || referenceGroups ? { sourcesRead: true } : {}),
      outline: this.cardContext.subtreePlanNodes(),
      chartOwner: signal
    });
  }
  /** 完整研究 of picked cards while 全部研究 runs: the map's batch for picked cards, written as that run would write them. */
  async researchBeside(
    ids: readonly string[],
    { requirements = "", noteStyle, check, ...once }: ResearchOwnWords
  ): Promise<void> {
    await this.multiResearch.startMultiResearch({
      request: {
        requirements,
        ...(noteStyle ? { noteStyle } : {}),
        ...(check ? { check } : {}),
        ...onceRequest(once)
      },
      ids
    });
  }
  /** 快速研究 of one card with the user's words, in a batch of its own that ends when `signal` does. */
  async briefCard(node: MapNode, signal: AbortSignal, text: string, own?: BriefOwn): Promise<ResearchBatchResult> {
    const key = briefKey(this.session.path, [node.id]);
    const stop = (): void => this.plugin.expansionCoordinator.stop(key);
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await this.runBriefs([node.id], signal, key, text, own);
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }
  /** 全部校對 runs on this map: says so. */
  blockedByProof(): boolean {
    if (!this.cardRuns.treeProofRunning()) return false;
    new Notice(t(this.refitting ? "ui.research_blocked_by_refit" : "ui.research_all_blocked_by_proof"));
    return true;
  }
  treeProofKey(): string {
    return `tree-proof:${this.session.path}`;
  }
  /** A root that runs 全部研究's question flow: an issue tree, or a final question (it rests on the other trees' roots). A map without the two kinds (AIM, book) keeps that one flow. */
  isQuestionRootId(id: string): boolean {
    if (!this.zonesAllowed()) return true;
    return (
      !!this.session.map &&
      (treeKindOf(this.session.map.nodes, id) === "analysis" || this.cardContext.isFinalQuestionId(id))
    );
  }
  /** The whole-tree research entries are for an ordinary mind map only (not AIM or a book). */
  zonesAllowed(): boolean {
    return !!this.session.map && !this.session.map.aim && !this.runAvailability.hasBookPipeline();
  }
  /** Whether the trees get their named areas (see `treesNamed`): also while a book runs, when it has a tree of its own. */
  areasShown(): boolean {
    return treesNamed(this.session.map, this.runAvailability.hasBookPipeline());
  }
}
