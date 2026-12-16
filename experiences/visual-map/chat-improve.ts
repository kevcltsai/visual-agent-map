import { t } from "../../i18n";
import { errorMessage } from "../../core/error-message";
import { type MapChatHost } from "./map-chat-types";

/** What the "improve my words" key needs from the panel. */
export interface ChatImproveHost {
  built(): boolean;
  working(): boolean;
  el(): HTMLElement;
  inputEl(): HTMLTextAreaElement;
  /** The host's improver, or undefined when this host has none. */
  improver(): MapChatHost["improvePrompt"];
  renderSteerHint(): void;
}

/** The key that rewrites the draft into a clearer instruction, and the box with its result. */
export class ChatImprove {
  constructor(private readonly host: ChatImproveHost) {}
  // ---- "Complete my prompt" -------------------------------------------------------------------------------------------

  /** The key beside Send: only with text in the field and no turn running (the research tab takes a claim, not a prompt). */
  renderImprove(): void {
    // The field's hint is painted while the window is still being built, before this key exists.
    if (!this.host.built() || !this.improveEl) return;
    const busy = !!this.improveRun;
    const show =
      !!this.host.improver() && !this.host.working() && (busy || this.host.inputEl().value.trim().length > 0);
    this.improveEl.hidden = !show;
    this.improveEl.toggleClass("is-hidden", !show);
    // The foot (+, model, ⚙) leaves room for the key.
    this.host.el().toggleClass("has-improve", show);
    this.improveEl.toggleClass("is-busy", busy);
    this.improveEl.setText(t(busy ? "ui.map_chat_improve_busy" : "ui.map_chat_improve"));
    this.improveEl.setAttr("aria-busy", String(busy));
    if (busy) this.improveEl.setAttr("title", t("ui.map_chat_improve_cancel"));
    else this.improveEl.removeAttribute?.("title");
    this.renderImproveBox();
  }
  /** The suggestion above the composer: the fuller text, what it added, "Use this" and "Keep mine"; or the short error line. */
  private renderImproveBox(): void {
    const box = this.improveBoxEl;
    const result = this.improveResult;
    const shown = !!result;
    box.hidden = !shown;
    box.toggleClass("is-hidden", !shown);
    if (this.improveBoxFor === result) return;
    this.improveBoxFor = result;
    box.empty();
    if (!result) return;
    box.setAttr("aria-label", t("ui.map_chat_improve_head"));
    box.createDiv({ cls: "vam-map-chat-improve-head", text: t("ui.map_chat_improve_head") });
    if ("error" in result) {
      box.createDiv({ cls: "vam-map-chat-improve-error", text: t("ui.map_chat_improve_failed_0", result.error) });
    } else {
      box.createDiv({ cls: "vam-map-chat-improve-text", text: result.prompt });
      if (result.added)
        box.createDiv({ cls: "vam-map-chat-improve-added", text: t("ui.map_chat_improve_added_0", result.added) });
    }
    const keys = box.createDiv({ cls: "vam-map-chat-improve-keys" });
    if (!("error" in result)) {
      const use = keys.createEl("button", {
        cls: "mod-cta",
        text: t("ui.map_chat_improve_use"),
        attr: { type: "button" }
      });
      use.addEventListener("click", () => this.useImprove(result.prompt));
    }
    const keep = keys.createEl("button", { text: t("ui.map_chat_improve_keep"), attr: { type: "button" } });
    keep.addEventListener("click", () => {
      this.dismissImprove();
      this.host.inputEl().focus();
    });
  }
  /** A press of the key: asks for a suggestion, or (while one is on its way) cancels it. */
  improvePressed(): void {
    if (this.improveRun) {
      this.dismissImprove();
      return;
    }
    const draft = this.host.inputEl().value.trim();
    const improve = this.host.improver();
    if (!draft || !improve || this.host.working()) return;
    const run = new AbortController();
    this.improveRun = run;
    this.improveResult = null;
    this.renderImprove();
    void improve(draft, run.signal).then(
      result =>
        result
          ? this.improveSettled(run, { prompt: result.prompt, added: result.added })
          : this.improveRun === run && this.dismissImprove(),
      (error: unknown) => this.improveSettled(run, { error: errorMessage(error) })
    );
  }
  private improveSettled(run: AbortController, result: { prompt: string; added: string } | { error: string }): void {
    // A cancelled or replaced request says nothing.
    if (this.improveRun !== run || run.signal.aborted) return;
    this.improveRun = null;
    this.improveResult = result;
    this.renderImprove();
  }
  /** "Use this": the suggestion replaces the field's text and the keyboard goes there; nothing is sent. */
  private useImprove(prompt: string): void {
    this.dismissImprove();
    this.host.inputEl().value = prompt;
    this.host.renderSteerHint();
    this.host.inputEl().focus();
    this.host.inputEl().setSelectionRange(prompt.length, prompt.length);
  }
  /** The message changed: a suggestion (or one on its way) was for the text before the change. */
  draftChanged(): void {
    if (this.improveRun || this.improveResult) this.dismissImprove();
  }
  /** Ends the request in work (if any) and closes the suggestion. */
  dismissImprove(): void {
    if (!this.host.built()) return;
    this.improveRun?.abort();
    this.improveRun = null;
    this.improveResult = null;
    this.renderImprove();
  }
  /** "Complete my prompt": the key beside Send, the suggestion box above the composer, and the request in work. */
  improveEl!: HTMLButtonElement;
  improveBoxEl!: HTMLElement;
  improveRun: AbortController | null = null;
  improveResult: { prompt: string; added: string } | { error: string } | null = null;
  /** The result the box was built for: it is built again only for a new one (a repaint keeps the keyboard on its keys). */
  private improveBoxFor: object | null = null;
  /** The view is closing: the request in work ends, nothing is painted. */
  dispose(): void {
    this.improveRun?.abort();
    this.improveRun = null;
  }
  /** The suggestion's box, above the message box. */
  buildBox(form: HTMLElement): void {
    this.improveBoxEl = form.createDiv({ cls: "vam-map-chat-improve-box", attr: { role: "region" } });
    this.improveBoxEl.hidden = true;
  }
  /** The key beside Send. */
  buildKey(box: HTMLElement): void {
    this.improveEl = box.createEl("button", { cls: "vam-map-chat-improve", attr: { type: "button" } });
    this.improveEl.hidden = true;
    this.improveEl.addEventListener("click", () => this.improvePressed());
  }
}
