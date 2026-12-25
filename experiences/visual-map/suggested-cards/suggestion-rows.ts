import { setIcon } from "obsidian";
import { t } from "../../../i18n";

export interface SuggestionActions {
  add(titles: readonly string[]): void;
  dismiss(titles: readonly string[]): void;
}

/** A button whose icon stands before its words, or alone with the words as its hover label. */
export function suggestionButton(
  parent: HTMLElement,
  icon: string,
  words: string,
  bare: boolean,
  run: () => void
): void {
  const button = parent.createEl("button", { attr: { type: "button" } });
  if (icon) setIcon(button.createSpan("vam-suggest-icon"), icon);
  if (bare) {
    button.addClass("is-bare");
    button.setAttr("aria-label", words);
  } else button.createSpan({ text: words });
  button.addEventListener("click", event => {
    event.stopPropagation();
    run();
  });
}

/** The suggestions as rows, each with its two answers; `words` false: icons only, for a narrow card. */
export function drawSuggestionRows(
  list: HTMLElement,
  titles: readonly string[],
  words: boolean,
  actions: SuggestionActions
): void {
  for (const title of titles) {
    const row = list.createDiv("vam-suggest-row");
    row.createSpan({ cls: "vam-suggest-title", text: title, attr: { dir: "auto" } });
    suggestionButton(row, "plus", t("ui.suggested_cards_add"), !words, () => actions.add([title]));
    suggestionButton(row, "x", t("ui.suggested_cards_drop"), true, () => actions.dismiss([title]));
  }
}

/** 「全部加入」 and 「全部不要」. */
export function drawSuggestionFoot(foot: HTMLElement, titles: readonly string[], actions: SuggestionActions): void {
  suggestionButton(foot, "", t("ui.suggested_cards_add_all"), false, () => actions.add(titles));
  foot.lastElementChild?.classList.add("mod-cta");
  suggestionButton(foot, "", t("ui.suggested_cards_drop_all"), false, () => actions.dismiss(titles));
}
