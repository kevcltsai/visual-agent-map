import { Menu, type App } from "obsidian";
import { t } from "../../i18n";
import type { FeedbackMap } from "../../core/feedback/invitation";
import { hasAnswers, surveyMessage, surveyPreview, type SurveyAnswers } from "../../core/feedback/message";
import {
  FEEDBACK_QUESTIONS,
  MORE_TEXT_LIMIT,
  surveyPages,
  toggleChoice,
  type FeedbackQuestionId
} from "../../core/feedback/questions";
import { FeedbackWindow, type FeedbackWindowPorts } from "./feedback-window";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The maps "Pick another mind map" lists. */
const MAPS_LISTED = 12;

export interface SurveyOptions extends FeedbackWindowPorts {
  version: string;
  /** Kept by the caller, so closing the window half way loses nothing until VAM is closed. */
  answers: SurveyAnswers;
  /** The user's own maps, latest first; their names are shown on the first page only. */
  maps: readonly FeedbackMap[];
  /** VAM opened the window by itself. Absent: the user chose it from the menu. */
  invitation?: { decline(): void; canAskLater: boolean };
  handedOver(): void;
}

/** The survey: the user's latest map with the first question, three pages, the exact text that is sent, and what to do next. */
export class FeedbackSurveyModal extends FeedbackWindow {
  private map: FeedbackMap | undefined;

  constructor(
    app: App,
    private readonly options: SurveyOptions
  ) {
    super(app, options, "survey");
    this.map = options.maps[0];
  }
  private get answers(): SurveyAnswers {
    return this.options.answers;
  }
  protected handedOver(): void {
    this.options.handedOver();
  }

  onOpen(): void {
    if (this.map) this.showFirst(this.map);
    else this.showPage(0);
  }

