import { Modal, type App } from "obsidian";
import { t } from "../../../i18n";
import type { RefitChange } from "./refit-run";

export interface RefitChangedCard {
  id: string;
  title: string;
  edits: readonly RefitChange[];
}

/** What a refit changed, card by card. A tick stands for the new sentence; without it the card says the old one again. */
export class RefitChangesModal extends Modal {
  constructor(
    app: App,
    private readonly cards: readonly RefitChangedCard[],
    /** Puts the new (`on`) or the old sentence into the card; false when the card has been changed since. */
    private readonly set: (id: string, edit: RefitChange, on: boolean) => Promise<boolean>
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("vam-refit-modal");
    this.titleEl.setText(t("ui.refit_changes_title"));
    contentEl.createEl("p", { cls: "vam-refit-hint", text: t("ui.refit_changes_hint") });
    for (const card of this.cards) {
      const section = contentEl.createDiv("vam-refit-card");
      section.createEl("h3", { text: card.title });
      for (const edit of card.edits) this.row(section, card, edit);
    }
  }
  private row(section: HTMLElement, card: RefitChangedCard, edit: RefitChange): void {
    const row = section.createEl("label", { cls: "vam-refit-row" });
    const box = row.createEl("input", { type: "checkbox" });
    box.checked = true;
    const texts = row.createDiv("vam-refit-texts");
    texts.createDiv({ cls: "vam-refit-new", text: edit.new });
    texts.createDiv({ cls: "vam-refit-old", text: edit.old });
    if (edit.why) texts.createDiv({ cls: "vam-refit-why", text: edit.why });
    const said = texts.createDiv({ cls: "vam-refit-said", attr: { "aria-live": "polite" } });
    row.toggleClass("is-on", box.checked);
    box.addEventListener("change", () => {
      const on = box.checked;
      box.disabled = true;
      said.setText("");
      void this.set(card.id, edit, on)
        .catch(() => false)
        .then(done => {
          box.disabled = false;
          if (!done) {
            box.checked = !on;
            said.setText(t("ui.refit_change_not_set"));
          }
          row.toggleClass("is-on", box.checked);
        });
    });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}
