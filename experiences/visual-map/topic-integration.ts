import { hasUncheckedPoints } from "../../core/unchecked-points";
import { withoutEarlierText } from "../../core/earlier-text";
import { userWordsOf } from "../../core/user-words-write";
import { type RunStyle } from "../../ai/note-style-store";
import type { AiResult } from "../../ai/types";
import type { PlanBlocks } from "./plan-blocks";
import { type StagedParent } from "./research-flow";
import { errorMessage } from "../../core/error-message";
import { withThinkingOrigin } from "./thinking-origin";
import { summaryForPrompt } from "./note-write-helpers";
import { t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { documentsSnapshot, groupsForCard, type ReferenceGroup } from "../../ai/reference-materials";
import { type ResearchAllParentOutcome } from "./research-all";
import { type MapDocument, type MapNode } from "../../map-model";
import { History } from "../../map-history";
import { isCardTaskSentence } from "./chat-card-task";
import { synthesisGoalTask } from "./steps/fragments";
import { type Note } from "../../repository";
import { plannedUpdateMode, summaryOwner } from "../../core/detail-ai-hash";
import type { UpdateMode } from "../../ai/note-style-recipe";
import { type WritebackHooks } from "./topic-run";
import type { ChartSteps, ChartTarget } from "./research-charts";
import { buildSubtreeOutline, subtreeOutlineText } from "./subtree-plan";
import {
  groupByRoot,
  singleCardBrief,
  type PlanBlockPorts,
  type ResearchPlanSession,
  type CardOutcome
} from "../../core/research-plan";
import { basisLookedUp } from "../../core/card-trust";
import { childContribution } from "../../core/integration-content";
import { TaskOptions, type RunOnceModel, type SynthesisObserver } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession, Action } from "./session/map-session";
import { rereadNote } from "./reread-note";
import { describeCard, type CardTaskContext } from "./card-task-context";
import { justDoneOf } from "./just-done";
import type { TreeAlignment } from "./tree-alignment";
import type { ChatTurns } from "./chat-turns";

/**
 * Writes an AI synthesis result into the parent topic. `save` re-checks the map, sources and parent note and throws
 * (writing nothing) when anything changed; the caller decides whether the run may still write before calling it.
 */
export type SynthesisWrite = (
  result: AiResult,
  save: (summary: string, detail: string) => Promise<void>,
  summary: string,
  detail: string
) => void | Promise<void>;
/**
 * The options a chat integration runs with: what the integration dialog hands over when its fields are left as they come up
 * (no web search or images, the full content of the subtopics, no template or tone chosen, no extra requirements). An
 * integration is always Quick (no web search; D-2026-10-229). The user picks no sources in the chat; the map's own data
 * sources (`referenceGroups`, read by the caller) go in as they do for a research (the owner overturned the old rule that
 * an integration reads none). `synthesisTitle` is the new topic's name and only a multi-select integration has one. Pure,
 * so a test can hold it against the real dialog.
 */
export function chatSynthesisOptions(input: {
  outputLanguage: ContentLanguage;
  synthesisTitle?: string;
  referenceGroups?: ReferenceGroup[];
}): TaskOptions {
  return {
    synthesisContent: "full",
    referenceGroups: input.referenceGroups ?? [],
    outputLanguage: input.outputLanguage,
    requirements: "",
    researchMode: "local",
    researchDepth: "normal",
    visualMode: "off",
    ...(input.synthesisTitle !== undefined ? { synthesisTitle: input.synthesisTitle } : {})
  };
}
/**
 * The update mode of an integration: a note style that does not set one (the kind's built-in default, or an old topic's implicit
 * style) integrates as a whole rewrite, so the old Detail is not carried forward; a style the user chose runs as it says.
 */
