import { type MergeTask } from "./merge-drafts";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { ResearchAllRuns } from "./research-all";
import { classifyProviderError, otherProviderModel, providerOfFailure } from "../../ai/provider-error";
import { type MapDocument, type MapNode } from "../../map-model";
import type { Note } from "../../repository";
import type { RunStyle } from "../../ai/note-style-store";
import { bookCardLock, bookTreeIds, type PipelinePhase, readBookPipeline } from "../../core/book-pipeline/model";
import { styleDraftsSections, styleMayRepairCounts, type ResearchCallBasis } from "../../core/research-calls";
import { NOTE_READS, mapPool } from "../../core/map-pool";
import { aiLockBlock, type AiLockOp, type AiLockReason, managedNodeIds } from "../../core/ai-lock";
import type { ChatChainRun } from "./map-chat-chain-run";
import { aiModeOptions, researchArgs, type AiModeOptions } from "./ai-mode";
import { TaskOptions, type RunOnceModel } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";
import type { MergeFlow } from "./merge-flow";

/** What deciding whether AI may run, and on which model, needs from the map view. */
export interface RunAvailabilityHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  cards(): CardTaskContext;
  mergeFlow(): MergeFlow;
  researchAllRuns(): ResearchAllRuns;
  /** The chain the map chat is running now, or null. */
  chatChain(): ChatChainRun | null;
}

/** Whether a card or the map may run AI now, what holds it (locks, merges, book run, running batches) and which model runs. */
export class RunAvailability {
  private bookPipelineSeen: { map: unknown; book: unknown; usable: boolean; phase?: PipelinePhase } | null = null;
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
    // The cards of an old argument map stay locked for every AI entry; none on other maps.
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
    const wanted = new Set(ids);
    return this.readFresh((this.map?.nodes ?? []).filter(node => wanted.has(node.id)));
  }
  /** Every topic note of the map read again from disk: the write-time fence must not trust the view's copy. */
  freshNotes(): Promise<Map<string, Note>> {
    return this.readFresh(this.map?.nodes ?? []);
  }
  private async readFresh(nodes: readonly MapNode[]): Promise<Map<string, Note>> {
    const map = this.map ?? undefined;
    const fresh = new Map<string, Note>();
    await mapPool([...nodes], NOTE_READS, async node => {
      try {
        fresh.set(node.id, await this.plugin.repo.readNote(node.path, map));
      } catch {
        /* A missing note has no lock; the write's own checks deal with it. */
      }
    });
    return fresh;
  }
  /** What decides the AI calls of a researched card as the settings are now (`once`: this request's own words for pictures win). */
  researchCallBasis(
    once: Partial<Pick<TaskOptions, "visualMode">> & { check?: boolean } = {},
    ids?: Iterable<string>
  ): ResearchCallBasis {
    const { addDiagramsAfterResearch, webResearch, quickFindImages, quickProof } = this.plugin.settings;
    return {
      web: webResearch !== false,
      plan: this.modeOptions().switches.plan === true,
      depth: "normal",
      check: once.check === true,
      diagrams: addDiagramsAfterResearch,
      quickImages: quickFindImages,
      quickProof,
      images: (once.visualMode ?? this.modeOptions().visualMode) === "on",
      countRepair: this.anyStyle(ids, styleMayRepairCounts),
      sectionDraft: this.anyStyle(ids, styleDraftsSections)
    };
  }
  /** The worst note style of a run: whether `costs` holds for any card's (`ids`, else every card of the map) or for the default style of a new card. */
  private anyStyle(ids: Iterable<string> | undefined, costs: (style: RunStyle) => boolean): boolean {
    const language = this.plugin.settings.language;
    const notes = ids ? [...ids].flatMap(id => this.notes.get(id) ?? []) : [...this.notes.values()];
    try {
      if (costs(this.host.cards().noteStyles.runStyle({ kind: "topic", outputLanguage: language }))) return true;
      return notes.some(note => costs(this.host.cards().topicStyle(note, undefined, language)));
    } catch {
      // A style that cannot be read stops that run on its own message; no estimate is made from it.
      return false;
    }
  }
  /** What every research entry sends: the four research switches (the only place they are read for a run); the depth is always standard. */
  modeOptions(): AiModeOptions {
    return aiModeOptions(...researchArgs(this.plugin.settings));
  }
  /** True when this map carries a usable `bookPipeline` (memoized per map object and book record: the cards ask once each, and giving a book up takes the record off the same map). */
  hasBookPipeline(): boolean {
    if (this.bookPipelineSeen?.map !== this.map || this.bookPipelineSeen?.book !== this.map?.bookPipeline) {
      const read = this.map ? readBookPipeline(this.map) : undefined;
      this.bookPipelineSeen = {
        map: this.map,
        book: this.map?.bookPipeline,
        usable: read?.kind === "usable",
        ...(read?.kind === "usable" ? { phase: read.data.phase } : {})
      };
    }
    return this.bookPipelineSeen.usable;
  }
  /** True when the card is on the face of a run that owns this map: a usable `bookPipeline`, and the card is in the book tree (a research card beside it is not). */
  hasBookPipelineFor(nodeId: string): boolean {
    if (!this.hasBookPipeline()) return false;
    if (this.bookTreeSeen?.map !== this.map || this.bookTreeSeen?.book !== this.map?.bookPipeline) {
      const read = this.map ? readBookPipeline(this.map) : undefined;
      this.bookTreeSeen = {
        map: this.map,
        book: this.map?.bookPipeline,
        ids: this.map && read?.kind === "usable" ? bookTreeIds(this.map.nodes, read.data) : null
      };
    }
    return !this.bookTreeSeen.ids || this.bookTreeSeen.ids.has(nodeId);
  }
  private bookTreeSeen?: { map: unknown; book: unknown; ids: Set<string> | null };
  /**
   * The one check every card AI and structure entry asks: what a picture-book run that owns this map takes away now (bookCardLock).
   * With `ids` (the cards the entry acts on) only the book tree is locked: when none of them is in it (a research tree on the same
   * map) nothing is taken away. Without `ids`, or when the book tree cannot be told, the whole map is locked as before.
   */
  bookLock(ids?: readonly string[]): { ai: boolean; structure: boolean } {
    if (!this.hasBookPipeline()) return bookCardLock(undefined);
    const live = this.path ? this.plugin.getBookPipelineProgress(this.path)?.phase : undefined;
    const lock = bookCardLock(live ?? this.bookPipelineSeen?.phase);
    if (!ids?.length || (!lock.ai && !lock.structure) || !this.map) return lock;
    const read = readBookPipeline(this.map);
    const tree = read.kind === "usable" ? bookTreeIds(this.map.nodes, read.data) : null;
    if (tree && !ids.some(id => tree.has(id))) return bookCardLock(undefined);
    return lock;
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
  currentModelId(): string {
    return this.plugin.currentModelChoice().model;
  }
  /** The current model and level, taken once for a run of several calls: a change while it goes on applies from the next run. */
  runChoice(): Required<RunOnceModel> {
    return { ...this.plugin.currentModelChoice(), followsCurrent: true };
  }
  /** What a step of the map chat runs on: the model and level of the message it belongs to while that is being worked on, else the current ones. */
  chatChoice(): Required<RunOnceModel> {
    const choice = this.host.chatChain()?.choice;
    return choice ? { ...choice, followsCurrent: true } : this.runChoice();
  }
}
