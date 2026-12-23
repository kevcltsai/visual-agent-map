import { Modal, type App } from "obsidian";
import { t } from "../../../i18n";
import type { CardSuggestions } from "./suggested-cards";
import { suggestionButton } from "./suggestion-rows";

export interface SuggestionsModalActions {
  titleOf(id: string): string;
  add(chosen: readonly CardSuggestions[]): void;
  dismiss(chosen: readonly CardSuggestions[]): void;
}

/** Every open suggestion of the map, by card, all ticked: add the ticked ones at once, or dismiss the whole list. */
export class SuggestionsModal extends Modal {
  private readonly ticked: Map<string, Set<string>>;
  constructor(
    app: App,
    private readonly groups: readonly CardSuggestions[],
    private readonly actions: SuggestionsModalActions
  ) {
    super(app);
    this.ticked = new Map(groups.map(({ id, titles }) => [id, new Set(titles)]));
  }
  onOpen(): void {
    this.titleEl.setText(t("ui.suggested_cards"));
    this.modalEl.addClass("vam-suggest-modal");
    const total = this.groups.reduce((sum, { titles }) => sum + titles.length, 0);
    const boxes: Array<[HTMLInputElement, Set<string>, string]> = [];
    const every = this.tick(this.contentEl.createEl("label", "vam-suggest-every"), t("ui.select_all"));
    const list = this.contentEl.createDiv("vam-suggest-groups");
    for (const { id, titles } of this.groups) {
      list.createEl("h4", { text: this.actions.titleOf(id), attr: { dir: "auto" } });
      const ticked = this.ticked.get(id)!;
      for (const title of titles) {
        const box = this.tick(list.createEl("label"), title);
        boxes.push([box, ticked, title]);
        box.addEventListener("change", () => {
          if (box.checked) ticked.add(title);
          else ticked.delete(title);
          follow();
        });
      }
    }
    const foot = this.contentEl.createDiv("vam-suggest-foot");
    const add = foot.createEl("button", { cls: "mod-cta", attr: { type: "button" } });
    add.addEventListener("click", () => {
      this.close();
      this.actions.add(this.groups.map(({ id, titles }) => ({ id, titles: titles.filter(this.isTicked(id)) })));
    });
    suggestionButton(foot, "", t("ui.suggested_cards_drop_all"), false, () => {
      this.close();
      this.actions.dismiss(this.groups);
    });
    const follow = (): void => {
      const count = [...this.ticked.values()].reduce((sum, { size }) => sum + size, 0);
      add.setText(t("ui.suggested_cards_add_0", count));
      add.disabled = !count;
      every.checked = count === total;
      every.indeterminate = count > 0 && count < total;
    };
    every.addEventListener("change", () => {
      for (const [box, ticked, title] of boxes) {
        box.checked = every.checked;
        if (every.checked) ticked.add(title);
        else ticked.delete(title);
      }
      follow();
    });
    follow();
  }
  onClose(): void {
    this.contentEl.empty();
  }
  private isTicked(id: string): (title: string) => boolean {
    return title => this.ticked.get(id)!.has(title);
  }
  private tick(label: HTMLElement, text: string): HTMLInputElement {
    const box = label.createEl("input", { type: "checkbox" });
    box.checked = true;
    label.createSpan({ text, attr: { dir: "auto" } });
    return box;
  }
}