export function integrationUpdateMode(run: Pick<RunStyle, "updateMode" | "recipe">): UpdateMode {
  const unset = run.recipe.implicit === true || (run.recipe.source === "kind" && run.recipe.ref.startsWith("builtin:"));
  return run.updateMode === "merge" && unset ? "fresh" : run.updateMode;
}
/** The fence of one planned parent's integration (research editor): see {@link TopicIntegration}'s integrationScopeOf. */
export interface IntegrationScope {
  /** The map the batch started on: the integration asks and writes only while this map is still the one on screen. */
  map: { path: string; id: string };
  /** Direct children whose full text goes in: the ones this run wrote. The others give their summary. */
  fullPaths: ReadonlySet<string>;
  /** Direct children not updated in this run, with how they came out: their document says its text is old. */
  stale: ReadonlyMap<string, Exclude<CardOutcome, "written">>;
  /** Hears how many older notes (with a full text) went in as summaries only. */
  onSummaryOnly: (count: number) => void;
  /** The fast flow: written from the look-ups of the batch cards below while those are written; only the other cards are read. */
  staged?: StagedParent;
  /** A planned batch with a cross proofread: hears the saved note. */
  onSaved?: (note: Note) => void;
  /** The batch carries a request of the user's own: hears what a check among it came to for this card. */
  onAnswer?: (answer: string | undefined) => void;
}

/** What integrating a card's subtree needs: the modules it reads and the few things the view still does. */
export interface TopicIntegrationHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  closed(): boolean;
  cards(): CardTaskContext;
  alignment(): TreeAlignment;
  chatTurns(): Pick<ChatTurns, "finalQuestions">;
  /** `step`: for a step of a run, which a map that is slow to draw paces. */
  render(step?: boolean): void;
  hydrate(): Promise<unknown>;
  treeRunActive(): boolean;
  markMade(id: string, previous: Action | undefined): void;
  recordNoteWrite(path: string, before: Note, after: Note, label: string, followsAligned?: boolean): void;
  /** Where the charts of a note of this map go. */
  charts(steps?: ChartSteps): ChartTarget;
  writebackHooks(): WritebackHooks;
  planBlocks(): PlanBlocks;
  startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string,
    failed: (message: string, stopped?: boolean) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void>;
}

