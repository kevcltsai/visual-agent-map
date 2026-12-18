import { Menu, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { PLAIN_TABS_MAX } from "../../core/plain-language/tabs";
import { PlainTabModal, type PlainTabAnswer } from "./plain-tab-modal";
import type { PlainView } from "./plain-view";
import { ZONE_PAD, type Zone } from "./tree-zones";

export interface PlainTabBarHost {
  app(): App;
  plainView(): PlainView;
  /** False while the map cannot be changed or while something runs on it. */
  editable(): boolean;
}

/**
 * "Knowledge tree | Plain | +" on the corner of each knowledge tree's area: the first tab is the tree as it is stored, the others
 * are its 白話 tabs; the active one has a settings button (a double click on it opens the same dialog).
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
      const signature = JSON.stringify([
        tabs.map(tab => [tab.id, tab.name]),
        active,
        this.host.editable(),
        view.differing(zone.rootId).length,
        view.missing(zone.rootId).length
      ]);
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
    const tab = (label: string, id: string | null): HTMLElement => {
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
      return button;
    };
    // The first tab is the tree as it is (the original); the tree's own name is a label beside it, not a tab.
    bar.createSpan({ cls: "vam-plain-tree-name", text: t("ui.tree_kind_topdown") });
    tab(t("ui.plain_tab_original"), null);
    const activeTab = tabs.find(item => item.id === active);
    for (const item of tabs) {
      const button = tab(item.name, item.id);
      if (item.id === active) button.addEventListener("dblclick", () => void this.edit(rootId, item.id));
    }
    const differ = view.differing(rootId);
    if (differ.length) {
      const chip = bar.createEl("button", {
        cls: "vam-plain-differ",
        text: t("ui.plain_differ_0", differ.length),
        attr: { title: t("ui.plain_differ_hint"), type: "button" }
      });
      chip.addEventListener("click", event => {
        event.stopPropagation();
        const menu = new Menu();
        for (const card of differ.slice(0, 15)) menu.addItem(item => item.setTitle(card.title).setDisabled(true));
        if (activeTab && this.host.editable())
          menu.addItem(item =>
            item
              .setTitle(t("ui.plain_differ_redo_0", differ.length))
              .setIcon("refresh-cw")
              .onClick(
                () =>
                  void view.update(
                    rootId,
                    activeTab.id,
                    differ.map(card => card.id)
                  )
              )
          );
        menu.showAtMouseEvent(event);
      });
    }
    const missing = view.missing(rootId);
    if (missing.length) {
      const chip = bar.createEl("button", {
        cls: "vam-plain-differ vam-plain-missing",
        text: t("ui.plain_missing_0", missing.length),
        attr: { title: t("ui.plain_missing_hint"), type: "button" }
      });
      chip.addEventListener("click", event => {
        event.stopPropagation();
        const menu = new Menu();
        for (const card of missing.slice(0, 15))
          menu.addItem(item => item.setTitle(card.title).onClick(() => view.reveal(card.id)));
        if (activeTab && this.host.editable())
          menu.addItem(item =>
            item
              .setTitle(t("ui.plain_missing_retry_0", missing.length))
              .setIcon("refresh-cw")
              .onClick(
                () =>
                  void view.update(
                    rootId,
                    activeTab.id,
                    missing.map(card => card.id)
                  )
              )
          );
        menu.showAtMouseEvent(event);
      });
    }
    const more = bar.createEl("button", {
      cls: "vam-plain-more",
      text: "⋯",
      attr: { "aria-label": t("ui.plain_more"), title: t("ui.plain_more"), type: "button" }
    });
    more.addEventListener("click", event => {
      event.stopPropagation();
      const menu = new Menu();
      menu.addItem(item =>
        item
          .setTitle(t("ui.plain_menu_add"))
          .setIcon("plus")
          .onClick(() => void this.add(rootId))
      );
      if (activeTab) {
        menu.addItem(item =>
          item
            .setTitle(t("ui.plain_menu_update"))
            .setIcon("refresh-cw")
            .onClick(() => void view.update(rootId, activeTab.id))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.plain_menu_settings_0", activeTab.name))
            .setIcon("settings")
            .onClick(() => void this.edit(rootId, activeTab.id))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.plain_menu_delete_0", activeTab.name))
            .setIcon("trash")
            .onClick(() => void view.deleteTab(rootId, activeTab.id))
        );
      }
      menu.showAtMouseEvent(event);
    });
  }

  private ask(rootId: string, tabId?: string): Promise<PlainTabAnswer | null> {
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
    if (answer?.kind === "save") await this.host.plainView().addTab(rootId, answer.draft);
  }

  private async edit(rootId: string, tabId: string): Promise<void> {
    if (!this.host.editable()) return;
    const answer = await this.ask(rootId, tabId);
    const view = this.host.plainView();
    if (answer?.kind === "save") await view.editTab(rootId, tabId, answer.draft, answer.rewrite);
    else if (answer?.kind === "delete") await view.deleteTab(rootId, tabId);
  }
}
