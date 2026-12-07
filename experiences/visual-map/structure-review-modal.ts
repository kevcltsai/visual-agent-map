import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { renderProposalList, type ProposalItem, type ProposalKind } from "./modals";
import type {
  StructureReviewResult,
  StructureSuggestion,
  StructureSuggestionKind
} from "../../core/structure-review-service";

/** The message of any thrown value; errors may come from another realm, so no instanceof check. */
const messageOf = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
};

/** What the review window needs from the open map. Nothing on the map changes until `apply` is called. */
export interface StructureReviewHost {
  /** Whole map (root card) or one branch (a subtopic). */
  scope: "map" | "branch";
  /**
   * Runs the review (asking about AI usage first); rejects with a readable reason. The host calls `started` once AI
   * actually starts (usage confirmed): this window then closes itself and the host carries the run on in the
   * background, so the returned promise is no longer read.
   */
  review: (signal: AbortSignal, started: () => void) => Promise<StructureReviewResult>;
  /** A finished review reopened from the status bar or the Notice: shown straight away, with no Start. */
  initial?: StructureReviewResult;
  /** "rename": the window lists title suggestions of researched cards (its own heading and intro; each row can also keep the old title). */
  mode?: "rename";
  /** Rename rows: drops the suggestion and keeps the title, as one undoable change. */
  keep?: (suggestion: StructureSuggestion) => Promise<void>;
  /** Called when a reopened window closes, so the host drops the waiting result. */
  consumed?: () => void;
  /** The card's title on the map today. */
  titleOf: (id: string) => string;
  /** Why the suggestion can no longer be applied, or null when it still matches the map. */
  staleReason: (suggestion: StructureSuggestion) => string | null;
  /** Applies one suggestion as one undoable change; false when the user cancelled its confirmation. */
  apply: (suggestion: StructureSuggestion, title: string) => Promise<boolean>;
  /** Marks the suggested cards on the map; an empty list clears the marks. */
  highlight: (ids: string[]) => void;
}

const KIND: Record<StructureSuggestionKind, ProposalKind> = {
  strengthen: "add",
  reduce: "remove",
  move: "move",
  merge: "merge",
  rename: "rename"
};

/**
 * AI structure review of the map or a branch. The AI reads titles, summaries and status only; each suggestion is
 * applied on its own, a stale one is refused with its reason, and closing the window clears the card highlights.
 */
export class StructureReviewModal extends Modal {
  private controller?: AbortController;
  private closed = false;
  /** AI started and this window hid itself; closing no longer cancels the review. */
  private detached = false;

  constructor(
    app: App,
    private host: StructureReviewHost
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vam-structure-review-modal");
    const rename = this.host.mode === "rename";
    this.titleEl.setText(
      rename
        ? t("ui.title_suggestions")
        : t(this.host.scope === "map" ? "ui.structure_review_map" : "ui.structure_review_branch")
    );
    this.contentEl.createEl("p", {
      cls: "vam-modal-intro",
      text: t(rename ? "ui.title_suggestions_intro" : "ui.structure_review_intro")
    });
    const result = this.contentEl.createDiv("vam-structure-review-result");
    const footer = modalActions(this);
    const status = actionStatus(footer);
    const close = footer.createEl("button", { text: t("ui.close") });
    close.addEventListener("click", () => this.close());
    if (this.host.initial) {
      this.showSuggestions(result, this.host.initial);
      (
        Array.from(result.querySelectorAll<HTMLButtonElement>(".vam-structure-apply")).find(
          button => !button.disabled
        ) ?? close
      ).focus();
      return;
    }
    const start = footer.createEl("button", { text: t("ui.structure_review_start"), cls: "mod-cta" });
    start.addEventListener("click", () => {
      if (this.controller) {
        this.controller.abort();
        return;
      }
      const controller = new AbortController();
      this.controller = controller;
      start.setText(t("ui.cancel"));
      start.removeClass("mod-cta");
      status.setText(t("ui.structure_review_running"));
      const ready = (message: string): void => {
        status.setText(message);
        start.setText(t("ui.structure_review_start"));
        start.addClass("mod-cta");
      };
      void this.host
        .review(controller.signal, () => {
          // AI started: hide this window; the host owns the run from here (Stop is on its status bar).
          this.detached = true;
          this.close();
        })
        .then(review => {
          if (this.closed) return;
          // A review that still arrived after Cancel is dropped, and Start is offered again.
          if (controller.signal.aborted) {
            ready(t("ui.structure_review_cancelled"));
            return;
          }
          status.setText("");
          const hadFocus = start.ownerDocument?.activeElement === start;
          start.remove();
          this.showSuggestions(result, review);
          // Start is gone: keep the keyboard in this window, on the first suggestion or on Close.
          if (hadFocus)
            (
              Array.from(result.querySelectorAll<HTMLButtonElement>(".vam-structure-apply")).find(
                button => !button.disabled
              ) ?? close
            ).focus();
        })
        .catch(error => {
          if (this.closed) return;
          ready(controller.signal.aborted ? t("ui.structure_review_cancelled") : messageOf(error));
        })
        .finally(() => {
          if (this.controller === controller) this.controller = undefined;
        });
    });
    // Start on Close, so an Enter that opened the window cannot start a review.
    close.focus();
  }

