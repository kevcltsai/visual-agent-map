import {
  addChild,
  addSibling,
  approvalCurrent,
  approve,
  deleteSubtree,
  draftPreorder,
  editMapTitle,
  editTitle,
  indent,
  moveDown,
  moveUp,
  outdent,
  type Draft,
  type DraftApproval,
  type DraftEdit,
  type DraftIssue,
  type DraftNode,
  type DraftValidation
} from "../../core/analysis-draft";
import type { CommitPartialError, CommitRejectedError } from "../../core/analysis-commit";
import { t, type TranslationKey } from "../../i18n";

/** What the open view gives the review step. The review owns no map, vault or AI access; the commit and the navigation are the host's. */
export type AnalysisPlacementKind = "here" | "new";

/** What a finished create hands back: the map that holds the tree, and (for "this map") the new root card to put the focus on. */
export interface AnalysisReviewResult {
  mapPath: string;
  focusNodeId?: string;
}

export interface AnalysisReviewHost {
  /** A plain reason creation is impossible right now (no operation record), else null. */
  unavailable(): string | null;
  /** Runs the commit of one approved revision. `isCancelled` turns true when the window closed (only checked before the first write). */
  create(
    request: { opId: string; draft: Draft; approval: DraftApproval; placement: AnalysisPlacementKind },
    isCancelled: () => boolean
  ): Promise<AnalysisReviewResult>;
  /** Shows the result: opens the new map through Obsidian's own navigation, or (this map) puts the focus on the new root card. */
  open(mapPath: string, focusNodeId?: string): Promise<void>;
  /** A notice outside the window (the window may be gone). */
  notify(message: string): void;
}

export interface ReviewHooks {
  /** Locks or frees the step-1 inputs while a commit or a recovery owns the window. */
  hold(on: boolean): void;
  /** Starts the build again with the inputs as they are. */
  rebuild(): void;
  close(): void;
  isClosed(): boolean;
  /** The commit finished after the window was closed: the kept inputs must not invite a second tree. */
  lateCreated?(): void;
  /** Where the tree goes (chosen on the first page). */
  placement(): AnalysisPlacementKind;
  /** A line in the window's status area (the regenerate warning). */
  status(message: string): void;
}

/** The commit errors are told apart by name (they cross the host boundary and the test bundles). */
const named = (error: unknown, name: string): boolean => (error as { name?: unknown } | null)?.name === name;

type Phase = "edit" | "creating" | "stale" | "partial" | "openFailed";

const REJECTED_KEY: Record<CommitRejectedError["reason"], TranslationKey> = {
  stale_approval: "ui.analysis_review_rejected_stale_approval",
  op_mismatch: "ui.analysis_review_rejected_op_mismatch",
  receipt_unavailable: "ui.analysis_review_rejected_receipt_unavailable",
  reserve_failed: "ui.analysis_review_rejected_reserve_failed"
};

/**
 * Build Analysis Tree, step 2: confirm the outline. One indented list of topic titles, each an input; nothing else is editable.
 * The buttons (Regenerate, Create, Retry, Open) sit in the window's own button row beside Cancel, not in this block.
 * Every edit makes a new revision (validator rerun, approval dropped); Create approves exactly the current revision and generates
 * one operation id for it, so a double click or a retry is one map. Nothing is written before Create; a stale source or a
 * partial write turns the outline read-only.
 */
export class AnalysisDraftReview {
  private draft: Draft;
  private validation: DraftValidation;
  private approval: DraftApproval | null = null;
  private opId: string | null = null;
  /** A root-only draft is a single card: the first Create asks, the second (same revision) approves. */
  private singleConfirmed = false;
  private phase: Phase = "edit";
  private partialFolder: string | null = null;
  private createdPath: string | null = null;
  private createdFocus: string | undefined;
  /** Earlier revisions of the outline, newest last, for Mod+Z. */
  private undoStack: { draft: Draft; validation: DraftValidation }[] = [];
  /** The row whose typing already made an undo step (one typing run is one step). */
  private typingId: string | null = null;
  /** The outline was changed by the user: Regenerate asks before it throws the edits away. */
  private edited = false;
  private rebuildTimer = 0;
  private rebuildLabel = "";
  private seq = 0;
  private root!: HTMLElement;
  private mapTitle!: HTMLInputElement;
  private mapTitleRow!: HTMLElement;
  private outline!: HTMLElement;
  private addButton!: HTMLButtonElement;
  private issuesEl!: HTMLElement;
  private banner!: HTMLElement;
  private createButton!: HTMLButtonElement;
  private retryButton!: HTMLButtonElement;
  private rebuildButton!: HTMLButtonElement;
  private openButton!: HTMLButtonElement;
  private barButtons: HTMLButtonElement[] = [];

