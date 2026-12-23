import { Menu, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { PLAIN_TABS_MAX, type PlainTab } from "../../core/plain-language/tabs";
import type { PlainTemplateStore } from "../../ui/plain-templates-list";
import { PlainTabModal } from "./plain-tab-modal";
import type { PlainTabDraft, PlainView } from "./plain-view";
import { placeMarks, roomAt, type Box } from "./plain-tab-place";
import type { Zone } from "./tree-zones";

export interface PlainTabBarHost {
  app(): App;
  plainView(): PlainView;
  /** The templates the tab dialog offers and edits (the settings' list, in order). */
  templates(): PlainTemplateStore;
  /** False while the map cannot be changed or while something runs on it. */
  editable(): boolean;
  /** Rewrites the tab a tree shows: the cards it still needs, or with `all` every card again (what the user edited stays). */
  rewrite(rootId: string, all: boolean): void;
  /** How many cards of the tree a rewrite of `tab` would write now. */
  pending(rootId: string, tab: PlainTab): Promise<number>;
  /** True while this tree's tab is being rewritten. */
  rewriting(rootId: string): boolean;
  /** True while any tab is being rewritten. */
  running(): boolean;
  /** The title of a card, for the list of what a rewrite writes. */
  title(id: string): string;
  /** Stops the rewrite. */
  stopRewrite(): void;
  /** The canvas and where it looks; null when there is none. */
  view(): { el: HTMLElement; x: number; y: number; zoom: number } | null;
}

/** The floating controls on the canvas a bookmark keeps clear of. */
const CONTROLS = [
  ".vam-map-tools",
  ".vam-zoom-controls",
  ".vam-exit-focus",
  ".vam-branch-focus",
  ".vam-chat-added-hint",
  ".vam-selection-bar"
];
/** Below the zone's rounded corners, where the line in the shown tab's colour starts and ends. */
const LINE_INSET = 18;
/** So many cards are named on a bookmark's update button; the rest are counted. */
const NAMED = 5;
/** A collapsed column opens under the pointer: a click this soon after it came only opens it. */
const OPENING_MS = 400;

/** What a rewrite of a tab would write, said on the button above its name. */
interface Update {
  text: string;
  why: string;
}

/**
 * The bookmarks of each tree (question tree or knowledge tree), a column beside it: the first is the tree as it is stored, the others are the same
 * tree in another tone; with none yet, ＋換語氣 adds the first; then
 * ⋯ adds a tab and, on a tab, changes, rewrites or deletes it. They live on the stage (cards' tool
 * rows and popovers stay above them) but keep their size at any zoom, and follow the screen so one is in reach anywhere.
 */
export class PlainTabBar {
  private layer: HTMLElement | null = null;
  private zones: readonly Zone[] = [];
  private readonly bars = new Map<string, HTMLElement>();
  private readonly lines = new Map<string, HTMLElement>();
  /** When the pointer came onto each column. */
  private readonly entered = new WeakMap<HTMLElement, number>();
  private starting = false;
  /** The canvas changes width when a panel opens beside it. */
  private resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.place());
  constructor(private readonly host: PlainTabBarHost) {}

  mount(stage: HTMLElement): void {
    this.layer = stage.createDiv("vam-plain-tabs");
    this.zones = [];
    this.bars.clear();
    this.lines.clear();
    this.resized?.disconnect();
    const canvas = this.host.view()?.el;
    if (canvas) this.resized?.observe(canvas);
  }

  paint(areas: readonly Zone[]): void {
    const layer = this.layer;
    if (!layer) return;
    // A book tree has no plain-language tabs.
    const zones = areas.filter(zone => zone.kind !== "book");
    const view = this.host.plainView();
    this.zones = zones;
    for (const [id, bar] of [...this.bars])
      if (!zones.some(zone => zone.rootId === id)) {
        bar.remove();
        this.bars.delete(id);
        this.lines.get(id)?.remove();
        this.lines.delete(id);
      }
    for (const zone of zones) {
      let bar = this.bars.get(zone.rootId);
      if (!bar) {
        this.lines.set(zone.rootId, layer.createDiv("vam-plain-line"));
        bar = layer.createDiv("vam-plain-bar");
        bar.setAttr("role", "tablist");
        bar.setAttr("aria-orientation", "vertical");
        bar.setAttr("aria-label", t("ui.plain_tabs_label"));
        for (const type of ["pointerdown", "mousedown", "dblclick"])
          bar.addEventListener(type, event => event.stopPropagation());
        this.openForKeyboard(bar);
        const column = bar;
        bar.addEventListener("pointerenter", event => this.entered.set(column, event.timeStamp));
        this.bars.set(zone.rootId, bar);
      }
      const tabs = view.tabsOf(zone.rootId);
      const active = view.activeTab(zone.rootId) ?? "";
      const updates = tabs.map(tab => this.update(zone.rootId, tab));
      const signature = JSON.stringify([tabs.map(tab => [tab.id, tab.name]), updates, active, this.host.editable()]);
      if (bar.dataset.signature === signature) continue;
      bar.dataset.signature = signature;
      this.fill(bar, zone.rootId, tabs, active, updates);
    }
    this.place();
  }

  /** Draws the bookmarks again where they stand: a number on them changed. */
  refresh(): void {
    this.paint(this.zones);
  }

  /** None while the map cannot be changed, while a tab is rewritten, or when the tab has every card. */
  private update(rootId: string, tab: PlainTab): Update | null {
    if (!this.host.editable() || this.host.running()) return null;
    const { cards, owed, first } = this.host.plainView().outdated(rootId, tab);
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
      await this.host.plainView().select(rootId, tabId);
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

  /** Moves the bookmarks to where the screen now is: after a paint, a pan, a zoom or a resize. */
  place(): void {
    const view = this.host.view();
    if (!view || !this.zones.length) return;
    const { el, x, y, zoom } = view;
    const canvas = el.getBoundingClientRect?.();
    if (!canvas || !el.clientWidth) return;
    const root = el.closest?.<HTMLElement>(".vam-view");
    const boxOf = (selector: string): Box[] => {
      const rect = root?.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return [];
      return [
        {
          left: rect.left - canvas.left,
          top: rect.top - canvas.top,
          right: rect.right - canvas.left,
          bottom: rect.bottom - canvas.top
        }
      ];
    };
    // On a narrow screen the card panel lies over the canvas: what is left of it is the canvas that can be seen.
    const panel = boxOf(".vam-inspector")[0];
    const width = panel && panel.left < el.clientWidth ? Math.max(0, panel.left) : el.clientWidth;
    const controls = CONTROLS.flatMap(boxOf);
    const trees = this.zones.map(zone => ({
      left: x + zone.rect.x * zoom,
      top: y + zone.rect.y * zoom,
      right: x + (zone.rect.x + zone.rect.w) * zoom,
      bottom: y + (zone.rect.y + zone.rect.h) * zoom
    }));
    const bars = this.zones.map(zone => this.bars.get(zone.rootId)!);
    // A short window: the bookmarks shrink, their names cut.
    const [top, bottom] = roomAt(width - 42, 42, el.clientHeight, controls);
    for (const bar of bars) {
      bar.style.maxHeight = `${Math.max(0, bottom - top)}px`;
      // Still too tall with the names cut: the buttons give up their room for a name, so none ends up under a control.
      bar.toggleClass("is-tight", false);
      if (bar.scrollHeight > bar.offsetHeight + 1) bar.toggleClass("is-tight", true);
    }
    const sizes = bars.map(bar => ({ width: bar.offsetWidth || 42, height: bar.offsetHeight || 0 }));
    const places = placeMarks(trees, sizes, { width, height: el.clientHeight }, controls);
    this.zones.forEach((zone, i) => {
      const bar = bars[i],
        at = places[i];
      bar.style.visibility = at ? "" : "hidden";
      if (at) {
        bar.toggleClass("is-edge", at.edge);
        bar.toggleClass("is-narrow", !!at.narrow);
        bar.style.left = `${(at.x - x) / zoom}px`;
        bar.style.top = `${(at.y - y) / zoom}px`;
        bar.style.transform = `scale(${1 / zoom})`;
      }
      const line = this.lines.get(zone.rootId)!;
      const active = this.host.plainView().activeTab(zone.rootId);
      const colour =
        this.host
          .plainView()
          .tabsOf(zone.rootId)
          .findIndex(tab => tab.id === active) + 1;
      line.className = `vam-plain-line vam-plain-c${colour}`;
      line.style.left = `${zone.rect.x + zone.rect.w - 5 / zoom}px`;
      line.style.top = `${zone.rect.y + LINE_INSET}px`;
      line.style.width = `${5 / zoom}px`;
      line.style.height = `${Math.max(0, zone.rect.h - 2 * LINE_INSET)}px`;
    });
  }

  private fill(
    bar: HTMLElement,
    rootId: string,
    tabs: readonly PlainTab[],
    active: string,
    updates: ReadonlyArray<Update | null>
  ): void {
    const view = this.host.plainView();
    bar.empty();
    const ids = [null, ...tabs.map(item => item.id)];
    const tab = (label: string, id: string | null, colour: number): void => {
      const on = (id ?? "") === active;
      const update = id ? updates[colour - 1] : null;
      if (id && update) this.updateButton(bar, rootId, id, `vam-plain-c${colour}${on ? " is-active" : ""}`, update);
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
        const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
        // The map's own keys (arrows between cards, Space to fold) are not for a bookmark.
        if (step || event.key === "Enter" || event.key === " ") event.stopPropagation();
        if (!step) return;
        event.preventDefault();
        const next = (colour + step + ids.length) % ids.length;
        return void this.choose(rootId, ids[next], next);
      });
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
   * A narrow column (styles.css) opens for the keyboard, not for focus alone: a button clicked with the mouse keeps the focus,
   * and the column would stay over the next tree after the pointer left.
   */
  private openForKeyboard(bar: HTMLElement): void {
    bar.addEventListener("focusin", event =>
      bar.toggleClass("is-keyboard", !!(event.target as HTMLElement).matches?.(":focus-visible"))
    );
    bar.addEventListener("keydown", () => bar.addClass("is-keyboard"));
    bar.addEventListener("pointerdown", () => bar.removeClass("is-keyboard"));
    // Only when the focus leaves the column: between its own buttons, closing it would hide ⋯ before ⋯ gets the focus.
    bar.addEventListener("focusout", event => {
      if (!bar.contains(event.relatedTarget as Node | null)) bar.removeClass("is-keyboard");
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
    const view = this.host.plainView();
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
    await this.host.plainView().select(rootId, tabId);
    await this.host.plainView().afterPaint();
    const button = this.bars.get(rootId)?.querySelectorAll<HTMLElement>(".vam-plain-tab")[at];
    button?.focus?.({ preventScroll: true });
  }

  private ask(rootId: string, tabId?: string): Promise<PlainTabDraft | null> {
    const stored = tabId
      ? this.host
          .plainView()
          .tabsOf(rootId)
          .find(item => item.id === tabId)
      : undefined;
    return new Promise(resolve => new PlainTabModal(this.host.app(), stored, this.host.templates(), resolve).open());
  }

  private async add(rootId: string): Promise<void> {
    if (!this.host.editable()) return;
    if (this.host.plainView().tabsOf(rootId).length >= PLAIN_TABS_MAX) return void new Notice(t("ui.plain_tab_limit"));
    const answer = await this.ask(rootId);
    if (answer) await this.host.plainView().addTab(rootId, answer);
  }

  private async edit(rootId: string, tabId: string): Promise<void> {
    if (!this.host.editable()) return;
    const answer = await this.ask(rootId, tabId);
    if (answer) await this.host.plainView().editTab(rootId, tabId, answer);
  }
}
