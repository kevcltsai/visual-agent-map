import { type RunStyle } from "../../ai/note-style-store";
import type { AiResult } from "../../ai/types";
import type { PlanBlocks } from "./plan-blocks";
import { type StagedParent } from "./research-flow";
import { errorMessage } from "../../core/error-message";
import { withThinkingOrigin } from "./thinking-origin";
import { summaryForPrompt } from "./note-write-helpers";
import { t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { documentsSnapshot, type ReferenceGroup } from "../../ai/reference-materials";
import { type ResearchAllParentOutcome } from "./research-all";
import { type MapDocument, type MapNode } from "../../map-model";
import { History } from "../../map-history";
import { synthesisDirectionsTask, synthesisGoalTask } from "./steps/fragments";
import { type Note } from "../../repository";
import { plannedUpdateMode } from "../../core/detail-ai-hash";
import type { UpdateMode } from "../../ai/note-style-recipe";
import { type WritebackHooks, type QueuedCharts } from "./topic-run";
import { buildSubtreeOutline, subtreeOutlineText } from "./subtree-plan";
import type { Suggestion } from "../../ai/types";
import { groupByRoot, singleCardBrief, type ResearchPlanSession, type CardOutcome } from "../../core/research-plan";
import { childContribution } from "../../core/integration-content";
import { TaskOptions, type SynthesisObserver } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession, Action } from "./session/map-session";
import { describeCard, type CardTaskContext } from "./card-task-context";
import type { TreeAlignment } from "./tree-alignment";
import type { ChatRollup } from "./chat-rollup";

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
}

