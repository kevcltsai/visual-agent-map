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
  constructor(
    private readonly panel: OpeningTipPanel,
    private readonly host: Pick<MapChatHost, "exampleEntry" | "savedQuestion">,
    private readonly inputEl: () => HTMLTextAreaElement
  ) {}

  build(parent: HTMLElement): void {
    this.lineEl = parent.createDiv({ cls: "vam-map-chat-example-entry" });
    this.lineEl.hidden = true;
    this.render();
  }
  /** Rebuilt only when it shows, hides or changes language, so a redraw keeps the keyboard focus on it. */
  render(): void {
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
  /** The user is back in this window, maybe from installing an AI tool: looked for once, and only while the line says there is none. */
  windowFocused(): void {
    if (this.shown) this.host.exampleEntry?.lookAgain();
  }
  /** The opening screen is put on the page: a kept question goes into the field when it is empty, never over typed words. */
  fill(): void {
    if (!this.panel.isHero || this.panel.isComposing || this.panel.draft.trim()) return;
    const text = this.host.savedQuestion?.text();
    if (text) this.inputEl().value = text;
  }
  /** The user changed the field: emptying it gives the kept question up. */
  typed(): void {
    if (this.panel.isHero && !this.panel.isComposing && !this.panel.draft.trim()) this.host.savedQuestion?.drop();
  }
  /**
   * A message was held back because no AI tool was found (its words are in the field again). Only the opening screen keeps it: in the
   * side window a message is about the map in front of it, and would come back on another map's opening screen.
   * Always true: the message is blocked either way.
   */
  blocked(text: string): true {
    if (this.panel.isHero) this.host.savedQuestion?.hold(text);
    return true;
  }
  /** A message of the user's really went out to the AI. */
  wentOut(): void {
    this.host.savedQuestion?.drop();
  }
}
