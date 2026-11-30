import {
  addChild,
  approvalCurrent,
  approve,
  deleteSubtree,
  draftPreorder,
  editMapTitle,
  editPrompt,
  editTitle,
  moveDown,
  moveUp,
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
 * Build Analysis Tree, step 2: review the draft, edit it, create it. Every edit makes a new revision (validator rerun, approval
 * dropped); Create approves exactly the current revision and generates one operation id for it, so a double click or a retry is
 * one map. Nothing is written before Create; a stale source or a partial write turns the draft read-only.
 */
export class AnalysisDraftReview {
  private draft: Draft;
  private validation: DraftValidation;
  private selected: string;
  private approval: DraftApproval | null = null;
  private opId: string | null = null;
  /** A root-only draft is a single evidence task: the first Create asks, the second (same revision) approves. */
  private singleConfirmed = false;
  private phase: Phase = "edit";
  private partialFolder: string | null = null;
  private createdPath: string | null = null;
  private seq = 0;
  private root!: HTMLElement;
  private mapTitle!: HTMLInputElement;
  private revisionLine!: HTMLElement;
  private tree!: HTMLElement;
  private nodeTitle!: HTMLInputElement;
  private nodePrompt!: HTMLTextAreaElement;
  private addButton!: HTMLButtonElement;
  private deleteButton!: HTMLButtonElement;
  private upButton!: HTMLButtonElement;
  private downButton!: HTMLButtonElement;
  private issuesEl!: HTMLElement;
  private notesEl!: HTMLElement;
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
    this.selected = (draftPreorder(initial.draft.nodes)[0] ?? initial.draft.nodes[0])?.draftId ?? "";
  }

  mount(parent: HTMLElement): void {
    this.root = parent.createDiv({ cls: "vam-analysis-review" });
    this.root.createEl("h3", { text: t("ui.analysis_review_heading") });
    this.mapTitle = this.root.createEl("input", {
      cls: "vam-analysis-review-map-title",
      attr: { type: "text", "aria-label": t("ui.analysis_review_map_title") }
    });
    this.mapTitle.value = this.draft.proposedMapTitle;
    this.revisionLine = this.root.createDiv({ cls: "vam-hint" });
    this.tree = this.root.createDiv({
      cls: "vam-analysis-tree",
      attr: { role: "tree", "aria-label": t("ui.analysis_review_tree") }
    });
    const editor = this.root.createDiv({ cls: "vam-analysis-editor" });
    this.nodeTitle = editor.createEl("input", {
      attr: { type: "text", "aria-label": t("ui.analysis_review_node_title") }
    });
    this.nodePrompt = editor.createEl("textarea", {
      cls: "vam-outline-text",
      attr: { "aria-label": t("ui.analysis_review_node_prompt") }
    });
    const tools = editor.createDiv({ cls: "vam-analysis-tools" });
    const tool = (key: TranslationKey): HTMLButtonElement =>
      tools.createEl("button", { text: t(key), attr: { type: "button" } });
    this.addButton = tool("ui.analysis_review_add_child");
    this.deleteButton = tool("ui.analysis_review_delete");
    this.upButton = tool("ui.analysis_review_move_up");
    this.downButton = tool("ui.analysis_review_move_down");
    this.issuesEl = this.root.createDiv({ cls: "vam-analysis-issues", attr: { role: "status" } });
    this.notesEl = this.root.createDiv({ cls: "vam-analysis-notes" });
    this.banner = this.root.createDiv({ cls: "vam-analysis-banner", attr: { role: "alert" } });
    const actions = this.root.createDiv({ cls: "vam-analysis-review-actions" });
    this.createButton = actions.createEl("button", {
      text: t("ui.analysis_review_create"),
      cls: "mod-cta",
      attr: { type: "button" }
    });
    this.retryButton = actions.createEl("button", { text: t("ui.analysis_review_retry"), attr: { type: "button" } });
    this.rebuildButton = actions.createEl("button", {
      text: t("ui.analysis_review_rebuild"),
      attr: { type: "button" }
    });
    this.openButton = actions.createEl("button", { text: t("ui.analysis_review_open"), attr: { type: "button" } });

    this.mapTitle.addEventListener("input", () => this.edit(draft => editMapTitle(draft, this.mapTitle.value)));
    this.nodeTitle.addEventListener("input", () =>
      this.edit(draft => editTitle(draft, this.selected, this.nodeTitle.value))
    );
    this.nodePrompt.addEventListener("input", () =>
      this.edit(draft => editPrompt(draft, this.selected, this.nodePrompt.value))
    );
    this.addButton.addEventListener("click", () => this.add());
    this.deleteButton.addEventListener("click", () => this.remove());
    this.upButton.addEventListener("click", () => this.move(moveUp, this.upButton));
    this.downButton.addEventListener("click", () => this.move(moveDown, this.downButton));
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

  focusTree(): void {
    this.rowOf(this.selected)?.focus();
  }

  private get readOnly(): boolean {
    return this.phase !== "edit";
  }

  private get nodes(): readonly DraftNode[] {
    return this.draft.nodes;
  }

  private current(): DraftNode | undefined {
    return this.nodes.find(node => node.draftId === this.selected);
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

  private rowOf(id: string): HTMLElement | null {
    return (
      Array.from(this.tree.querySelectorAll<HTMLElement>(".vam-analysis-row")).find(
        row => row.dataset.draftId === id
      ) ?? null
    );
  }

  /** Every edit is a new revision: validator rerun, approval and operation id dropped. */
  private edit(change: (draft: Draft) => DraftEdit): void {
    if (this.readOnly) return;
    const next = change(this.draft);
    this.draft = next.draft;
    this.validation = next.validation;
    this.approval = null;
    this.opId = null;
    this.singleConfirmed = false;
    this.banner.setText("");
    this.refresh();
  }

  private select(id: string, focus: boolean): void {
    this.selected = id;
    this.refresh();
    if (focus) this.focusTree();
  }

  private add(): void {
    const parent = this.current();
    if (!parent || this.readOnly) return;
    let draftId: string;
    do draftId = `new-${++this.seq}`;
    while (this.nodes.some(node => node.draftId === draftId));
    this.edit(draft =>
      addChild(draft, parent.draftId, { draftId, title: t("ui.analysis_review_new_topic"), savedPrompt: "" })
    );
    this.selected = draftId;
    this.refresh();
    this.nodeTitle.focus();
  }

  private remove(): void {
    const target = this.current();
    if (!target || target.parentDraftId === null || this.readOnly) return;
    const parent = target.parentDraftId;
    this.edit(draft => deleteSubtree(draft, target.draftId));
    this.selected = parent;
    this.refresh();
    this.focusTree();
  }

  private move(step: (draft: Draft, id: string) => DraftEdit, button: HTMLButtonElement): void {
    if (!this.current() || this.readOnly) return;
    this.edit(draft => step(draft, this.selected));
    if (!button.disabled) button.focus();
    else this.focusTree();
  }

  private onTreeKey(event: KeyboardEvent, index: number, list: { node: DraftNode }[]): void {
    const at =
      event.key === "ArrowDown"
        ? index + 1
        : event.key === "ArrowUp"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? list.length - 1
              : null;
    if (at === null) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.select(list[index].node.draftId, true);
      }
      return;
    }
    event.preventDefault();
    const target = list[Math.max(0, Math.min(list.length - 1, at))];
    if (target) this.select(target.node.draftId, true);
  }

  private issueText(issue: DraftIssue): string {
    const node = issue.draftId ? this.nodes.find(candidate => candidate.draftId === issue.draftId) : undefined;
    const subject = node ? node.title.trim() || t("ui.analysis_review_new_topic") : (issue.detail ?? "");
    return t(`ui.analysis_issue_${issue.code}` as TranslationKey, subject, issue.detail ?? "");
  }

  private refresh(): void {
    const list = this.ordered();
    if (!this.current()) this.selected = list[0]?.node.draftId ?? "";
    const locked = this.readOnly;
    this.tree.empty();
    list.forEach(({ node, depth }, index) => {
      const on = node.draftId === this.selected;
      const row = this.tree.createDiv({
        cls: `vam-analysis-row${on ? " is-selected" : ""}`,
        text: node.title.trim() || t("ui.analysis_review_new_topic"),
        attr: {
          role: "treeitem",
          "aria-level": String(depth + 1),
          "aria-selected": String(on),
          tabindex: on ? "0" : "-1"
        }
      });
      row.dataset.draftId = node.draftId;
      row.setCssProps({ "--vam-analysis-depth": String(depth) });
      row.addEventListener("click", () => this.select(node.draftId, true));
      row.addEventListener("keydown", event => this.onTreeKey(event, index, list));
    });
    const node = this.current();
    this.mapTitle.disabled = locked;
    if (this.mapTitle.value !== this.draft.proposedMapTitle) this.mapTitle.value = this.draft.proposedMapTitle;
    this.revisionLine.setText(t("ui.analysis_review_revision_0", this.draft.revision));
    if (node) {
      if (this.nodeTitle.dataset.draftId !== node.draftId || this.nodeTitle.value !== node.title)
        this.nodeTitle.value = node.title;
      if (this.nodeTitle.dataset.draftId !== node.draftId || this.nodePrompt.value !== node.savedPrompt)
        this.nodePrompt.value = node.savedPrompt;
      this.nodeTitle.dataset.draftId = node.draftId;
    }
    this.nodeTitle.disabled = locked || !node;
    this.nodePrompt.disabled = locked || !node;
    this.addButton.disabled = locked || !node;
    this.deleteButton.disabled = locked || !node || node.parentDraftId === null;
    const siblings = node ? this.nodes.filter(item => item.parentDraftId === node.parentDraftId) : [];
    const at = node ? siblings.findIndex(item => item.draftId === node.draftId) : -1;
    this.upButton.disabled = locked || at <= 0;
    this.downButton.disabled = locked || at < 0 || at >= siblings.length - 1;

    this.issuesEl.empty();
    if (!this.validation.ok) {
      this.issuesEl.createDiv({ text: t("ui.analysis_review_issues"), cls: "vam-outline-label" });
      for (const issue of this.validation.issues)
        this.issuesEl.createDiv({ text: this.issueText(issue), cls: "vam-analysis-issue" });
    }
    this.notesEl.empty();
    const notes: string[] = [...this.draft.warnings];
    for (const warning of this.validation.warnings) notes.push(t(`ui.analysis_issue_${warning}` as TranslationKey));
    for (const item of this.nodes) {
      const name = item.title.trim() || t("ui.analysis_review_new_topic");
      for (const warning of item.warnings ?? []) notes.push(t("ui.analysis_review_warning_0_1", name, warning));
      for (const need of item.evidenceNeeds ?? []) notes.push(t("ui.analysis_review_evidence_0_1", name, need));
    }
    if (notes.length) {
      this.notesEl.createDiv({ text: t("ui.analysis_review_notes"), cls: "vam-outline-label" });
      for (const note of notes) this.notesEl.createDiv({ text: note, cls: "vam-analysis-note" });
    }
    const unavailable = this.host.unavailable();
    if (unavailable && this.phase === "edit") this.banner.setText(unavailable);
    this.createButton.disabled = this.phase !== "edit" || !this.validation.ok || !!unavailable;
    this.createButton.hidden = this.phase === "partial" || this.phase === "openFailed" || this.phase === "stale";
    this.retryButton.hidden = this.phase !== "partial";
    this.rebuildButton.hidden = this.phase !== "stale";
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