/** What integrating a card's subtree needs: the modules it reads and the few things the view still does. */
export interface TopicIntegrationHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  closed(): boolean;
  cards(): CardTaskContext;
  alignment(): TreeAlignment;
  chatRollup(): ChatRollup;
  render(): void;
  hydrate(): Promise<unknown>;
  treeRunActive(): boolean;
  undoNotice(message: string, previous: Action | undefined): void;
  recordNoteWrite(path: string, before: Note, after: Note, label: string, followsAligned?: boolean): void;
  queueCharts(job: QueuedCharts): void;
  writebackHooks(): WritebackHooks;
  planBlocks(): PlanBlocks;
  startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string | null,
    failed: (message: string) => void,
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
    session: ResearchPlanSession,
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
    signal: AbortSignal,
    points?: "each" | "omit"
  ): Promise<{ text: string; figureNames: readonly string[] } | "ambiguous" | undefined> {
    const tree = this.host.cards().subtreePlanNodes();
    const rootId = [...groupByRoot(tree, [node.id]).keys()][0] ?? node.id;
    const inTree = new Set(
      groupByRoot(
        tree,
        tree.map(item => item.id)
      ).get(rootId) ?? [node.id]
    );
    inTree.add(rootId);
    const ports = this.host.planBlocks().planBlockPorts(signal);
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
      inTree: id => inTree.has(id),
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
    for (const node of nodes) {
      const found = await this.storedBriefOf(node, await languageOf(node), signal, points);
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
    }
  ): Promise<ResearchAllParentOutcome> {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return "none";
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
    const rewrite = planRun?.rewrite ? { rewrite: true } : {};
    const done = await this.integrateSubtree(
      node,
      signal,
      referenceGroups,
      planBrief
        ? {
            ...rewrite,
            planBrief,
            outputLanguage,
            scope:
              planned && planRun
                ? this.integrationScopeOf(session, node, planRun.map, planRun.onSummaryOnly)
                : undefined,
            keepUpdateMode: true
          }
        : rewrite
    );
    if (planned) session?.settle(id, done.outcome === "written" ? "written" : "failed");
    if (live()) await this.host.hydrate();
    return done.outcome;
  }
  async proposeIntegrationDirections(
    node: MapNode,
    options: TaskOptions,
    found: (items: Suggestion[]) => void,
    failed: (message: string) => void,
    accepted?: () => void
  ): Promise<void> {
    if (!this.map) {
      failed(t("ui.no_mind_map_is_available"));
      return;
    }
    const children = this.host.cards().basisNodes(node.id);
    await this.plugin.topicRuns.start(node.path, "integrateDirection", {
      map: () => this.map ?? undefined,
      runOnce: options.runOnce,
      signal: options.signal,
      precheck: () =>
        !children.length && !options.referenceGroups?.some(group => group.documents.length)
          ? t("ui.choose_another_note_source_first")
          : undefined,
      onStarted: () => this.host.render(),
      buildContext: async note => {
        const childSources = await this.host
          .cards()
          .topicReferenceGroup(children, options?.synthesisContent === "summary" ? "summary" : "strong");
        const selectedSources = options.referenceGroups ?? [];
        if (!children.length && !selectedSources.some(group => group.documents.length))
          return t("ui.the_selected_sources_contain_no_markdown_content_to_synthesi");
        // Task text, placeholders and ancestor labels follow the output note language, as in the other task paths.
        const promptLanguage = options.outputLanguage ?? this.plugin.settings.language;
        const task = synthesisDirectionsTask(promptLanguage);
        return withThinkingOrigin(
          {
            title: note.title,
            summary: summaryForPrompt(note.summary, promptLanguage),
            rules: "",
            detail: note.detail,
            task: [task, options?.requirements].filter(Boolean).join("\n\n"),
            ancestors: await this.host.cards().ancestorContext(node, promptLanguage),
            ancestorPath: await this.host.cards().ancestorPathContext(node),
            userTexts: this.host.cards().userTextContext(node.id),
            ...this.host.cards().summaryDirections(node.id),
            workingFindings: note.newFindings,
            referenceGroups: [...selectedSources, childSources],
            // Within budget the sources go in as written (one request); only over-budget sources are extracted first.
            referenceDelivery: "direct",
            onProgress: options.onProgress,
            outputLanguage: options.outputLanguage,
            ...(await this.host.cards().proposalTone(note, options)),
            mode: "synthesize",
            ...this.host.cards().usageMapField(),
            researchMode: options.researchMode,
            researchDepth: options.researchDepth,
            visualMode: "off"
          },
          note
        );
      },
      accepted,
      found,
      failed,
      onSettled: async () => {
        await this.host.hydrate();
        this.host.render();
      }
    });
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
      /** A planned batch's parent: no rewrite means the user's own update mode, never the fresh that research all's integration picks. */
      keepUpdateMode?: boolean;
      noteStyle?: TaskOptions["noteStyle"];
      runOnce?: TaskOptions["runOnce"];
      /** A planned parent: the language its cards are written in (the same as its division-of-labour text). */
      outputLanguage?: ContentLanguage;
      /** A planned parent: the map must still be the batch's, and some direct child must have content, else nothing is asked or written. */
      scope?: IntegrationScope;
    } = {}
  ): Promise<{ outcome: "written" | "failed" | "none"; message?: string }> {
    let written = false;
    let failedRun = false;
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
    try {
      await this.host.startSynthesis(
        node,
        {
          ...chatSynthesisOptions({
            outputLanguage: extra.outputLanguage ?? this.plugin.settings.language,
            referenceGroups
          }),
          researchMode: "local",
          subtreeIntegration: true,
          skipCharts: true,
          signal,
          onProgress: () => {},
          ...(extra.rewrite ? { updateMode: "fresh" as const } : {}),
          ...(extra.keepUpdateMode ? { keepUpdateMode: true } : {}),
          ...(extra.noteStyle ? { noteStyle: extra.noteStyle } : {}),
          ...(extra.runOnce ? { runOnce: extra.runOnce } : {})
        },
        "",
        failure => {
          failedRun = true;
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
    }
    return written
      ? { outcome: "written" }
      : failedRun
        ? { outcome: "failed", ...(message ? { message } : {}) }
        : { outcome: "none" };
  }
  async integrateChildren(
    node: MapNode,
    options?: TaskOptions,
    direction = "",
    drafted?: SynthesisWrite,
    failed?: (message: string) => void,
    accepted?: () => void
  ): Promise<void> {
    if (!this.map || this.plugin.topicRuns.isBusy(node.path)) {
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
    const staged = scope?.staged;
    // The fast flow writes the batch cards below at the same time: only the other cards are read, waited for and compared.
    const read = staged ? children.filter(child => !staged.below.has(child.id)) : children;
    // `count`: the first read tells how many older notes went in as summaries only (the check read after it does not count again).
    const readSources = (count = false): Promise<ReferenceGroup> =>
      this.host.cards().topicReferenceGroup(read, options?.synthesisContent === "summary" ? "summary" : "strong", {
        language: options?.outputLanguage,
        // On a map with a final question the integration must see which cards were never researched.
        markUnresearched: this.host.chatRollup().finalQuestions().length > 0,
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
    let synthesisRun: Awaited<ReturnType<CardTaskContext["detailTemplateFor"]>> | undefined;
    let updateMode: UpdateMode | undefined;
    let task = "";
    let childSources: ReferenceGroup | undefined;
    let wrote = false;
    await this.plugin.topicRuns.start(node.path, "integrateChildren", {
      ...this.host.writebackHooks(),
      map: () => this.map ?? undefined,
      runOnce: options?.runOnce,
      signal: options?.signal,
      outputLanguage: options?.outputLanguage,
      steer: options?.steer,
      ...(scope ? { sendAgain: true } : {}),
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
          .detailTemplateFor(node, options?.noteStyle, undefined, options?.outputLanguage ?? language);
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
        await this.host.hydrate();
        this.host.render();
      },
      buildContext: async note => {
        const language = this.plugin.settings.language;
        const run = synthesisRun!;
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
            rules: "",
            // A planned parent that is written anew is made from its subtopics: its own old text would bring the old figures back.
            detail: updateMode === "fresh" && this.planBriefs.has(node.path) ? "" : note.detail,
            task: [task, options?.requirements].filter(Boolean).join("\n\n"),
            ancestors: await this.host.cards().ancestorContext(node, options?.outputLanguage ?? language),
            ancestorPath: await this.host.cards().ancestorPathContext(node),
            userTexts: this.host.cards().userTextContext(node.id),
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
            notePreview: true
          },
          note
        );
      },
      findingsSent: () => findingsSent,
      accepted,
      ...(staged ? { around: staged.around } : {}),
      drafted:
        drafted ??
        (async (_result, write, summary, detail, note) => {
          const previous = this.history.undoEntry;
          await write(summary, detail);
          this.host.undoNotice(t("ui.synthesis_written_0", note.title), previous);
        }),
      onWritten: async ({ before, after }) => {
        this.host.recordNoteWrite(node.path, before, after, t("ui.synthesize_subtopics"), true);
        scope?.onSaved?.(after);
        wrote = true;
        await this.host.hydrate();
        this.host.render();
      },
      ...(options?.skipCharts ? {} : { queueCharts: job => this.host.queueCharts(job) }),
      failed,
      notify: message => new Notice(message),
      onSettled: async () => {
        await this.host.hydrate();
        // The run has freed the card now: it has seen its basis (a batch or 全部研究 marks its own cards when it ends).
        if (wrote && !this.host.treeRunActive()) await this.host.alignment().markAligned([node.id]);
        this.host.render();
      }
    });
  }
}
