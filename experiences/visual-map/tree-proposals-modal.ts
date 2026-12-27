import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { TREE_PROPOSALS_PER_MAP, type TreeProposal } from "../../core/steps/structure-review/tree-proposals";
import { errorMessage } from "../../core/error-message";

/** What the list window needs from the open map. Nothing on the map changes until `apply` is called. */
export interface TreeProposalsHost {
  /** The map's undecided proposals now (the plugin's store), so a second window or a late arrival shows up. */
  proposals: () => TreeProposal[];
  /** How many older ones gave way to newer ones since the window was last closed. */
  pushedOut?: () => number;
  /** The row's one line and the reason, in plain words; AI text goes in as text. */
  describe: (proposal: TreeProposal) => { title: string; note: string };
  /** Why the proposal can no longer be applied, or null. */
  staleReason: (proposal: TreeProposal) => string | null;
  /** Applies it (locks and staleness checked again inside); false when the user cancelled its merge window; rejects with the reason. The row stays unless it resolves true. */
  apply: (proposal: TreeProposal) => Promise<boolean>;
  /** Applies every one that adds, splits or moves, in one undo step; the reasons of those that could not be. */
  applyAll: (shown: readonly TreeProposal[]) => Promise<{ applied: number; failed: Map<TreeProposal, string> }>;
  dismiss: (proposal: TreeProposal) => void;
  /** The window closed: the stale ones are removed, the rest stay. */
  closed: (stale: TreeProposal[]) => void;
}

/** The proposals of the tree (merge, split, move, add) with 採用 and 不採用 per row; closing keeps the undecided rows. */
export class TreeProposalsModal extends Modal {
  private readonly busy = new Set<TreeProposal>();
  private readonly messages = new Map<TreeProposal, string>();
  private result!: HTMLElement;
  private status!: HTMLElement;
  private close_!: HTMLButtonElement;
  private done = false;
  /** All of them are being applied: no other button answers until that is done. */
  private applyingAll = false;
  /** The proposals on the screen: Apply all takes these, not one that research put on the list since. */
  private shown: readonly TreeProposal[] = [];

  constructor(
    app: App,
    private host: TreeProposalsHost
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vam-structure-review-modal");
    this.titleEl.setText(t("ui.tree_proposals_title"));
    this.contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.tree_proposals_intro") });
    this.result = this.contentEl.createDiv("vam-structure-review-result");
    const footer = modalActions(this);
    this.status = actionStatus(footer);
    this.close_ = footer.createEl("button", { text: t("ui.close") });
    this.close_.addEventListener("click", () => this.close());
    this.renderRows();
    this.firstAction().focus();
  }

  onClose(): void {
    if (this.done) return;
    this.done = true;
    const stale = this.host.proposals().filter(proposal => this.host.staleReason(proposal));
    this.host.closed(stale);
  }

  private firstAction(): HTMLElement {
    return (
      Array.from(this.result.querySelectorAll<HTMLButtonElement>(".vam-structure-apply")).find(
        button => !button.disabled
      ) ?? this.close_
    );
  }

  /** The map changed while the list is open (a card back by undo, one merged away): draw the rows again if any reads differently. */
  refresh(): void {
    // While all are applied the map changes before the list does: half of the rows would read as out of date for a moment.
    if (this.done || !this.result || this.applyingAll) return;
    const shape = this.shape();
    if (shape === this.drawn) return;
    const active = this.contentEl.ownerDocument?.activeElement;
    const focused = !!active && this.result.contains(active);
    this.renderRows();
    if (focused) this.firstAction().focus();
  }

  private drawn = "";
  private shape(): string {
    return JSON.stringify(
      this.host.proposals().map(proposal => [this.host.describe(proposal), this.host.staleReason(proposal)])
    );
  }

