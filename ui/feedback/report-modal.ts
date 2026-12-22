import type { App } from "obsidian";
import { t } from "../../i18n";
import type { FeedbackDelivery } from "../../core/feedback/delivery";
import { reportMessage, type FeedbackMessage } from "../../core/feedback/message";
import { FeedbackWindow } from "./feedback-window";

export interface ReportOptions {
  delivery: FeedbackDelivery;
  version: string;
  /** See ReportText. */
  error: string;
  /** Kept by the caller, so a closed window or a failed attempt loses nothing. */
  draft: { text: string; email: string };
  /** The record of what happened lately, packed when the user presses Send. */
  attachment(): NonNullable<FeedbackMessage["attachment"]>;
}

/** A problem or an idea, in the user's own words; the record VAM keeps goes along, as the line under the text says. */
export class ReportModal extends FeedbackWindow {
  private sending = "";

  constructor(
    app: App,
    private readonly options: ReportOptions
  ) {
    super(app, options.delivery);
  }
  protected message(): FeedbackMessage {
    const { draft, version, error } = this.options;
    this.sending = draft.text;
    return reportMessage({ what: draft.text, email: draft.email, error }, version, this.options.attachment());
  }
  protected sent(): void {
    // Words added while it was on its way stay for the next report.
    const { draft } = this.options;
    if (draft.text === this.sending) draft.text = "";
  }
  onOpen(): void {
    const { draft } = this.options;
    const title = t("ui.feedback_menu");
    this.page(title);
    const field = this.textField(t("ui.feedback_report_example"), draft.text, text => {
      draft.text = text;
      send.disabled = !text.trim();
    });
    this.body.createEl("p", { text: t("ui.feedback_report_note"), cls: "vam-feedback-note" });
    this.emailField(t("ui.feedback_email_open"), draft.email, email => (draft.email = email));
    const send = this.button(this.foot, t("ui.feedback_send"), () => void this.send(send, draft.email), "mod-cta");
    send.disabled = !draft.text.trim();
    field.focus();
  }
}
