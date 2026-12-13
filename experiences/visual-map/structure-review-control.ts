import { backgroundResultNotice } from "../../ui/background-run";
import { t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { plainFailure } from "../../ai/plain-error";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { type PlanNode } from "./subtree-plan";
import type { TreeProposalDraft } from "../../ai/types";
import {
  addTreeProposals,
  resolveTreeProposals,
  type TreeProposal
} from "../../core/steps/structure-review/tree-proposals";
import { type AiLockReason } from "../../core/ai-lock";
import { aiWriteGate } from "../../core/ai-write-gate";
import { type OutlineImportRequest } from "./outline-import-modal";
import { StructureReviewModal } from "./structure-review-modal";
import { TreeProposalsModal } from "./tree-proposals-modal";
import {
  buildStructureReviewNodes,
  isSuggestionStale,
  structureContentVersion,
  type StructureReviewResult,
  type StructureSuggestion
} from "../../core/structure-review-service";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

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

/** The AI structure review that hid its window: Stop, the result and the highlights belong to it. */
export interface StructureReviewTask {
  mapPath: string;
  scopeId: string | null;
  controller: AbortController;
  state: "running" | "done" | "failed";
  result?: StructureReviewResult;
  message?: string;
  /** Reopens the window with the result (staleness and apply still check the map as it is then). */
  reopen: (result: StructureReviewResult) => void;
}

/** What the structure review needs from the map view. */
export interface StructureReviewHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  path(): string;
  closed(): boolean;
  /** A card as the AI may see it: title, summary and status. */
  describe(id: string): { title: string; summary: string; status: string } | undefined;
  freshNotes(): Promise<Map<string, Note>>;
  render(): void;
  card(id: string): HTMLElement | undefined;
  /** Taken now, asked later: the same open map, the view not closed. */
  session(): () => boolean;
  /** The map takes writes. */
  editable(): boolean;
  review: {
    usageMapField(): object;
    contentLanguage(settings: VisualAgentMapPlugin["settings"], rootQuestion: string): ContentLanguage;
  };
  locks: {
    structure(suggestion: StructureSuggestion, fresh?: ReadonlyMap<string, Note>): AiLockReason | null;
    proposalBlocked(proposal: TreeProposal): boolean;
    merging(id: string): boolean;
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
  };
}

