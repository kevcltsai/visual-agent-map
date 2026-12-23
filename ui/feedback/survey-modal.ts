import type { App } from "obsidian";
import { t } from "../../i18n";
import type { FeedbackDelivery } from "../../core/feedback/delivery";
import { surveyMessage, type FeedbackMessage } from "../../core/feedback/message";
import {
  MOST_QUESTIONS,
  TEXT_LIMIT,
  invitesWords,
  surveyLength,
  surveyOptions,
  surveyQuestions,
  toggled,
  withAnswer,
  type SurveyAnswer,
  type SurveyAnswers,
  type SurveyQuestion
} from "../../core/feedback/questions";
import { FeedbackWindow, TITLE_ID } from "./feedback-window";

/** The chosen answer stays visible for a moment before the next question comes. */
const NEXT_DELAY_MS = 220;

export interface SurveyOptions {
  delivery: FeedbackDelivery;
  version: string;
  /** From a survey that was closed half-way. */
  answers: SurveyAnswers;
  /** "No thanks", or the answers were taken over: never asked again. */
  finish(): void;
  /** Closed half-way: the answers are kept for the next invitation. `unsent`: they were on their way to us, but sending failed. */
  keep(answers: SurveyAnswers, unsent: boolean): void;
}

/** The survey: it asks a favour first, then one question per page. Every page can be skipped or answered in own words. */
export class FeedbackSurveyModal extends FeedbackWindow {
  private answers: SurveyAnswers;
  private email = "";
  private finished = false;
  /** The page on screen; undefined on the pages that are no question. */
  private index: number | undefined;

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
    this.index = undefined;
    this.options.finish();
  }
  protected notSent(): void {
    this.options.keep(this.answers, true);
  }
  onOpen(): void {
    const questions = surveyQuestions(this.answers);
    const answered = questions.reduce((last, { id }, index) => (this.answers[id] ? index : last), -1);
    if (answered < 0) this.greet();
    else this.show(Math.min(answered + 1, questions.length - 1));
  }
  /** Leaving a question asks once what to do with the answers so far; leaving that page, or any other one, just closes. */
  close(): void {
    if (this.index !== undefined && !this.finished && this.count()) this.askWhatToSend(this.index);
    else super.close();
  }
  onClose(): void {
    super.onClose();
    if (!this.finished && this.count()) this.options.keep(this.answers, this.unsent);
  }
  private count(): number {
    return Object.keys(this.answers).length;
  }

  private greet(): void {
    this.page(t("ui.feedback_hello"));
    this.body.createEl("p", { text: t("ui.feedback_hello_who"), cls: "vam-feedback-plea" });
    this.body.createEl("p", { text: t("ui.feedback_hello_ask"), cls: "vam-feedback-plea" });
    this.body.createEl("p", { text: t("ui.feedback_hello_note_0", MOST_QUESTIONS), cls: "vam-feedback-note" });
    // First in the page, though shown last: Obsidian puts the focus on the first button, and Enter there must not decline for good.
    this.button(this.foot, t("ui.feedback_hello_start"), () => this.show(0), "mod-cta").focus();
    this.quiet(t("ui.feedback_decline"), () => this.decline()).addClass("is-first");
  }
  private askWhatToSend(index: number): void {
    this.index = undefined;
    const count = this.count();
    this.page(t("ui.feedback_leave_0", count));
    this.quiet(t("ui.feedback_leave_stay"), () => this.show(index));
    this.space();
    this.quiet(t("ui.feedback_leave_go"), () => this.close());
    const send = this.button(
      this.foot,
      t("ui.feedback_leave_send_0", count),
      () => void this.send(send, this.email),
      "mod-cta"
    );
    send.focus();
  }

  private show(index: number): void {
    this.index = index;
    const questions = surveyQuestions(this.answers);
    const question = questions[index];
    const last = !question.options;
    this.page(t(question.text));
    const total = last ? index + 1 : Math.max(surveyLength(this.answers), index + 1);
    const progress = this.body.createDiv({
      cls: "vam-feedback-progress",
      attr: {
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": String(total),
        "aria-valuenow": String(index + 1)
      }
    });
    progress.createDiv().style.width = `${((index + 1) / total) * 100}%`;
    const step = last
      ? t("ui.feedback_step_last_0", total)
      : this.answers.use
        ? t("ui.feedback_step_0_1", index + 1, total)
        : t("ui.feedback_step_first_0", total);
    this.body.createEl("p", { text: step, cls: "vam-feedback-step" });
    if (last) this.lastPage(question, index);
    else this.choices(question, index);
  }
  private space(): void {
    this.foot.createDiv({ cls: "vam-feedback-space" });
  }
  private back(index: number): void {
    if (index) this.quiet(t("ui.feedback_back"), () => this.show(index - 1));
    this.space();
  }

  private choices(question: SurveyQuestion, index: number): void {
    const page = this.body;
    const { id, many } = question;
    const now = (): SurveyAnswer => this.answers[id] ?? { picked: [] };
    if (many) page.createEl("p", { text: t("ui.feedback_many"), cls: "vam-feedback-note" });
    const list = page.createDiv({ cls: "vam-feedback-choices", attr: { role: "group", "aria-labelledby": TITLE_ID } });
    const buttons = surveyOptions(question, this.answers).map(([code, text]) => {
      const button = this.button(list, t(text), () => press(code), "vam-feedback-choice");
      button.dataset.choice = `${id}-${code}`;
      if (many) button.addClass("is-many");
      return { code, button };
    });
    const words = this.wordsLine(question, now().text ?? "", text => {
      this.answers = withAnswer(this.answers, id, { ...now(), text });
      footer();
    });
    const footer = (moving = false): void => {
      this.foot.empty();
      this.back(index);
      if (moving) return;
      const go = (): void => this.show(index + 1);
      if (this.answers[id]) this.button(this.foot, t("ui.feedback_next"), go, "mod-cta");
      else if (index) this.quiet(t("ui.feedback_skip"), go);
      else this.button(this.foot, t("ui.feedback_next"), go, "mod-cta").disabled = true;
    };
    const paint = (): void => {
      for (const { code, button } of buttons) button.setAttr("aria-pressed", String(now().picked.includes(code)));
      if (now().picked.some(code => invitesWords(id, code)) && !question.hint) {
        words.setAttr("placeholder", t("ui.feedback_hint_more"));
      }
    };
    const press = (code: string): void => {
      const { picked, text } = now();
      const next = many ? toggled(picked, code) : [code];
      this.answers = withAnswer(this.answers, id, { picked: next, text });
      const stay = !!many || !!text?.trim() || invitesWords(id, code);
      paint();
      footer(!stay);
      if (stay) return;
      // A second press meanwhile changes the answer; only the page that is still shown goes on.
      window.setTimeout(() => {
        if (this.body === page && this.index === index && now().picked[0] === code) this.show(index + 1);
      }, NEXT_DELAY_MS);
    };
    paint();
    footer();
    // The pressed button is gone: the keyboard goes on at the first answer.
    buttons[0]?.button.focus();
  }
  /** The last row of every list: one line to write in (it grows with the words, see the style), for whatever the answers above do not cover. */
  private wordsLine(question: SurveyQuestion, value: string, typed: (text: string) => void): HTMLElement {
    const hint = t(question.hint ?? "ui.feedback_hint_words");
    const field = this.body.createEl("textarea", {
      cls: "vam-feedback-words",
      attr: { rows: "1", maxlength: String(TEXT_LIMIT), "aria-labelledby": TITLE_ID, placeholder: hint }
    });
    field.value = value;
    field.addEventListener("input", () => typed(field.value));
    return field;
  }

  private lastPage(question: SurveyQuestion, index: number): void {
    const { id } = question;
    this.body.createEl("p", { text: t("ui.feedback_wish_examples"), cls: "vam-feedback-note" });
    const field = this.textField(t("ui.feedback_hint_wish"), this.answers[id]?.text ?? "", text => {
      this.answers = withAnswer(this.answers, id, { picked: [], text });
      ready();
    });
    this.emailField(t("ui.feedback_email_survey"), this.email, email => (this.email = email));
    this.body.createEl("p", { text: t("ui.feedback_survey_note"), cls: "vam-feedback-note" });
    this.back(index);
    const send = this.button(this.foot, t("ui.feedback_send"), () => void this.send(send, this.email), "mod-cta");
    // Someone who skipped every page has nothing to send.
    const ready = (): void => void (send.disabled = !this.count());
    ready();
    field.focus();
  }
  private decline(): void {
    this.finished = true;
    this.options.finish();
    this.close();
  }
}
