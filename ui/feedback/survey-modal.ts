import type { App } from "obsidian";
import { t } from "../../i18n";
import type { FeedbackDelivery } from "../../core/feedback/delivery";
import { surveyMessage, type FeedbackMessage } from "../../core/feedback/message";
import {
  featureText,
  surveyQuestions,
  withAnswer,
  type SurveyAnswers,
  type SurveyQuestion
} from "../../core/feedback/questions";
import { FeedbackWindow } from "./feedback-window";

/** The chosen answer stays visible for a moment before the next question comes. */
const NEXT_DELAY_MS = 180;

export interface SurveyOptions {
  delivery: FeedbackDelivery;
  version: string;
  /** From a survey that was closed half-way. */
  answers: SurveyAnswers;
  /** "No thanks", or the answers were taken over: never asked again. */
  finish(): void;
  /** Closed half-way: the answers are kept for the next invitation. */
  keep(answers: SurveyAnswers): void;
}

/** The survey: one question per page and one press each. Every page can send what was answered so far. */
export class FeedbackSurveyModal extends FeedbackWindow {
  private answers: SurveyAnswers;
  private email = "";
  private finished = false;

  constructor(
    app: App,
    private readonly options: SurveyOptions
  ) {
    super(app, options.delivery);
    this.answers = options.answers;
  }
  protected message(): FeedbackMessage {
    return surveyMessage(this.answers, this.email, this.options.version);
  }
  protected sent(): void {
    this.finished = true;
    this.options.finish();
  }
  onOpen(): void {
    const questions = surveyQuestions(this.answers);
    const next = questions.findIndex(({ id }) => !this.answers[id]);
    this.show(next < 0 ? questions.length - 1 : next);
  }
  onClose(): void {
    super.onClose();
    if (!this.finished && Object.keys(this.answers).length) this.options.keep(this.answers);
  }

  private show(index: number): void {
    const questions = surveyQuestions(this.answers);
    const question = questions[index];
    const last = index === questions.length - 1;
    const feature = featureText(this.answers.least);
    const title = t(question.text, feature ? t(feature) : "");
    this.page(title);
    const progress = this.body.createDiv({
      cls: "vam-feedback-progress",
      attr: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "" }
    });
    const percent = Math.max(4, Math.round((index / questions.length) * 100));
    progress.setAttr("aria-valuenow", String(percent));
    progress.createDiv().style.width = `${percent}%`;
    if (!index) {
      this.body.createEl("p", { text: t("ui.feedback_invite_intro"), cls: "vam-feedback-intro" });
      this.body.createEl("p", { text: t("ui.feedback_survey_note"), cls: "vam-feedback-note" });
    }
    if (index) this.quiet(t("ui.feedback_back"), () => this.show(index - 1));
    else this.quiet(t("ui.feedback_decline"), () => this.decline());
    this.foot.createDiv({ cls: "vam-feedback-space" });
    if (index && !last) {
      const stop = this.quiet(t("ui.feedback_send_so_far"), () => void this.send(stop, this.email));
    }
    if (question.options) this.choices(question, title, index);
    else this.words(question, title, index, last);
  }
  private choices(question: SurveyQuestion, title: string, index: number): void {
    const page = this.body;
    const list = page.createDiv({ cls: "vam-feedback-choices", attr: { role: "group", "aria-label": title } });
    const buttons: HTMLElement[] = [];
    for (const [code, text] of question.options?.(this.answers) ?? []) {
      const button = this.button(
        list,
        t(text),
        () => {
          this.answers = withAnswer(this.answers, question.id, code);
          for (const other of buttons) other.setAttr("aria-pressed", String(other === button));
          // A second press meanwhile changes the answer; only the page that is still shown goes on.
          window.setTimeout(() => {
            if (this.body === page && this.answers[question.id] === code) this.show(index + 1);
          }, NEXT_DELAY_MS);
        },
        "vam-feedback-choice"
      );
      buttons.push(button);
      button.dataset.choice = `${question.id}-${code}`;
      button.setAttr("aria-pressed", String(this.answers[question.id] === code));
    }
    // The pressed button is gone: the keyboard goes on at the first answer.
    if (index) buttons[0]?.focus();
  }
  private words(question: SurveyQuestion, title: string, index: number, last: boolean): void {
    const example = t(last ? "ui.feedback_example_send" : "ui.feedback_example_skip");
    const label = (): string => t(this.answers[question.id]?.trim() ? "ui.feedback_next" : "ui.feedback_skip");
    const field = this.textField(title, example, this.answers[question.id] ?? "", text => {
      this.answers = { ...this.answers, [question.id]: text };
      if (!last) go.setText(label());
    });
    if (last) this.emailField(this.email, email => (this.email = email));
    const go = this.button(
      this.foot,
      last ? t("ui.feedback_send") : label(),
      () => (last ? void this.send(go, this.email) : this.show(index + 1)),
      "mod-cta"
    );
    field.focus();
  }
  private decline(): void {
    this.finished = true;
    this.options.finish();
    this.close();
  }
}
