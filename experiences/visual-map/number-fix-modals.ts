import { Modal, type App } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import type { NumberRow } from "./number-changes";
import type { TreeProofResult } from "./tree-proof-run";

/** What a fix did. */
export interface NumberFixDone {
  changed: TreeProofResult["changed"];
  /** The cards that went back to what they were. */
  kept: string[];
  left: Array<{ id: string; why: TranslationKey; also?: TranslationKey[]; sentences?: string[] }>;
}
interface RowActions {
  titleOf: (id: string) => string;
  /** Goes to the card on the map. */
  show: (id: string) => void;
}
function cardButton(modal: Modal, parent: HTMLElement, id: string, actions: RowActions): void {
  parent
    .createEl("button", { cls: "vam-run-left-card", text: actions.titleOf(id), attr: { type: "button", dir: "auto" } })
    .addEventListener("click", () => {
      modal.close();
      actions.show(id);
    });
}

/** A sentence of a note as it reads there: a link is its name. */
const read = (text: string): string =>
  text.replace(/(?:(?<!\[\[)!|(?<![![]))\[\[(?:[^\]|\n]*\|)?([^\]|\n]+)\]\]/g, "$1");

type Edits = TreeProofResult["changed"][number]["edits"];
/** A sentence that was changed twice is told once: from what it was to what it is. */
const joined = (edits: Edits): Edits =>
  edits.reduce<Edits>((all, edit) => {
    const at = all.findIndex(item => item.after === edit.before);
    return at < 0 ? [...all, edit] : all.map((item, index) => (index === at ? { ...edit, before: item.before } : item));
  }, []);

/** What the user may have to do by hand. */
function leftRows(modal: Modal, list: HTMLElement, left: NumberFixDone["left"], actions: RowActions): void {
  for (const { id, why, also = [], sentences = [] } of left) {
    const el = list.createDiv("vam-trust-left-row");
    cardButton(modal, el, id, actions);
    for (const reason of [why, ...also]) el.createDiv({ text: t(reason) });
    // Listed for another reason too: then the sentences need their own.
    if (sentences.length && why !== "ui.number_fix_left_unsure") el.createDiv({ text: t("ui.number_fix_left_unsure") });
    for (const sentence of sentences) el.createDiv({ cls: "vam-number-now", text: read(sentence) });
  }
}

/** Each changed card with its numbers, old and new, and why; a tick takes the new ones. */
export class NumberRowsModal extends Modal {
  constructor(
    app: App,
    private readonly rows: readonly NumberRow[],
    private readonly actions: RowActions & { start(old: ReadonlySet<string>): void },
    /** Of a fix that was stopped: the cards it wrote that need a look. */
    private readonly left: NumberFixDone["left"] = []
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(t("ui.number_fix_title"));
    this.modalEl.addClass("vam-trust-modal");
    const { titleOf } = this.actions;
    const old = new Set<string>();
    const list = this.contentEl.createDiv("vam-trust-left vam-run-left vam-number-rows");
    const start = this.contentEl.createDiv("vam-trust-actions vam-run-left-foot").createEl("button", {
      cls: "mod-cta",
      attr: { type: "button" }
    });
    const name = (): void =>
      start.setText(
        t(
          !old.size ? "ui.number_fix_new" : old.size === this.rows.length ? "ui.number_fix_old" : "ui.number_fix_picked"
        )
      );
    for (const row of this.rows) {
      const el = list.createDiv("vam-trust-left-row vam-number-row");
      const head = el.createDiv("vam-number-row-head");
      const tick = head.createEl("input", { type: "checkbox", attr: { "aria-label": titleOf(row.id) } });
      tick.checked = true;
      tick.addEventListener("change", () => {
        if (tick.checked) old.delete(row.id);
        else old.add(row.id);
        // The number that goes is the one struck out; both stay readable, to compare and to change one's mind.
        el.toggleClass("is-old", !tick.checked);
        name();
      });
      cardButton(this, head, row.id, this.actions);
      for (const { was, now } of row.changes) {
        const line = el.createDiv("vam-number-change");
        line.createSpan({ cls: "vam-number-was", text: was });
        line.createSpan({ text: "→", attr: { "aria-hidden": "true" } });
        line.createSpan({ cls: now ? "vam-number-now" : "vam-number-gone", text: now ?? t("ui.number_fix_gone") });
      }
      el.createDiv({
        cls: "vam-number-why",
        text:
          row.why ??
          t(
            row.by === "user"
              ? "ui.number_fix_why_you"
              : row.by === "ai"
                ? "ui.number_fix_why_none"
                : "ui.number_fix_why_unknown"
          )
      });
      el.createDiv({
        cls: "vam-number-why",
        text: t("ui.number_fix_quoted_0", row.quotedIn.map(titleOf).join(t("ui.list_separator")))
      });
    }
    leftRows(this, list, this.left, this.actions);
    name();
    start.addEventListener("click", () => {
      this.close();
      this.actions.start(old);
    });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/** What a fix changed, card by card, and what it left. */
export class NumberDoneModal extends Modal {
  constructor(
    app: App,
    private readonly done: NumberFixDone,
    private readonly actions: RowActions
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(t("ui.number_fix_done_title"));
    this.modalEl.addClass("vam-trust-modal");
    const list = this.contentEl.createDiv("vam-trust-left vam-run-left vam-number-rows");
    const row = (id: string): HTMLElement => {
      const el = list.createDiv("vam-trust-left-row");
      cardButton(this, el, id, this.actions);
      return el;
    };
    leftRows(this, list, this.done.left, this.actions);
    for (const id of this.done.kept) row(id).createDiv({ text: t("ui.number_fix_kept") });
    const cards = new Map<string, Edits>();
    for (const { card, edits } of this.done.changed) {
      cards.set(card, joined([...(cards.get(card) ?? []), ...edits]));
    }
    for (const [card, edits] of cards) {
      const el = row(card);
      for (const { before, after, why } of edits) {
        const edit = el.createDiv("vam-number-edit");
        edit.createDiv({ cls: "vam-number-was", text: read(before) });
        edit.createDiv({ cls: "vam-number-now", text: read(after) });
        edit.createDiv({ cls: "vam-number-why", text: why === "chart" ? t("ui.number_fix_chart") : why });
      }
    }
  }
  onClose(): void {
    this.contentEl.empty();
  }
}
