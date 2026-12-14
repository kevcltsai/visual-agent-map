import { type MergeTask } from "./merge-drafts";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { ResearchAllRuns } from "./research-all";
import { classifyProviderError, otherProviderModel, providerOfFailure } from "../../ai/provider-error";
import { FALLBACK_MODEL } from "../../ai/model-resolution";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { bookCardLock, type PipelinePhase, readBookPipeline } from "../../core/book-pipeline/model";
import { styleMayRepairCounts, type ResearchCallBasis } from "../../core/research-calls";
import { managedNodeIds } from "../../core/argument-map/model";
import { aiLockBlock, type AiLockOp, type AiLockReason } from "../../core/ai-lock";
import type { ModelChoices } from "./research-fields";
import { aiModeOptions, type AiModeOptions } from "./ai-mode";
import { TaskOptions } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";
import type { MergeFlow } from "./merge-flow";
import type { LivingRunControl } from "./living-run";

/** What deciding whether AI may run, and on which model, needs from the map view. */
export interface RunAvailabilityHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  cards(): CardTaskContext;
  mergeFlow(): MergeFlow;
  researchAllRuns(): ResearchAllRuns;
  livingRun(): LivingRunControl;
}

/** Whether a card or the map may run AI now, what holds it (locks, merges, book run, running batches) and which model runs. */
export class RunAvailability {
  private bookPipelineSeen: { map: unknown; usable: boolean; phase?: PipelinePhase } | null = null;
  constructor(private readonly host: RunAvailabilityHost) {}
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
  private get livingRun(): LivingRunControl {
    return this.host.livingRun();
  }
  modelChoices(): ModelChoices {
    return {
      list: () => this.plugin.availableModels().map(id => ({ id, label: this.plugin.modelLabel(id) })),
      watch: changed => {
        const unsubscribe = this.plugin.subscribeModelDiscovery(changed);
        void this.plugin.refreshModelDiscovery("codex");
        void this.plugin.refreshModelDiscovery("claude");
        return unsubscribe;
      }
    };
  }
  /** True while an AI merge on this map still holds the card (running or being written): the card is locked. */
  isMerging(nodeId: string, except?: MergeTask): boolean {
    return this.host.mergeFlow().mergeDrafts?.isMerging(nodeId, except) ?? false;
  }
  /** Refuses a change to merging cards with a Notice; true when `ids` hold none. */
  mergeUnlocked(ids: Iterable<string>): boolean {
    for (const id of ids)
      if (this.isMerging(id)) {
        new Notice(t("ui.merge_locked"));
        return false;
      }
    return true;
  }
  /**
   * Why the AI may not do `op` on the topics (AI lock), or null. The rule lives in core/ai-lock.ts; `fresh` notes (just
   * read from disk) win over the view's.
   */
  aiLockReason(
    op: AiLockOp,
    ids: readonly string[],
    fresh?: ReadonlyMap<string, Note>,
    options?: { to?: string | null }
  ): AiLockReason | null {
    // The flow's own nodes (argument map roles, hypotheses, needs) are locked for every AI entry; none on other maps.
    const managed = this.map?.argumentMap === undefined ? null : managedNodeIds(this.map);
    return aiLockBlock(
      op,
      ids,
      this.map,
      id => managed?.has(id) === true || (fresh?.get(id) ?? this.notes.get(id))?.aiLocked === true,
      options
    );
  }
  /**
   * Why the AI may not merge these topics (AI lock), or null: the sources leave the map (their subtree, their parent's
   * child list and their semantic relations count), and in parent mode the parent topic is rewritten.
   */
  mergeLockReason(
    ids: readonly string[],
    targetId: string | null | undefined,
    fresh?: ReadonlyMap<string, Note>
  ): AiLockReason | null {
    const removed = ids.filter(id => id !== targetId);
    return (
      (targetId ? this.aiLockReason("write", [targetId], fresh) : null) ?? this.aiLockReason("remove", removed, fresh)
    );
  }
  /** The notes of these cards read again from disk (a missing card or note is left out). */
  async freshNotesOf(ids: readonly string[]): Promise<Map<string, Note>> {
    const fresh = new Map<string, Note>();
    for (const id of new Set(ids)) {
      const node = this.map?.nodes.find(item => item.id === id);
      if (!node) continue;
      try {
        fresh.set(id, await this.plugin.repo.readNote(node.path, this.map ?? undefined));
      } catch {
        /* A missing note has no lock. */
      }
    }
    return fresh;
  }
  /** Every topic note of the map read again from disk: the write-time fence must not trust the view's copy. */
  async freshNotes(): Promise<Map<string, Note>> {
    const fresh = new Map<string, Note>();
    for (const node of this.map?.nodes ?? []) {
      try {
        fresh.set(node.id, await this.plugin.repo.readNote(node.path, this.map ?? undefined));
      } catch {
        /* A missing note has no lock; the write's own checks deal with it. */
      }
    }
    return fresh;
  }
  /** What decides the AI calls of a researched card as the settings are now (`once`: this request's own words for pictures win). */
  researchCallBasis(once: Partial<Pick<TaskOptions, "visualMode">> = {}, ids?: Iterable<string>): ResearchCallBasis {
    const { addDiagramsAfterResearch } = this.plugin.settings;
    return {
      depth: "normal",
      diagrams: addDiagramsAfterResearch,
      images: (once.visualMode ?? this.modeOptions().visualMode) === "on",
      countRepair: this.stylesMayRepairCounts(ids)
    };
  }
  /** The worst note style of a run: any card's (`ids`, else every card of the map) or the default style of a new card has section counts. */
  private stylesMayRepairCounts(ids?: Iterable<string>): boolean {
    const language = this.plugin.settings.language;
    const notes = ids ? [...ids].flatMap(id => this.notes.get(id) ?? []) : [...this.notes.values()];
    try {
      if (styleMayRepairCounts(this.host.cards().noteStyles.runStyle({ kind: "topic", outputLanguage: language })))
        return true;
      return notes.some(note => styleMayRepairCounts(this.host.cards().topicStyle(note, undefined, language)));
    } catch {
      // A style that cannot be read stops that run on its own message; no estimate is made from it.
      return false;
    }
  }
  /** What every research entry sends: the four research switches (the only place they are read for a run); the depth is always standard. */
  modeOptions(): AiModeOptions {
    const { webResearch, mapChatFindImages, findVideos, addDiagramsAfterResearch, planThenSearch } =
      this.plugin.settings;
    return aiModeOptions(
      mapChatFindImages,
      findVideos,
      "normal",
      webResearch !== false,
      addDiagramsAfterResearch !== false,
      planThenSearch === true
    );
  }
  /** True when this map carries a usable `bookPipeline` (memoized per map object: the cards ask once each). */
  hasBookPipeline(): boolean {
    if (this.bookPipelineSeen?.map !== this.map) {
      const read = this.map ? readBookPipeline(this.map) : undefined;
      this.bookPipelineSeen = {
        map: this.map,
        usable: read?.kind === "usable",
        ...(read?.kind === "usable" ? { phase: read.data.phase } : {})
      };
    }
    return this.bookPipelineSeen.usable;
  }
  /** The one check every card AI and structure entry asks: what a picture-book run that owns this map takes away now (bookCardLock). */
  bookLock(): { ai: boolean; structure: boolean } {
    if (!this.hasBookPipeline()) return bookCardLock(undefined);
    const live = this.path ? this.plugin.getBookPipelineProgress(this.path)?.phase : undefined;
    return bookCardLock(live ?? this.bookPipelineSeen?.phase);
  }
  multiResearchKey(): string {
    return `multi-research:${this.path}`;
  }
  researchAllKey(): string {
    return `research-all:${this.path}`;
  }
  /** The coordinator key of 全部研究's leaf batch: its own, so stopping it never touches the user's own multi-research batch. */
  researchAllLeafKey(after = false): string {
    return `research-all-leaves${after ? "-after" : ""}:${this.path}`;
  }
  /** The coordinator key of 全部研究's knowledge-tree batch: its own, beside the leaf batch of the question trees. */
  researchAllKnowledgeKey(): string {
    return `research-all-knowledge:${this.path}`;
  }
  /** The batches of 全部研究: the question trees that run at once, those that start after the knowledge trees, and the knowledge trees. */
  researchAllBatchKeys(): string[] {
    return [this.researchAllLeafKey(), this.researchAllLeafKey(true), this.researchAllKnowledgeKey()];
  }
  /**
   * The model on the other provider that every one of `nodes` can be retried with, or null. Each topic must be in error with a
   * provider error (quota, auth, unavailable model) and all must point at the same target; mixed batches get none (D13).
   */
  otherProviderTarget(nodes: MapNode[]): string | null {
    if (!nodes.length) return null;
    // Test doubles of older suites have no model list; a missing one means there is no other provider to offer.
    const available = typeof this.plugin.availableModels === "function" ? this.plugin.availableModels() : [];
    const targets = new Set<string | null>();
    for (const node of nodes) {
      const note = this.notes.get(node.id);
      if (!note || note.status !== "error" || !classifyProviderError(note.lastError)) return null;
      const failed = providerOfFailure(note.lastError, note.model);
      targets.add(otherProviderModel(failed, available, this.currentModelId()));
    }
    const [target] = [...targets];
    return targets.size === 1 && target ? target : null;
  }
  /** The dialog's choices for each child's research; the data sources the user picked go to every child. */
  researchChoices(options: TaskOptions): TaskOptions {
    const { signal: _signal, onProgress: _onProgress, ...choices } = options;
    return { ...choices, signal: undefined, onProgress: undefined, referenceGroups: options.referenceGroups ?? [] };
  }
  /** A whole-map or batch research is going: no mark shows while it writes (see {@link treeChanges} for the true sets). */
  treeRunActive(): boolean {
    const batches = this.plugin.expansionBatches;
    return (
      this.host.researchAllRuns().isRunning(this.researchAllKey()) ||
      [this.multiResearchKey(), ...this.researchAllBatchKeys()].some(key => batches.get(key)?.status === "running")
    );
  }
  promptRunning(): boolean {
    return (
      (!!this.livingRun.promptBatch && !this.livingRun.promptBatch.outcome) ||
      [...this.livingRun.livingBatches.keys()].some(state => !state.outcome)
    );
  }
  currentModelId(): string {
    return this.plugin.settings.cliModel?.trim() || FALLBACK_MODEL;
  }
  /** The model a tree entry (expansion) will run on for this card, for its usage notice: the card's own model, else the tree model. */
  treeModelIdFor(note: Pick<Note, "model" | "modelOverride">): string {
    return note.modelOverride ? note.model : this.plugin.treeModelChoice().model;
  }
}
