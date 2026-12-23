import { Modal, setIcon, type App } from "obsidian";
import { t } from "../../i18n";
import { trustLevel, type TrustLevel } from "../../core/card-trust";
import type { Note } from "../../repository";

export const LEVEL_NAME = { 1: "ui.trust_low", 2: "ui.trust_mid", 3: "ui.trust_high" } as const;
const LEVEL_TEXT = { 1: "ui.trust_low_text", 2: "ui.trust_mid_text", 3: "ui.trust_high_text" } as const;

/**
 * 可信度: the card only carries its level as `data-trust`, which colours its frame (styles.css). Nothing is ever drawn on the card: a
 * card is for reading (Kevin, 2026-12-22, who turned down a digit in its corner). The level is the program's (core/card-trust.ts).
 */
export function paintCardTrust(card: HTMLElement, note: Note | undefined): TrustLevel | undefined {
  const level = trustLevel(note);
  if (level) card.dataset.trust = String(level);
  else delete card.dataset.trust;
  return level;
}

/** A small frame in the colour of a level, as on the cards. */
export function trustSample(parent: HTMLElement, level: TrustLevel): HTMLElement {
  const sample = parent.createSpan({ cls: "vam-trust-sample", attr: { "aria-hidden": "true" } });
  sample.dataset.trust = String(level);
  return sample;
}

/** What the ⓘ window can start: the choice of cards for 完整研究, and the cards the last one left below 高 (none: no button). */
export interface TrustActions {
  research(): void;
  leftBelow(): { count: number; open: () => void } | undefined;
}

/** ⓘ: what each level means, and what to do about it from here. */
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
      this.actions.research();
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

/** The legend at the map's bottom left: 可信度, the three frames with 低 中 高, and the ⓘ. Everything else is behind the ⓘ. */
export function mountTrustLegend(controls: HTMLElement, open: () => void): HTMLElement {
  const legend = controls.createDiv("vam-trust-legend");
  legend.createSpan({ cls: "vam-trust-name", text: t("ui.trust_title") });
  for (const level of [1, 2, 3] as const) {
    const item = legend.createSpan({ cls: "vam-trust-item" });
    trustSample(item, level);
    item.createSpan({ text: t(LEVEL_NAME[level]) });
  }
  const info = legend.createEl("button", { cls: "clickable-icon vam-icon-button vam-trust-info-button" });
  info.setAttr("aria-label", t("ui.trust_info_button"));
  info.setAttr("title", t("ui.trust_info_button"));
  setIcon(info, "info");
  info.addEventListener("click", event => {
    event.stopPropagation();
    open();
  });
  return legend;
}
