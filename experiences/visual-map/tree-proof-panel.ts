import { t } from "../../i18n";
import type { NotChangedReason, NotProofreadReason, TreeProofResult } from "./tree-proof-run";

export interface TreeProofPanelOptions {
  result: TreeProofResult;
  /** The title of a card (a card that is gone may answer with a placeholder). */
  titleOf(id: string): string;
  /** 全部復原: undoes the run's changes and gives the titles of the cards it left alone because they changed since. */
  onUndo(): Promise<string[]>;
  /** A card's title was pressed: the view focuses that card. */
  onFocusCard(id: string): void;
  /** Closed (the button or Esc), after the panel was removed. */
  onClose(): void;
}

export interface TreeProofPanel {
  el: HTMLElement;
  /** Removes the panel; later calls do nothing. */
  close(): void;
}

const NOT_CHANGED = {
  readonly: "ui.tree_proof_not_changed_readonly",
  locked: "ui.tree_proof_not_changed_locked",
  calc: "ui.tree_proof_not_changed_calc",
  source: "ui.tree_proof_not_changed_source",
  refused: "ui.tree_proof_not_changed_refused",
  edited: "ui.tree_proof_not_changed_edited",
  backup: "ui.tree_proof_not_changed_backup",
  failed: "ui.tree_proof_not_changed_failed",
  chart: "ui.tree_proof_not_changed_chart",
  preview: "ui.tree_proof_not_changed_preview",
  own: "ui.tree_proof_not_changed_own",
  cited: "ui.tree_proof_not_changed_cited"
} as const satisfies Record<NotChangedReason, string>;

const NOT_PROOFREAD = {
  busy: "ui.tree_proof_skipped_busy",
  "not researched": "ui.tree_proof_skipped_not_researched",
  gone: "ui.tree_proof_skipped_gone",
  "too long": "ui.tree_proof_skipped_too_long",
  failed: "ui.tree_proof_skipped_failed"
} as const satisfies Record<NotProofreadReason, string>;

/** A sentence of a note as it reads: no list or emphasis signs, link addresses or footnote marks. */
const asRead = (text: string): string =>
  text
    .replace(/\[\^[^\]\n]+\]/g, "")
    .replace(/(?<!!)\[([^\]\n]*)\]\([^()\n]*\)/g, "$1")
    .replace(/^\s*(?:[-*+]|#{1,6})\s+/gm, "")
    .replace(/\*\*/g, "")
    .trim();

/** What the "after" line shows: a sentence that was only added shows just the added words (and its reason stands for "before"). */
function shown(edit: { before: string; after: string; why: string }): { before: string; after: string } {
  // A chart line is shown as it was and as it is.
  const added = edit.why !== "chart" && edit.after.startsWith(edit.before) && edit.after.length > edit.before.length;
  return added
    ? { before: edit.why, after: edit.after.slice(edit.before.length).trim() }
    : { before: edit.before, after: edit.after };
}

/**
 * The result list of 全部校對: what changed (before and after, per card), what was not changed or not proofread and why,
 * the topics no card covers, and the buttons 全部復原 and 關閉. Every word from the model goes in as text, never as HTML.
 */
export function openTreeProofPanel(host: HTMLElement, options: TreeProofPanelOptions): TreeProofPanel {
  const { result } = options;
  let closed = false;
  // A card written by two families is one block.
  const cards = new Map<string, TreeProofResult["changed"][number]["edits"]>();
  for (const item of result.changed) cards.set(item.card, [...(cards.get(item.card) ?? []), ...item.edits]);
  const count = cards.size;
  // 0 changed cards is "nothing to change" only when nothing was held back or left unchecked either.
  const lookAt = result.notChanged.length + result.notProofread.length + result.outdated.length > 0;
  const title = result.stopped
    ? count
      ? t("ui.tree_proof_title_stopped_0", count)
      : t("ui.tree_proof_title_stopped_none")
    : count
      ? t("ui.tree_proof_title_0", count)
      : lookAt
        ? t("ui.tree_proof_title_none_look")
        : t("ui.tree_proof_title_none");

  const el = host.createDiv("vam-tree-proof");
  el.setAttr("role", "region");
  el.setAttr("aria-label", title);
  el.setAttr("tabindex", "-1");
  el.createEl("h3", { text: title, cls: "vam-tree-proof-title" });

  for (const [id, edits] of cards) {
    const item = el.createDiv("vam-tree-proof-item");
    const name = item.createEl("button", {
      text: options.titleOf(id),
      cls: "vam-tree-proof-card",
      attr: { type: "button", "aria-label": t("ui.tree_proof_open_card_0", options.titleOf(id)) }
    });
    name.addEventListener("click", () => options.onFocusCard(id));
    if (result.answerChanged.includes(id))
      item.createSpan({ text: t("ui.tree_proof_answer_changed"), cls: "vam-tree-proof-flag" });
    for (const edit of edits) {
      const { before, after } = shown(edit);
      const old = item.createDiv("vam-tree-proof-line is-before");
      old.createSpan({ text: t("ui.map_chat_diff_before"), cls: "vam-tree-proof-label" });
      old.createSpan({ text: asRead(before), cls: "vam-tree-proof-text" });
      const next = item.createDiv("vam-tree-proof-line is-after");
      next.createSpan({ text: t("ui.map_chat_diff_after"), cls: "vam-tree-proof-label" });
      next.createSpan({ text: asRead(after), cls: "vam-tree-proof-text" });
    }
  }

  const note = (text: string, cls: string): void => void el.createEl("p", { text, cls: `vam-tree-proof-note ${cls}` });
  for (const id of result.outdated) note(t("ui.tree_proof_outdated_0", options.titleOf(id)), "is-warn");
  // A card is listed once per reason; a locked card is already named as possibly out of date.
  const seen = new Set<string>();
  for (const { card, reason } of result.notChanged) {
    const key = `${card}\n${reason}`;
    if (seen.has(key) || (reason === "locked" && result.outdated.includes(card))) continue;
    seen.add(key);
    note(t("ui.tree_proof_not_changed_0_1", options.titleOf(card), t(NOT_CHANGED[reason])), "is-not-changed");
  }
  for (const { card, reason } of result.notProofread)
    note(t("ui.tree_proof_skipped_0_1", options.titleOf(card), t(NOT_PROOFREAD[reason])), "is-skipped");
  for (const item of result.missing)
    note(t("ui.tree_proof_missing_0_1", options.titleOf(item.card), item.topic), "is-missing");

  const status = el.createEl("p", { cls: "vam-tree-proof-note is-status" });
  status.setAttr("role", "status");
  const row = el.createDiv("vam-tree-proof-row");
  const undo = count
    ? row.createEl("button", { text: t("ui.undo_all"), cls: "vam-tree-proof-undo", attr: { type: "button" } })
    : null;
  const closeButton = row.createEl("button", {
    text: t("ui.close"),
    cls: "vam-tree-proof-close",
    attr: { type: "button" }
  });

  const close = (): void => {
    if (closed) return;
    closed = true;
    el.remove();
    options.onClose();
  };
  undo?.addEventListener("click", () => {
    undo.disabled = true;
    options
      .onUndo()
      .then(kept =>
        status.setText(
          kept.length ? t("ui.tree_proof_undone_kept_0", kept.join(t("ui.proof_join"))) : t("ui.tree_proof_undone")
        )
      )
      .catch(() => {
        undo.disabled = false;
        status.setText(t("ui.tree_proof_undo_failed"));
      });
  });
  closeButton.addEventListener("click", close);
  el.addEventListener("keydown", event => {
    if (closed || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  return { el, close };
}