  onClose(): void {
    this.closed = true;
    if (!this.detached) this.controller?.abort();
    this.controller = undefined;
    this.host.highlight([]);
    if (this.host.initial) this.host.consumed?.();
  }

  private showSuggestions(parent: HTMLElement, review: StructureReviewResult): void {
    renderStructureSuggestions(parent, review, this.host, () => this.closed);
  }
}

/** What the suggestion list needs from the host: the window and the post-research check both give it. */
export type StructureSuggestionsHost = Pick<
  StructureReviewHost,
  "mode" | "keep" | "titleOf" | "staleReason" | "apply" | "highlight"
>;

/**
 * The list of structure suggestions with one Apply (and, for titles, Keep) per row, shared by the review window and the
 * post-research check. `closed` tells a late answer that its window is gone. Returns how many suggestions are still open.
 */
export function renderStructureSuggestions(
  parent: HTMLElement,
  review: StructureReviewResult,
  host: StructureSuggestionsHost,
  closed: () => boolean
): { open: () => number } {
  const entries: { suggestion: StructureSuggestion; applied: boolean; kept?: boolean }[] = [];
  const targets = (): string[] =>
    entries
      .filter(entry => !entry.applied && !entry.kept && !host.staleReason(entry.suggestion))
      .flatMap(({ suggestion }) => [
        suggestion.targetId,
        ...(suggestion.newParentId ? [suggestion.newParentId] : []),
        ...(suggestion.mergeIntoId ? [suggestion.mergeIntoId] : [])
      ]);
  const open = (): number =>
    entries.filter(entry => !entry.applied && !entry.kept && !host.staleReason(entry.suggestion)).length;
  parent.empty();
  if (review.rejected.length)
    parent.createEl("p", { cls: "vam-hint", text: t("ui.structure_review_rejected_0", review.rejected.length) });
  if (!review.suggestions.length) {
    parent.createEl("p", { cls: "vam-hint", text: t("ui.structure_review_none") });
    return { open };
  }
  if (host.mode !== "rename") parent.createEl("p", { cls: "vam-hint", text: t("ui.structure_review_apply_hint") });
  entries.push(...review.suggestions.map(suggestion => ({ suggestion, applied: false })));
  const refreshers: (() => void)[] = [];
  const refreshAll = (): void => {
    for (const refresh of refreshers) refresh();
    host.highlight(targets());
  };
  const items: ProposalItem[] = review.suggestions.map(suggestion => {
    const destination =
      suggestion.kind === "strengthen" || suggestion.kind === "rename"
        ? suggestion.targetId
        : suggestion.kind === "move"
          ? suggestion.newParentId
          : suggestion.kind === "merge"
            ? suggestion.mergeIntoId
            : undefined;
    return {
      kind: KIND[suggestion.kind],
      title:
        suggestion.kind === "strengthen" || suggestion.kind === "rename"
          ? (suggestion.title ?? "")
          : host.titleOf(suggestion.targetId),
      task: "",
      contribution: "",
      reason: suggestion.reason,
      ...(destination ? { destination: host.titleOf(destination) } : {})
    };
  });
  let index = 0;
  renderProposalList(parent, items, () => {}, {
    compact: true,
    apply: (item, row) => {
      const entry = entries[index++];
      const rename = entry.suggestion.kind === "rename";
      const button = row.head.createEl("button", {
        text: t("ui.structure_review_apply"),
        cls: "vam-structure-apply"
      });
      const keep = rename
        ? row.head.createEl("button", { text: t("ui.title_suggestion_keep"), cls: "vam-structure-keep" })
        : null;
      const note = row.element.createEl("p", { cls: "vam-structure-note", attr: { "aria-live": "polite" } });
      let busy = false;
      let message = "";
      // Each row's button names its suggestion, so a screen reader can tell the Apply buttons apart.
      const label = (): void => {
        if (rename) {
          // A title suggestion names the card it is for (its current title), not the new text.
          const card = host.titleOf(entry.suggestion.targetId) || item.destination || "";
          button.setAttr(
            "aria-label",
            entry.applied
              ? t("ui.structure_review_applied_named", row.title.value.trim() || item.title)
              : t("ui.title_suggestion_apply_named", card)
          );
          keep?.setAttr("aria-label", t("ui.title_suggestion_keep_named", card));
          return;
        }
        button.setAttr(
          "aria-label",
          t(
            entry.applied ? "ui.structure_review_applied_named" : "ui.structure_review_apply_named",
            row.title.value.trim() || item.title
          )
        );
      };
      row.title.addEventListener("input", label);
      const refresh = (): void => {
        const settled = entry.applied || !!entry.kept;
        const stale = settled ? null : host.staleReason(entry.suggestion);
        row.element.toggleClass("is-applied", settled);
        row.element.toggleClass("is-stale", !!stale);
        button.disabled = busy || settled || !!stale;
        if (keep) keep.disabled = busy || settled || !!stale;
        button.setText(t(entry.applied ? "ui.structure_review_applied" : "ui.structure_review_apply"));
        label();
        row.title.readOnly = settled || (entry.suggestion.kind !== "strengthen" && !rename);
        note.setText(stale ?? message);
      };
      refreshers.push(refresh);
      refresh();
      button.addEventListener("click", () => {
        if (busy || entry.applied || entry.kept) return;
        const stale = host.staleReason(entry.suggestion);
        if (stale) {
          refreshAll();
          return;
        }
        const title = row.title.value.trim();
        if ((entry.suggestion.kind === "strengthen" || rename) && !title) {
          message = t("ui.structure_review_title_required");
          refresh();
          return;
        }
        busy = true;
        refresh();
        void host
          .apply(entry.suggestion, title)
          .then(applied => {
            entry.applied = applied;
            message = applied ? t("ui.structure_review_applied_note") : "";
          })
          .catch(error => {
            message = messageOf(error);
          })
          .finally(() => {
            busy = false;
            if (!closed()) refreshAll();
          });
      });
      keep?.addEventListener("click", () => {
        if (busy || entry.applied || entry.kept || !host.keep) return;
        if (host.staleReason(entry.suggestion)) {
          refreshAll();
          return;
        }
        busy = true;
        refresh();
        void host
          .keep(entry.suggestion)
          .then(() => {
            entry.kept = true;
            message = t("ui.title_suggestion_kept_note");
          })
          .catch(error => {
            message = messageOf(error);
          })
          .finally(() => {
            busy = false;
            if (!closed()) refreshAll();
          });
      });
    }
  });
  refreshAll();
  return { open };
}