  private renderRows(): void {
    this.drawn = this.shape();
    this.result.empty();
    const proposals = this.host.proposals();
    this.shown = [...proposals];
    if (!proposals.length) {
      this.result.createEl("p", { cls: "vam-hint", text: t("ui.tree_proposals_none") });
      return;
    }
    const over = this.host.pushedOut?.() ?? 0;
    if (over)
      this.result.createEl("p", {
        cls: "vam-hint",
        text: t("ui.tree_proposals_pushed_out_0_1", TREE_PROPOSALS_PER_MAP, over)
      });
    const many = this.renderAll(proposals);
    for (const proposal of proposals) {
      const { title, note } = this.host.describe(proposal);
      const stale = this.host.staleReason(proposal);
      const row = this.result.createDiv("vam-proposal");
      row.toggleClass("is-stale", !!stale);
      const head = row.createDiv("vam-proposal-head");
      head.createSpan({ cls: "vam-tree-proposal-title", text: title });
      const acts = head.createDiv("vam-tree-proposal-acts");
      const apply = acts.createEl("button", {
        text: t("ui.tree_proposal_apply"),
        cls: many ? "vam-structure-apply" : "vam-structure-apply mod-cta",
        attr: { "aria-label": t("ui.tree_proposal_apply_named_0", title) }
      });
      apply.disabled = !!stale || this.applyingAll || this.busy.has(proposal);
      apply.addEventListener("click", () => void this.apply(proposal, title));
      if (!stale) {
        const dismiss = acts.createEl("button", {
          text: t("ui.tree_proposal_dismiss"),
          attr: { "aria-label": t("ui.tree_proposal_dismiss_named_0", title) }
        });
        dismiss.disabled = this.applyingAll || this.busy.has(proposal);
        dismiss.addEventListener("click", () => {
          if (this.busy.has(proposal)) return;
          this.host.dismiss(proposal);
          this.afterChange(t("ui.tree_proposal_dismissed_0", title));
        });
      }
      const shown = stale ? t("ui.tree_proposal_stale_0", stale) : (this.messages.get(proposal) ?? note);
      row.createEl("p", { cls: "vam-structure-note", text: shown, attr: stale ? { "aria-live": "polite" } : {} });
    }
  }

  /** The row above the list that applies them all, saying first what that does. False with fewer than two to apply. */
  private renderAll(proposals: readonly TreeProposal[]): boolean {
    const open = proposals.filter(proposal => !this.host.staleReason(proposal));
    const moves = open.filter(proposal => proposal.kind === "move").length;
    const merges = open.filter(proposal => proposal.kind === "merge").length;
    if (open.length - merges < 2) return false;
    const adds = open.reduce(
      (sum, { kind, titles }) => sum + (kind === "split" ? (titles?.length ?? 0) : kind === "strengthen" ? 1 : 0),
      0
    );
    const what = [
      ...(adds ? [t("ui.tree_proposals_all_adds_0", adds)] : []),
      ...(moves ? [t("ui.tree_proposals_all_moves_0", moves)] : [])
    ].join(t("ui.list_separator"));
    const bar = this.result.createDiv("vam-tree-proposals-all");
    const button = bar.createEl("button", {
      cls: "mod-cta",
      text: t(this.applyingAll ? "ui.tree_proposals_applying_all" : "ui.tree_proposals_apply_all")
    });
    button.disabled = this.applyingAll || this.busy.size > 0;
    button.addEventListener("click", () => void this.applyAll());
    const note = [t("ui.tree_proposals_all_note_0", what)];
    if (merges) note.push(t("ui.tree_proposals_all_merges_0", merges));
    bar.createSpan({ text: note.join(" ") });
    return true;
  }

  private async applyAll(): Promise<void> {
    if (this.applyingAll || this.busy.size || this.done) return;
    this.applyingAll = true;
    const shown = this.shown;
    this.messages.clear();
    this.status.setText("");
    this.renderRows();
    let said: string;
    let broke = false;
    try {
      const { applied, failed } = await this.host.applyAll(shown);
      for (const [proposal, reason] of failed) this.messages.set(proposal, reason);
      said = failed.size
        ? t("ui.tree_proposals_all_partly_0_1", applied, failed.size)
        : t("ui.tree_proposals_all_done_0", applied);
    } catch (error) {
      broke = true;
      said = errorMessage(error);
    }
    this.applyingAll = false;
    if (this.done) return;
    // Nothing left to decide: the map with its new cards is what the user wants to see.
    if (!broke && !this.host.proposals().length) return this.close();
    this.afterChange(said);
  }

  private async apply(proposal: TreeProposal, title: string): Promise<void> {
    if (this.busy.has(proposal) || this.applyingAll || this.done) return;
    this.busy.add(proposal);
    this.messages.delete(proposal);
    this.renderRows();
    this.firstAction().focus();
    try {
      const applied = await this.host.apply(proposal);
      this.afterChange(applied ? t("ui.tree_proposal_applied_0", title) : "");
    } catch (error) {
      this.messages.set(proposal, errorMessage(error));
      if (!this.done) this.afterChange("");
    } finally {
      this.busy.delete(proposal);
      if (!this.done) this.renderRows();
    }
  }

  /** The list is drawn again from the store; the keyboard stays in the window. */
  private afterChange(announce: string): void {
    if (this.done) return;
    this.status.setText(announce);
    this.renderRows();
    this.firstAction().focus();
  }
}
