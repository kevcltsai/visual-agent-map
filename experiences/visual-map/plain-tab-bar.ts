import { t } from "../../i18n";
import { PlainTabButtons, type PlainTabButtonsHost } from "./plain-tab-buttons";
import { openForKeyboard, placeColumns, type ColumnCanvas } from "./plain-tab-column";
import type { PlainView } from "./plain-view";
import type { Zone } from "./tree-zones";

export interface PlainTabBarHost extends Omit<PlainTabButtonsHost, "source"> {
  plainView(): PlainView;
  /** The canvas and where it looks; null when there is none. */
  view(): { el: HTMLElement; x: number; y: number; zoom: number; place?: ColumnCanvas } | null;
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
  private readonly buttons: PlainTabButtons;
  /** The canvas changes width when a panel opens beside it. */
  private resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.place());
  constructor(private readonly host: PlainTabBarHost) {
    const source = { source: () => host.plainView() };
    this.buttons = new PlainTabButtons(Object.assign(Object.create(host) as PlainTabBarHost, source), id =>
      this.bars.get(id)
    );
  }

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
        openForKeyboard(bar);
        const column = bar;
        bar.addEventListener("pointerenter", event => this.buttons.came(column, event));
        this.bars.set(zone.rootId, bar);
      }
      const tabs = view.tabsOf(zone.rootId);
      const active = view.activeTab(zone.rootId) ?? "";
      const updates = this.buttons.updates(zone.rootId);
      const signature = JSON.stringify([tabs.map(tab => [tab.id, tab.name]), updates, active, this.host.editable()]);
      if (bar.dataset.signature === signature) continue;
      bar.dataset.signature = signature;
      this.buttons.fill(bar, zone.rootId, updates);
    }
    this.place();
  }

  /** Draws the bookmarks again where they stand: a number on them changed. */
  refresh(): void {
    this.paint(this.zones);
  }

  /** Moves the bookmarks to where the screen now is: after a paint, a pan, a zoom or a resize. */
  place(): void {
    const view = this.host.view();
    if (!view) return;
    const plain = this.host.plainView();
    placeColumns(
      view,
      this.zones.map(zone => ({
        rect: zone.rect,
        bar: this.bars.get(zone.rootId)!,
        line: this.lines.get(zone.rootId)!,
        colour: plain.tabsOf(zone.rootId).findIndex(tab => tab.id === plain.activeTab(zone.rootId)) + 1
      }))
    );
  }
}
