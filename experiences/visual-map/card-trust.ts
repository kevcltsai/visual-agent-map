import { Modal, setIcon, type App } from "obsidian";
import { t } from "../../i18n";
import { trustLevel, type TrustLevel } from "../../core/card-trust";
import type { Note } from "../../repository";

/** The class of the small pale number every card carries in its bottom right corner (styles.css, `.vam-trust`). */
const TRUST_CLASS = "vam-trust";
/** The words the number adds to a card's hover and accessible name. */
const LEVEL_KEY = { 1: "ui.trust_level_1_short", 2: "ui.trust_level_2_short", 3: "ui.trust_level_3_short" } as const;
const LEVEL_TEXT = { 1: "ui.trust_level_1_text", 2: "ui.trust_level_2_text", 3: "ui.trust_level_3_text" } as const;

/**
 * 可信度: one pale digit (1, 2 or 3) at the same place and size on every card, read only. The level is the program's
 * (core/card-trust.ts), the card colour stays the user's own. A card with no level (one the user wrote) shows nothing.
 * Replaces its own digit on every paint, so a redraw never leaves two.
 */
export function paintCardTrust(card: HTMLElement, note: Note | undefined): TrustLevel | undefined {
  card.querySelector(`:scope > .${TRUST_CLASS}`)?.remove();
  const level = trustLevel(note);
  if (!level) return undefined;
  card.createSpan({
    cls: TRUST_CLASS,
    text: String(level),
    attr: {
      "data-trust": String(level),
      title: t("ui.trust_hover_0_1", level, t(LEVEL_KEY[level])),
      "aria-hidden": "true"
    }
  });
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
