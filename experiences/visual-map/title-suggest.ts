import { type App } from "obsidian";
import { StructureReviewControl } from "./structure-review-control";
import { RunAvailability } from "./run-availability";
import { CardRuns } from "./card-runs";
import { renderBackgroundStatus } from "../../ui/background-run";
import { t } from "../../i18n";
import { ResearchAllRuns } from "./research-all";
import { titleProblemText } from "../../ui/modals/title-check";
import { activeTitleSuggestion, type StoredTitleSuggestion } from "../../core/title-suggestion";
import { MapSession } from "./session/map-session";
import { type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { type OutlineImportTarget } from "./outline-import-modal";
import { isAiCard } from "./prompt-run";
import { StructureReviewModal } from "./structure-review-modal";
import { type StructureReviewResult, type StructureSuggestion } from "../../core/structure-review-service";
import { MapWrite } from "./map-write";
import type VisualAgentMapPlugin from "../../main";

/** What the title suggestions need from the map view. */
export interface TitleSuggestHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  runAvailability(): RunAvailability;
  cardRuns(): CardRuns;
  researchAllRuns(): ResearchAllRuns;
  reviewControl(): StructureReviewControl;
  mapWrite(): MapWrite;
  closed(): boolean;
  presentation(): object | null;
  render(): void;
  button(parent: HTMLElement, text: string, action: () => void): HTMLButtonElement;
  whenEditing(action: () => void): void;
  outlineImportTarget(): OutlineImportTarget;
  captureBackgroundSession(): () => boolean;
}

