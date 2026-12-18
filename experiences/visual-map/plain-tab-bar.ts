import { Notice, type App } from "obsidian";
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
    tab(t("ui.tree_kind_topdown"), null);
    for (const item of tabs) {
      const button = tab(item.name, item.id);
      if (item.id !== active) continue;
      button.addEventListener("dblclick", () => void this.edit(rootId, item.id));
      const gear = bar.createEl("button", {
        cls: "vam-plain-gear",
        text: "⚙",
        attr: { "aria-label": t("ui.plain_tab_settings"), type: "button" }
      });
      gear.addEventListener("click", event => {
        event.stopPropagation();
        void this.edit(rootId, item.id);
      });
    }
    const add = bar.createEl("button", {
      cls: "vam-plain-add",
      text: "＋",
      attr: { "aria-label": t("ui.plain_tab_add"), type: "button" }
    });
    add.addEventListener("click", event => {
      event.stopPropagation();
      void this.add(rootId);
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
