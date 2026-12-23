import { Modal, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { NotTakenError, type FeedbackDelivery } from "../../core/feedback/delivery";
import { isAddress, type FeedbackMessage } from "../../core/feedback/message";
import { TEXT_LIMIT } from "../../core/feedback/questions";

/** Named by the title, not by an `aria-label`: Obsidian shows that one as a tooltip over the answers. */
export const TITLE_ID = "vam-feedback-title";

/** The survey and the problem report: the same quiet window, and one press of Send that finishes. */
export abstract class FeedbackWindow extends Modal {
  private shown = false;
  /** The last press of Send did not get through. */
  protected unsent = false;
  protected body!: HTMLElement;
  /** The row at the bottom of the page: quiet actions on the left, the one that goes on at the right. */
  protected foot!: HTMLElement;
  private problem!: HTMLElement;

  constructor(
    app: App,
    private readonly delivery: FeedbackDelivery
  ) {
    super(app);
  }
  protected abstract message(): FeedbackMessage;
  /** The message was taken over: nothing typed is needed any more. */
  protected abstract sent(): void;
  /** Sending failed, perhaps after the window was closed. */
  protected notSent(): void {}

  protected page(title: string): void {
    this.shown = true;
    this.modalEl.addClass("vam-feedback-modal");
    this.titleEl.setText(title);
    this.titleEl.id = TITLE_ID;
    this.contentEl.empty();
    this.body = this.contentEl.createDiv();
    this.problem = this.contentEl.createEl("p", { cls: "vam-feedback-problem", attr: { role: "alert" } });
    this.foot = this.contentEl.createDiv({ cls: "vam-feedback-foot" });
  }
  onClose(): void {
    this.shown = false;
  }
  protected button(parent: HTMLElement, text: string, press: () => void, cls: string): HTMLButtonElement {
    const button = parent.createEl("button", { text, cls, attr: { type: "button" } });
    button.addEventListener("click", press);
    return button;
  }
  protected quiet(text: string, press: () => void): HTMLButtonElement {
    return this.button(this.foot, text, press, "vam-feedback-quiet");
  }
  protected textField(example: string, value: string, typed: (text: string) => void): HTMLElement {
    const field = this.body.createEl("textarea", {
      cls: "vam-feedback-field",
      attr: { rows: "4", maxlength: String(TEXT_LIMIT), "aria-labelledby": TITLE_ID, placeholder: example }
    });
    field.value = value;
    field.addEventListener("input", () => typed(field.value));
    return field;
  }
  /** One line that opens the address field, so nobody has to read past a field they do not want. */
  protected emailField(invitation: string, value: string, typed: (text: string) => void): void {
    const place = this.body.createDiv({ cls: "vam-feedback-email" });
    const open = (): HTMLElement => {
      place.empty();
      const field = place.createEl("input", {
        type: "email",
        cls: "vam-feedback-field",
        attr: { placeholder: t("ui.feedback_email") }
      });
      field.value = value;
      field.addEventListener("input", () => typed(field.value));
      return field;
    };
    if (value) open();
    else this.button(place, invitation, () => open().focus(), "vam-feedback-quiet");
  }

  /** Runs from a press of Send. A failure keeps the page as it is, and the same button tries again. */
  protected async send(button: HTMLButtonElement, email: string): Promise<void> {
    if (button.disabled) return;
    if (!isAddress(email)) return this.problem.setText(t("ui.feedback_email_wrong"));
    const before = button.textContent ?? "";
    button.disabled = true;
    button.setText(t("ui.feedback_sending"));
    this.problem.setText("");
    try {
      await this.delivery.send(this.message());
    } catch (error) {
      this.unsent = true;
      this.notSent();
      const failed = t(error instanceof NotTakenError ? "ui.feedback_send_not_taken" : "ui.feedback_send_failed");
      if (this.shown) this.problem.setText(failed);
      else new Notice(failed);
      button.disabled = false;
      button.setText(button.hasClass("mod-cta") ? t("ui.feedback_send_again") : before);
      return;
    }
    this.unsent = false;
    this.sent();
    if (!this.shown) return void new Notice(t("ui.feedback_sent"));
    this.page("");
    const done = this.body.createDiv({ cls: "vam-feedback-done", attr: { role: "status" } });
    done.createDiv({ text: "✓", cls: "vam-feedback-tick", attr: { "aria-hidden": "true" } });
    done.createEl("p", { text: t("ui.feedback_sent") });
  }
}