  constructor(
    private readonly host: AnalysisReviewHost,
    initial: { draft: Draft; validation: DraftValidation },
    private readonly hooks: ReviewHooks
  ) {
    this.draft = initial.draft;
    this.validation = initial.validation;
    // A tree added to this map has no map title (its row is hidden): a blank one must not block Create, so the root's title stands in.
    if (hooks.placement() === "here" && !initial.draft.proposedMapTitle.trim()) {
      const root = initial.draft.nodes.find(node => !node.parentDraftId);
      if (root?.title.trim()) {
        const named = editMapTitle(initial.draft, root.title);
        this.draft = named.draft;
        this.validation = named.validation;
      }
    }
  }

  mount(parent: HTMLElement, bar: HTMLElement, anchor: HTMLElement): void {
    this.root = parent.createDiv({
      cls: "vam-analysis-review",
      attr: { role: "group", "aria-label": t("ui.analysis_review_heading") }
    });
    const here = this.hooks.placement() === "here";
    this.root.createDiv({
      cls: "vam-hint",
      text: t(here ? "ui.analysis_review_hint_here" : "ui.analysis_review_hint")
    });
    // The new map's title: only a new map has one (a tree added to this map is named by its root card).
    this.mapTitleRow = this.root.createDiv({ cls: "vam-analysis-review-map-title-row" });
    this.mapTitleRow.hidden = here;
    this.mapTitleRow.createDiv({ cls: "vam-outline-label", text: t("ui.analysis_new_map_title_label") });
    this.mapTitle = this.mapTitleRow.createEl("input", {
      cls: "vam-analysis-review-map-title",
      attr: { type: "text", "aria-label": t("ui.analysis_review_map_title") }
    });
    this.mapTitle.value = this.draft.proposedMapTitle;
    this.outline = this.root.createDiv({
      cls: "vam-analysis-outline",
      attr: { role: "group", "aria-label": t("ui.analysis_review_tree") }
    });
    this.addButton = this.root.createEl("button", {
      cls: "vam-analysis-add",
      text: t("ui.analysis_review_add_topic"),
      attr: { type: "button" }
    });
    this.root.createDiv({ cls: "vam-hint", text: t("ui.analysis_review_keys_hint") });
    this.issuesEl = this.root.createDiv({ cls: "vam-analysis-issues", attr: { role: "status" } });
    this.banner = this.root.createDiv({ cls: "vam-analysis-banner", attr: { role: "alert" } });
    // One button row for the whole window: these go into the window's bar, in front of Cancel.
    const barButton = (text: string, cls?: string): HTMLButtonElement => {
      const button = bar.createEl("button", { text, ...(cls ? { cls } : {}), attr: { type: "button" } });
      bar.insertBefore(button, anchor);
      this.barButtons.push(button);
      return button;
    };
    this.rebuildLabel = t("ui.analysis_review_rebuild");
    this.rebuildButton = barButton(this.rebuildLabel);
    this.createButton = barButton(t("ui.analysis_review_create"), "mod-cta");
    this.retryButton = barButton(t("ui.analysis_review_retry"));
    this.openButton = barButton(t("ui.analysis_review_open"));

    this.mapTitle.addEventListener("input", () =>
      this.edit(draft => editMapTitle(draft, this.mapTitle.value), { rows: false, typing: "map-title" })
    );
    this.addButton.addEventListener("click", () => this.addTopic());
    this.createButton.addEventListener("click", () => void this.create());
    this.retryButton.addEventListener("click", () => void this.run());
    this.rebuildButton.addEventListener("click", () => this.rebuild());
    this.openButton.addEventListener("click", () => void this.finish());
    this.refresh();
  }

  /** Regenerate: an outline the user edited asks first (press again within five seconds); an untouched one just starts. */
  private rebuild(): void {
    if (this.edited && this.phase === "edit") {
      if (!this.rebuildTimer) {
        this.rebuildTimer = window.setTimeout(() => this.disarmRebuild(), 5000);
        this.rebuildButton.setText(t("ui.analysis_review_rebuild_confirm"));
        this.rebuildButton.addClass("mod-warning");
        this.hooks.status(t("ui.analysis_review_rebuild_confirm_hint"));
        return;
      }
    }
    this.disarmRebuild();
    this.hooks.rebuild();
  }

