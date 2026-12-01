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
import type { CommitPartialError, CommitRejectedError, CommitResult } from "../../core/analysis-commit";
import { t, type TranslationKey } from "../../i18n";

/** What the open view gives the review step. The review owns no map, vault or AI access; the commit and the navigation are the host's. */
export interface AnalysisReviewHost {
  /** A plain reason creation is impossible right now (no operation record), else null. */
  unavailable(): string | null;
  /** Runs the commit of one approved revision. `isCancelled` turns true when the window closed (only checked before the first write). */
  create(
    request: { opId: string; draft: Draft; approval: DraftApproval },
    isCancelled: () => boolean
  ): Promise<CommitResult>;
  /** Opens the new map through Obsidian's own navigation. */
  open(mapPath: string): Promise<void>;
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
  private seq = 0;
  private root!: HTMLElement;
  private mapTitle!: HTMLInputElement;
  private outline!: HTMLElement;
  private addButton!: HTMLButtonElement;
  private issuesEl!: HTMLElement;
  private banner!: HTMLElement;
  private createButton!: HTMLButtonElement;
  private retryButton!: HTMLButtonElement;
  private rebuildButton!: HTMLButtonElement;
  private openButton!: HTMLButtonElement;

  constructor(
    private readonly host: AnalysisReviewHost,
    initial: { draft: Draft; validation: DraftValidation },
    private readonly hooks: ReviewHooks
  ) {
    this.draft = initial.draft;
    this.validation = initial.validation;
  }

  mount(parent: HTMLElement): void {
    this.root = parent.createDiv({ cls: "vam-analysis-review" });
    this.root.createEl("h3", { text: t("ui.analysis_review_heading") });
    this.root.createDiv({ cls: "vam-hint", text: t("ui.analysis_review_hint") });
    this.mapTitle = this.root.createEl("input", {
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
    const actions = this.root.createDiv({ cls: "vam-analysis-review-actions" });
    this.rebuildButton = actions.createEl("button", {
      text: t("ui.analysis_review_rebuild"),
      attr: { type: "button" }
    });
    this.createButton = actions.createEl("button", {
      text: t("ui.analysis_review_create"),
      cls: "mod-cta",
      attr: { type: "button" }
    });
    this.retryButton = actions.createEl("button", { text: t("ui.analysis_review_retry"), attr: { type: "button" } });
    this.openButton = actions.createEl("button", { text: t("ui.analysis_review_open"), attr: { type: "button" } });

    this.mapTitle.addEventListener("input", () =>
      this.edit(draft => editMapTitle(draft, this.mapTitle.value), { rows: false })
    );
    this.addButton.addEventListener("click", () => this.addTopic());
    this.createButton.addEventListener("click", () => void this.create());
    this.retryButton.addEventListener("click", () => void this.run());
    this.rebuildButton.addEventListener("click", () => this.hooks.rebuild());
    this.openButton.addEventListener("click", () => void this.finish());
    this.refresh();
  }

  dispose(): void {
    this.root?.remove();
  }

  /** True while a draft the user can still lose is on screen: not being committed and not created yet. */
  hasUnappliedDraft(): boolean {
    return this.phase !== "creating" && !this.createdPath;
  }

  /** The first title input (the root's), where the keyboard starts. */
  focusTree(): void {
    this.inputOf(this.ordered()[0]?.node.draftId ?? "")?.focus();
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
  private edit(change: (draft: Draft) => DraftEdit, options: { rows?: boolean; focusId?: string } = {}): void {
    if (this.readOnly) return;
    const next = change(this.draft);
    this.draft = next.draft;
    this.validation = next.validation;
    this.approval = null;
    this.opId = null;
    this.singleConfirmed = false;
    this.banner.setText("");
    this.refresh(options.rows !== false);
    if (options.focusId) this.inputOf(options.focusId)?.focus();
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
        this.edit(draft => editTitle(draft, node.draftId, input.value), { rows: false });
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
    const request = { opId: this.opId, draft: this.draft, approval: this.approval };
    this.phase = "creating";
    this.banner.setText("");
    this.hooks.hold(true);
    this.refresh();
    try {
      const result = await this.host.create(request, () => this.hooks.isClosed());
      if (this.hooks.isClosed()) {
        this.host.notify(t("ui.analysis_review_late_0", result.mapPath));
        return;
      }
      this.createdPath = result.mapPath;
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
      await this.host.open(this.createdPath);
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
