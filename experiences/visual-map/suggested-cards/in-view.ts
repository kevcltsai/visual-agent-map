// The suggested cards of one open map: what is open, the list in the selected card, and the window for the whole map.
import type { App } from "obsidian";
import { t } from "../../../i18n";
import type { LevelView } from "../levels/level-view";
import type { PlainView } from "../plain-view";
import { SelectedCardList, type SelectedCardListHost } from "./selected-card-list";
import { SuggestedCards, type SuggestedCardsHost } from "./suggested-cards";
import { drawSuggestionFoot, drawSuggestionRows, suggestionButton } from "./suggestion-rows";
import { SuggestionsModal } from "./suggestions-modal";

export interface SuggestedInViewHost
  extends SuggestedCardsHost, Omit<SelectedCardListHost, "suggested" | "elsewhere" | "mapLayout" | "session"> {
  app: App;
  openModal(modal: SuggestionsModal): void;
  levels(): LevelView;
  plain(): PlainView;
  /** A search or a presentation decides what the map shows, or its notes are still being read. */
  busy(): boolean;
}

/** The AI's suggested cards that are still open: offered, added or dismissed. */
export class SuggestedInView {
  readonly cards: SuggestedCards;
  readonly list: SelectedCardList;
  constructor(private readonly host: SuggestedInViewHost) {
    this.cards = new SuggestedCards(host);
    this.list = new SelectedCardList({
      session: () => host.session(),
      selection: () => host.selection(),
      mapCanvas: () => host.mapCanvas(),
      mapLayout: () => host.mapLayout(),
      edgeLayer: () => host.edgeLayer(),
      canvasNodes: () => host.canvasNodes(),
      transform: () => host.transform(),
      legend: () => host.legend(),
      suggested: () => this.cards,
      elsewhere: id => host.levels().holds(id) || host.plain().holds(id) || host.busy()
    });
  }

  /** Opens the suggestions of the whole map; null when there are none. */
  opener(): (() => void) | null {
    return this.cards.all().length ? () => this.open() : null;
  }
  open(): void {
    this.host.openModal(
      new SuggestionsModal(this.host.app, this.cards.all(), {
        titleOf: id => this.host.session().notes.get(id)?.title ?? "",
        add: chosen => this.cards.add(chosen),
        dismiss: chosen => this.cards.dismiss(chosen)
      })
    );
  }
  /** The suggestions of the card being read, with the way to those of the whole map. */
  draw(root: HTMLElement, id: string, titles: readonly string[]): void {
    const actions = {
      add: (chosen: readonly string[]) => this.cards.add([{ id, titles: chosen }]),
      dismiss: (chosen: readonly string[]) => this.cards.dismiss([{ id, titles: chosen }])
    };
    const list = root.createDiv("vam-suggest-list");
    list.dataset.scroll = "suggested";
    drawSuggestionRows(list, titles, true, actions);
    const foot = root.createDiv("vam-suggest-foot");
    drawSuggestionFoot(foot, titles, actions);
    suggestionButton(foot, "", t("ui.suggested_cards_whole_map"), false, () => this.open());
    foot.lastElementChild?.classList.add("is-whole-map");
  }
  /** A drag is over: after what the drop writes, so the cards do not step aside for places that are about to change. */
  dragEnded(): void {
    if (this.list.holding) this.host.mapQueue().enqueue(async () => this.list.release());
  }
}
