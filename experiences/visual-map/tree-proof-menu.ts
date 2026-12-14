import { t } from "../../i18n";
import type { Menu } from "obsidian";
import { type MapDocument, type MapNode } from "../../map-model";
import { joinCardUndo, reverseCardUndo, runCardUndo, type CardUndoItem } from "../../map-history";
import { type MapCanvas } from "./map-canvas";
import { type MapWrite } from "./map-write";
import { errorNotice } from "./note-style-picker";
import { type ResearchBar } from "./research-bar";
import { type MapSession } from "./session/map-session";
import { type TreePicker } from "./tree-picker";
import { type ProofState, type TreeProofControl } from "./tree-proof-control";
import { openTreeProofPanel } from "./tree-proof-panel";
import { type TreeProofResult } from "./tree-proof-run";

/** What 全部校對's menu, tree picker and result list need from the map view. */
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
  focusNode(node: MapNode): void;
  updateHistoryButtons(): void;
}

/** The tree picker under 全部研究, the arrow menu beside it and the result list 全部校對 leaves beside the map. */
export class TreeProofMenu {
  /** The tree picker under 全部研究, with the roots ticked in it (their areas are marked). */
  treePicker: { mapId: string; pop: TreePicker; picked: ReadonlySet<string> } | null = null;
  /** The control of the result panel that had the focus when a repaint took the panel out of the page. */
  private proofHeld: HTMLElement | null = null;
  constructor(private readonly host: TreeProofMenuHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /**
   * The arrow beside 全部研究: 全部重新研究 and 全部校對 where the trees get areas and nothing runs (both can be pressed with
   * nothing changed), then the four research switches, which apply to every research from the next one. Without an `event`
   * it opens under `anchor` by itself; `roots` are trees picked already, which 全部重新研究 then takes without asking again.
   */
  openTreeProofMenu(event: MouseEvent | undefined, anchor: HTMLElement, roots?: readonly string[]): void {
    const menu = this.host.newMenu();
    const researchAll = this.host.researchBar().researchAllRunning();
    if (this.host.researchBar().proofOffered() && !researchAll) {
      menu.addItem(item =>
        item
          .setTitle(t("ui.research_all_again"))
          .setIcon("refresh-cw")
          .onClick(() => this.host.researchBar().pressResearchAll(anchor, false, true, roots))
      );
      menu.addItem(item =>
        item
          .setTitle(this.host.treeProof().treeProofLabel())
          .setIcon("check-check")
          .onClick(() => this.host.researchBar().pressResearchAll(anchor, true))
      );
      menu.addSeparator();
    }
    menu.addItem(item => item.setTitle(t("ui.research_switches_scope")).setDisabled(true));
    for (const entry of this.host.researchBar().switchItems())
      menu.addItem(item => {
        item.setTitle(entry.title).setIcon(entry.icon).setChecked(entry.checked).onClick(entry.toggle);
        if (entry.disabled) item.setDisabled(true);
      });
    if (event) return void menu.showAtMouseEvent(event);
    const box = anchor.getBoundingClientRect?.();
    menu.showAtPosition({ x: box?.left ?? 0, y: box?.bottom ?? 0 });
  }
  /** 全部校對 of the picked trees, then its result list beside the map. */
  async startTreeProof(roots?: readonly string[]): Promise<void> {
    const done = await this.host.treeProof().startTreeProof(roots);
    if (!done) return;
    try {
      this.showTreeProofResult(done.state, done.result, done.items, done.step, done.titleOf);
    } catch (error) {
      errorNotice(error);
    }
  }
  /** The result list beside the map. 全部復原 takes the run's changes back as one step, which can itself be undone. */
  private showTreeProofResult(
    state: ProofState,
    result: TreeProofResult,
    items: readonly CardUndoItem[],
    step: ReturnType<typeof joinCardUndo> | null,
    titleOf: (id: string) => string
  ): void {
    const host = this.host.contentEl().querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.host.contentEl();
    // Where the focus was (a card of the map): it goes back there when the panel closes.
    const returnTo = (host.ownerDocument?.activeElement as HTMLElement | null | undefined) ?? null;
    state.panel = openTreeProofPanel(host, {
      result,
      titleOf,
      onUndo: async () => {
        const { done, skipped } = await runCardUndo(items);
        if (step && done.length) {
          this.host.session().history.remove(step);
          this.host.session().history.pushSolo(joinCardUndo(done.map(reverseCardUndo), t("ui.tree_proof_all")));
          this.host.updateHistoryButtons();
        }
        await this.host.mapWrite().hydrate();
        this.host.render();
        if (!done.length && items.length) throw new Error("nothing could be undone");
        return [...new Set(skipped)];
      },
      onFocusCard: id => {
        const node = this.map?.nodes.find(item => item.id === id);
        if (node) this.host.focusNode(node);
      },
      onClose: () => {
        if (this.host.treeProof().proof !== state) return;
        this.host.treeProof().proof = null;
        if (!this.host.closed()) this.host.render();
        if (this.host.closed()) return;
        if (returnTo && returnTo.isConnected !== false) returnTo.focus?.();
        else this.host.mapCanvas().restoreMapFocus(this.host.mapCanvas().lastMapFocus);
      }
    });
    state.panel.el.addClass("vam-tree-proof-overlay");
    state.panel.el.focus();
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
    const panel = this.host.treeProof().proof?.panel;
    const active = this.host.contentEl()?.ownerDocument?.activeElement ?? null;
    // The result panel holds the focus (Esc closes it): the focus goes back to it after the repaint.
    this.proofHeld = panel && active && panel.el.contains(active) ? (active as HTMLElement) : null;
    panel?.el.remove();
    const open = this.treePicker;
    if (!open) return null;
    const held = active && open.pop.el.contains(active) ? (active as HTMLElement) : null;
    open.pop.el.remove();
    return held;
  }
  /** After a repaint: puts the picker back under its button, or closes it when the map changed. */
  remountTreePicker(held: HTMLElement | null): void {
    const open = this.treePicker;
    const panel = this.host.treeProof().proof?.panel;
    if (panel) {
      this.host.contentEl()?.querySelector?.<HTMLElement>(".vam-canvas-overlay")?.appendChild(panel.el);
      this.proofHeld?.focus();
    }
    this.proofHeld = null;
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