/** The AI structure review of a map (window, background run, marks on the cards) and the tree proposals a research leaves. */
export class StructureReviewControl {
  structureReviewWindow: StructureReviewModal | null = null;
  treeProposalsWindow: TreeProposalsModal | null = null;
  /** The AI structure review that hid its window. The view owns it: Stop, the result and the highlights. */
  structureReviewTask: StructureReviewTask | null = null;
  /** Cards named by the open structure review; marked with a class, cleared when the review closes. */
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
  private get path(): string {
    return this.host.path();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** AI structure review of the whole map (`scopeId` null) or one branch; each suggestion is applied on its own. */
  openStructureReview(scopeId: string | null): void {
    if (this.closed || !this.map || !this.host.editable() || this.structureReviewWindow) return;
    const session = this.host.session();
    const existing = this.structureReviewTask;
    if (existing && existing.mapPath === this.path) {
      // One background review at a time; a finished one for this scope reopens instead of starting again.
      if (existing.state === "running") {
        new Notice(t("ui.ai_running_ai"));
        return;
      }
      if (existing.state === "done" && existing.scopeId === scopeId) {
        this.reopenStructureReview(existing);
        return;
      }
    }
    const mapPath = this.path;
    const tree = (): ReturnType<typeof buildStructureReviewNodes> =>
      session() && this.map ? buildStructureReviewNodes(this.map.nodes, id => this.host.describe(id), scopeId) : [];
    const nodes = tree();
    // The cards as the review sent them; the apply compares the notes on disk with this.
    const reviewed = (id: string): string | undefined => {
      const card = nodes.find(item => item.id === id);
      return card ? structureContentVersion(card) : undefined;
    };
    const rootQuestion = scopeId ? (this.host.describe(scopeId)?.title ?? "") : this.map.title;
    const staleReason = (suggestion: StructureSuggestion): string | null => {
      if (!session()) return t("ui.structure_review_stale_missing");
      const why = structureStaleKind(suggestion, tree());
      return why && t(`ui.structure_review_stale_${why}`);
    };
    const showWindow = (
      extra: Partial<ConstructorParameters<typeof StructureReviewModal>[1]> & {
        review: ConstructorParameters<typeof StructureReviewModal>[1]["review"];
      }
    ): void => {
      if (!session() || this.structureReviewWindow) return;
      const windowCurrent = (): boolean => session() && this.structureReviewWindow === modal;
      const windowStale = (suggestion: StructureSuggestion): string | null =>
        windowCurrent() ? staleReason(suggestion) : t("ui.structure_review_stale_missing");
      const modal: StructureReviewModal = new StructureReviewModal(this.app, {
        scope: scopeId ? "branch" : "map",
        titleOf: id => (windowCurrent() ? (this.host.describe(id)?.title ?? "") : ""),
        staleReason: windowStale,
        apply: (suggestion, title) => this.applyStructureSuggestion(suggestion, title, windowStale, reviewed),
        highlight: ids => {
          if (windowCurrent()) this.highlightStructure(ids);
        },
        ...extra
      });
      const close = (): void => {
        StructureReviewModal.prototype.onClose.call(modal);
      };
      modal.onClose = (): void => {
        try {
          close();
        } finally {
          if (this.structureReviewWindow === modal) this.structureReviewWindow = null;
        }
      };
      this.structureReviewWindow = modal;
      try {
        modal.open();
      } catch (error) {
        if (this.structureReviewWindow === modal) this.structureReviewWindow = null;
        throw error;
      }
    };
    const reopen = (result: StructureReviewResult, task: StructureReviewTask): void =>
      showWindow({
        review: async () => result,
        initial: result,
        consumed: () => {
          if (!session() || this.structureReviewTask !== task) return;
          this.structureReviewTask = null;
          this.host.render();
        }
      });
    showWindow({
      review: async (signal, started) => {
        if (!session() || signal.aborted) throw new Error(t("ui.structure_review_not_started"));
        const settings = this.plugin.settings;
        const { model, reasoning } = this.plugin.treeModelChoice();
        const controller = new AbortController();
        // Closing the window before AI starts (usage notice still open) cancels; after that only Stop does.
        const forward = (): void => controller.abort();
        signal.addEventListener("abort", forward, { once: true });
        const run: { began: boolean } = { began: false };
        try {
          await this.plugin.confirmAiUsage(model, async () => {
            if (!session() || signal.aborted || controller.signal.aborted) return;
            if (this.structureReviewTask?.state === "running") return;
            run.began = true;
            signal.removeEventListener("abort", forward);
            const own: StructureReviewTask = {
              mapPath,
              scopeId,
              controller,
              state: "running",
              reopen: result => reopen(result, own)
            };
            this.structureReviewTask = own;
            try {
              this.host.render();
              started();
              if (!session() || controller.signal.aborted || this.structureReviewTask !== own) return;
              const review = await this.plugin.structureReview.review(
                {
                  rootQuestion,
                  nodes,
                  ...this.host.review.usageMapField(),
                  language: settings.language,
                  contentLanguage: this.host.review.contentLanguage(settings, rootQuestion),
                  model,
                  reasoning
                },
                controller.signal
              );
              // Stopped, replaced or the view closed meanwhile: the late result is dropped.
              if (!session() || controller.signal.aborted || this.structureReviewTask !== own) return;
              // AI lock: suggestions that touch a locked topic are dropped, and the count is reported.
              const { kept, skipped: lockedCount } = this.dropAiLockedSuggestions(review);
              if (lockedCount) new Notice(t("ui.ai_locked_suggestions_skipped_0", lockedCount));
              own.state = "done";
              own.result = kept;
              backgroundResultNotice(t("ui.structure_review_ready_0", kept.suggestions.length), {
                label: t("ui.structure_review_view_0", kept.suggestions.length),
                open: () => this.reopenStructureReview(own)
              });
            } catch (error) {
              if (!session() || controller.signal.aborted || this.structureReviewTask !== own) return;
              own.state = "failed";
              own.message = plainFailure(t("error.plain_review_context"), error);
              new Notice(own.message);
            }
            if (session() && this.structureReviewTask === own) this.host.render();
          });
        } finally {
          signal.removeEventListener("abort", forward);
        }
        if (!run.began) throw new Error(t("ui.structure_review_not_started"));
        // The window already hid itself; the result lives on the status bar.
        return { suggestions: [], rejected: [] };
      }
    });
  }
  /** Opens the window on a finished review's suggestions (no Start); closing it drops the waiting result. */
  reopenStructureReview(task: StructureReviewTask): void {
    if (
      this.structureReviewTask !== task ||
      task.mapPath !== this.path ||
      task.state !== "done" ||
      !task.result ||
      this.closed
    )
      return;
    task.reopen(task.result);
  }
  /** Stop on the status bar: the run is aborted and forgotten, so its late result changes nothing. */
  stopStructureReview(task: StructureReviewTask): void {
    if (this.closed || this.structureReviewTask !== task || task.mapPath !== this.path || task.state !== "running")
      return;
    this.structureReviewTask = null;
    task.controller.abort();
    this.host.render();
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
          if (aiWriteGate({ owned: true, version: { read, now: structureContentVersion(note) } }).length)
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
    store.set(this.map.id, addTreeProposals(store.get(this.map.id) ?? [], kept));
  }
  /** This map's undecided tree proposals; the store is keyed by map id, so another map's never show here. */
  treeProposalsOfMap(): TreeProposal[] {
    return this.map ? (this.plugin.pendingTreeProposals?.get(this.map.id) ?? []) : [];
  }
  private dropTreeProposals(gone: readonly TreeProposal[]): void {
    const store = this.plugin.pendingTreeProposals;
    if (!this.map || !gone.length || !store) return;
    const rest = this.treeProposalsOfMap().filter(proposal => !gone.includes(proposal));
    if (rest.length) store.set(this.map.id, rest);
    else store.delete(this.map.id);
  }
  /** Why a proposal no longer fits the cards (card gone, renamed, under another parent, a loop), or null. */
  private treeProposalStale(proposal: TreeProposal): string | null {
    if (!this.map) return t("ui.tree_proposal_stale_missing");
    const why = structureStaleKind(
      proposal as StructureSuggestion,
      buildStructureReviewNodes(this.map.nodes, id => this.host.describe(id), null)
    );
    return why && t(`ui.tree_proposal_stale_${why}`);
  }
  /** Why a proposal may not be applied now (book structure lock, a running card, AI lock), or null; asked again at the write. */
  private treeProposalLock(proposal: TreeProposal, fresh?: ReadonlyMap<string, Note>): string | null {
    if (this.host.locks.bookStructure()) return t("ui.tree_proposal_book_locked");
    const ids = [proposal.targetId, proposal.newParentId, proposal.mergeIntoId].filter((id): id is string => !!id);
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
  /** Opens the list of tree proposals (a second call while it is open does nothing). */
  openTreeProposals(): void {
    if (this.closed || !this.map || this.treeProposalsWindow || !this.treeProposalsOfMap().length) return;
    const session = this.host.session();
    const title = (id: string | undefined): string => (id ? (this.host.describe(id)?.title ?? "") : "");
    const reason = (proposal: TreeProposal, extra: string): string =>
      [proposal.reason, extra].filter(Boolean).join(" ");
    const stale = (proposal: TreeProposal): string | null => {
      if (!session()) return t("ui.tree_proposal_stale_missing");
      return this.treeProposalStale(proposal);
    };
    const modal: TreeProposalsModal = new TreeProposalsModal(this.app, {
      proposals: () => (session() ? this.treeProposalsOfMap() : []),
      describe: proposal => {
        switch (proposal.kind) {
          case "merge":
            return {
              title: t("ui.tree_proposal_merge_0_1", title(proposal.targetId), title(proposal.mergeIntoId)),
              note: reason(proposal, t("ui.tree_proposal_merge_note"))
            };
          case "split":
            return {
              title: t("ui.tree_proposal_split_0", title(proposal.targetId)),
              note: reason(
                proposal,
                t("ui.tree_proposal_split_note_0", (proposal.titles ?? []).join(t("ui.list_separator")))
              )
            };
          case "move":
            return {
              title: t("ui.tree_proposal_move_0_1", title(proposal.targetId), title(proposal.newParentId)),
              note: reason(proposal, "")
            };
          default:
            return {
              title: t("ui.tree_proposal_add_0_1", title(proposal.targetId), proposal.title ?? ""),
              note: reason(proposal, "")
            };
        }
      },
      staleReason: stale,
      apply: proposal => this.applyTreeProposal(proposal, session),
      dismiss: proposal => {
        if (!session() || !this.treeProposalsOfMap().includes(proposal)) return;
        this.dropTreeProposals([proposal]);
        this.host.render();
      },
      closed: gone => {
        if (this.treeProposalsWindow === modal) this.treeProposalsWindow = null;
        if (!session()) return;
        this.dropTreeProposals(gone);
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
  /** The review without the suggestions that touch a locked topic, and how many were dropped. */
  dropAiLockedSuggestions(result: StructureReviewResult): { kept: StructureReviewResult; skipped: number } {
    const suggestions = result.suggestions.filter(suggestion => !this.host.locks.structure(suggestion));
    return { kept: { ...result, suggestions }, skipped: result.suggestions.length - suggestions.length };
  }
}
