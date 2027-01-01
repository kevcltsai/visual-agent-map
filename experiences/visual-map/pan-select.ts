import { type MapSession } from "./session/map-session";
import { canvasPointerIntent } from "./canvas-gestures";
import { type CanvasHold } from "./canvas-hold";
import { type MapCanvas } from "./map-canvas";
import { type SelectionChange, type TopicSelection } from "./topic-selection";
import { type RelationLines } from "./relation-lines";
import { type ChatPicture } from "./chat-picture";

/** Elements that own their own click: a canvas-level pointer capture must never start from inside one. */
export const INTERACTIVE_SELECTOR = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  '[contenteditable="true"]',
  '[role="button"]'
].join(",");

/** What a press, a drag and the wheel on the empty canvas need from the map view. */
export interface PanSelectHost {
  session(): MapSession;
  mapCanvas(): MapCanvas;
  selection(): TopicSelection;
  relationLines(): RelationLines;
  chatPicture(): ChatPicture;
  canvasHold(): CanvasHold;
  markCanvasHintSeen(): void;
  zoomBy(factor: number, point?: { x: number; y: number }): void;
  transform(): void;
  saveViewport(): void;
  canSelectTopics(): boolean;
  applySelectionChange(change: SelectionChange): void;
}

/** Pan, wheel zoom and drag-selection on the canvas. */
export class PanSelect {
  constructor(private readonly host: PanSelectHost) {}
  /**
   * Drag-selects topics. `marquee-add` adds every card the box touches (existing picks stay); `marquee-subtract` removes
   * them; `marquee-enter` is the normal-mode Shift+drag: boxed cards are selected and topic selection starts, and a box
   * that touches nothing changes nothing.
   */
  private startMarquee(
    viewport: HTMLElement,
    event: PointerEvent,
    mode: "marquee-enter" | "marquee-add" | "marquee-subtract" = "marquee-add"
  ): void {
    const host = viewport.getBoundingClientRect();
    const startX = event.clientX,
      startY = event.clientY;
    const already = new Set(this.host.selection().state.multiSelected);
    // The cards one sees: where 逐層看 draws a card, that one and not the map's own card hidden behind it.
    const known = new Set(this.host.session().map?.nodes.map(node => node.id));
    const cards = Array.from(
      this.host
        .mapCanvas()
        .stageEl?.querySelectorAll<HTMLElement>(".vam-node[data-node-id]:not(.is-in-levels), .vam-level-card") ?? []
    )
      .map(card => ({
        card,
        id: card.dataset.nodeId ?? card.dataset.levelId ?? "",
        rect: card.getBoundingClientRect()
      }))
      .filter(({ id }) => known.has(id));
    const box = viewport.createDiv("vam-marquee");
    box.setAttr("aria-hidden", "true");
    viewport.setPointerCapture(event.pointerId);
    viewport.addClass("is-marquee");
    let hits = new Set<string>();
    const move = (e: PointerEvent): void => {
      const left = Math.min(startX, e.clientX),
        right = Math.max(startX, e.clientX),
        top = Math.min(startY, e.clientY),
        bottom = Math.max(startY, e.clientY);
      box.style.left = `${left - host.left}px`;
      box.style.top = `${top - host.top}px`;
      box.style.width = `${right - left}px`;
      box.style.height = `${bottom - top}px`;
      const dragged = right - left > 3 || bottom - top > 3;
      hits = new Set();
      for (const item of cards) {
        const hit =
          dragged &&
          !!item.id &&
          item.rect.left < right &&
          item.rect.right > left &&
          item.rect.top < bottom &&
          item.rect.bottom > top;
        if (hit) hits.add(item.id);
        // Removal is outlined differently (dashed) so it never reads as an addition by colour alone.
        if (mode === "marquee-subtract") item.card.toggleClass("is-marquee-remove", hit && already.has(item.id));
        else item.card.toggleClass("is-marquee-hit", hit && !already.has(item.id));
      }
    };
    const up = (): void => {
      viewport.removeEventListener("pointermove", move);
      viewport.removeEventListener("pointerup", up);
      viewport.removeEventListener("pointercancel", up);
      viewport.removeClass("is-marquee");
      box.remove();
      for (const item of cards) {
        item.card.removeClass("is-marquee-hit");
        item.card.removeClass("is-marquee-remove");
      }
      if (!hits.size) return;
      const how = mode === "marquee-subtract" ? "subtract" : mode === "marquee-enter" ? "enter" : "add";
      const change = this.host.selection().marquee(hits, how, { canMultiSelect: true });
      // A box that changes nothing (nothing ticked to remove) repaints nothing.
      if (change.multiSelectModeChanged || change.touched.length) this.host.applySelectionChange(change);
    };
    viewport.addEventListener("pointermove", move);
    viewport.addEventListener("pointerup", up);
    viewport.addEventListener("pointercancel", up);
  }
  setupPan(): void {
    const viewport = this.host.mapCanvas().viewportEl!;
    viewport.addEventListener(
      "wheel",
      event => {
        event.preventDefault();
        // The hint teaches drag and wheel; it goes once the user has used one of them (a zoom button does not count).
        this.host.markCanvasHintSeen();
        const rect = this.host.mapCanvas().canvasPlace() ?? viewport.getBoundingClientRect();
        this.host.zoomBy(Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.04)), {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top
        });
      },
      { passive: false }
    );
    viewport.addEventListener("pointerdown", event => {
      // Any press while Space is down (on a card too) turns the Space press into a drag, not a fold.
      if (this.host.canvasHold().spaceHeld) this.host.canvasHold().spacePendingNodeId = null;
      const target = event.target as Element;
      // While the whole map is read its cards stay where they are and fill most of the screen: a drag that starts on one pans too.
      const read = target.closest<HTMLElement>(".vam-level-tree .vam-level-card");
      const onRead = !!read && !target.closest("button, a") && !this.host.selection().state.multiSelectMode;
      if (onRead && (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey)) return;
      // A frame's label chip is its own target: panning would capture the pointer and retarget its double-click.
      if (
        (!onRead && target.closest(".vam-node")) ||
        target.closest(".vam-text-node") ||
        target.closest(".vam-boundary-label") ||
        target.closest(".vam-summary") ||
        target.closest(".vam-summary-text") ||
        target.closest(".vam-knowledge-ref") ||
        (!onRead && target.closest(INTERACTIVE_SELECTOR)) ||
        !this.host.session().map
      )
        return;
      // Normal mode: a drag pans, Shift+drag draws a selection box. Topic selection mode: a drag adds to the selection,
      // Option (Alt)+drag removes from it, and Space+drag or the middle button pans.
      const intent = canvasPointerIntent({
        button: event.button,
        integrationMode: this.host.selection().state.multiSelectMode,
        spaceHeld: this.host.canvasHold().spaceHeld,
        altKey: event.altKey,
        // AIM maps have no topic selection, so Shift+drag there is a plain pan.
        shiftKey: event.shiftKey && this.host.canSelectTopics()
      });
      if (intent === "marquee-enter" || intent === "marquee-add" || intent === "marquee-subtract") {
        this.startMarquee(viewport, event, intent);
        return;
      }
      if (intent !== "pan") return;
      if (event.button === 1) event.preventDefault();
      // A press on a picture selects that picture for the chat; on the empty canvas it clears the picture selection.
      const pressedImage = target.closest<HTMLElement>(".vam-canvas-image")?.dataset.itemId;
      const x = event.clientX,
        y = event.clientY,
        origin = { ...this.host.session().map!.viewport };
      let moved = false;
      const start = (): void => {
        viewport.setPointerCapture(event.pointerId);
        viewport.addClass("is-panning");
      };
      // A press on a card opens it: the pointer is taken only once it is a drag.
      if (!onRead) start();
      const move = (e: PointerEvent): void => {
        if (!moved && Math.hypot(e.clientX - x, e.clientY - y) > 3) {
          moved = true;
          if (onRead) start();
        }
        if (onRead && !moved) return;
        this.host.session().map!.viewport.x = origin.x + e.clientX - x;
        this.host.session().map!.viewport.y = origin.y + e.clientY - y;
        this.host.transform();
      };
      const up = (): void => {
        viewport.removeEventListener("pointermove", move);
        viewport.removeEventListener("pointerup", up);
        viewport.removeEventListener("pointercancel", up);
        viewport.removeClass("is-panning");
        if (onRead && !moved) return;
        this.host.saveViewport();
        if (moved) this.host.markCanvasHintSeen();
        if (onRead) {
          // The click that ends the drag opens nothing.
          const swallow = (e: Event): void => e.stopPropagation();
          viewport.addEventListener("click", swallow, { capture: true, once: true });
          viewport.win.setTimeout(() => viewport.removeEventListener("click", swallow, { capture: true }));
        }
        if (!moved && event.button === 0) {
          // In multi-select a press on the empty canvas only ends a line selection; otherwise it clears the selection.
          if (this.host.selection().state.multiSelectMode) {
            this.host.selection().clickEmpty();
            this.host.relationLines().syncRelationClasses();
          } else this.host.applySelectionChange(this.host.selection().clickEmpty());
          if (pressedImage) this.host.chatPicture().pickChatImage(pressedImage);
          else this.host.chatPicture().clearChatImage();
        }
      };
      viewport.addEventListener("pointermove", move);
      viewport.addEventListener("pointerup", up);
      viewport.addEventListener("pointercancel", up);
    });
  }
}
