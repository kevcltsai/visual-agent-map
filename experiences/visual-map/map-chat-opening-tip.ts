import { t } from "../../i18n";
import type { MapChatHost } from "./map-chat-types";

export interface OpeningTipPanel {
  readonly isHero: boolean;
  readonly isComposing: boolean;
  readonly draft: string;
}

/**
 * What the opening screen does for someone who has no AI yet: the one line under the message field that opens the finished example,
 * and the question held back by a send, which goes back into an empty field. Nothing here sends.
 */
export class OpeningTip {
  private lineEl: HTMLElement | null = null;
  /** The text the line shows now; "" = hidden. */
  private shown = "";
  /** The first install's advice to keep VAM in a vault of its own; `advised` = it is on the page now. */
  private adviceEl: HTMLElement | null = null;
  private advised = false;
  /** The kept question as this pane last had it ("" = given up or too long to keep); null = this field never held a kept question. */
  private mine: string | null = null;
  /** The user emptied the field: nothing is put into it again. */
  private emptied = false;
  constructor(
    private readonly panel: OpeningTipPanel,
    private readonly host: Pick<MapChatHost, "separateVaultAdvice" | "exampleEntry" | "savedQuestion">,
    private readonly inputEl: () => HTMLTextAreaElement
  ) {}

  build(parent: HTMLElement): void {
    this.adviceEl = parent.createDiv({ cls: "vam-map-chat-vault-advice" });
    this.adviceEl.hidden = true;
    this.lineEl = parent.createDiv({ cls: "vam-map-chat-example-entry" });
    this.lineEl.hidden = true;
    this.render();
  }
  /** Rebuilt only when it shows, hides or changes language, so a redraw keeps the keyboard focus on it. */
  render(): void {
    this.renderAdvice();
    const entry = this.host.exampleEntry;
    const text = this.panel.isHero && entry?.visible() ? t("ui.guide_example_entry") : "";
    if (!this.lineEl || !entry || text === this.shown) return;
    this.shown = text;
    this.lineEl.empty();
    this.lineEl.hidden = !text;
    if (!text) return;
    const link = this.lineEl.createEl("button", { cls: "vam-map-chat-example-link", text, attr: { type: "button" } });
    link.addEventListener("click", () => entry.open());
    const close = this.lineEl.createEl("button", {
      cls: "vam-map-chat-example-dismiss",
      text: "✕",
      attr: { type: "button", "aria-label": t("ui.guide_example_dismiss") }
    });
    close.addEventListener("click", () => {
      entry.dismiss();
      this.render();
    });
  }
  /** Said once: it leaves with its button, with the first map or message, and with the view. */
  private renderAdvice(): void {
    const advice = this.host.separateVaultAdvice;
    if (!this.adviceEl || !advice) return;
    if (this.advised && !this.panel.isHero) advice.dismiss();
    const notes = this.panel.isHero ? advice.notes() : 0;
    if (this.advised === notes > 0) return;
    this.advised = notes > 0;
    this.adviceEl.empty();
    this.adviceEl.hidden = !notes;
    if (!notes) return;
    this.adviceEl.createSpan({ text: t("ui.first_install_other_vault_0", notes.toLocaleString("en-US")) });
    const done = this.adviceEl.createEl("button", {
      text: t("ui.first_install_other_vault_ok"),
      attr: { type: "button" }
    });
    done.addEventListener("click", () => {
      advice.dismiss();
      this.render();
    });
  }
  /** The user is back in this window, maybe from installing an AI tool: looked for once, and only while the line says there is none. */
  windowFocused(): void {
    if (this.shown) this.host.exampleEntry?.lookAgain();
  }
  /** The opening screen is put on the page: a kept question goes into the field when it is empty, never over typed words. */
  fill(): void {
    if (!this.panel.isHero || this.panel.isComposing || this.emptied || this.panel.draft.trim()) return;
    const text = this.host.savedQuestion?.text();
    if (!text) return;
    this.inputEl().value = text;
    this.mine = text;
  }
  /**
   * The field changed. Once a question was held back here (or came back here), what is kept is what the field says: a new question
   * replaces the old one, an emptied field gives it up. A draft that was never held back is not kept. With two panes open the last
   * change is the kept one, and emptying a pane that shows an older question leaves the newer one alone.
   */
  typed(): void {
    // Words typed beside a map are about that map: this field no longer holds the kept question.
    if (!this.panel.isHero) return void (this.mine = null);
    const kept = this.host.savedQuestion;
    const text = this.panel.draft.trim();
    if (text) {
      this.emptied = false;
      if (!kept || this.mine === null) return;
      kept.follow(text);
      this.mine = kept.text();
    } else if (!this.panel.isComposing) {
      // While an input method composes, the field can be empty for a moment (the whole text is being replaced).
      this.emptied = true;
      this.forget();
    }
  }
  private forget(): void {
    const kept = this.host.savedQuestion;
    if (!kept || this.mine === null || this.mine !== kept.text()) return;
    kept.drop();
    this.mine = "";
  }
  /** The view closes: a change not written yet is written now. */
  dispose(): void {
    if (this.advised) this.host.separateVaultAdvice?.dismiss();
    if (this.panel.isHero && this.panel.draft.trim()) this.typed();
    this.host.savedQuestion?.settle();
  }
  /**
   * A message was held back because no AI tool was found (its words are in the field again). Only the opening screen keeps it: in the
   * side window a message is about the map in front of it, and would come back on another map's opening screen.
   * Always true: the message is blocked either way.
   */
  blocked(text: string): true {
    const kept = this.host.savedQuestion;
    if (this.panel.isHero && kept) {
      kept.hold(text);
      this.mine = kept.text();
    }
    return true;
  }
  /** A message of the user's really went out to the AI. A newer question another pane kept meanwhile stays. */
  wentOut(): void {
    if (this.mine === null) this.host.savedQuestion?.drop();
    else this.forget();
    this.mine = null;
  }
}
