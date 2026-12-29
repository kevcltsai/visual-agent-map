import { Modal, type App } from "obsidian";
import { t } from "../../i18n";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { bookTokensAtLeastOne, bookTokensNumber } from "./book-tokens-text";
import type { CheckedCard } from "./note-check-run";

/**
 * What one card takes: 26k to 135k tokens and 15 to 36 seconds in the four cards of the trial (Sonnet, 2026-12-28; vam-ai-team
 * research/2026-12-28-check-on-its-own/trial/result.md), three cards at a time. Rounded. An estimate, and called one on the screen.
 */
export const CHECK_TOKENS = { low: 30_000, high: 140_000 } as const;
const minutes = (count: number): number => Math.max(1, Math.round(Math.ceil(count / 3) * 0.6));

/** Before several cards are checked: how many, what it takes, and which of them cannot be checked now and why. */
export class CheckManyModal extends Modal {
  constructor(
    app: App,
    private readonly cards: readonly { card: CheckedCard; off: string | null }[],
    private readonly start: (cards: CheckedCard[]) => void
  ) {
    super(app);
  }
  onOpen(): void {
    const ready = this.cards.filter(({ off }) => off === null).map(({ card }) => card);
    const count = ready.length;
    this.titleEl.setText(t("ui.note_check_many_title"));
    this.contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.note_check_many_intro") });
    const names = this.contentEl.createDiv("vam-integration-sources");
    for (const { card, off } of this.cards) {
      const row = names.createDiv({ cls: "vam-multi-research-topic", attr: { dir: "auto" } });
      row.createSpan({ text: card.title });
      if (off !== null) row.createDiv({ cls: "vam-check-why", text: t("ui.note_check_many_skipped_0", off) });
    }
    const actions = modalActions(this);
    if (count)
      actionStatus(actions).setText(
        `${t("ui.research_pick_tokens_0_1", bookTokensAtLeastOne(count * CHECK_TOKENS.low), bookTokensNumber(count * CHECK_TOKENS.high))} · ${t("ui.research_pick_minutes_0", minutes(count))}`
      );
    actions
      .createEl("button", { text: t("ui.cancel"), attr: { type: "button" } })
      .addEventListener("click", () => this.close());
    const go = actions.createEl("button", {
      cls: "mod-cta",
      text: t("ui.note_check_many_start_0", count),
      attr: { type: "button" }
    });
    go.disabled = !count;
    let pressed = false;
    go.addEventListener("click", () => {
      if (pressed) return;
      pressed = true;
      this.close();
      this.start(ready);
    });
    if (count) go.focus();
  }
  onClose(): void {
    this.contentEl.empty();
  }
}
