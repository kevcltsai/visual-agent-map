import { backgroundResultNotice } from "../../ui/background-run";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { type PlanNode } from "./subtree-plan";
import type { Action, MapSession } from "./session/map-session";
import type { ChatHighlight } from "./chat-highlight";
import type { TopicCreate } from "./topic-create";
import type { TopicMove } from "./topic-move";
import type { TreeProposalDraft } from "../../ai/types";
import {
  addTreeProposals,
  proposalKey,
  resolveTreeProposals,
  type TreeProposal
} from "../../core/steps/structure-review/tree-proposals";
import { closeHints, hintKey, hintsClosed } from "../../core/closed-hints";
import { type AiLockReason } from "../../core/ai-lock";
import { aiWriteRefusal } from "./ai-note-write";
import { type OutlineImportRequest } from "./outline-import-modal";
import { StructureReviewModal } from "./structure-review-modal";
import { TreeProposalsModal } from "./tree-proposals-modal";
import {
  buildStructureReviewNodes,
  isSuggestionStale,
  structureContentVersion,
  type StructureSuggestion
} from "../../core/steps/structure-review/step";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

/** By store and map: how many proposals the user could still take gave way to newer ones. Told in the window, until it is closed. */
const PUSHED_OUT = new WeakMap<object, Map<string, number>>();
function pushOut(store: object, mapId: string, count: number): void {
  const maps = PUSHED_OUT.get(store) ?? new Map<string, number>();
  maps.set(mapId, (maps.get(mapId) ?? 0) + count);
  PUSHED_OUT.set(store, maps);
}

/** Tree proposals being applied now, across windows on any view: one proposal is applied once. */
const applyingTreeProposals = new Set<TreeProposal>();

/** Why a suggestion no longer fits the cards (`isSuggestionStale`), as the suffix of its message keys; null when it still does. */
function structureStaleKind(
  suggestion: StructureSuggestion,
  current: ReturnType<typeof buildStructureReviewNodes>
): "missing" | "changed" | "structure" | null {
  if (!isSuggestionStale(suggestion, current)) return null;
  const byId = new Map(current.map(item => [item.id, item]));
  const target = byId.get(suggestion.targetId);
  const destination = suggestion.newParentId ?? suggestion.mergeIntoId;
  if (!target || (destination && !byId.has(destination))) return "missing";
  if (target.title !== suggestion.basis.targetTitle || target.parentId !== suggestion.basis.targetParentId)
    return "changed";
  return "structure";
}

/** What the review windows need from the map view. */
export interface StructureReviewHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  closed(): boolean;
  /** A card as the AI may see it: title, summary and status. */
  describe(id: string): { title: string; summary: string; status: string } | undefined;
  freshNotes(): Promise<Map<string, Note>>;
  render(): void;
  card(id: string): HTMLElement | undefined;
  /** Taken now, asked later: the same open map, the view not closed. */
  session(): () => boolean;
  locks: {
    structure(suggestion: StructureSuggestion, fresh?: ReadonlyMap<string, Note>): AiLockReason | null;
    proposalBlocked(proposal: TreeProposal): boolean;
    merging(id: string): boolean;
    /** The card stands on a tab (a tab changes no tree). */
    onTab(id: string): boolean;
    heldByMerge(node: MapNode): boolean;
    bookStructure(): boolean;
  };
  writes: {
    addNode(parent: MapNode, title: string, edit: boolean, focus: boolean): Promise<void>;
    moveTopic(node: MapNode, parent: MapNode): Promise<void>;
    confirmRemove(node: MapNode, hooks: { run: (work: () => Promise<void>) => void; dismissed: () => void }): void;
    removeInQueue(node: MapNode, branch: boolean, adopterId?: string): Promise<void>;
    openMerge(ids: Set<string>, done: (merged: boolean) => void): void;
    importOutline(request: OutlineImportRequest): Promise<unknown>;
    /** Several new cards and what `change` does, as one write; the ids of the cards. */
    addMany(
      adds: readonly { parentId: string; title: string }[],
      change: (map: MapDocument) => void
    ): Promise<string[]>;
    moveWithin(map: MapDocument, id: string, parentId: string): void;
    /** The newest undo step. */
    lastStep(): Action | undefined;
    /** Says in the corner of the map how many cards came, with the way to them. */
    showAdded(ids: readonly string[]): void;
  };
}

