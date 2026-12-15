import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { modalActions } from "../../ui/modals/action-bar";
import { renderProposalList, type ProposalItem } from "./modals";
import type { StructureSuggestion } from "../../core/steps/structure-review/step";
import { errorMessage } from "../../core/error-message";

/** What the review window needs from the open map. Nothing on the map changes until `apply` is called. */
export interface StructureReviewHost {
  /** The title suggestions to review. */
  suggestions: StructureSuggestion[];
  /** Drops the suggestion and keeps the title, as one undoable change. */
  keep: (suggestion: StructureSuggestion) => Promise<void>;
  /** The card's title on the map today. */
  titleOf: (id: string) => string;
  /** Why the suggestion can no longer be applied, or null when it still matches the map. */
  staleReason: (suggestion: StructureSuggestion) => string | null;
  /** Applies one suggestion as one undoable change. */
  apply: (suggestion: StructureSuggestion, title: string) => Promise<void>;
  /** Marks the suggested cards on the map; an empty list clears the marks. */
  highlight: (ids: string[]) => void;
}

/**
 * The title suggestions of researched cards. Each one is applied or dropped on its own, a stale one is refused with its
 * reason, and closing the window clears the card highlights.
 */
export class StructureReviewModal extends Modal {
  private closed = false;
  private entries: { suggestion: StructureSuggestion; applied: boolean; kept?: boolean }[] = [];

  constructor(
    app: App,
    private host: StructureReviewHost
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vam-structure-review-modal");
    this.titleEl.setText(t("ui.title_suggestions"));
    this.contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.title_suggestions_intro") });
    const result = this.contentEl.createDiv("vam-structure-review-result");
    const close = modalActions(this).createEl("button", { text: t("ui.close") });
    close.addEventListener("click", () => this.close());
    this.showSuggestions(result);
    (
      Array.from(result.querySelectorAll<HTMLButtonElement>(".vam-structure-apply")).find(button => !button.disabled) ??
      close
    ).focus();
  }

  onClose(): void {
    this.closed = true;
    this.host.highlight([]);
  }

  private targets(): string[] {
    return this.entries
      .filter(entry => !entry.applied && !entry.kept && !this.host.staleReason(entry.suggestion))
      .map(({ suggestion }) => suggestion.targetId);
  }

  private showSuggestions(parent: HTMLElement): void {
    parent.empty();
    const suggestions = this.host.suggestions;
    this.entries = suggestions.map(suggestion => ({ suggestion, applied: false }));
    const refreshers: (() => void)[] = [];
    const refreshAll = (): void => {
      for (const refresh of refreshers) refresh();
      this.host.highlight(this.targets());
    };
    const items: ProposalItem[] = suggestions.map(suggestion => ({
      kind: "rename",
      title: suggestion.title ?? "",
      task: "",
      contribution: "",
      reason: suggestion.reason,
      destination: this.host.titleOf(suggestion.targetId)
    }));
    let index = 0;
    renderProposalList(parent, items, () => {}, {
      compact: true,
      apply: (item, row) => {
        const entry = this.entries[index++];
        const button = row.head.createEl("button", {
          text: t("ui.structure_review_apply"),
          cls: "vam-structure-apply"
        });
        const keep = row.head.createEl("button", { text: t("ui.title_suggestion_keep"), cls: "vam-structure-keep" });
        const note = row.element.createEl("p", { cls: "vam-structure-note", attr: { "aria-live": "polite" } });
        let busy = false;
        let message = "";
        // Each row's button names its card (its current title, not the new text), so a screen reader can tell them apart.
        const label = (): void => {
          const card = this.host.titleOf(entry.suggestion.targetId) || item.destination || "";
          button.setAttr(
            "aria-label",
            entry.applied
              ? t("ui.structure_review_applied_named", row.title.value.trim() || item.title)
              : t("ui.title_suggestion_apply_named", card)
          );
          keep.setAttr("aria-label", t("ui.title_suggestion_keep_named", card));
        };
        row.title.addEventListener("input", label);
        const refresh = (): void => {
          const settled = entry.applied || !!entry.kept;
          const stale = settled ? null : this.host.staleReason(entry.suggestion);
          row.element.toggleClass("is-applied", settled);
          row.element.toggleClass("is-stale", !!stale);
          button.disabled = busy || settled || !!stale;
          keep.disabled = busy || settled || !!stale;
          button.setText(t(entry.applied ? "ui.structure_review_applied" : "ui.structure_review_apply"));
          label();
          row.title.readOnly = settled;
          note.setText(stale ?? message);
        };
        refreshers.push(refresh);
        refresh();
        button.addEventListener("click", () => {
          if (busy || entry.applied || entry.kept) return;
          const stale = this.host.staleReason(entry.suggestion);
          if (stale) {
            refreshAll();
            return;
          }
          const title = row.title.value.trim();
          if (!title) {
            message = t("ui.structure_review_title_required");
            refresh();
            return;
          }
          busy = true;
          refresh();
          void this.host
            .apply(entry.suggestion, title)
            .then(() => {
              entry.applied = true;
              message = t("ui.structure_review_applied_note");
            })
            .catch(error => {
              message = errorMessage(error);
            })
            .finally(() => {
              busy = false;
              if (!this.closed) refreshAll();
            });
        });
        keep.addEventListener("click", () => {
          if (busy || entry.applied || entry.kept) return;
          if (this.host.staleReason(entry.suggestion)) {
            refreshAll();
            return;
          }
          busy = true;
          refresh();
          void this.host
            .keep(entry.suggestion)
            .then(() => {
              entry.kept = true;
              message = t("ui.title_suggestion_kept_note");
            })
            .catch(error => {
              message = errorMessage(error);
            })
            .finally(() => {
              busy = false;
              if (!this.closed) refreshAll();
            });
        });
      }
    });
    refreshAll();
  }
}
