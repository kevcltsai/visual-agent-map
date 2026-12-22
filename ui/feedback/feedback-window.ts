import { Modal, Notice, type App } from "obsidian";
import { getUiLanguage, t } from "../../i18n";
import type { FeedbackDelivery } from "../../core/feedback/delivery";
import { MAIL_LANGUAGE, type FeedbackMessage } from "../../core/feedback/message";

/** What the feedback windows need from outside; tests replace the clipboard. */
export interface FeedbackWindowPorts {
  delivery: FeedbackDelivery;
  copy(text: string): Promise<void>;
}

/** The parts the survey and the problem report share: buttons, copying, sending and the closing page. */
export abstract class FeedbackWindow extends Modal {
  constructor(
    app: App,
    protected readonly ports: FeedbackWindowPorts,
    private readonly kind: "survey" | "report"
  ) {
    super(app);
  }

  /** Called once the text was copied or handed to the delivery. */
  protected handedOver(): void {}

  protected page(title: string): HTMLElement {
    this.modalEl.addClass("vam-feedback-modal");
    this.titleEl.setText(title);
    this.contentEl.empty();
    return this.contentEl;
  }
  protected actions(): HTMLElement {
    return this.contentEl.createDiv({ cls: "modal-button-container vam-feedback-actions" });
  }
  protected button(parent: HTMLElement, text: string, press: () => void, cls = ""): HTMLButtonElement {
    const button = parent.createEl("button", { text, cls, attr: { type: "button" } });
    button.addEventListener("click", press);
    return button;
  }
  protected words(): ReturnType<FeedbackDelivery["words"]> {
    return this.ports.delivery.words(this.kind);
  }

  /** The mail word for word, when the window shows it in another language. Returns how to show a changed message. */
  protected exactText(parent: HTMLElement): (message: FeedbackMessage) => void {
    if (getUiLanguage() === MAIL_LANGUAGE) return () => undefined;
    parent.createEl("p", { text: t("ui.feedback_mail_english"), cls: "vam-feedback-note" });
    const details = parent.createEl("details", { cls: "vam-feedback-exact" });
    details.createEl("summary", { text: t("ui.feedback_mail_exact") });
    const text = details.createEl("pre", { cls: "vam-feedback-preview" });
    return message => text.setText(message.body);
  }
  protected async copy(text: string): Promise<boolean> {
    try {
      await this.ports.copy(text);
      return true;
    } catch {
      new Notice(t("ui.feedback_copy_failed"));
      return false;
    }
  }
  protected async copyAndFinish(message: FeedbackMessage): Promise<void> {
    if (!(await this.copy(message.body))) return;
    this.handedOver();
    this.finished(t("ui.feedback_copied_title"), this.words().copied);
  }
  protected async sendAndFinish(message: FeedbackMessage): Promise<void> {
    try {
      await this.ports.delivery.send(message);
    } catch {
      new Notice(t("ui.feedback_send_failed"));
      return;
    }
    this.handedOver();
    const { done } = this.words();
    this.finished(done.title, done.text, done.help, message);
  }

  /** Nothing more to do in VAM: what happens next, and a second way when the first did not open. */
  private finished(
    title: string,
    text: string,
    help?: { title: string; text: string },
    message?: FeedbackMessage
  ): void {
    const content = this.page(title);
    content.createEl("p", { text, cls: "vam-modal-intro" });
    if (help) {
      content.createEl("h4", { text: help.title });
      content.createEl("p", { text: help.text, cls: "vam-feedback-note" });
    }
    const actions = this.actions();
    if (help && message) this.button(actions, t("ui.feedback_copy"), () => void this.copyAndFinish(message));
    this.button(actions, t("ui.feedback_finish"), () => this.close(), "mod-cta").focus();
  }
}