  private disarmRebuild(): void {
    if (!this.rebuildTimer) return;
    window.clearTimeout(this.rebuildTimer);
    this.rebuildTimer = 0;
    this.rebuildButton.setText(this.rebuildLabel);
    this.rebuildButton.removeClass("mod-warning");
    this.hooks.status("");
  }

  dispose(): void {
    if (this.rebuildTimer) {
      window.clearTimeout(this.rebuildTimer);
      this.rebuildTimer = 0;
    }
    this.root?.remove();
    for (const button of this.barButtons) button.remove();
    this.barButtons = [];
  }

  /** True once the tree was written (the window then closes without the discard warning and forgets its inputs). */
  isCreated(): boolean {
    return this.createdPath !== null;
  }

  /** True while a draft the user can still lose is on screen: not being committed and not created yet. */
  hasUnappliedDraft(): boolean {
    return this.phase !== "creating" && !this.createdPath;
  }

  /** The first title input (the root's), where the keyboard starts. */
  focusTree(): void {
    this.focusRow(this.ordered()[0]?.node.draftId ?? "");
  }

  /** Focuses a row and keeps it in view (the list scrolls, so a new row near the bottom is never left out of sight). */
  private focusRow(id: string): void {
    const input = this.inputOf(id);
    if (!input) return;
    input.focus();
    input.scrollIntoView?.({ block: "nearest" });
  }

  private get readOnly(): boolean {
    return this.phase !== "edit";
  }

  private get nodes(): readonly DraftNode[] {
    return this.draft.nodes;
  }

  private ordered(): { node: DraftNode; depth: number }[] {
    const order = draftPreorder(this.nodes);
    const list = order.length ? order : [...this.nodes];
    const depth = new Map<string, number>();
    return list.map(node => {
      const here = node.parentDraftId === null ? 0 : (depth.get(node.parentDraftId) ?? 0) + 1;
      depth.set(node.draftId, here);
      return { node, depth: here };
    });
  }

  private inputOf(id: string): HTMLInputElement | null {
    return (
      Array.from(this.outline.querySelectorAll<HTMLInputElement>("input")).find(
        input => input.dataset.draftId === id
      ) ?? null
    );
  }

  private newId(): string {
    let draftId: string;
    do draftId = `new-${++this.seq}`;
    while (this.nodes.some(node => node.draftId === draftId));
    return draftId;
  }

  /**
   * Every edit is a new revision: validator rerun, approval and operation id dropped. Typing in a title keeps the rows as they are
   * (the caret stays); a structure change rebuilds them and puts the focus on `focusId`.
   */
  private edit(
    change: (draft: Draft) => DraftEdit,
    options: { rows?: boolean; focusId?: string; typing?: string } = {}
  ): void {
    if (this.readOnly) return;
    const next = change(this.draft);
    // One undo step per structure change, and one per run of typing in the same row.
    if (options.typing === undefined || this.typingId !== options.typing) this.pushUndo();
    this.typingId = options.typing ?? null;
    this.edited = true;
    this.draft = next.draft;
    this.validation = next.validation;
    this.approval = null;
    this.opId = null;
    this.singleConfirmed = false;
    this.banner.setText("");
    this.refresh(options.rows !== false);
    if (options.focusId) this.focusRow(options.focusId);
  }

