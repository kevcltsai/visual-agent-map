import { Menu, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { PLAIN_TABS_MAX } from "../../core/plain-language/tabs";
import { PlainTabModal } from "./plain-tab-modal";
import type { PlainTabDraft, PlainView } from "./plain-view";
import { ZONE_PAD, type Zone } from "./tree-zones";

export interface PlainTabBarHost {
  app(): App;
  plainView(): PlainView;
  /** False while the map cannot be changed or while something runs on it. */
  editable(): boolean;
  /** Writes every card of the tab a tree shows again (what the user edited stays). */
  rewriteAgain(rootId: string): void;
}

/**
 * "Knowledge tree  Original | <tab> … ⋯" on the corner of each knowledge tree's area: the first tab is the tree as it is stored, the others are the
 * same tree in another tone; ⋯ adds a tab and, on a tab, changes, rewrites or deletes it.
 */
export class PlainTabBar {
  private layer: HTMLElement | null = null;
  private readonly bars = new Map<string, HTMLElement>();
  constructor(private readonly host: PlainTabBarHost) {}

  mount(stage: HTMLElement): void {
    this.layer = stage.createDiv("vam-plain-tabs");
    this.bars.clear();
  }

  paint(zones: readonly Zone[]): void {
    const layer = this.layer;
    if (!layer) return;
    const view = this.host.plainView();
    const knowledge = zones.filter(zone => zone.kind === "knowledge");
    for (const [id, bar] of [...this.bars])
      if (!knowledge.some(zone => zone.rootId === id)) {
        bar.remove();
        this.bars.delete(id);
      }
    for (const zone of knowledge) {
      let bar = this.bars.get(zone.rootId);
      if (!bar) {
        bar = layer.createDiv("vam-plain-bar");
        bar.setAttr("role", "tablist");
        bar.setAttr("aria-label", t("ui.plain_tabs_label"));
        for (const type of ["pointerdown", "mousedown", "dblclick"])
          bar.addEventListener(type, event => event.stopPropagation());
        this.bars.set(zone.rootId, bar);
      }
      bar.style.left = `${zone.rect.x + ZONE_PAD}px`;
      bar.style.top = `${zone.rect.y + 4}px`;
      const tabs = view.tabsOf(zone.rootId);
      const active = view.activeTab(zone.rootId) ?? "";
      const signature = JSON.stringify([tabs.map(tab => [tab.id, tab.name]), active, this.host.editable()]);
      if (bar.dataset.signature === signature) continue;
      bar.dataset.signature = signature;
      this.fill(bar, zone.rootId, tabs, active);
    }
  }

  private fill(
    bar: HTMLElement,
    rootId: string,
    tabs: ReadonlyArray<{ id: string; name: string }>,
    active: string
  ): void {
    const view = this.host.plainView();
    bar.empty();
    const tab = (label: string, id: string | null): void => {
      const on = (id ?? "") === active;
      const button = bar.createEl("button", {
        cls: `vam-plain-tab${on ? " is-active" : ""}`,
        text: label,
        attr: { role: "tab", "aria-selected": String(on), type: "button" }
      });
      button.addEventListener("click", event => {
        event.stopPropagation();
        void view.select(rootId, id);
      });
    };
    // The tree's name stays a label beside the tabs (the area's own text is hidden under the bar); it is not a tab.
    bar.createSpan({ cls: "vam-plain-tree-name", text: t("ui.tree_kind_topdown") });
    tab(t("ui.plain_tab_original"), null);
    const shown = tabs.find(item => item.id === active);
    for (const item of tabs) tab(item.name, item.id);
    if (!this.host.editable()) return;
    const more = bar.createEl("button", {
      cls: "vam-plain-more",
      text: "⋯",
      attr: { "aria-label": t("ui.plain_more"), title: t("ui.plain_more"), type: "button" }
    });
    more.addEventListener("click", event => {
      event.stopPropagation();
      const menu = new Menu();
      const add = (title: string, icon: string, run: () => void): void =>
        void menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(run));
      add(t("ui.plain_menu_add"), "plus", () => void this.add(rootId));
      if (shown) {
        add(t("ui.plain_menu_settings"), "settings", () => void this.edit(rootId, shown.id));
        add(t("ui.plain_menu_rewrite_again"), "refresh-cw", () => this.host.rewriteAgain(rootId));
        add(t("ui.plain_menu_delete"), "trash", () => void view.deleteTab(rootId, shown.id));
      }
      menu.showAtMouseEvent(event);
    });
  }

  private ask(rootId: string, tabId?: string): Promise<PlainTabDraft | null> {
    const stored = tabId
      ? this.host
          .plainView()
          .tabsOf(rootId)
          .find(item => item.id === tabId)
      : undefined;
    return new Promise(resolve => new PlainTabModal(this.host.app(), stored, resolve).open());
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
