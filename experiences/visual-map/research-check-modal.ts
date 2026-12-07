import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import {
  applyIssue,
  openSuggestionCount,
  previewAll,
  visibleText,
  type AppliedCard,
  type ApplyOutcome,
  type ApplyPorts,
  type CheckReasonKey,
  type IssuePreview,
  type PreviewStates,
  type ResearchCheck
} from "../../core/research-check";
import { modalActions } from "../../ui/modals/action-bar";
import { renderStructureSuggestions, type StructureSuggestionsHost } from "./structure-review-modal";

/** What the window needs from the open map. Nothing is written except through `ports` on a press of Apply. */
export interface ResearchCheckHost {
  check: ResearchCheck;
  ports: ApplyPorts;
  /** The notes as they are now, for every card of the check (a deleted card is null). Reads only. */
  readStates: () => Promise<PreviewStates>;
  /** The card's title on the map today. */
  titleOf: (id: string) => string;
  /** Notes were written: the host records one undo step for them and redraws. */
  applied: (cards: AppliedCard[]) => void;
  /** Opens the card's note for the user; the window is already closed. */
  openNote: (id: string) => void;
  /** The structure suggestions of the check, applied through the same host as the structure review. */
  structure: StructureSuggestionsHost;
  /** The number of open suggestions may have changed (the status bar). */
  changed: () => void;
}

const REASON_TEXT: Record<CheckReasonKey, () => string> = {
  unsure: () => t("ui.research_check_reason_unsure"),
  changed: () => t("ui.research_check_reason_changed"),
  not_found: () => t("ui.research_check_reason_not_found"),
  protected: () => t("ui.research_check_reason_protected"),
  too_many: () => t("ui.research_check_reason_too_many")
};

interface Row {
  index: number;
  preview: IssuePreview;
  element: HTMLElement;
  message: string;
  /** Applied: it stays on screen as it was with its result. */
  settled: boolean;
}

/**
 * "Post-research check": the suggestions of one tree, one row each. Every text that came from a note or the model is put
 * in as plain text (never Markdown, never HTML), kept as written with its line breaks, and never cut: a long one scrolls.
 * Closing the window keeps the result in the check; a suggestion is gone only when it is applied.
 */
export class ResearchCheckModal extends Modal {
  private closed = false;
  private busy = false;
  private rows: Row[] = [];
  private list?: HTMLElement;
  private found?: HTMLElement;
  private closeButton?: HTMLButtonElement;

  constructor(
    app: App,
    private host: ResearchCheckHost
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vam-research-check-modal");
    this.titleEl.setText(t("ui.research_check_title"));
    this.contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.research_check_intro") });
    this.found = this.contentEl.createEl("p", { cls: "vam-hint", attr: { "aria-live": "polite" } });
    const check = this.host.check;
    const issues = check.reply?.issues ?? [];
    if (issues.length) {
      this.contentEl.createEl("h4", { text: t("ui.research_check_notes_heading") });
      this.list = this.contentEl.createDiv({ cls: "vam-check-list" });
    }
    const open = check.structure.filter((_, index) => !check.structureApplied.has(index));
    if (open.length) {
      this.contentEl.createEl("h4", { text: t("ui.research_check_structure_heading") });
      const box = this.contentEl.createDiv({ cls: "vam-check-structure" });
      const host = this.host.structure;
      renderStructureSuggestions(
        box,
        { suggestions: open, rejected: [] },
        {
          ...host,
          apply: async (suggestion, title) => {
            const done = await host.apply(suggestion, title);
            if (done) check.structureApplied.add(check.structure.indexOf(suggestion));
            this.updateFound();
            this.host.changed();
            return done;
          }
        },
        () => this.closed
      );
    }
    const footer = modalActions(this);
    this.closeButton = footer.createEl("button", { text: t("ui.close") });
    this.closeButton.addEventListener("click", () => this.close());
    this.updateFound();
    // An Enter that opened the window must not press Apply: the focus starts on Close, as in the structure review.
    this.closeButton.focus();
    if (this.list) void this.load();
  }

  onClose(): void {
    this.closed = true;
    this.host.structure.highlight([]);
  }

  private updateFound(): void {
    const count = openSuggestionCount(this.host.check, suggestion => !!this.host.structure.staleReason(suggestion));
    this.found?.setText(t("ui.research_check_found_0", count));
  }

  private async load(): Promise<void> {
    const states = await this.host.readStates();
    if (this.closed || !this.list) return;
    const previews = previewAll(this.host.check, states);
    for (const [index, preview] of previews) {
      const element = this.list.createDiv({ cls: "vam-check-row" });
      const row: Row = { index, preview, element, message: "", settled: false };
      this.rows.push(row);
      this.render(row);
    }
  }

  /** Recomputes every open suggestion against the notes as they are now (after an apply, or a change that refused one). */
  private async refreshAll(): Promise<void> {
    const states = await this.host.readStates();
    if (this.closed) return;
    const previews = previewAll(this.host.check, states);
    for (const row of this.rows) {
      const next = previews.get(row.index);
      if (row.settled || !next) continue;
      row.preview = next;
      this.render(row);
    }
  }

  private titleOf(preview: IssuePreview): string {
    const ids = preview.kind === "edit" ? [...new Set(preview.edits.map(edit => edit.card))] : preview.issue.cards;
    return visibleText(ids.map(id => this.host.titleOf(id) || id).join(", "));
  }

  private primaries(): HTMLButtonElement[] {
    return this.rows.flatMap(row => Array.from(row.element.querySelectorAll<HTMLButtonElement>(".vam-check-primary")));
  }