  private pushUndo(): void {
    this.undoStack.push({ draft: this.draft, validation: this.validation });
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  /** Mod+Z: the outline goes back to the revision before the last change (delete, add, move, indent, or a run of typing). */
  private undo(focusId: string): void {
    const previous = this.undoStack.pop();
    if (!previous || this.readOnly) return;
    this.draft = previous.draft;
    this.validation = previous.validation;
    this.approval = null;
    this.opId = null;
    this.singleConfirmed = false;
    this.typingId = null;
    this.banner.setText("");
    this.refresh(true);
    this.focusRow(this.inputOf(focusId) ? focusId : (this.ordered()[0]?.node.draftId ?? ""));
  }

  /** The new-topic button: a new last topic under the root. */
  private addTopic(): void {
    const root = this.nodes.find(node => node.parentDraftId === null);
    if (!root || this.readOnly) return;
    const draftId = this.newId();
    this.edit(draft => addChild(draft, root.draftId, { draftId, title: "" }), { focusId: draftId });
  }

  /** Enter: a new topic below, at the same level (the root has no sibling, so its new topic is a child). */
  private addBelow(node: DraftNode): void {
    const draftId = this.newId();
    this.edit(
      draft =>
        node.parentDraftId === null
          ? addChild(draft, node.draftId, { draftId, title: "" })
          : addSibling(draft, node.draftId, { draftId, title: "" }),
      { focusId: draftId }
    );
  }

  private remove(node: DraftNode, index: number): void {
    if (node.parentDraftId === null || this.readOnly) return;
    const before = this.ordered()[index - 1]?.node.draftId ?? node.parentDraftId;
    this.edit(draft => deleteSubtree(draft, node.draftId), { focusId: before });
  }

  private onKey(event: KeyboardEvent, node: DraftNode, index: number): void {
    if (event.isComposing) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "z" &&
      this.undoStack.length &&
      !this.readOnly
    ) {
      event.preventDefault();
      this.undo(node.draftId);
      return;
    }
    const list = this.ordered();
    const focusAt = (at: number): void => {
      event.preventDefault();
      const target = list[Math.max(0, Math.min(list.length - 1, at))];
      if (target) this.inputOf(target.node.draftId)?.focus();
    };
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (node.parentDraftId === null || this.readOnly) return;
      this.edit(draft => (event.key === "ArrowUp" ? moveUp(draft, node.draftId) : moveDown(draft, node.draftId)), {
        focusId: node.draftId
      });
    } else if (event.key === "ArrowUp") focusAt(index - 1);
    else if (event.key === "ArrowDown") focusAt(index + 1);
    else if (event.key === "Enter") {
      event.preventDefault();
      if (!this.readOnly) this.addBelow(node);
    } else if (event.key === "Tab" && !this.readOnly) {
      const moved = event.shiftKey ? outdent(this.draft, node.draftId) : indent(this.draft, node.draftId);
      // Nothing to indent or outdent: Tab keeps its normal job (moving the focus on).
      if (!moved) return;
      event.preventDefault();
      this.edit(() => moved, { focusId: node.draftId });
    }
  }

  private issueText(issue: DraftIssue): string {
    const node = issue.draftId ? this.nodes.find(candidate => candidate.draftId === issue.draftId) : undefined;
    const subject = node ? node.title.trim() || t("ui.analysis_review_new_topic") : (issue.detail ?? "");
    return t(`ui.analysis_issue_${issue.code}` as TranslationKey, subject, issue.detail ?? "");
  }

  private renderRows(): void {
    const list = this.ordered();
    const locked = this.readOnly;
    this.outline.empty();
    list.forEach(({ node, depth }, index) => {
      const row = this.outline.createDiv({ cls: "vam-analysis-row" });
      row.setCssProps({ "--vam-analysis-depth": String(depth) });
      const input = row.createEl("input", {
        cls: depth === 0 ? "vam-analysis-title is-root" : "vam-analysis-title",
        attr: {
          type: "text",
          "aria-label": t("ui.analysis_review_row_0", depth + 1),
          placeholder: t("ui.analysis_review_new_topic")
        }
      });
      input.value = node.title;
      input.dataset.draftId = node.draftId;
      input.disabled = locked;
      let remove: HTMLButtonElement | null = null;
      input.addEventListener("input", () => {
        this.edit(draft => editTitle(draft, node.draftId, input.value), { rows: false, typing: node.draftId });
        // The delete button names the topic as it is typed now.
        if (remove) {
          const label = t("ui.analysis_review_remove_0", input.value.trim() || t("ui.analysis_review_new_topic"));
          remove.setAttr("aria-label", label);
          remove.setAttr("title", label);
        }
      });
      input.addEventListener("keydown", event => this.onKey(event, node, index));
      if (node.parentDraftId !== null) {
        const name = node.title.trim() || t("ui.analysis_review_new_topic");
        const removeButton = row.createEl("button", {
          cls: "vam-analysis-remove",
          text: "×",
          attr: {
            type: "button",
            "aria-label": t("ui.analysis_review_remove_0", name),
            title: t("ui.analysis_review_remove_0", name)
          }
        });
        remove = removeButton;
        removeButton.disabled = locked;
        removeButton.addEventListener("click", () => this.remove(node, index));
      }
    });
  }

  private refresh(rows = true): void {
    if (rows) this.renderRows();
    const locked = this.readOnly;
    this.mapTitle.disabled = locked;
    if (this.mapTitle.value !== this.draft.proposedMapTitle) this.mapTitle.value = this.draft.proposedMapTitle;
    this.addButton.disabled = locked;

    this.issuesEl.empty();
    if (!this.validation.ok) {
      this.issuesEl.createDiv({ text: t("ui.analysis_review_issues"), cls: "vam-outline-label" });
      for (const issue of this.validation.issues)
        this.issuesEl.createDiv({ text: this.issueText(issue), cls: "vam-analysis-issue" });
    }
    for (const warning of this.validation.warnings)
      this.issuesEl.createDiv({ text: t(`ui.analysis_issue_${warning}` as TranslationKey), cls: "vam-analysis-note" });
    const unavailable = this.host.unavailable();
    if (unavailable && this.phase === "edit") this.banner.setText(unavailable);
    this.createButton.disabled = this.phase !== "edit" || !this.validation.ok || !!unavailable;
    this.createButton.hidden = this.phase === "partial" || this.phase === "openFailed" || this.phase === "stale";
    this.retryButton.hidden = this.phase !== "partial";
    this.rebuildButton.hidden = this.phase !== "stale" && this.phase !== "edit";
    this.openButton.hidden = this.phase !== "openFailed";
    this.createButton.setText(
      t(
        this.phase === "creating"
          ? "ui.analysis_review_creating"
          : this.singleConfirmed && this.validation.warnings.includes("root_has_no_children")
            ? "ui.analysis_review_create_single"
            : "ui.analysis_review_create"
      )
    );
  }

  private async create(): Promise<void> {
    if (this.phase !== "edit" || !this.validation.ok || this.host.unavailable()) return;
    const approved = approve(this.draft, this.draft.revision);
    if (!approved.ok) {
      this.banner.setText(
        approved.issues.map(issue => this.issueText(issue)).join(" ") || t("ui.analysis_review_issues")
      );
      return;
    }
    if (this.validation.warnings.includes("root_has_no_children") && !this.singleConfirmed) {
      this.singleConfirmed = true;
      this.banner.setText(t("ui.analysis_review_single_confirm"));
      this.refresh();
      return;
    }
    // One operation id per approved revision: a second click of the same revision is the same operation.
    if (!this.approval || !this.opId || !approvalCurrent(this.draft, this.approval)) {
      this.approval = approved.approval;
      this.opId = crypto.randomUUID();
    }
    await this.run();
  }

  private async run(): Promise<void> {
    if ((this.phase !== "edit" && this.phase !== "partial") || !this.approval || !this.opId) return;
    const request = { opId: this.opId, draft: this.draft, approval: this.approval, placement: this.hooks.placement() };
    this.phase = "creating";
    this.banner.setText("");
    this.hooks.hold(true);
    this.refresh();
    try {
      const result = await this.host.create(request, () => this.hooks.isClosed());
      if (this.hooks.isClosed()) {
        this.hooks.lateCreated?.();
        this.host.notify(
          t(
            request.placement === "here" ? "ui.analysis_review_late_here_0" : "ui.analysis_review_late_0",
            result.mapPath
          )
        );
        return;
      }
      this.createdPath = result.mapPath;
      this.createdFocus = result.focusNodeId;
      await this.finish();
    } catch (error) {
      if (this.hooks.isClosed()) return;
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    if (named(error, "CommitStaleError")) {
      this.phase = "stale";
      this.banner.setText(
        this.partialFolder ? t("ui.analysis_review_retry_blocked_0", this.partialFolder) : t("ui.analysis_review_stale")
      );
      this.hooks.hold(false);
    } else if (named(error, "CommitPartialError")) {
      const folder = (error as CommitPartialError).folder;
      this.phase = "partial";
      this.partialFolder = folder;
      this.banner.setText(t("ui.analysis_review_partial_0_1", folder, t("ui.analysis_review_partial_rule")));
    } else if (named(error, "CommitCancelledError")) {
      this.phase = "edit";
      this.banner.setText(t("ui.analysis_review_cancelled"));
      this.hooks.hold(false);
    } else {
      this.phase = "edit";
      if (named(error, "CommitRejectedError")) {
        const reason = (error as CommitRejectedError).reason;
        this.banner.setText(t(REJECTED_KEY[reason]));
        if (reason === "stale_approval" || reason === "op_mismatch") {
          this.approval = null;
          this.opId = null;
        }
      } else this.banner.setText(error instanceof Error ? error.message : String(error));
      this.hooks.hold(false);
    }
    this.refresh();
    (this.phase === "partial"
      ? this.retryButton
      : this.phase === "stale"
        ? this.rebuildButton
        : this.createButton
    ).focus();
  }

  /** Opens the created map; a failure keeps the window with a button to open the same map again (no second commit). */
  private async finish(): Promise<void> {
    if (!this.createdPath) return;
    try {
      await this.host.open(this.createdPath, this.createdFocus);
      if (!this.hooks.isClosed()) this.hooks.close();
    } catch {
      if (this.hooks.isClosed()) return;
      this.phase = "openFailed";
      this.banner.setText(t("ui.analysis_review_open_failed"));
      this.refresh();
      this.openButton.focus();
    }
  }
}
