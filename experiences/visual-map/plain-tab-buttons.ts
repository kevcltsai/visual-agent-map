// The buttons of a set of tabs: the original, each tab with what a rewrite of it would write, and ⋯ (＋換語氣 while there is no tab yet).
// A tree has them as bookmarks in a column (plain-tab-bar.ts), a picture being read in a row over its text (picture-tones.ts).
import { Menu, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import type { PlainTab } from "../../core/plain-language/tabs";
import type { PlainTemplateStore } from "../../ui/plain-templates-list";
import { PlainTabModal } from "./plain-tab-modal";
import type { PlainTabDraft } from "./plain-view";
import { stepOf } from "./plain-tab-column";

/** The tabs of the trees (plain-view.ts), or those of the pictures. `id`: the tree or the picture. */
export interface TabSource {
  tabsOf(id: string): PlainTab[];
  activeTab(id: string): string | undefined;
  /** The cards a rewrite of `tab` would write now. */
  outdated(id: string, tab: PlainTab): { cards: string[]; owed: boolean; first: boolean };
  select(id: string, tabId: string | null): Promise<void>;
  afterPaint(): Promise<void>;
  /** The tab with the name the user gave it, for the dialog. */
  stored(id: string, tabId: string): PlainTab | undefined;
  /** There is room for another tab. */
  mayAdd(id: string): boolean;
  addTab(id: string, draft: PlainTabDraft): Promise<void>;
  editTab(id: string, tabId: string, draft: PlainTabDraft): Promise<void>;
  deleteTab(id: string, tabId: string): Promise<void>;
}
export interface PlainTabButtonsHost {
  app(): App;
  source(): TabSource;
  /** The templates the tab dialog offers and edits (the settings' list, in order). */
  templates(): PlainTemplateStore;
  /** False while the map cannot be changed or while something runs on it. */
  editable(): boolean;
  /** Rewrites the tab that shows: the cards it still needs, or with `all` every card again (what the user edited stays). */
  rewrite(id: string, all: boolean): void;
  /** How many cards a rewrite of `tab` would write now. */
  pending(id: string, tab: PlainTab): Promise<number>;
  /** True while a tab of this tree or picture is being rewritten. */
  rewriting(id: string): boolean;
  /** True while any tab is being rewritten. */
  running(): boolean;
  /** The title of a card, for the list of what a rewrite writes. */
  title(id: string): string;
  /** Stops the rewrite. */
  stopRewrite(): void;
}

/** So many cards are named on a bookmark's update button; the rest are counted. */
const NAMED = 5;
/** A collapsed column opens under the pointer: a click this soon after it came only opens it. */
const OPENING_MS = 400;

/** What a rewrite of a tab would write, said on the button above its name. */
export interface Update {
  text: string;
  why: string;
}

export class PlainTabButtons {
  /** When the pointer came onto each column. */
  private readonly entered = new WeakMap<HTMLElement, number>();
  private starting = false;
  constructor(
    private readonly host: PlainTabButtonsHost,
    /** Where the buttons of this tree or picture stand now. */
    private readonly barOf: (id: string) => HTMLElement | null | undefined
  ) {}

  /** The pointer came onto the column. */
  came(bar: HTMLElement, event: PointerEvent): void {
    this.entered.set(bar, event.timeStamp);
  }

  /** What each tab still needs; null while the map cannot be changed, while a tab is rewritten, or when the tab has every card. */
  updates(id: string): Array<Update | null> {
    return this.host
      .source()
      .tabsOf(id)
      .map(tab => this.update(id, tab));
  }
  private update(rootId: string, tab: PlainTab): Update | null {
    if (!this.host.editable() || this.host.running()) return null;
    const { cards, owed, first } = this.host.source().outdated(rootId, tab);
    if (!cards.length) return null;
    const named = cards
      .slice(0, NAMED)
      .map(id => this.host.title(id))
      .join(t("ui.list_separator"));
    const list = cards.length > NAMED ? t("ui.plain_cards_more_0_1", named, cards.length) : named;
    return {
      text: t(first ? "ui.plain_write_0" : "ui.plain_update_0", cards.length),
      why: t(first ? "ui.plain_write_cards_0" : owed ? "ui.plain_owed_cards_0" : "ui.plain_update_cards_0", list)
    };
  }

  /** Shows the tab and writes the cards it still needs; a second press while that starts does nothing. */
  private async press(rootId: string, tabId: string): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      await this.host.source().select(rootId, tabId);
      if (this.host.editable()) this.host.rewrite(rootId, false);
    } finally {
      this.starting = false;
    }
  }

  private updateButton(bar: HTMLElement, rootId: string, tabId: string, cls: string, update: Update): void {
    const button = bar.createEl("button", {
      cls: `vam-plain-update ${cls}`,
      attr: { "aria-label": `${update.text} · ${update.why}`, type: "button" }
    });
    // The number stands upright in the vertical label (styles.css).
    for (const part of update.text.split(/(\d+)/).filter(Boolean))
      button.createSpan({ cls: /^\d+$/.test(part) ? "vam-plain-num" : "vam-plain-word", text: part });
    button.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    });
    button.addEventListener("click", event => {
      event.stopPropagation();
      const came = this.entered.get(bar);
      // detail 0: Enter or Space. A click that lands on the thin strip as it opens was not aimed at the button.
      const opening = came !== undefined && event.timeStamp - came < OPENING_MS;
      if (opening && event.detail && bar.classList.contains("is-narrow")) return;
      void this.press(rootId, tabId);
    });
  }

  /** `after`: the button that writes stands behind its tab, not over it. */
  fill(bar: HTMLElement, rootId: string, updates: ReadonlyArray<Update | null>, after = false): void {
    const view = this.host.source();
    const tabs = view.tabsOf(rootId);
    const active = view.activeTab(rootId) ?? "";
    bar.empty();
    const ids = [null, ...tabs.map(item => item.id)];
    const tab = (label: string, id: string | null, colour: number): void => {
      const on = (id ?? "") === active;
      const update = id ? updates[colour - 1] : null;
      const write = (): void => {
        if (id && update) this.updateButton(bar, rootId, id, `vam-plain-c${colour}${on ? " is-active" : ""}`, update);
      };
      if (!after) write();
      const button = bar.createEl("button", {
        cls: `vam-plain-tab vam-plain-c${colour}${on ? " is-active" : ""}`,
        attr: {
          role: "tab",
          "aria-selected": String(on),
          "aria-label": label,
          tabindex: on ? "0" : "-1",
          type: "button"
        }
      });
      button.createSpan({ cls: "vam-plain-label", text: label });
      button.addEventListener("click", event => {
        event.stopPropagation();
        void view.select(rootId, id);
      });
      button.addEventListener("keydown", event => {
        const next = stepOf(event, colour, ids.length);
        if (next !== null) void this.choose(rootId, ids[next], next);
      });
      if (after) write();
    };
    const shown = tabs.find(item => item.id === active);
    tab(t("ui.plain_tab_original"), null, 0);
    tabs.forEach((item, i) => tab(item.name, item.id, i + 1));
    if (!this.host.editable()) return;
    if (!tabs.length && !this.host.rewriting(rootId)) {
      // Nothing to choose yet: the button says what it does and opens the dialog, so ⋯ with its one entry is not needed.
      const first = bar.createEl("button", {
        cls: "vam-plain-more vam-plain-first",
        attr: { "aria-label": t("ui.plain_dialog_add_title"), type: "button" }
      });
      first.createSpan({ cls: "vam-plain-label", text: t("ui.plain_first_add") });
      first.addEventListener("click", event => {
        event.stopPropagation();
        void this.add(rootId);
      });
      return;
    }
    const more = bar.createEl("button", {
      cls: "vam-plain-more",
      text: "⋯",
      attr: { "aria-label": t("ui.plain_more"), type: "button" }
    });
    more.addEventListener("click", event => {
      event.stopPropagation();
      void this.openMenu(event, rootId, shown, bar);
    });
  }

  /**
   * The ⋯ of a bookmark. On a tab its first entry rewrites that tab: 改寫這頁 with the number of cards it would write (a new tab's
   * first rewrite too), 重新改寫這頁 when every card is up to date; while it runs, 停止改寫 in its place.
   */
  private async openMenu(
    event: MouseEvent,
    rootId: string,
    shown: PlainTab | undefined,
    bar: HTMLElement
  ): Promise<void> {
    const view = this.host.source();
    const menu = new Menu();
    const add = (title: string, icon: string, run: () => void): void =>
      void menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(run));
    // The stop is offered on every bookmark of the tree, the original too, so a run is never left without one.
    if (this.host.rewriting(rootId)) add(t("ui.plain_rewrite_stop"), "square", () => this.host.stopRewrite());
    else if (shown) {
      const pending = await this.host.pending(rootId, shown).catch(() => 0);
      if (pending) add(t("ui.plain_menu_rewrite_0", pending), "pen-line", () => this.host.rewrite(rootId, false));
      else add(t("ui.plain_menu_rewrite_again"), "refresh-cw", () => this.host.rewrite(rootId, true));
    }
    add(t("ui.plain_menu_add"), "plus", () => void this.add(rootId));
    if (shown) {
      add(t("ui.plain_menu_settings"), "settings", () => void this.edit(rootId, shown.id));
      add(t("ui.plain_menu_delete"), "trash", () => void view.deleteTab(rootId, shown.id));
    }
    bar.addClass("is-menu-open");
    menu.onHide(() => bar.removeClass("is-menu-open"));
    menu.showAtMouseEvent(event);
  }

  /** A tab chosen with the arrows keeps the keyboard on its bookmark, which the repaint made anew. */
  private async choose(rootId: string, tabId: string | null, at: number): Promise<void> {
    await this.host.source().select(rootId, tabId);
    await this.host.source().afterPaint();
    const button = this.barOf(rootId)?.querySelectorAll<HTMLElement>(".vam-plain-tab")[at];
    button?.focus?.({ preventScroll: true });
  }

  private ask(stored?: PlainTab): Promise<PlainTabDraft | null> {
    return new Promise(resolve => new PlainTabModal(this.host.app(), stored, this.host.templates(), resolve).open());
  }

  private async add(rootId: string): Promise<void> {
    if (!this.host.editable()) return;
    if (!this.host.source().mayAdd(rootId)) return void new Notice(t("ui.plain_tab_limit"));
    const answer = await this.ask();
    if (answer) await this.host.source().addTab(rootId, answer);
  }

  private async edit(rootId: string, tabId: string): Promise<void> {
    if (!this.host.editable()) return;
    const source = this.host.source();
    const answer = await this.ask(source.stored(rootId, tabId));
    if (answer) await source.editTab(rootId, tabId, answer);
  }
}

export interface TabRow {
  paint(into: HTMLElement, id: string): void;
  /** Another text whenever the buttons would be other ones. */
  stamp(id: string): string;
  /** One of its tabs is being rewritten: the cards carry marks of it. */
  rewriting(id: string): boolean;
}
/** The same buttons in a row: drawn anew into whatever stands over the text now. */
export function tabRow(host: PlainTabButtonsHost): TabRow {
  let bar: HTMLElement | null = null;
  const buttons = new PlainTabButtons(host, () => bar);
  return {
    paint: (into, id) => {
      bar = into.createDiv({ cls: "vam-plain-row", attr: { role: "tablist", "aria-label": t("ui.plain_tabs_label") } });
      // In a row only the tone that shows says what it still needs: with four of them there is no room for more.
      const tabs = host.source().tabsOf(id);
      const active = host.source().activeTab(id);
      buttons.fill(
        bar,
        id,
        buttons.updates(id).map((update, i) => (tabs[i].id === active ? update : null)),
        true
      );
    },
    rewriting: id => host.rewriting(id),
    stamp: id => JSON.stringify([host.editable(), host.rewriting(id), buttons.updates(id)])
  };
}