  private showFirst(map: FeedbackMap): void {
    const content = this.page(t("ui.feedback_invite_title"));
    content.createEl("p", { text: t("ui.feedback_invite_intro"), cls: "vam-modal-intro" });
    const box = content.createDiv({ cls: "vam-feedback-map" });
    box.createDiv({
      cls: "vam-feedback-note",
      text: t(map === this.options.maps[0] ? "ui.feedback_invite_map" : "ui.feedback_invite_map_chosen")
    });
    const days = Math.floor((Date.now() - map.modified) / DAY_MS);
    const facts = box.createDiv();
    facts.createSpan({ text: map.title, cls: "vam-feedback-map-title" });
    facts.createSpan({
      cls: "vam-feedback-note",
      text: ` · ${t("ui.feedback_invite_cards_0", map.topicCount)} · ${days > 0 ? t("ui.feedback_invite_days_0", days) : t("ui.feedback_invite_today")}`
    });
    this.question(content, "purpose", t("ui.feedback_invite_question"));
    content.createEl("p", { text: t("ui.feedback_invite_note"), cls: "vam-feedback-note" });
    const actions = this.actions();
    if (this.options.maps.length > 1) {
      const other = this.button(actions, t("ui.feedback_other_map"), () => this.pickMap(other), "vam-feedback-quiet");
    }
    const { invitation } = this.options;
    if (invitation) {
      const decline = (): void => {
        invitation.decline();
        this.close();
      };
      this.button(actions, t("ui.feedback_decline"), decline, "vam-feedback-quiet");
      if (invitation.canAskLater) this.button(actions, t("ui.feedback_later"), () => this.close());
    }
    this.button(actions, t("ui.feedback_next"), () => this.showPage(0), "mod-cta");
  }
  private pickMap(button: HTMLElement): void {
    const menu = new Menu();
    for (const map of this.options.maps.slice(0, MAPS_LISTED))
      menu.addItem(item =>
        item
          .setTitle(map.title)
          .setChecked(map === this.map)
          .onClick(() => {
            this.map = map;
            this.showFirst(map);
          })
      );
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom });
  }

  private showPage(index: number): void {
    const count = surveyPages(this.answers.choices).length;
    const content = this.page(t("ui.feedback_title"));
    content.createEl("p", { text: t("ui.feedback_step_0_1", index + 1, count), cls: "vam-modal-intro" });
    const progress = content.createEl("progress", { cls: "vam-feedback-progress" });
    progress.max = count;
    progress.value = index + 1;
    progress.setAttr("aria-hidden", "true");
    this.questions(content.createDiv(), index);
    const last = index === count - 1;
    if (last) this.closingFields(content);
    const actions = this.actions();
    if (index > 0) this.button(actions, t("ui.feedback_back"), () => this.showPage(index - 1), "vam-feedback-quiet");
    else if (this.map) {
      const { map } = this;
      this.button(actions, t("ui.feedback_back"), () => this.showFirst(map), "vam-feedback-quiet");
    }
    if (last) this.button(actions, t("ui.feedback_review"), () => this.showPreview(), "mod-cta");
    else this.button(actions, t("ui.feedback_next"), () => this.showPage(index + 1), "mod-cta");
    // The pressed button is gone: the keyboard goes on at the first answer.
    content.querySelector<HTMLElement>(".vam-feedback-choice")?.focus();
  }

  /** The questions of one page; the answer to "if VAM stopped working" decides which question follows it. */
  private questions(parent: HTMLElement, index: number): void {
    parent.empty();
    const shown = surveyPages(this.answers.choices)[index];
    for (const id of shown) {
      // Asked on the first page already, beside the map it is about.
      if (id === "purpose" && this.map) continue;
      this.question(parent, id, t(FEEDBACK_QUESTIONS[id].text), () => {
        const next = surveyPages(this.answers.choices)[index];
        if (next.join() === shown.join()) return;
        this.questions(parent, index);
        const chosen = this.answers.choices[id]?.[0];
        parent.querySelector<HTMLElement>(`[data-choice="${id}-${chosen}"]`)?.focus();
      });
    }
  }
  private question(parent: HTMLElement, id: FeedbackQuestionId, text: string, changed?: () => void): void {
    const question = FEEDBACK_QUESTIONS[id];
    const hint = !question.multi
      ? t("ui.feedback_single")
      : question.max
        ? t("ui.feedback_multi_max_0", question.max)
        : t("ui.feedback_multi");
    const group = parent.createDiv({ cls: "vam-feedback-question", attr: { role: "group", "aria-label": text } });
    const heading = group.createDiv({ cls: "vam-feedback-question-text" });
    heading.createSpan({ text });
    heading.createSpan({ text: ` ${hint}`, cls: "vam-feedback-note" });
    const choices = group.createDiv({ cls: "vam-feedback-choices" });
    const buttons = question.options.map(([code, key]) => {
      const button = this.button(
        choices,
        t(key),
        () => {
          this.answers.choices = toggleChoice(this.answers.choices, id, code);
          paint();
          changed?.();
        },
        "vam-feedback-choice"
      );
      button.dataset.choice = `${id}-${code}`;
      return { button, code };
    });
    const paint = (): void => {
      for (const { button, code } of buttons)
        button.setAttr("aria-pressed", String(!!this.answers.choices[id]?.includes(code)));
    };
    paint();
  }

  private closingFields(content: HTMLElement): void {
    const willing = content.createEl("label", { cls: "vam-feedback-check" });
    const box = willing.createEl("input", { type: "checkbox" });
    box.checked = this.answers.willing;
    willing.createSpan({ text: t("ui.feedback_willing") });
    if (this.options.delivery.asksReplyAddress) {
      const address = content.createEl("input", {
        type: "email",
        cls: "vam-feedback-address",
        attr: { "aria-label": t("ui.feedback_reply_address"), placeholder: t("ui.feedback_reply_address") }
      });
      address.value = this.answers.replyAddress ?? "";
      address.toggleClass("is-hidden", !this.answers.willing);
      address.addEventListener("input", () => (this.answers.replyAddress = address.value));
      box.addEventListener("change", () => address.toggleClass("is-hidden", !box.checked));
    }
    box.addEventListener("change", () => (this.answers.willing = box.checked));
    const label = content.createEl("label", { cls: "vam-feedback-text" });
    label.createSpan({ text: t("ui.feedback_more") });
    label.createSpan({ text: ` ${t("ui.feedback_optional_0", MORE_TEXT_LIMIT)}`, cls: "vam-feedback-note" });
    const more = label.createEl("textarea", { attr: { rows: "2", maxlength: String(MORE_TEXT_LIMIT) } });
    more.value = this.answers.more;
    more.addEventListener("input", () => (this.answers.more = more.value));
  }

  private showPreview(): void {
    const message = surveyMessage(this.answers, this.options.version);
    const answered = hasAnswers(this.answers);
    const fits = this.options.delivery.accepts(message);
    const words = this.words();
    const content = this.page(t("ui.feedback_preview_title"));
    content.createEl("p", {
      text: t(answered ? "ui.feedback_preview_intro" : "ui.feedback_preview_empty"),
      cls: "vam-modal-intro"
    });
    if (answered) {
      content.createEl("pre", {
        text: surveyPreview(this.answers, this.options.version),
        cls: "vam-feedback-preview"
      });
      this.exactText(content)(message);
      content.createEl("p", { text: t("ui.feedback_not_attached"), cls: "vam-feedback-note" });
      content.createEl("p", { text: words.where, cls: "vam-feedback-note" });
      if (!fits) content.createEl("p", { text: t("ui.feedback_too_long"), cls: "vam-feedback-long" });
    }
    const actions = this.actions();
    const edit = this.button(
      actions,
      t("ui.feedback_edit"),
      () => this.showPage(surveyPages(this.answers.choices).length - 1),
      "vam-feedback-quiet"
    );
    edit.focus();
    if (!answered) return;
    this.button(actions, t("ui.feedback_copy"), () => void this.copyAndFinish(message), fits ? "" : "mod-cta");
    if (fits) this.button(actions, words.send, () => void this.sendAndFinish(message), "mod-cta");
  }
}
