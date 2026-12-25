import { type MapSession } from "./session/map-session";
import { type MapCanvas } from "./map-canvas";
import { type CardMarks } from "./card-marks";
import { cardToolbars } from "./card-toolbar";
import { type CardPaintPass } from "./card-paint-pass";
import { type RunAvailability } from "./run-availability";
import { type MapQueue } from "./map-queue";
import { type TopicProperties } from "./topic-properties";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { type StylePopover, type StylePopoverState, openStylePopover } from "./style-popover";
import { TOPIC_COLORS, branchNoteIds } from "../../topic-colors";

export interface CardStyleHost {
  session(): MapSession;
  mapCanvas(): MapCanvas;
  cardMarks(): CardMarks;
  contentEl(): HTMLElement;
  cardPaintPass(): CardPaintPass;
  runAvailability(): RunAvailability;
  mapQueue(): MapQueue;
  topicProperties(): TopicProperties;
  /** What stands for the card while 逐層看 hides the map's own one. */
  anchorOf(id: string): HTMLElement | null;
  branchIds(id: string): string[];
  whenEditing(run: () => void, ids: readonly string[]): void;
}

/** The Style popover of a card's toolbar: open, one write per choice, and taken out and put back around a repaint. */
export class CardStyle {
  constructor(private readonly host: CardStyleHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get cardPaintPass(): CardPaintPass {
    return this.host.cardPaintPass();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get topicProperties(): TopicProperties {
    return this.host.topicProperties();
  }
  private branchIds(id: string): string[] {
    return this.host.branchIds(id);
  }
  /** The toolbar Style popover (B08) and the card it styles; a repaint takes it out and puts it back. */
  styleOpen: { nodeId: string; mapId: string; pop: StylePopover } | null = null;
  /** The card's toolbar Style button (the popover's anchor), if the card is drawn with one. */
  private styleToolOf(id: string): HTMLElement | null {
    const card = this.mapCanvas.cardEls.get(id);
    return (card && cardToolbars.get(card)?.querySelector<HTMLElement>(".vam-card-tool-style")) ?? null;
  }
  /** What the popover opens under when no button opened it. */
  private anchorOf(id: string): HTMLElement | undefined {
    return this.host.anchorOf(id) ?? this.styleToolOf(id) ?? this.mapCanvas.cardEls.get(id);
  }
  /** What the Style popover shows pressed for the card, as saved. */
  private styleStateOf(id: string): StylePopoverState {
    return {
      color: TOPIC_COLORS.find(color => color === this.notes.get(id)?.color) ?? null,
      styles: this.cardMarks.styleOf(id),
      hasBranch: !!this.map && branchNoteIds(this.map.nodes, id).length > 1
    };
  }
  /**
   * The toolbar Style popover (style-popover.ts) for the card, under its Style button. Each choice is one write and one undo
   * step through changeTopicColor or changeTopicStyle, after whenEditing and mergeUnlocked (the whole branch when the box
   * is ticked; not the picture-book locks, decision #62); a refused choice puts the saved state back.
   */
  openStyleFor(node: MapNode, opener?: HTMLElement): void {
    this.styleOpen?.pop.close();
    if (!this.map) return;
    const anchor = opener ?? this.anchorOf(node.id);
    if (!anchor) return;
    const host = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.contentEl;
    const id = node.id;
    const write = (branch: boolean, change: (live: MapNode) => Promise<void>): void => {
      let queued = false;
      this.host.whenEditing(() => {
        const live = this.cardPaintPass.mapNodeById(id);
        if (!live || !this.runAvailability.mergeUnlocked(branch ? this.branchIds(id) : [id])) return;
        queued = true;
        this.mapQueue.enqueue(async () => {
          await change(live);
          if (this.styleOpen?.pop === pop) pop.update(this.styleStateOf(id));
        });
      }, [id]);
      if (!queued) pop.update(this.styleStateOf(id));
    };
    const pop = openStylePopover(host, anchor, this.styleStateOf(id), {
      onColor: (color, branch) => write(branch, live => this.topicProperties.changeTopicColor(live, color, branch)),
      onStyles: (styles, branch) => write(branch, live => this.topicProperties.changeTopicStyle(live, styles, branch)),
      onClose: () => {
        if (this.styleOpen?.pop !== pop) return;
        this.styleOpen = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
        // A repaint replaced the button the popover opened from; the focus goes to the card's new one.
        if (!anchor.isConnected) (this.host.anchorOf(id) ?? this.styleToolOf(id))?.focus();
      }
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && !pop.el.contains(target) && !this.styleToolOf(id)?.contains(target)) pop.close();
    };
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.styleOpen = { nodeId: id, mapId: this.map.id, pop };
    this.placeStylePopover();
  }
  /** Puts the Style popover just under its card's Style button (or the card), inside its host. */
  private placeStylePopover(): void {
    const open = this.styleOpen;
    if (!open) return;
    const anchor = this.anchorOf(open.nodeId);
    const box = anchor?.getBoundingClientRect?.();
    const area = open.pop.el.parentElement?.getBoundingClientRect?.();
    if (!box || !area) return;
    // A button near the right edge (the reading screen of 逐層看): the popover keeps inside.
    const room = area.width - open.pop.el.offsetWidth - 8;
    const left = Math.min(box.left - area.left, room > 0 ? room : Infinity);
    open.pop.el.style.left = `${Math.round(left)}px`;
    open.pop.el.style.top = `${Math.round(box.bottom - area.top + 4)}px`;
  }
  /** Before a repaint: takes the Style popover out of the page; returns the control inside it that held the focus. */
  detachStylePopover(): HTMLElement | null {
    const open = this.styleOpen;
    if (!open) return null;
    const active = this.contentEl?.ownerDocument?.activeElement ?? null;
    // Not instanceof HTMLElement: a popout window has its own HTMLElement.
    const held = active && open.pop.el.contains(active) ? (active as HTMLElement) : null;
    open.pop.el.remove();
    return held;
  }
  /** After a repaint: puts the popover back under its card, or closes it when the card or the map is gone or cannot be styled. */
  remountStylePopover(held: HTMLElement | null): void {
    const open = this.styleOpen;
    if (!open) return;
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!this.map || this.map.id !== open.mapId || !this.mapCanvas.cardEls.get(open.nodeId) || !overlay) {
      open.pop.close();
      return;
    }
    overlay.appendChild(open.pop.el);
    this.placeStylePopover();
    held?.focus();
  }
}
