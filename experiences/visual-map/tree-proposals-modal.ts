import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import type { TreeProposal } from "../../core/steps/structure-review/tree-proposals";
import { errorMessage } from "../../core/error-message";

/** What the list window needs from the open map. Nothing on the map changes until `apply` is called. */
export interface TreeProposalsHost {
  /** The map's undecided proposals now (the plugin's store), so a second window or a late arrival shows up. */
  proposals: () => TreeProposal[];
  /** The row's one line and the reason, in plain words; AI text goes in as text. */
  describe: (proposal: TreeProposal) => { title: string; note: string };
  /** Why the proposal can no longer be applied, or null. */
  staleReason: (proposal: TreeProposal) => string | null;
  /** Applies it (locks and staleness checked again inside); false when the user cancelled its merge window; rejects with the reason. The row stays unless it resolves true. */
  apply: (proposal: TreeProposal) => Promise<boolean>;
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
    if (this.done || !this.result) return;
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
    if (!proposals.length) {
      this.result.createEl("p", { cls: "vam-hint", text: t("ui.tree_proposals_none") });
      return;
    }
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
        cls: "vam-structure-apply mod-cta",
        attr: { "aria-label": t("ui.tree_proposal_apply_named_0", title) }
      });
      apply.disabled = !!stale || this.busy.has(proposal);
      apply.addEventListener("click", () => void this.apply(proposal, title));
      if (!stale) {
        const dismiss = acts.createEl("button", {
          text: t("ui.tree_proposal_dismiss"),
          attr: { "aria-label": t("ui.tree_proposal_dismiss_named_0", title) }
        });
        dismiss.disabled = this.busy.has(proposal);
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

  private async apply(proposal: TreeProposal, title: string): Promise<void> {
    if (this.busy.has(proposal) || this.done) return;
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
