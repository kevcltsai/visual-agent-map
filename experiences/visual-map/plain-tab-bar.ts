import { Menu, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { PLAIN_TABS_MAX, type PlainTab } from "../../core/plain-language/tabs";
import type { PlainTemplate } from "../../core/plain-language/templates";
import { PlainTabModal } from "./plain-tab-modal";
import type { PlainTabDraft, PlainView } from "./plain-view";
import { placeMarks, roomAt, type Box } from "./plain-tab-place";
import type { Zone } from "./tree-zones";

export interface PlainTabBarHost {
  app(): App;
  plainView(): PlainView;
  /** The templates the tab dialog offers (the settings' list, in order). */
  templates(): readonly PlainTemplate[];
  /** Opens the template list on the settings page. */
  manageTemplates(): void;
  /** False while the map cannot be changed or while something runs on it. */
  editable(): boolean;
  /** Rewrites the tab a tree shows: the cards it still needs, or with `all` every card again (what the user edited stays). */
  rewrite(rootId: string, all: boolean): void;
  /** How many cards of the tree a rewrite of `tab` would write now. */
  pending(rootId: string, tab: PlainTab): Promise<number>;
  /** True while this tree's tab is being rewritten. */
  rewriting(rootId: string): boolean;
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

/**
 * The bookmarks of each tree (question tree or knowledge tree), a column beside it: the first is the tree as it is stored, the others are the same
 * tree in another tone; ⋯ adds a tab and, on a tab, changes, rewrites or deletes it. They live on the stage (cards' tool
 * rows and popovers stay above them) but keep their size at any zoom, and follow the screen so one is in reach anywhere.
 */
export class PlainTabBar {
  private layer: HTMLElement | null = null;
  private zones: readonly Zone[] = [];
  private readonly bars = new Map<string, HTMLElement>();
  private readonly lines = new Map<string, HTMLElement>();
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

  paint(zones: readonly Zone[]): void {
    const layer = this.layer;
    if (!layer) return;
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
        this.bars.set(zone.rootId, bar);
      }
      const tabs = view.tabsOf(zone.rootId);
      const active = view.activeTab(zone.rootId) ?? "";
      const outdated = tabs.map(tab => view.outdated(zone.rootId, tab.id));
      const signature = JSON.stringify([tabs.map(tab => [tab.id, tab.name]), outdated, active, this.host.editable()]);
      if (bar.dataset.signature === signature) continue;
      bar.dataset.signature = signature;
      this.fill(bar, zone.rootId, tabs, active);
    }
    this.place();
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

  private fill(bar: HTMLElement, rootId: string, tabs: readonly PlainTab[], active: string): void {
    const view = this.host.plainView();
    bar.empty();
    const ids = [null, ...tabs.map(item => item.id)];
    const tab = (label: string, id: string | null, colour: number): void => {
      const on = (id ?? "") === active;
      const outdated = id ? view.outdated(rootId, id) : 0;
      const button = bar.createEl("button", {
        cls: `vam-plain-tab vam-plain-c${colour}${on ? " is-active" : ""}${outdated ? " is-outdated" : ""}`,
        attr: {
          role: "tab",
          "aria-selected": String(on),
          "aria-label": outdated ? `${label} · ${t("ui.plain_outdated_0", outdated)}` : label,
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
    const button = this.bars.get(rootId)?.querySelectorAll<HTMLElement>("button")[at];
    button?.focus?.({ preventScroll: true });
  }

  private ask(rootId: string, tabId?: string): Promise<PlainTabDraft | null> {
    const stored = tabId
      ? this.host
          .plainView()
          .tabsOf(rootId)
          .find(item => item.id === tabId)
      : undefined;
    return new Promise(resolve =>
      new PlainTabModal(
        this.host.app(),
        stored,
        this.host.templates(),
        () => this.host.manageTemplates(),
        resolve
      ).open()
    );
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
