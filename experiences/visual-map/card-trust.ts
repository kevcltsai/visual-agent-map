import { Modal, setIcon, type App } from "obsidian";
import { t } from "../../i18n";
import { trustLevel, type TrustLevel } from "../../core/card-trust";
import type { Note } from "../../repository";

const LEVEL_TEXT = { 1: "ui.trust_level_1_text", 2: "ui.trust_level_2_text", 3: "ui.trust_level_3_text" } as const;

/**
 * 可信度: the card only carries its level as `data-trust`, for its frame to be styled by. Nothing is ever drawn on the card: a card
 * is for reading (Kevin, 2026-12-22, who turned down a digit in its corner). The level is the program's (core/card-trust.ts).
 */
export function paintCardTrust(card: HTMLElement, note: Note | undefined): TrustLevel | undefined {
  const level = trustLevel(note);
  if (level) card.setAttribute("data-trust", String(level));
  else card.removeAttribute("data-trust");
  return level;
}

/** The legend: the title says which way is up, then each level, then how to raise a card. */
export class TrustInfoModal extends Modal {
  constructor(app: App) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t("ui.trust_title"));
    this.modalEl.addClass("vam-trust-modal");
    contentEl.addClass("vam-trust-info");
    const list = contentEl.createEl("dl", { cls: "vam-trust-levels" });
    for (const level of [3, 2, 1] as const) {
      list.createEl("dt", { text: String(level) });
      list.createEl("dd", { text: t(LEVEL_TEXT[level]) });
    }
    contentEl.createEl("p", { cls: "vam-trust-raise", text: t("ui.trust_raise") });
    contentEl.createEl("p", { cls: "vam-trust-raise", text: t("ui.trust_unsourced") });
    contentEl.createEl("p", { cls: "vam-trust-raise", text: t("ui.trust_raise_edit") });
    contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.trust_note") });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/** The ⓘ beside the zoom controls: opens the legend. */
export function mountTrustInfo(zoom: HTMLElement, app: App): HTMLButtonElement {
  const button = zoom.createEl("button", { cls: "clickable-icon vam-icon-button vam-trust-info-button" });
  button.setAttr("aria-label", t("ui.trust_info_button"));
  button.setAttr("title", t("ui.trust_info_button"));
  setIcon(button, "info");
  button.addEventListener("click", event => {
    event.stopPropagation();
    new TrustInfoModal(app).open();
  });
  return button;
}
