import { renderExampleEntryLine, renderSavedQuestionLine } from "./map-chat-example-entry";
import type { MapChatHost } from "./map-chat-types";

export interface OpeningTipPanel {
  readonly isHero: boolean;
  readonly isComposing: boolean;
  readonly draft: string;
}

/**
 * The one line under the opening screen's message field. A question kept for later (step 2) comes before the example entry (step 1b),
 * and both use the same element, so there is never a second line. Nothing here sends: the question only goes back into an empty field.
 */
export class OpeningTip {
  private lineEl: HTMLElement | null = null;
  constructor(
    private readonly panel: OpeningTipPanel,
    private readonly host: Pick<MapChatHost, "exampleEntry" | "savedQuestion">,
    private readonly inputEl: () => HTMLTextAreaElement
  ) {}

  build(parent: HTMLElement): void {
    this.lineEl = parent.createDiv({ cls: "vam-map-chat-example-entry" });
    this.render();
  }
  render(): void {
    if (!this.lineEl) return;
    const { savedQuestion, exampleEntry } = this.panel.isHero ? this.host : {};
    if (savedQuestion?.text()) renderSavedQuestionLine(this.lineEl, savedQuestion);
    else renderExampleEntryLine(this.lineEl, exampleEntry);
  }
  /** The AI tools or the model changed: only a kept question's line says something about them (the example's link keeps its focus). */
  aiChanged(): void {
    if (this.panel.isHero && this.host.savedQuestion?.text()) this.render();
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
    if (this.panel.isHero) {
      this.host.savedQuestion?.hold(text);
      this.render();
    }
    return true;
  }
  /** A message of the user's really went out to the AI. */
  wentOut(): void {
    this.host.savedQuestion?.wentOut();
  }
}
