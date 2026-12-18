import { MarkdownRenderer, Modal, Setting, type App, type Component } from "obsidian";
import { t } from "../../i18n";
import { plainDetailHash, type PlainDetailStored } from "../../core/plain-language/note-store";

/** How a card's content of a tab stands: written for today's original, for an earlier one, the user's own, or not written. */
export type PlainDetailState = "none" | "fresh" | "older" | "edited";

export function plainDetailState(plain: PlainDetailStored | undefined, originalDetail: string): PlainDetailState {
  if (!plain) return "none";
  if (plain.hash && plain.hash !== plainDetailHash(plain.text)) return "edited";
  return plain.source && plain.source !== plainDetailHash(originalDetail) ? "older" : "fresh";
}

export interface PlainDetailView {
  state: PlainDetailState;
  /** The plain text, when there is one. */
  text: string;
}

/**
 * The enlarged view of one card's 白話 Detail in a tab: shows it, or offers to look up and write it (only for this card, after the use is
 * confirmed). The original Detail is not shown or changed here.
 */
export class PlainDetailReader extends Modal {
  constructor(
    app: App,
    private readonly owner: Component,
    private readonly title: string,
    private readonly tabName: string,
    private readonly path: string,
    private readonly read: () => Promise<PlainDetailView>,
    private readonly make: () => Promise<boolean>,
    private readonly edit: () => Promise<boolean>
  ) {
    super(app);
  }
  onOpen(): void {
    this.modalEl.addClass("vam-plain-detail-modal");
    void this.paint();
  }
  private async paint(): Promise<void> {
    const view = await this.read();
    this.titleEl.setText(`${this.title} · ${this.tabName}`);
    this.contentEl.empty();
    if (view.state === "edited")
      this.contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.plain_card_edited") });
    if (view.text) {
      const body = this.contentEl.createDiv({ cls: "vam-plain-detail-body markdown-rendered" });
      await MarkdownRenderer.render(this.app, view.text, body, this.path, this.owner);
    }
    const actions = new Setting(this.contentEl);
    actions.addButton(button => button.setButtonText(t("ui.close")).onClick(() => this.close()));
    if (view.state !== "none")
      actions.addButton(button =>
        button.setButtonText(t("ui.plain_edit_open")).onClick(async () => {
          if (await this.edit()) await this.paint();
        })
      );
    // The user's own text is never replaced from here.
    if (view.state !== "edited")
      actions.addButton(button =>
        button
          .setButtonText(t(view.state === "none" ? "ui.plain_detail_make" : "ui.plain_detail_redo"))
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            if (await this.make()) await this.paint();
            else button.setDisabled(false);
          })
      );
  }
  onClose(): void {
    this.contentEl.empty();
  }
}
