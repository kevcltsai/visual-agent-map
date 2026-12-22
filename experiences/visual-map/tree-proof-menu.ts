import { t } from "../../i18n";
import type { Menu } from "obsidian";
import { type MapDocument } from "../../map-model";
import { type MapCanvas } from "./map-canvas";
import { type MapWrite } from "./map-write";
import { type ResearchBar } from "./research-bar";
import { type MapSession } from "./session/map-session";
import { type TreePicker } from "./tree-picker";
import { type TreeProofControl } from "./tree-proof-control";

/** A menu title with its grey hint after it: a fragment in Obsidian, the title alone where none can be made. */
function withHint(title: string, hint?: string): string | DocumentFragment {
  if (!hint || typeof createFragment !== "function") return title;
  return createFragment(fragment => {
    fragment.appendText(title);
    fragment.createSpan({ cls: "vam-menu-hint", text: hint });
  });
}

/** What 全部校對's menu and tree picker need from the map view. */
export interface TreeProofMenuHost {
  session(): MapSession;
  treeProof(): TreeProofControl;
  researchBar(): ResearchBar;
  mapWrite(): MapWrite;
  mapCanvas(): MapCanvas;
  newMenu(): Menu;
  contentEl(): HTMLElement;
  render(): void;
  closed(): boolean;
}

/** The tree picker under 全部研究, and the arrow menu beside it. */
export class TreeProofMenu {
  /** The tree picker under 全部研究, with the roots ticked in it (their areas are marked). */
  treePicker: { mapId: string; pop: TreePicker; picked: ReadonlySet<string> } | null = null;
  constructor(private readonly host: TreeProofMenuHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /**
   * The arrow beside 全部研究: its three levels, 全部重新研究 and 全部校對 where the trees get areas and nothing runs (both can be pressed with
   * nothing changed), then 「研究設定…」 (the settings page: 上網研究 and 詳細摘要字數); the menu holds actions only. Without an `event`
   * it opens under `anchor` by itself; `roots` are trees picked already, which 全部重新研究 then takes without asking again.
   */
  openTreeProofMenu(event: MouseEvent | undefined, anchor: HTMLElement, roots?: readonly string[]): void {
    const menu = this.host.newMenu();
    const researchAll = this.host.researchBar().researchAllRunning();
    if (!researchAll)
      for (const level of this.host.researchBar().levelItems(anchor, roots))
        menu.addItem(item => item.setTitle(withHint(level.title, level.hint)).setIcon(level.icon).onClick(level.run));
    if (this.host.researchBar().proofOffered() && !researchAll) {
      menu.addSeparator();
      menu.addItem(item =>
        item
          .setTitle(t("ui.research_all_again"))
          .setIcon("refresh-cw")
          .onClick(() => this.host.researchBar().pressResearchAll(anchor, false, true, roots))
      );
      menu.addItem(item =>
        item
          .setTitle(withHint(this.host.treeProof().treeProofLabel(), t("ui.tree_proof_hint")))
          .setIcon("check-check")
          .onClick(() => this.host.researchBar().pressResearchAll(anchor, true))
      );
    }
    menu.addSeparator();
    const settings = this.host.researchBar().settingsItem();
    menu.addItem(item => item.setTitle(settings.title).setIcon(settings.icon).onClick(settings.run));
    if (event) return void menu.showAtMouseEvent(event);
    const box = anchor.getBoundingClientRect?.();
    menu.showAtPosition({ x: box?.left ?? 0, y: box?.bottom ?? 0 });
  }
  /** 全部校對 of the picked trees: the tags on the cards and the one undo step are its result. */
  async startTreeProof(roots?: readonly string[]): Promise<void> {
    await this.host.treeProof().startTreeProof(roots);
  }
  /** Puts the picker just under the visible one of the toolbar's 全部研究 button and ⋯, inside its host. */
  placeTreePicker(): void {
    const open = this.treePicker;
    if (!open) return;
    const anchor = this.host
      .researchBar()
      .researchAllButtons()
      .find(b => b.getBoundingClientRect().width > 0);
    if (anchor) open.pop.setAnchor(anchor);
    const box = anchor?.getBoundingClientRect();
    const area = open.pop.el.parentElement?.getBoundingClientRect?.();
    if (!box || !area) return;
    const width = open.pop.el.offsetWidth || 0;
    open.pop.el.style.left = `${Math.max(0, Math.round(Math.min(box.left - area.left, area.width - width)))}px`;
    open.pop.el.style.top = `${Math.round(box.bottom - area.top + 4)}px`;
  }
  /** Before a repaint: takes the picker out of the page; returns the control inside it that held the focus. */
  detachTreePicker(): HTMLElement | null {
    const active = this.host.contentEl()?.ownerDocument?.activeElement ?? null;
    const open = this.treePicker;
    if (!open) return null;
    const held = active && open.pop.el.contains(active) ? (active as HTMLElement) : null;
    open.pop.el.remove();
    return held;
  }
  /** After a repaint: puts the picker back under its button, or closes it when the map changed. */
  remountTreePicker(held: HTMLElement | null): void {
    const open = this.treePicker;
    if (!open) return;
    const overlay = this.host.contentEl()?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!this.map || this.map.id !== open.mapId || !overlay) {
      open.pop.close();
      return;
    }
    overlay.appendChild(open.pop.el);
    this.placeTreePicker();
    held?.focus();
  }
  /** Marks the areas of the trees ticked in the open picker (none marked when it is closed). */
  markPickedZones(): void {
    const picked = this.treePicker?.picked;
    for (const [rootId, els] of this.host.mapCanvas().zoneEls)
      els.rect.parentElement?.classList.toggle("is-picked", !!picked?.has(rootId));
  }
}
