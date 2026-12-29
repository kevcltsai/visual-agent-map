import { Modal, type App } from "obsidian";
import { t } from "../../i18n";
import { trustLevel, type TrustLevel } from "../../core/card-trust";
import type { Note } from "../../repository";
import { showTrust } from "./trust-frame";

export const LEVEL_NAME = { 1: "ui.trust_low", 2: "ui.trust_mid", 3: "ui.trust_high" } as const;
const LEVEL_TEXT = { 1: "ui.trust_low_text", 2: "ui.trust_mid_text", 3: "ui.trust_high_text" } as const;

/** The frame of a card, by the level the program worked out (core/card-trust.ts). */
export function paintCardTrust(card: HTMLElement, note: Note | undefined): TrustLevel | undefined {
  const level = trustLevel(note);
  showTrust(card, level);
  return level;
}

/** A small frame in the colour of a level, as on the cards. */
export function trustSample(parent: HTMLElement, level: TrustLevel): HTMLElement {
  const sample = parent.createSpan({ cls: "vam-trust-sample", attr: { "aria-hidden": "true" } });
  sample.dataset.trust = String(level);
  return sample;
}

/** What that window can start: the choice of cards for 核對, and the cards the last research that compared them left below 高 (none: no button). */
export interface TrustActions {
  check(): void;
  leftBelow(): { count: number; open: () => void } | undefined;
}

/** 「怎麼提高可信度」: what each level means, and what to do about it from here. */
export class TrustInfoModal extends Modal {
  constructor(
    app: App,
    private readonly actions: TrustActions
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t("ui.trust_title"));
    this.modalEl.addClass("vam-trust-modal");
    contentEl.addClass("vam-trust-info");
    const list = contentEl.createEl("dl", { cls: "vam-trust-levels" });
    for (const level of [1, 2, 3] as const) {
      const name = list.createEl("dt");
      trustSample(name, level);
      name.createSpan({ text: t(LEVEL_NAME[level]) });
      list.createEl("dd", { text: t(LEVEL_TEXT[level]) });
    }
    contentEl.createEl("h3", { cls: "vam-trust-raise-title", text: t("ui.trust_raise_title") });
    contentEl.createEl("p", { text: t("ui.trust_raise") });
    const buttons = contentEl.createDiv("vam-trust-actions");
    const start = buttons.createEl("button", { cls: "mod-cta", text: t("ui.trust_raise_button") });
    start.addEventListener("click", () => {
      this.close();
      this.actions.check();
    });
    const left = this.actions.leftBelow();
    if (left) {
      const why = buttons.createEl("button", { text: t("ui.trust_left_button_0", left.count) });
      why.addEventListener("click", () => {
        this.close();
        left.open();
      });
    }
    contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.trust_sheets") });
    contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.trust_note") });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}