/** The writes that add and move cards, one by one or many as one step. */
export const treeWrites = (
  parts: () => [TopicCreate, TopicMove, MapSession, ChatHighlight]
): Pick<
  StructureReviewHost["writes"],
  "addNode" | "moveTopic" | "addMany" | "moveWithin" | "lastStep" | "showAdded"
> => ({
  addNode: (parent, title, edit, focus) => parts()[0].addNode(parent, title, edit, focus),
  moveTopic: (node, parent) => parts()[1].moveTopic(node, parent),
  addMany: (adds, change) => parts()[0].addMany(adds, change),
  moveWithin: (map, id, parentId) => parts()[1].moveWithin(map, id, parentId),
  lastStep: () => parts()[2].history.undoEntry,
  showAdded: ids => parts()[3].showChatAddedHint(ids)
});

const uniqueBy = <T>(items: readonly T[], key: (item: T) => string): T[] => [
  ...new Map(items.map(item => [key(item), item])).values()
];

/** The review window of title suggestions with its marks on the cards, and the tree proposals a research leaves. */
export class StructureReviewControl {
  structureReviewWindow: StructureReviewModal | null = null;
  treeProposalsWindow: TreeProposalsModal | null = null;
  /** Cards named by the open review window; marked with a class, cleared when the review closes. */
  structureHighlight = new Set<string>();
  constructor(private readonly host: StructureReviewHost) {}
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** Marks the suggested cards in place; an empty list clears every mark. */
  highlightStructure(ids: string[]): void {
    const next = new Set(ids);
    for (const id of new Set([...this.structureHighlight, ...next]))
      this.host.card(id)?.toggleClass("vam-structure-suggested", next.has(id));
    this.structureHighlight = next;
  }
  /**
   * Applies one structure suggestion as one undo step, after checking again that it still fits the map. Remove and
   * merge go through the delete confirmation; resolves false when it is cancelled.
   */
  applyStructureSuggestion(
    suggestion: StructureSuggestion,
    title: string,
    staleReason: (suggestion: StructureSuggestion) => string | null,
    /** The content version of a card as the review sent it; absent: no content check (the structure checks still run). */
    reviewed?: (id: string) => string | undefined,
    /** A new card opens its name field (the structure review window); false: it is only added. */
    focus = true
  ): Promise<boolean> {
    const guard = (): void => {
      const reason = staleReason(suggestion);
      if (reason) throw new Error(reason);
      const touched = [suggestion.targetId, suggestion.newParentId, suggestion.mergeIntoId];
      if (touched.some(id => !!id && this.host.locks.onTab(id))) throw new Error(t("ui.card_action_off_plain_tab"));
      if (touched.some(id => !!id && this.host.locks.merging(id))) {
        new Notice(t("ui.merge_locked"));
        throw new Error(t("ui.merge_locked"));
      }
      if (this.host.locks.structure(suggestion)) throw new Error(t("ui.ai_locked_notice"));
    };
    const nodeOf = (id: string): MapNode => {
      const node = this.map?.nodes.find(item => item.id === id);
      if (!node) throw new Error(t("ui.structure_review_stale_missing"));
      return node;
    };
    try {
      guard();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const write = (work: () => Promise<void>): Promise<void> =>
      this.plugin.mutate(async () => {
        guard();
        // AI lock, at write time: the notes are read again, so a lock set after the review still counts.
        const fresh = await this.host.freshNotes();
        guard();
        if (this.host.locks.structure(suggestion, fresh)) throw new Error(t("ui.ai_locked_notice"));
        // The shared AI write gate, content version: a card the suggestion names that changed on disk since the review
        // (edited outside the window, the view not caught up yet) abandons the suggestion; nothing is written.
        for (const id of [suggestion.targetId, suggestion.newParentId, suggestion.mergeIntoId]) {
          const read = id ? reviewed?.(id) : undefined;
          const note = id ? fresh.get(id) : undefined;
          if (read === undefined || !note) continue;
          // The thrown message is the one notice (mutate() shows it); a Notice here as well showed it twice.
          if (aiWriteRefusal({ owned: true, version: { read, now: structureContentVersion(note) } }))
            throw new Error(t("ui.structure_review_stale_content"));
        }
        await work();
      });
    if (suggestion.kind === "strengthen")
      return write(() => this.host.writes.addNode(nodeOf(suggestion.targetId), title, true, focus)).then(() => true);
    if (suggestion.kind === "move")
      return write(() =>
        this.host.writes.moveTopic(nodeOf(suggestion.targetId), nodeOf(suggestion.newParentId ?? ""))
      ).then(() => true);
    return new Promise<boolean>((resolve, reject) => {
      const run = (work: () => Promise<void>): void => {
        write(work).then(() => resolve(true), reject);
      };
      const node = nodeOf(suggestion.targetId);
      if (suggestion.kind === "reduce") {
        this.host.writes.confirmRemove(node, { run, dismissed: () => resolve(false) });
        return;
      }
      const into = nodeOf(suggestion.mergeIntoId ?? "");
      const name = (item: MapNode): string => this.host.describe(item.id)?.title ?? item.path;
      new ChoiceModal(
        this.app,
        t("ui.structure_review_merge_title", name(node), name(into)),
        t("ui.structure_review_merge_desc", name(node), name(into)),
        [
          {
            label: t("ui.structure_review_merge_confirm", name(node)),
            warning: true,
            action: () => run(() => this.host.writes.removeInQueue(node, false, into.id))
          }
        ],
        () => resolve(false)
      ).open();
    });
  }
  /**
   * Keeps the valid proposals of a card research (refs of the tree it saw, cards as they were then) for the proposal list.
   * Nothing here changes the map; a locked card or a merge the merge window would refuse for its structure is not kept.
   */
  keepTreeProposals(
    drafts: TreeProposalDraft[],
    refs: Record<string, string>,
    shown: PlanNode[],
    mapId: string | undefined
  ): void {
    // Locks and merge checks read this pane's map; if the pane now shows another map (or none), the research's map is not
    // at hand, so nothing is stored (never under another map). Staleness and locks are checked again at adoption.
    if (!this.map || this.map.id !== mapId) return;
    const byId = new Map(shown.map(item => [item.id, item]));
    const tree = buildStructureReviewNodes(shown, id => ({
      title: byId.get(id)?.title ?? "",
      summary: "",
      status: ""
    }));
    const kept = resolveTreeProposals(drafts, refs, tree, proposal => this.host.locks.proposalBlocked(proposal));
    if (!kept.length) return;
    const store = this.plugin.pendingTreeProposals;
    store.set(
      this.map.id,
      addTreeProposals(
        store.get(this.map.id) ?? [],
        kept,
        proposal => !!this.treeProposalStale(proposal),
        count => pushOut(store, mapId, count)
      )
    );
  }
  /** This map's undecided tree proposals; the store is keyed by map id, so another map's never show here. */
  treeProposalsOfMap(): TreeProposal[] {
    return this.map ? (this.plugin.pendingTreeProposals?.get(this.map.id) ?? []) : [];
  }
  /** The bar of these proposals was closed: they wait in the map's menu until a new one comes. */
  private treeProposalKeys(): string[] {
    const map = this.map?.id ?? "";
    return this.treeProposalsOfMap().map(proposal => hintKey("tree", map, proposalKey(proposal)));
  }
  /** What the map's menu asks: whether a map is open, and the proposals that wait for it. */
  menuState(): { map: boolean; proposals: { count: number; open: () => void } | null } {
    const count = this.treeProposalsOfMap().length;
    return { map: !!this.map, proposals: count ? { count, open: () => this.openTreeProposals() } : null };
  }
  treeProposalsClosed(): boolean {
    return hintsClosed(this.plugin, this.treeProposalKeys());
  }
  closeTreeProposalsBar(): void {
    closeHints(this.plugin, this.treeProposalKeys());
    this.host.render();
  }
  private dropTreeProposals(gone: readonly TreeProposal[]): void {
    const store = this.plugin.pendingTreeProposals;
    if (!this.map || !gone.length || !store) return;
    const rest = this.treeProposalsOfMap().filter(proposal => !gone.includes(proposal));
    if (rest.length) store.set(this.map.id, rest);
    else store.delete(this.map.id);
  }
  /** Why a proposal no longer fits the cards (card gone, renamed, under another parent, a loop), or null. */
  private treeProposalStale(proposal: TreeProposal, nodes = this.map?.nodes): string | null {
    if (!nodes) return t("ui.tree_proposal_stale_missing");
    const why = structureStaleKind(
      proposal as StructureSuggestion,
      buildStructureReviewNodes(nodes, id => this.host.describe(id), null)
    );
    return why && t(`ui.tree_proposal_stale_${why}`);
  }
  /** Why a proposal may not be applied now (book structure lock, a running card, AI lock), or null; asked again at the write. */
  private treeProposalLock(proposal: TreeProposal, fresh?: ReadonlyMap<string, Note>): string | null {
    if (this.host.locks.bookStructure()) return t("ui.tree_proposal_book_locked");
    const ids = [proposal.targetId, proposal.newParentId, proposal.mergeIntoId].filter((id): id is string => !!id);
    if (ids.some(id => this.host.locks.onTab(id))) return t("ui.card_action_off_plain_tab");
    if (ids.some(id => this.map?.nodes.some(node => node.id === id && this.host.locks.heldByMerge(node))))
      return t("ui.tree_proposal_busy");
    // A split adds children under its card, which is what the structure review's add checks.
    const locked = this.host.locks.structure(
      { ...proposal, kind: proposal.kind === "split" ? "strengthen" : proposal.kind },
      fresh
    );
    return locked ? t("ui.ai_locked_notice") : null;
  }
  /** Taken before a many-card research: the returned function tells once how many proposals it added (none: says nothing). */
  treeProposalsReporter(): () => void {
    const session = this.host.session();
    const before = new Set(this.treeProposalsOfMap());
    return () => {
      if (!session()) return;
      const added = this.treeProposalsOfMap().filter(proposal => !before.has(proposal)).length;
      if (added)
        backgroundResultNotice(t("ui.tree_proposals_found_0", added), {
          label: t("ui.tree_proposals_view"),
          open: () => this.openTreeProposals()
        });
    };
  }
  /** One row of the proposals list: the line and the reason. */
  describeTreeProposal(proposal: TreeProposal): { title: string; note: string } {
    // A card merged away or deleted since the proposal was made keeps the name it had then; a proposal saved before names
    // were kept says the card is no longer on the map instead of showing empty quotes.
    const title = (id: string | undefined, kept: string | undefined): string =>
      id ? this.host.describe(id)?.title || kept || t("ui.tree_proposal_card_gone") : "";
    const reason = (extra: string): string => [proposal.reason, extra].filter(Boolean).join(" ");
    switch (proposal.kind) {
      case "merge":
        return {
          title: t(
            "ui.tree_proposal_merge_0_1",
            title(proposal.targetId, proposal.basis.targetTitle),
            title(proposal.mergeIntoId, proposal.otherTitle)
          ),
          note: reason(t("ui.tree_proposal_merge_note"))
        };
      case "split":
        return {
          title: t("ui.tree_proposal_split_0", title(proposal.targetId, proposal.basis.targetTitle)),
          note: reason(t("ui.tree_proposal_split_note_0", (proposal.titles ?? []).join(t("ui.list_separator"))))
        };
      case "move":
        return {
          title: t(
            "ui.tree_proposal_move_0_1",
            title(proposal.targetId, proposal.basis.targetTitle),
            title(proposal.newParentId, proposal.otherTitle)
          ),
          note: reason("")
        };
      default:
        return {
          title: t(
            "ui.tree_proposal_add_0_1",
            title(proposal.targetId, proposal.basis.targetTitle),
            proposal.title ?? ""
          ),
          note: reason("")
        };
    }
  }
  /** Opens the list of tree proposals (a second call while it is open does nothing). */
  openTreeProposals(): void {
    if (this.closed || !this.map || this.treeProposalsWindow || !this.treeProposalsOfMap().length) return;
    const session = this.host.session();
    const stale = (proposal: TreeProposal): string | null => {
      if (!session()) return t("ui.tree_proposal_stale_missing");
      return this.treeProposalStale(proposal);
    };
    const modal: TreeProposalsModal = new TreeProposalsModal(this.app, {
      pushedOut: () => (this.map && PUSHED_OUT.get(this.plugin.pendingTreeProposals)?.get(this.map.id)) || 0,
      proposals: () => (session() ? this.treeProposalsOfMap() : []),
      describe: proposal => this.describeTreeProposal(proposal),
      staleReason: stale,
      apply: proposal => this.applyTreeProposal(proposal, session),
      applyAll: shown => this.applyAllTreeProposals(shown, session),
      dismiss: proposal => {
        if (!session() || !this.treeProposalsOfMap().includes(proposal)) return;
        this.dropTreeProposals([proposal]);
        this.host.render();
      },
      closed: gone => {
        if (this.treeProposalsWindow === modal) this.treeProposalsWindow = null;
        if (!session()) return;
        this.dropTreeProposals(gone);
        if (this.map) PUSHED_OUT.get(this.plugin.pendingTreeProposals)?.delete(this.map.id);
        this.host.render();
      }
    });
    this.treeProposalsWindow = modal;
    modal.open();
  }
  /**
   * Applies one tree proposal after checking staleness and the locks again, as one undo step; false when the user cancelled
   * the merge window. The proposal is dropped only once it has been written. Rejects with the reason; nothing is changed then.
   */
  async applyTreeProposal(proposal: TreeProposal, session: () => boolean): Promise<boolean> {
    if (!session() || !this.map || !this.treeProposalsOfMap().includes(proposal) || applyingTreeProposals.has(proposal))
      throw new Error(t("ui.tree_proposal_gone"));
    const mapId = this.map.id;
    const blocked = (item: TreeProposal, fresh?: ReadonlyMap<string, Note>): string | null => {
      if (!session() || this.map?.id !== mapId) return t("ui.tree_proposal_gone");
      const stale = this.treeProposalStale(item);
      return stale ? t("ui.tree_proposal_stale_0", stale) : this.treeProposalLock(item, fresh);
    };
    const first = blocked(proposal);
    if (first) throw new Error(first);
    applyingTreeProposals.add(proposal);
    try {
      if (proposal.kind === "merge") {
        const merged = await new Promise<boolean>(resolve =>
          this.host.writes.openMerge(new Set([proposal.targetId, proposal.mergeIntoId ?? ""]), resolve)
        );
        if (!merged) return false;
      } else if (proposal.kind === "split") {
        await this.host.writes.importOutline({
          nodes: (proposal.titles ?? []).map((name, index) => ({
            index,
            title: name,
            level: 1,
            parent: null,
            line: index + 1
          })),
          placement: { kind: "under", parentId: proposal.targetId },
          source: null,
          aiGenerated: true,
          shallowResearch: false,
          guard: () => {
            const reason = blocked(proposal);
            if (reason) throw new Error(reason);
          }
        });
      } else {
        await this.applyStructureSuggestion(
          proposal as StructureSuggestion,
          proposal.title ?? "",
          item => blocked(item as TreeProposal),
          undefined,
          false
        );
      }
    } finally {
      applyingTreeProposals.delete(proposal);
    }
    if (session()) {
      this.dropTreeProposals([proposal]);
      this.host.render();
    }
    return true;
  }
  /**
   * Applies the proposals in `shown` (what the user saw when pressing; research may add more meanwhile) that add, split or move,
   * as one write and one undo step; undoing it puts them back on the list.
   * Merges stay for the user to press one by one: each takes a card off the map and may ask the AI. A proposal that no longer
   * fits, or whose card is locked or at work, stays and is returned with its reason; the others go on.
   */
  async applyAllTreeProposals(
    shown: readonly TreeProposal[],
    session: () => boolean
  ): Promise<{ applied: number; failed: Map<TreeProposal, string> }> {
    const seen = new Set(shown.map(proposalKey));
    const failed = new Map<TreeProposal, string>();
    const applied: TreeProposal[] = [];
    const errors: unknown[] = [];
    const mapId = this.map?.id;
    let made: string[] = [];
    await this.plugin.mutate(async () => {
      const here = (): boolean => session() && !!this.map && this.map.id === mapId;
      if (!here()) throw new Error(t("ui.tree_proposal_gone"));
      const fresh = await this.host.freshNotes();
      if (!here() || !this.map) throw new Error(t("ui.tree_proposal_gone"));
      // The tree as the moves before this one leave it: two moves can each fit the map and still make a loop together.
      const tree = this.map.nodes.map(({ id, parentId }) => ({ id, parentId }));
      for (const proposal of this.treeProposalsOfMap()) {
        if (proposal.kind === "merge" || !seen.has(proposalKey(proposal)) || applyingTreeProposals.has(proposal))
          continue;
        // What is added goes under its card wherever a move of this same press puts that card.
        const stale =
          this.treeProposalStale(proposal) ??
          (proposal.kind === "move" ? this.treeProposalStale(proposal, tree as MapNode[]) : null);
        const ids = [proposal.targetId, proposal.newParentId].filter((id): id is string => !!id);
        const reason = stale
          ? t("ui.tree_proposal_stale_0", stale)
          : (this.treeProposalLock(proposal, fresh) ??
            (ids.some(id => this.host.locks.merging(id)) ? t("ui.merge_locked") : null));
        if (reason) {
          failed.set(proposal, reason);
          continue;
        }
        applied.push(proposal);
        if (proposal.kind === "move")
          tree.find(node => node.id === proposal.targetId)!.parentId = proposal.newParentId!;
      }
      if (!applied.length) return;
      const outdated = new Set(this.treeProposalsOfMap().filter(proposal => this.treeProposalStale(proposal)));
      const step = this.host.writes.lastStep();
      for (const proposal of applied) applyingTreeProposals.add(proposal);
      try {
        made = await this.host.writes.addMany(
          // "Split into X and Y" and "add X" under the same card ask for one X.
          uniqueBy(
            applied.flatMap(({ kind, targetId, title, titles }) =>
              kind === "move" ? [] : (titles ?? [title ?? ""]).map(name => ({ parentId: targetId, title: name }))
            ),
            ({ parentId, title }) => JSON.stringify([parentId, title.trim()])
          ),
          map => {
            for (const { kind, targetId, newParentId } of applied)
              if (kind === "move") this.host.writes.moveWithin(map, targetId, newParentId!);
          }
        );
      } catch (error) {
        // Nothing was saved: the list stays. A new undo step means the cards are on the map and only the work after it failed.
        if (this.host.writes.lastStep() === step) throw error;
        errors.push(error);
      } finally {
        for (const proposal of applied) applyingTreeProposals.delete(proposal);
      }
      const recorded = this.host.writes.lastStep();
      this.settleApplied(mapId!, applied, failed, outdated, recorded === step ? null : recorded, here);
    });
    if (session()) {
      this.host.render();
      if (made.length > 1) this.host.writes.showAdded(made);
    }
    if (errors.length) throw errors[0];
    return { applied: applied.length, failed };
  }
  /**
   * Takes the applied proposals off the list. One that stays and points at a card this press moved (a merge, one that was
   * locked) follows the card to its new parent, so it can still be decided. Undoing `step` puts the list back, redo takes it on.
   */
  private settleApplied(
    mapId: string,
    applied: readonly TreeProposal[],
    failed: Map<TreeProposal, string>,
    outdated: ReadonlySet<TreeProposal>,
    step: ReturnType<StructureReviewHost["writes"]["lastStep"]> | null,
    here: () => boolean
  ): void {
    const store = this.plugin.pendingTreeProposals;
    if (!store) return;
    const put = (list: TreeProposal[]): void => {
      if (list.length) store.set(mapId, list);
      else store.delete(mapId);
    };
    const done = new Set(applied.map(proposalKey));
    const order = (store.get(mapId) ?? []).map(proposalKey);
    const others = (): TreeProposal[] => (store.get(mapId) ?? []).filter(proposal => !done.has(proposalKey(proposal)));
    const parents = new Map(
      applied.flatMap(({ kind, ...move }) => (kind === "move" ? [[move.targetId, move.newParentId!]] : []))
    );
    const before = new Map<string, TreeProposal>();
    const after = new Map<string, TreeProposal>();
    /** Fits no longer because of this press, also under the new parent: closing the window drops it, undo brings it back. */
    const lost: TreeProposal[] = [];
    for (const proposal of here() ? others() : []) {
      if (outdated.has(proposal) || !this.treeProposalStale(proposal)) continue;
      const targetParentId = parents.get(proposal.targetId) ?? proposal.basis.targetParentId;
      const next: TreeProposal = { ...proposal, basis: { ...proposal.basis, targetParentId } };
      if (proposal.kind === "move" || this.treeProposalStale(next)) {
        lost.push(proposal);
        continue;
      }
      before.set(proposalKey(proposal), proposal);
      after.set(proposalKey(proposal), next);
      const reason = failed.get(proposal);
      if (reason) failed.set(next, reason);
      if (reason) failed.delete(proposal);
    }
    const swapped = (to: ReadonlyMap<string, TreeProposal>): TreeProposal[] =>
      others().map(proposal => to.get(proposalKey(proposal)) ?? proposal);
    put(swapped(after));
    if (!step) return;
    const { undo, redo } = step;
    step.label = t("ui.tree_proposals_title");
    step.undo = async scope => {
      await undo.call(step, scope);
      const rest = swapped(before);
      const listed = new Set(rest.map(proposalKey));
      const back = [...applied, ...lost.filter(proposal => !listed.has(proposalKey(proposal)))];
      const place = (proposal: TreeProposal): number => order.indexOf(proposalKey(proposal)) + 1 || Infinity;
      // The order they had; one that came since stays last.
      put([...back, ...rest].sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b))));
    };
    step.redo = async scope => {
      await redo.call(step, scope);
      put(swapped(after));
    };
  }
}