/** The "suggested title" a research leaves on a card: the block on the card, the status bar line, the joint review and applying or keeping one. */
export class TitleSuggest {
  constructor(private readonly host: TitleSuggestHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get app(): App {
    return this.host.app();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get researchAllRuns(): ResearchAllRuns {
    return this.host.researchAllRuns();
  }
  private get reviewControl(): StructureReviewControl {
    return this.host.reviewControl();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get presentation(): object | null {
    return this.host.presentation();
  }
  private render(): void {
    this.host.render();
  }
  /** Per map: the suggestions that were waiting when its title-suggestion bar was closed in this session. A new one brings the bar back, and so does a reload (the bar is derived from the notes). */
  private readonly titleSuggestionBarClosed = new Map<string, Set<string>>();
  /** The status bar line that offers the joint review, once two or more cards have a pending suggestion. */
  renderBar(parent: HTMLElement): void {
    // Derived from the notes, so it returns after a reload; not while Research All holds the map or in a presentation.
    const waitingCards = this.titleSuggestionCards();
    const waiting = waitingCards.length;
    const waitingKeys = waitingCards.map(
      ({ node, suggestion }) => `${node.id}\n${suggestion.title}\n${suggestion.reason}`
    );
    const closedKeys = this.titleSuggestionBarClosed.get(this.session.path);
    if (
      waiting >= 2 &&
      (!closedKeys || waitingKeys.some(key => !closedKeys.has(key))) &&
      !this.presentation &&
      this.host.outlineImportTarget().map === "editable" &&
      !this.researchAllRuns.isRunning(this.runAvailability.researchAllKey())
    ) {
      const path = this.session.path;
      renderBackgroundStatus(parent, {
        title: t("ui.title_suggestions"),
        value: t("ui.title_suggestions_mismatch_0", waiting),
        running: false,
        review: { label: t("ui.title_suggestions_view_0", waiting), open: () => this.openTitleSuggestions() },
        onDismiss: () => {
          if (this.closed || this.session.path !== path) return;
          this.titleSuggestionBarClosed.set(path, new Set(waitingKeys));
          this.render();
        }
      });
    }
  }
  /** The suggestion block under a card's title: the new title, why, and two real buttons (the card is not selected or dragged by them). */
  paintTitleSuggestion(card: HTMLElement, node: MapNode, note: Note, suggestion: StoredTitleSuggestion): void {
    card.addClass("has-title-suggestion");
    const box = card.createDiv("vam-card-title-suggestion");
    const title = box.createEl("p", { cls: "vam-card-title-suggestion-title", text: t("ui.title_suggestion_0", "") });
    title.createEl("strong", { text: suggestion.title });
    box.createEl("p", { cls: "vam-card-title-suggestion-reason", text: suggestion.reason });
    const buttons = box.createDiv("vam-card-title-suggestion-buttons");
    const apply = this.host.button(buttons, t("ui.structure_review_apply"), () =>
      this.resolveTitleSuggestionOnCard(node, note, suggestion, true)
    );
    apply.addClass("mod-cta");
    apply.setAttr("aria-label", t("ui.title_suggestion_apply_named", note.title));
    const keep = this.host.button(buttons, t("ui.title_suggestion_keep"), () =>
      this.resolveTitleSuggestionOnCard(node, note, suggestion, false)
    );
    keep.setAttr("aria-label", t("ui.title_suggestion_keep_named", note.title));
  }
  /** Cards with a pending title suggestion that can be applied now (not locked, not an AI card), in map order. */
  private titleSuggestionCards(): { node: MapNode; note: Note; suggestion: StoredTitleSuggestion }[] {
    const rows: { node: MapNode; note: Note; suggestion: StoredTitleSuggestion }[] = [];
    for (const node of this.session.map?.nodes ?? []) {
      const note = this.session.notes.get(node.id);
      const suggestion = note && activeTitleSuggestion(note);
      if (note && suggestion && !this.titleSuggestionLocked(node, note)) rows.push({ node, note, suggestion });
    }
    return rows;
  }
  /** A card the AI may not rewrite (AI lock, an argument-flow card, an AI card) never shows or takes a title suggestion. */
  titleSuggestionLocked(node: MapNode, note: Note): boolean {
    return isAiCard(note) || !!this.runAvailability.aiLockReason("write", [node.id]);
  }
  /** A run, chart step, merge or Research All on the card (or the map) holds it: a rename now could be overwritten or discard a result. */
  titleSuggestionBusy(node: MapNode): boolean {
    return (
      this.cardRuns.holds(node, "write") ||
      this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.status === "running" ||
      this.researchAllRuns.isRunning(this.runAvailability.researchAllKey())
    );
  }
  /** Why a title suggestion no longer applies as it was shown, or null: the card, its title or its suggestion changed, or a run holds it. */
  titleSuggestionStale(suggestion: StructureSuggestion): string | null {
    const node = this.session.map?.nodes.find(item => item.id === suggestion.targetId);
    const note = node ? this.session.notes.get(node.id) : undefined;
    if (!node || !note) return t("ui.structure_review_stale_missing");
    const active = activeTitleSuggestion(note);
    if (
      note.title !== suggestion.basis.targetTitle ||
      !active ||
      active.title !== suggestion.title ||
      active.reason !== suggestion.reason
    )
      return t("ui.structure_review_stale_changed");
    if (this.titleSuggestionLocked(node, note)) return t("ui.ai_locked_notice");
    return this.titleSuggestionBusy(node) ? t("ui.ai_running_ai") : null;
  }
  /**
   * Applies (title = the new title) or keeps (title = null) one title suggestion as one undo step: the title and the
   * suggestion change together, so undo restores both. The note file keeps its path, so links stay. Throws the reason
   * when the card or suggestion no longer fits; the bytes are read again at the write.
   */
  async resolveTitleSuggestion(suggestion: StructureSuggestion, title: string | null): Promise<void> {
    await this.plugin.mutate(async () => {
      const node = this.session.map?.nodes.find(item => item.id === suggestion.targetId);
      if (!node) throw new Error(t("ui.structure_review_stale_missing"));
      const stale = this.titleSuggestionStale(suggestion);
      if (stale) throw new Error(stale);
      if (this.runAvailability.isMerging(node.id)) throw new Error(t("ui.merge_locked"));
      const fresh = await this.plugin.repo.readNote(node.path, this.session.map ?? undefined);
      const active = activeTitleSuggestion(fresh);
      if (!active || active.title !== suggestion.title || active.reason !== suggestion.reason)
        throw new Error(t("ui.structure_review_stale_changed"));
      if (this.runAvailability.aiLockReason("write", [node.id], new Map([[node.id, fresh]])))
        throw new Error(t("ui.ai_locked_notice"));
      if (title !== null) {
        const problem = titleProblemText(title);
        if (problem) throw new Error(problem);
      }
      // The last argument (true): the bytes at the write must not be an AI card (Living Node), even when this view's cached note has not seen it yet.
      const outcome = await this.mapWrite.noteChange(
        node,
        title === null ? { titleSuggestion: undefined } : { title, titleSuggestion: undefined },
        undefined,
        true
      );
      if (outcome === "discarded") throw new Error(t("ui.ai_locked_notice"));
    });
  }
  /** The card's own 「建議標題」 buttons: errors are shown as the notice the write queue raises. */
  private resolveTitleSuggestionOnCard(
    node: MapNode,
    note: Note,
    suggestion: StoredTitleSuggestion,
    apply: boolean
  ): void {
    this.host.whenEditing(() => {
      const wanted: StructureSuggestion = {
        kind: "rename",
        targetId: node.id,
        reason: suggestion.reason,
        title: suggestion.title,
        basis: { targetTitle: note.title, targetParentId: node.parentId }
      };
      void this.resolveTitleSuggestion(wanted, apply ? suggestion.title : null).catch(() => {});
    });
  }
  /** The joint review: one rename row per card with a pending suggestion, in the structure-review window. */
  openTitleSuggestions(): void {
    if (
      this.closed ||
      !this.session.map ||
      this.host.outlineImportTarget().map !== "editable" ||
      this.reviewControl.structureReviewWindow
    )
      return;
    const rows = this.titleSuggestionCards();
    if (!rows.length) return;
    const session = this.host.captureBackgroundSession();
    const result: StructureReviewResult = {
      rejected: [],
      suggestions: rows.map(({ node, note, suggestion }) => ({
        kind: "rename",
        targetId: node.id,
        reason: suggestion.reason,
        title: suggestion.title,
        basis: { targetTitle: note.title, targetParentId: node.parentId }
      }))
    };
    const current = (): boolean => session() && this.reviewControl.structureReviewWindow === modal;
    const modal: StructureReviewModal = new StructureReviewModal(this.app, {
      scope: "map",
      mode: "rename",
      review: async () => result,
      initial: result,
      titleOf: id => (current() ? (this.session.notes.get(id)?.title ?? "") : ""),
      staleReason: suggestion =>
        current() ? this.titleSuggestionStale(suggestion) : t("ui.structure_review_stale_missing"),
      apply: async (suggestion, title) => {
        await this.resolveTitleSuggestion(suggestion, title);
        return true;
      },
      keep: suggestion => this.resolveTitleSuggestion(suggestion, null),
      highlight: ids => {
        if (current()) this.reviewControl.highlightStructure(ids);
      }
    });
    const close = (): void => {
      StructureReviewModal.prototype.onClose.call(modal);
    };
    modal.onClose = (): void => {
      try {
        close();
      } finally {
        if (this.reviewControl.structureReviewWindow === modal) this.reviewControl.structureReviewWindow = null;
      }
    };
    this.reviewControl.structureReviewWindow = modal;
    try {
      modal.open();
    } catch (error) {
      if (this.reviewControl.structureReviewWindow === modal) this.reviewControl.structureReviewWindow = null;
      throw error;
    }
  }
}
