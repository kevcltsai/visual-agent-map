import { type App, Modal } from "obsidian";
import { t } from "../../i18n";
import { cardToolbars } from "./card-toolbar";
import { modalActions } from "../../ui/modals/action-bar";

/**
 * The question of a card for its user. What to do about it comes first in the card's tool row, which shows with the selection and finds a
 * place that covers no other card; zoomed out, where the card's own line is hidden, the row carries the question too (stylesheet).
 */
export function paintCardQuestion(
  card: HTMLElement,
  question: string,
  actions: { answer: () => void; skip: () => void } | null
): void {
  const line = card.createEl("p", {
    cls: "vam-open-question-line",
    attr: { title: `${question}\n\n${t("ui.card_open_question_hint")}` }
  });
  line.createSpan({ cls: "vam-open-question-text", text: t("ui.card_open_question_0", question) });
  const tools = cardToolbars.get(card);
  const first = tools?.children[0];
  if (!actions || !tools || !first) return;
  tools.insertBefore(tools.createSpan({ cls: "vam-open-question-said", text: question }), first);
  const button = (text: string, run: () => void): void => {
    const el = tools.createEl("button", {
      cls: "vam-card-tool vam-card-tool-question",
      text,
      attr: { type: "button" }
    });
    tools.insertBefore(el, first);
    el.addEventListener("click", event => {
      event.stopPropagation();
      run();
    });
  };
  button(t("ui.card_question_answer"), actions.answer);
  button(t("ui.card_question_skip"), actions.skip);
}

/** Asks for the answer; Enter saves it, Shift+Enter starts a new line. */
export class CardQuestionModal extends Modal {
  constructor(
    app: App,
    private readonly question: string,
    private readonly submit: (answer: string) => void
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(this.question);
    const area = this.contentEl.createEl("textarea", { cls: "vam-card-question-input" });
    area.setAttr("rows", "3");
    area.setAttr("aria-label", this.question);
    const actions = modalActions(this);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
    const save = actions.createEl("button", { text: t("ui.save"), cls: "mod-cta" });
    save.disabled = true;
    const send = (): void => {
      const answer = area.value.trim();
      if (!answer) return;
      this.close();
      this.submit(answer);
    };
    area.addEventListener("input", () => {
      save.disabled = !area.value.trim();
    });
    area.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      send();
    });
    save.addEventListener("click", send);
    area.focus();
  }
}
