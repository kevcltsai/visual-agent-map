import { Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { emptyIssueLink, issueLink } from "../../core/feedback/delivery";
import {
  REPORT_TEXT_LIMIT,
  reportFacts,
  reportMessage,
  type FeedbackMessage,
  type ReportContext,
  type ReportFact
} from "../../core/feedback/message";
import { FeedbackWindow, type FeedbackWindowPorts } from "./feedback-window";

export interface ReportOptions extends FeedbackWindowPorts {
  context: ReportContext;
  openLink(url: string): void;
}

/** The problem report: one text field and the facts VAM adds, each one shown and each one optional. */
export class ProblemReportModal extends FeedbackWindow {
  private what = "";
  private readonly facts: ReportFact[];
  private readonly left = new Set<ReportFact["id"]>();

  constructor(
    app: App,
    private readonly options: ReportOptions
  ) {
    super(app, options, "report");
    this.facts = reportFacts(options.context);
  }

  private message(): FeedbackMessage {
    return reportMessage(
      this.what,
      this.facts.filter(fact => !this.left.has(fact.id)),
      this.options.context.version
    );
  }

  onOpen(): void {
    const content = this.page(t("ui.feedback_home_report"));
    content.createEl("p", { text: t("ui.feedback_report_intro"), cls: "vam-modal-intro" });
    const label = content.createEl("label", { cls: "vam-feedback-text" });
    label.createSpan({ text: t("ui.feedback_report_what") });
    label.createSpan({ text: ` ${t("ui.feedback_optional_0", REPORT_TEXT_LIMIT)}`, cls: "vam-feedback-note" });
    const what = label.createEl("textarea", { attr: { rows: "3", maxlength: String(REPORT_TEXT_LIMIT) } });
    const group = content.createDiv({
      cls: "vam-feedback-question",
      attr: { role: "group", "aria-label": t("ui.feedback_report_attached") }
    });
    group.createDiv({ text: t("ui.feedback_report_attached"), cls: "vam-feedback-question-text" });
    for (const fact of this.facts) {
      const row = group.createEl("label", { cls: "vam-feedback-check" });
      const box = row.createEl("input", { type: "checkbox" });
      box.checked = true;
      row.createSpan({ text: fact.shown });
      box.addEventListener("change", () => {
        if (box.checked) this.left.delete(fact.id);
        else this.left.add(fact.id);
        refresh();
      });
    }
    const showExact = this.exactText(content);
    content.createEl("p", { text: t("ui.feedback_not_attached"), cls: "vam-feedback-note" });
    const words = this.words();
    content.createEl("p", { text: words.where, cls: "vam-feedback-note" });
    const long = content.createEl("p", { text: t("ui.feedback_too_long"), cls: "vam-feedback-long" });
    const actions = this.actions();
    this.button(actions, t("ui.feedback_report_github"), () => void this.openIssue(), "vam-feedback-quiet");
    const copy = this.button(actions, t("ui.feedback_copy"), () => void this.copyAndFinish(this.message()));
    const send = this.button(actions, words.send, () => void this.sendAndFinish(this.message()), "mod-cta");
    const refresh = (): void => {
      const message = this.message();
      showExact(message);
      const fits = this.options.delivery.accepts(message);
      long.toggleClass("is-hidden", fits);
      send.toggleClass("is-hidden", !fits);
      copy.toggleClass("mod-cta", !fits);
    };
    what.addEventListener("input", () => {
      this.what = what.value;
      refresh();
    });
    refresh();
    what.focus();
  }

  private async openIssue(): Promise<void> {
    const message = this.message();
    const link = issueLink(message);
    if (link) this.options.openLink(link);
    else {
      if (!(await this.copy(message.body))) return;
      new Notice(t("ui.feedback_report_github_pasted"));
      this.options.openLink(emptyIssueLink(message));
    }
    this.close();
  }
}