/** Integrating the cards under a card into it: each level's plan, directions, AI run and write. */
export class TopicIntegration {
  /**
   * The division-of-labour text of the card an integration is about to write, by note path: set just before the run and dropped
   * after it. It is not part of the task options, which are kept for a retry (a brief of one run must not outlive it).
   */
  private readonly planBriefs = new Map<string, string>();
  private readonly planUserTexts = new Map<string, string>();
  /** What a planned parent's integration is fenced to while it runs (kept per card like the brief, dropped when it ends). */
  private readonly integrationScopes = new Map<string, IntegrationScope>();
  /** How a running integration's charts are started when the run it belongs to decides that (kept per card like the brief). */
  private readonly chartSteps = new Map<string, ChartSteps>();
  constructor(private readonly host: TopicIntegrationHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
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
  private get closed(): boolean {
    return this.host.closed();
  }
  /** A card of the shared plan this run never ran (busy, locked, gone, or left out by research all) counts as skipped, so the brief names it and its document is marked old. */
  settleUnran(session: ResearchPlanSession, id: string): void {
    for (const other of session.prerequisitesOf(id)) if (!session.outcomeOf(other)) session.settle(other, "skipped");
  }
  /** The fence of one planned parent: the map the batch started on, which children give their full text, which were not updated this run. */
  integrationScopeOf(
    session: Pick<ResearchPlanSession, "outcomeOf">,
    node: MapNode,
    map: { path: string; id: string },
    onSummaryOnly: (count: number) => void
  ): IntegrationScope {
    // The cards it reads: its subtopics and, for a final question, the cards it cites.
    const children = this.host.cards().basisNodes(node.id);
    return {
      map,
      fullPaths: new Set(children.filter(child => session.outcomeOf(child.id) === "written").map(child => child.path)),
      stale: new Map(
        children.flatMap(child => {
          const outcome = session.outcomeOf(child.id);
          return outcome && outcome !== "written" ? [[child.path, outcome] as const] : [];
        })
      ),
      onSummaryOnly
    };
  }
  /**
   * A card without a plan of this run follows the plan stored in the notes (its own outline, the root's shared part): no planning
   * call, no block written. `undefined` when nothing is stored; "ambiguous" only when the shared preflight ({@link twoBlocksStop})
   * was skipped.
   */
  private async storedBriefOf(
    node: MapNode,
    language: ContentLanguage,
    ports: PlanBlockPorts,
    /** Every card of the map by the root of its tree. */
    groups: ReadonlyMap<string, readonly string[]>,
    points?: "each" | "omit"
  ): Promise<{ text: string; figureNames: readonly string[] } | "ambiguous" | undefined> {
    const [rootId, inTree] = [...groups].find(([, ids]) => ids.includes(node.id)) ?? [node.id, [node.id]];
    const own = await ports.read(node.id);
    const root = rootId === node.id ? own : await ports.read(rootId);
    const found = singleCardBrief({
      cardId: node.id,
      rootId,
      own,
      root,
      names: ports.names,
      titleOf: id =>
        describeCard(this.map, this.notes, id)?.title ?? this.map?.nodes.find(item => item.id === id)?.path ?? id,
      language,
      inTree: id => id === rootId || inTree.includes(id),
      ...(points ? { points } : {})
    });
    if (found.kind === "ambiguous") return "ambiguous";
    return found.kind === "brief" ? { text: found.text, figureNames: found.figureNames } : undefined;
  }
  /**
   * The shared stored-plan brief of every entry: the brief of each of these cards that has no plan in this session (research and
   * integrate alike). Cards with nothing stored are not in the result. Throws "ambiguous" (no notice: run {@link twoBlocksStop} first).
   */
  async storedBriefsFor(
    nodes: readonly MapNode[],
    languageOf: (node: MapNode) => Promise<ContentLanguage>,
    signal: AbortSignal,
    /** Research calls pass the 「先做企劃再查」 switch; an integration keeps the points as they are. */
    points?: "each" | "omit"
  ): Promise<Map<string, { text: string; figureNames: readonly string[] }>> {
    const briefs = new Map<string, { text: string; figureNames: readonly string[] }>();
    const tree = this.host.cards().subtreePlanNodes();
    const groups = groupByRoot(
      tree,
      tree.map(item => item.id)
    );
    // The cards of a tree share its root's block: each note is read once.
    const ports = this.host.planBlocks().planBlockPorts(signal);
    const blocks = new Map<string, ReturnType<PlanBlockPorts["read"]>>();
    const read = (id: string): ReturnType<PlanBlockPorts["read"]> => {
      const known = blocks.get(id) ?? ports.read(id);
      blocks.set(id, known);
      return known;
    };
    for (const node of nodes) {
      const found = await this.storedBriefOf(node, await languageOf(node), { ...ports, read }, groups, points);
      if (found === "ambiguous") throw Object.assign(new Error("ambiguous"), { code: "ambiguous", detail: node.id });
      if (found) briefs.set(node.id, found);
    }
    return briefs;
  }
  /** Integrates one card from its basis, written into it only while the signal holds and `live()` (全部研究 and the chat roll-up). */
  async integrateOne(
    id: string,
    signal: AbortSignal,
    referenceGroups: ReferenceGroup[],
    live: () => boolean,
    /** 全部研究 passes its plan run; the roll-up passes none and follows the plan stored in the notes. */
    planRun?: {
      session?: ResearchPlanSession;
      languageSource: ReturnType<CardTaskContext["batchLanguageSource"]>;
      map: { path: string; id: string };
      onSummaryOnly: (count: number) => void;
      rewrite: boolean;
      /** The model and level the whole run started with. */
      runOnce: RunOnceModel;
      /** What the user said for this run only; a planned card has the requirements in its plan. */
      requirements?: string;
      noteStyle?: string;
    },
    /** The model and level of the chat message a roll-up belongs to. */
    runOnce: RunOnceModel | undefined = planRun?.runOnce
  ): Promise<ResearchAllParentOutcome> {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return "none";
    const unsure = summaryOwner(this.notes.get(id) ?? {}) === "unknown";
    const session = planRun?.session;
    const languageSource = planRun ? planRun.languageSource : this.host.cards().batchLanguageSource();
    // A planned parent gets its brief now, when it starts: the cards under it have reported by this point.
    let planBrief = "";
    let outputLanguage: ContentLanguage | undefined;
    const planned = session?.modeOf(id) === "integrate";
    if (session && planned) {
      const note = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
      outputLanguage = this.host.cards().batchCardLanguage(languageSource, note);
      this.settleUnran(session, id);
      planBrief = session.brief(
        id,
        cardId => this.notes.get(cardId)?.title ?? this.map?.nodes.find(item => item.id === cardId)?.path ?? cardId,
        outputLanguage
      );
    } else if (!session?.has(id)) {
      // A parent with no plan in this run follows the plan stored in its notes, as a planned one gets its brief.
      const note = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
      const language = this.host.cards().batchCardLanguage(languageSource, note);
      const stored = (await this.storedBriefsFor([node], async () => language, signal)).get(id);
      if (stored) {
        planBrief = stored.text;
        outputLanguage = language;
      }
    }
    const own = {
      // Stopping the run ends its charts too.
      charts: { owner: signal },
      ...(planRun?.rewrite ? { rewrite: true } : {}),
      ...(planRun ? { inFullResearch: true } : {}),
      ...(runOnce ? { runOnce } : {}),
      ...(planRun?.noteStyle ? { noteStyle: planRun.noteStyle } : {}),
      ...(planRun?.requirements && !planned ? { requirements: planRun.requirements } : {})
    };
    const done = await this.integrateSubtree(
      node,
      signal,
      referenceGroups,
      planBrief
        ? {
            ...own,
            planBrief,
            outputLanguage,
            scope:
              planned && planRun
                ? this.integrationScopeOf(session, node, planRun.map, planRun.onSummaryOnly)
                : undefined,
            keepUpdateMode: true
          }
        : own
    );
    if (!planRun && unsure && done.outcome === "written") new Notice(t("ui.summary_unsure_backed_up_0", 1));
    if (planned) session?.settle(id, done.outcome === "none" ? "failed" : done.outcome);
    if (live()) await rereadNote(this.host.session(), this.plugin.repo, node);
    return done.outcome;
  }
  /**
   * Integrates a card from its subtree through the synthesis task, as research all and a planned batch do. `written` only when a
   * note was really written; a failed run carries its message. The plan's brief goes in beside the options (never into them: the
   * options are kept for a retry) and is dropped when the run ends. `rewrite` writes the card whole; otherwise the update mode
   * is the one integration picks itself.
   */
  async integrateSubtree(
    node: MapNode,
    signal: AbortSignal,
    referenceGroups: ReferenceGroup[],
    extra: {
      planBrief?: string;
      /** The planned card's own share of the requirements (see {@link trustedPlanText}); kept like the brief and dropped when the run ends. */
      planUserText?: string;
      rewrite?: boolean;
      /** The run is a full research (also of the cards below). */
      inFullResearch?: boolean;
      /** A planned batch's parent: no rewrite means the user's own update mode, never the fresh that research all's integration picks. */
      keepUpdateMode?: boolean;
      noteStyle?: TaskOptions["noteStyle"];
      /** The user's own words for this run. */
      requirements?: string;
      runOnce?: TaskOptions["runOnce"];
      /** A planned parent: the language its cards are written in (the same as its division-of-labour text). */
      outputLanguage?: ContentLanguage;
      /** A planned parent: the map must still be the batch's, and some direct child must have content, else nothing is asked or written. */
      scope?: IntegrationScope;
      /** What the charts of the written note wait for and what stops them; absent: at once, on their own. */
      charts?: ChartSteps;
    } = {}
  ): Promise<{ outcome: ResearchAllParentOutcome; message?: string }> {
    let written = false;
    let failedRun = false;
    let stopped = false;
    let message: string | undefined;
    if (extra.scope) {
      const { map, fullPaths } = extra.scope;
      if (this.closed || this.path !== map.path || this.map?.id !== map.id)
        return { outcome: "failed", message: t("ui.research_plan_map_changed") };
      // Re-read now: the children may all have failed, and a card that never had research has nothing to integrate.
      const children = this.host.cards().basisNodes(node.id);
      const notes = await Promise.all(
        children.map(child => this.plugin.repo.readNote(child.path, this.map ?? undefined))
      );
      if (
        !extra.scope.staged &&
        !notes.some((note, index) => childContribution(note, fullPaths.has(children[index].path)) !== "none")
      )
        return { outcome: "failed", message: t("ui.research_plan_no_child_content") };
      if (this.closed || this.path !== map.path || this.map?.id !== map.id)
        return { outcome: "failed", message: t("ui.research_plan_map_changed") };
      this.integrationScopes.set(node.path, extra.scope);
    }
    if (extra.planBrief) this.planBriefs.set(node.path, extra.planBrief);
    if (extra.planUserText) this.planUserTexts.set(node.path, extra.planUserText);
    if (extra.charts) this.chartSteps.set(node.path, extra.charts);
    try {
      await this.host.startSynthesis(
        node,
        {
          ...chatSynthesisOptions({
            outputLanguage: extra.outputLanguage ?? this.plugin.settings.language,
            referenceGroups: groupsForCard(referenceGroups, node.id)
          }),
          researchMode: "local",
          subtreeIntegration: true,
          batched: true,
          signal,
          onProgress: () => {},
          ...(extra.rewrite ? { updateMode: "fresh" as const } : {}),
          ...(extra.inFullResearch ? { inFullResearch: true } : {}),
          ...(extra.keepUpdateMode ? { keepUpdateMode: true } : {}),
          ...(extra.noteStyle ? { noteStyle: extra.noteStyle } : {}),
          ...(extra.requirements ? { requirements: extra.requirements } : {}),
          ...(extra.runOnce ? { runOnce: extra.runOnce } : {})
        },
        "",
        (failure, byUser) => {
          failedRun = true;
          stopped = !!byUser;
          message = failure;
        },
        () => {},
        {
          isOpen: () => false,
          accepted: cancel => signal.addEventListener("abort", cancel, { once: true }),
          onWritten: () => {
            written = true;
            extra.scope?.staged?.saved();
          }
        }
      );
    } catch (error) {
      failedRun = true;
      message = errorMessage(error);
    } finally {
      this.planBriefs.delete(node.path);
      this.planUserTexts.delete(node.path);
      this.integrationScopes.delete(node.path);
      this.chartSteps.delete(node.path);
    }
    return written
      ? { outcome: "written" }
      : failedRun
        ? { outcome: stopped && !signal.aborted ? "stopped" : "failed", ...(message ? { message } : {}) }
        : { outcome: "none" };
  }
  async integrateChildren(
    node: MapNode,
    options?: TaskOptions,
    direction = "",
    drafted?: SynthesisWrite,
    failed?: (message: string, kept?: boolean) => void,
    accepted?: () => void
  ): Promise<void> {
    if (!this.map || this.plugin.topicRuns.noteRuns.holds(node.path, "running")) {
      failed?.(t("ui.ai_running_ai"));
      return;
    }
    const map = this.map;
    const mapPath = this.path,
      mapId = map.id;
    const children = this.host.cards().basisNodes(node.id);
    const childIds = (): string =>
      this.host
        .cards()
        .basisNodes(node.id)
        .map(item => item.id)
        .sort()
        .join("|");
    const startIds = children
      .map(child => child.id)
      .sort()
      .join("|");
    const scope = this.integrationScopes.get(node.path);
    if (scope && (this.path !== scope.map.path || map.id !== scope.map.id)) {
      failed?.(t("ui.research_plan_map_changed"));
      return;
    }
    // The user's own words, not the goal the dialog or the chat's button fills in: they may ask to check the cards.
    const asked =
      !!scope?.onAnswer ||
      !!options?.requirements?.trim() ||
      (!!direction.trim() &&
        direction !== t("ui.identify_shared_conclusions_key_differences_tradeoffs_and_ne") &&
        !isCardTaskSentence("synthesize", direction));
    const staged = scope?.staged;
    const charts = this.host.charts(this.chartSteps.get(node.path));
    // The fast flow writes the batch cards below at the same time: only the other cards are read, waited for and compared.
    const read = staged ? children.filter(child => !staged.below.has(child.id)) : children;
    // `count`: the first read tells how many older notes went in as summaries only (the check read after it does not count again).
    const readSources = (count = false): Promise<ReferenceGroup> =>
      this.host.cards().topicReferenceGroup(read, options?.synthesisContent === "summary" ? "summary" : "strong", {
        language: options?.outputLanguage,
        // On a map with a final question the integration must see which cards were never researched.
        markUnresearched: this.host.chatTurns().finalQuestions().length > 0,
        ...(scope
          ? {
              fullPaths: scope.fullPaths,
              stale: scope.stale,
              ...(count ? { onSummaryOnly: scope.onSummaryOnly } : {})
            }
          : {})
      });
    const selectedSources = options?.referenceGroups ?? [];
    let findingsSent = false;
    let lookedUp = false;
    let synthesisRun: Awaited<ReturnType<CardTaskContext["detailTemplateFor"]>> | undefined;
    let updateMode: UpdateMode | undefined;
    let task = "";
    let childSources: ReferenceGroup | undefined;
    let wrote = false;
    await this.plugin.topicRuns.start(node.path, "integrateChildren", {
      ...this.host.writebackHooks(),
      map: () => this.map ?? undefined,
      keep: ({ result, use }) =>
        justDoneOf(this.plugin).keepDraft(mapId, {
          ids: [node.id],
          title: this.notes.get(node.id)?.title ?? node.path,
          about: t("ui.integration_draft_about"),
          text: `${result.summary}\n\n${result.detail}`.trim(),
          use: async ({ map, noteRecord }) => {
            const path = map?.nodes.find(item => item.id === node.id)?.path;
            if (!map || !path) return t("ui.draft_card_gone");
            return use({
              ...noteRecord.writebackHooks(),
              path,
              map,
              onWritten: async ({ before, after }) =>
                noteRecord.recordNoteWrite(path, before, after, t("ui.synthesize_subtopics"), true)
            });
          }
        }),
      runOnce: options?.runOnce,
      signal: options?.signal,
      outputLanguage: options?.outputLanguage,
      steer: options?.steer,
      ...(scope ? { sendAgain: true } : {}),
      ...(options?.batched ? { batched: true } : {}),
      ...(options?.inFullResearch ? { inFullResearch: true } : {}),
      prepare: async (note, runSignal) => {
        if (!children.length && !selectedSources.some(group => group.documents.length))
          return t("ui.choose_another_note_source_first");
        // Children still being researched write back after this read and would fail the sources check: wait for them.
        await this.plugin.topicRuns.whenIdle(
          read.map(child => child.path),
          runSignal,
          node.path
        );
        if (runSignal.aborted) return t("ui.research_stopped_existing_content_was_preserved");
        childSources = await readSources(true);
        const sourceSnapshot = documentsSnapshot(childSources.documents);
        if (!children.length && !selectedSources.some(group => group.documents.length))
          return t("ui.the_selected_sources_contain_no_markdown_content_to_synthesi");
        const language = this.plugin.settings.language;
        task =
          direction || (this.host.cards().isFinalQuestionId(node.id) ? note.prompt : "") || synthesisGoalTask(language);
        // The screen always sends a direction, so a picture's purpose goes in front of it, not instead of it.
        if (this.host.cards().isImageRootId(node.id) && note.prompt.trim()) task = `${note.prompt.trim()}\n\n${task}`;
        const run = await this.host
          .cards()
          .detailTemplateFor(
            node,
            options?.noteStyle,
            undefined,
            options?.outputLanguage ?? language,
            undefined,
            this.planBriefs.has(node.path) && (options?.updateMode ?? "merge") === "merge"
          );
        const detailTemplate = run.template;
        synthesisRun = run;
        updateMode = plannedUpdateMode(
          options?.updateMode ??
            (options?.subtreeIntegration && !options.keepUpdateMode ? integrationUpdateMode(run) : run.updateMode),
          this.planBriefs.has(node.path),
          note
        );
        return {
          detailTemplate,
          updateMode,
          viewChanged: () =>
            options?.signal?.aborted === true ||
            this.closed ||
            this.path !== mapPath ||
            this.map?.id !== mapId ||
            childIds() !== startIds,
          sourcesChanged: async () => documentsSnapshot((await readSources()).documents) !== sourceSnapshot
        };
      },
      onStarted: async () => {
        await rereadNote(this.host.session(), this.plugin.repo, node);
        this.host.render(options?.batched);
      },
      buildContext: async note => {
        const language = this.plugin.settings.language;
        const run = synthesisRun!;
        // A planned parent that is written anew is made from its subtopics: its own old text would bring the old figures back.
        const ownDetail =
          updateMode === "fresh" && this.planBriefs.has(node.path) ? "" : withoutEarlierText(note.detail);
        const ownWords = userWordsOf(note);
        lookedUp = basisLookedUp({
          own: { ...note, detail: ownDetail },
          fresh: updateMode === "fresh",
          cards: await Promise.all(read.map(card => this.plugin.repo.readNote(card.path, this.map ?? undefined))),
          ...(staged && read.length < children.length ? { staged } : {})
        });
        const above = this.host.cards().ancestorNotes(node);
        const synthesisStyle = {
          tone: run.toneText ? { toneText: run.toneText } : {},
          style: run.contextFields
        };
        const outlineText = [
          options?.subtreeIntegration
            ? subtreeOutlineText(buildSubtreeOutline(this.host.cards().subtreePlanNodes(), node.id))
            : "",
          ...this.host.cards().citedTreeOutlines(node.id)
        ]
          .filter(Boolean)
          .join("\n\n");
        return withThinkingOrigin(
          {
            title: note.title,
            summary: summaryForPrompt(note.summary, options?.outputLanguage ?? language),
            ...(hasUncheckedPoints(note) ? { uncheckedPoints: true as const } : {}),
            rules: "",
            detail: ownDetail,
            task: [task, options?.requirements].filter(Boolean).join("\n\n"),
            ancestors: await this.host.cards().ancestorContext(node, options?.outputLanguage ?? language, above),
            ancestorPath: await this.host.cards().ancestorPathContext(node, above),
            userTexts: this.host.cards().userTextContext(node.id),
            ...(ownWords ? { ownWords } : {}),
            ...this.host.cards().summaryDirections(node.id),
            workingFindings: note.newFindings,
            onWorkingFindingsSent: sent => {
              findingsSent = sent === note.newFindings;
            },
            referenceGroups: [...selectedSources, ...(staged && !read.length ? [] : [childSources!])],
            ...(staged?.lookup ? { lookup: staged.lookup } : {}),
            // Within budget the sources go in as written (one request); only over-budget sources are extracted first.
            referenceDelivery: "direct",
            onProgress: options?.onProgress,
            outputLanguage: options?.outputLanguage,
            ...synthesisStyle.tone,
            mode: "synthesize",
            ...this.host.cards().usageMapField(),
            researchMode: options?.researchMode ?? "local",
            researchDepth: options?.researchDepth ?? "normal",
            visualMode: options?.visualMode ?? note.visualMode,
            detailTemplate: run.template,
            ...synthesisStyle.style,
            updateMode: updateMode ?? run.updateMode,
            ...(outlineText ? { subtreeOutline: outlineText } : {}),
            ...(this.planBriefs.get(node.path) ? { planBrief: this.planBriefs.get(node.path) } : {}),
            ...(this.planUserTexts.get(node.path) ? { planUserText: this.planUserTexts.get(node.path) } : {}),
            addCharts: true,
            ...(asked ? { extraRequest: true as const } : {}),
            notePreview: true
          },
          note
        );
      },
      findingsSent: () => findingsSent,
      basisLookedUp: () => lookedUp,
      accepted,
      ...(staged ? { around: staged.around } : {}),
      // A rewrite the user asked for said before that everything is replaced.
      ...(options?.updateMode === "fresh"
        ? {}
        : { onTextReplaced: () => justDoneOf(this.plugin).textReplaced(mapId, node.id, node.path) }),
      drafted:
        drafted ??
        (async (_result, write, summary, detail, note) => {
          const previous = this.history.undoEntry;
          await write(summary, detail);
          this.host.markMade(node.id, previous);
        }),
      onWritten: async ({ before, after, checkAnswer }) => {
        this.host.recordNoteWrite(node.path, before, after, t("ui.synthesize_subtopics"), true);
        scope?.onSaved?.(after);
        scope?.onAnswer?.(checkAnswer);
        if (checkAnswer) options?.onAnswer?.(checkAnswer);
        wrote = true;
        // The write this runs in reads the changed notes back when it ends; the card shows its new text already now.
        if (this.map?.id === mapId) this.notes.set(node.id, after);
        this.host.render(options?.batched);
      },
      ...(options?.skipCharts ? {} : { charts }),
      failed,
      notify: message => new Notice(message),
      onSettled: async () => {
        await rereadNote(this.host.session(), this.plugin.repo, node);
        // The run has freed the card now: it has seen its basis (a batch or 全部研究 marks its own cards when it ends).
        if (wrote && !scope && !this.host.treeRunActive()) await this.host.alignment().markAligned([node.id]);
        this.host.render(options?.batched);
      }
    });
  }
}