  /** After an apply the keyboard goes to the next Apply that can still be pressed, else the one before, else Close. */
  private focusAfter(row: Row): void {
    const applies = this.rows.map(item => ({
      item,
      button: item.element.querySelector<HTMLButtonElement>(".vam-check-apply")
    }));
    const at = this.rows.indexOf(row);
    const open = (entry: { button: HTMLButtonElement | null }): boolean => !!entry.button && !entry.button.disabled;
    const target = applies.slice(at + 1).find(open) ?? applies.slice(0, at).reverse().find(open);
    (target?.button ?? this.closeButton)?.focus();
  }

  private render(row: Row): void {
    const { preview } = row;
    const element = row.element;
    element.empty();
    element.toggleClass("is-applied", row.settled);
    const title = this.titleOf(preview);
    const head = element.createDiv({ cls: "vam-check-head" });
    head.createSpan({
      cls: "vam-check-kind",
      text: t(preview.kind === "edit" ? "ui.research_check_edit" : "ui.research_check_look")
    });
    head.createEl("b", { cls: "vam-check-title", text: title });
    let button: HTMLButtonElement | undefined;
    if (preview.kind === "edit") {
      button = head.createEl("button", {
        cls: "vam-check-primary vam-check-apply",
        text: t(row.settled ? "ui.structure_review_applied" : "ui.structure_review_apply")
      });
      button.setAttr(
        "aria-label",
        t(row.settled ? "ui.structure_review_applied_named" : "ui.structure_review_apply_named", title)
      );
      button.disabled = row.settled || this.busy;
      button.addEventListener("click", () => void this.press(row));
    } else {
      const card = preview.issue.cards[0];
      if (card) {
        button = head.createEl("button", { cls: "vam-check-primary", text: t("ui.research_check_open_note") });
        button.setAttr("aria-label", `${t("ui.research_check_open_note")}: ${title}`);
        button.disabled = this.busy;
        button.addEventListener("click", () => {
          if (this.busy) return;
          this.close();
          this.host.openNote(card);
        });
      }
    }
    if (preview.kind === "edit") {
      for (const edit of preview.shown) {
        const block = element.createDiv({ cls: "vam-check-edit" });
        const card = visibleText(this.host.titleOf(edit.card) || edit.card);
        block.createEl("div", {
          cls: "vam-check-meta",
          text: `${card} · ${t(edit.field === "summary" ? "ui.draft_summary" : "ui.zoom_tier_detail")}`
        });
        for (const side of ["before", "after"] as const) {
          const label = t(side === "before" ? "ui.research_check_before" : "ui.research_check_after");
          // A scrolling region is reachable by keyboard; the text is one text node, kept as written (pre-wrap), never cut.
          const text = block.createDiv({
            cls: `vam-check-text vam-check-${side}`,
            attr: { tabindex: "0", role: "group", "aria-label": `${label}: ${card}` }
          });
          text.createSpan({ cls: "vam-check-label", text: `${label}: ` });
          text.createSpan({ cls: "vam-check-body", text: edit[side] });
        }
      }
      if (preview.confirmSource)
        element.createEl("p", { cls: "vam-check-source", text: t("ui.research_check_footnote") });
    }
    // The model's one-line explanation: untrusted, shown as plain text.
    element.createEl("p", { cls: "vam-hint vam-check-message", text: visibleText(preview.issue.message) });
    const note = element.createEl("p", { cls: "vam-hint vam-check-note", attr: { "aria-live": "polite" } });
    note.setText(row.message || (preview.kind === "look" ? REASON_TEXT[preview.reason]() : ""));
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.list?.setAttr("aria-busy", String(busy));
    for (const button of this.primaries()) {
      const row = this.rows.find(item => item.element.contains(button));
      button.disabled = busy || !!row?.settled;
    }
  }

  private async press(row: Row): Promise<void> {
    if (this.busy || row.settled || row.preview.kind !== "edit") return;
    const shown = row.preview.edits;
    this.setBusy(true);
    const outcome = await applyIssue(this.host.ports, this.host.check, row.index, shown);
    if (this.closed) {
      // The window was closed meanwhile: the outcome still has to reach the host (the notes may have changed).
      if (outcome.status === "applied") this.host.applied(outcome.cards);
      this.host.changed();
      return;
    }
    row.message = this.messageOf(outcome);
    if (outcome.status === "applied") {
      row.settled = true;
      this.host.applied(outcome.cards);
    } else if (outcome.status === "preview-changed" || outcome.status === "not-applicable")
      row.preview = outcome.preview;
    this.render(row);
    await this.refreshAll();
    this.setBusy(false);
    this.updateFound();
    this.host.changed();
    // The pressed button is spent (and a refused one is gone): the keyboard goes on.
    this.focusAfter(row);
  }

  private messageOf(outcome: ApplyOutcome): string {
    switch (outcome.status) {
      case "applied":
        return t("ui.research_check_applied");
      case "busy":
        return t("ui.research_check_busy");
      case "backup-failed":
        return t("ui.research_check_backup_failed");
      case "preview-changed":
        return t("ui.research_check_changed");
      case "not-applicable":
        return outcome.preview.kind === "look" ? REASON_TEXT[outcome.preview.reason]() : "";
      case "write-failed":
        return outcome.restored
          ? t("ui.research_check_changed")
          : t(
              "ui.research_check_restore_incomplete_0_1",
              outcome.blocked.map(card => visibleText(card.title)).join(", "),
              outcome.blocked.map(card => card.backupPath).join(", ")
            );
      case "card-gone":
      case "not-available":
        return REASON_TEXT.changed();
    }
  }
}
