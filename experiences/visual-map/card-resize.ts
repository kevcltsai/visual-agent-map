import { applyCardSize } from "./topic-properties";
import { t } from "../../i18n";
import { followPointerDrag } from "./pointer-drag";
import { type MapNode } from "../../map-model";
import {
  CARD_HEIGHT_MAX,
  CARD_HEIGHT_MIN,
  CARD_HEIGHT_STEP,
  CARD_WIDTH,
  CARD_WIDTH_MAX,
  CARD_WIDTH_MIN,
  CARD_WIDTH_STEP,
  clampCardHeight,
  clampCardWidth
} from "../../map-graph";
import { type BatchSizeChange } from "./batch-popover";
import { type CanvasHold } from "./canvas-hold";
import { type CardTaskContext } from "./card-task-context";
import { type CardPaintPass } from "./card-paint-pass";
import { type CardTextEdit } from "./card-text-edit";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type PresentationState } from "./presentation-mode";
import { type MapSession } from "./session/map-session";
import { type TopicKind } from "../../note-values";

/** What the resize handles need from the map view. */
export interface CardResizeHost {
  session(): MapSession;
  canvasHold(): CanvasHold;
  cardContext(): CardTaskContext;
  cardPaintPass(): CardPaintPass;
  cardTextEdit(): CardTextEdit;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  mapQueue(): MapQueue;
  mapWrite(): MapWrite;
  presentation(): PresentationState | null;
  dropHoverCard(): void;
  ensureClipParts(card: HTMLElement): void;
  markClipped(card: HTMLElement, fixed: boolean): void;
  fitKindShapeBody(card: HTMLElement, kind: TopicKind): void;
}

/** A card's width, height and corner handles, and writing the size they give it. */
export class CardResize {
  constructor(private readonly host: CardResizeHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get cardPaintPass(): CardPaintPass {
    return this.host.cardPaintPass();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get inlineSummary(): CardTextEdit["inlineSummary"] {
    return this.host.cardTextEdit().inlineSummary;
  }
  /**
   * The width handle on a card's right edge, also an ARIA splitter. Dragging changes the width on screen and writes Map.md
   * once on release (one undo step); the arrow keys step by CARD_WIDTH_STEP, Home/End jump to the limits, Enter or a
   * double click goes back to the standard width (the field is removed).
   */
  attachResizeHandle(card: HTMLElement, node: MapNode): void {
    const handle = card.createSpan({
      cls: "vam-card-resize",
      attr: {
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": t("ui.card_resize_label"),
        "aria-valuemin": String(CARD_WIDTH_MIN),
        "aria-valuemax": String(CARD_WIDTH_MAX)
      }
    });
    const widthOf = (): number => this.cardPaintPass.mapNodeById(node.id)?.width ?? CARD_WIDTH;
    const sync = (width: number): void => handle.setAttr("aria-valuenow", String(width));
    handle.tabIndex = -1;
    sync(widthOf());
    const commit = (width: number | undefined): void => {
      this.mapCanvas.focusResizeNodeId = node.id;
      this.mapCanvas.focusResizeAxis = "width";
      this.mapQueue.enqueue(() => this.resizeCard(node.id, { width }));
    };
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      // The card's own pointerdown starts a move; the handle only resizes.
      event.stopPropagation();
      event.preventDefault();
      this.host.dropHoverCard();
      const startX = event.clientX,
        zoom = this.map.viewport.zoom || 1,
        from = widthOf();
      let width = from;
      handle.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        width = clampCardWidth(from + (e.clientX - startX) / zoom) ?? from;
        card.style.width = `${width}px`;
        sync(width);
      };
      const restore = (): void => {
        if (from === CARD_WIDTH) card.style.removeProperty("width");
        else card.style.width = `${from}px`;
        sync(from);
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          if (width === from) return restore();
          this.canvasHold.suppressClickUntil = Date.now() + 250;
          commit(width === CARD_WIDTH ? undefined : width);
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      if (widthOf() !== CARD_WIDTH) commit(undefined);
    });
    handle.addEventListener("keydown", event => {
      if (this.presentation) return;
      const current = widthOf();
      let next: number | undefined | null = null;
      if (event.key === "ArrowRight") next = current + CARD_WIDTH_STEP;
      else if (event.key === "ArrowLeft") next = current - CARD_WIDTH_STEP;
      else if (event.key === "Home") next = CARD_WIDTH_MIN;
      else if (event.key === "End") next = CARD_WIDTH_MAX;
      else if (event.key === "Enter") next = undefined;
      else return;
      event.preventDefault();
      event.stopPropagation();
      const width = next === undefined ? CARD_WIDTH : (clampCardWidth(next) ?? current);
      if (width === current) return;
      commit(width === CARD_WIDTH ? undefined : width);
    });
  }
  /**
   * Sets (or, with undefined, clears) one card's custom width and/or height as one undo step. Only the keys present change,
   * so a horizontal-only corner drag never writes a height.
   */
  private async resizeCard(
    id: string,
    change: { width?: number | undefined; height?: number | undefined }
  ): Promise<void> {
    if (!this.map?.nodes.some(node => node.id === id)) return;
    const grew = this.drawCardSize([id], change);
    await this.mapWrite.mapChange(map => {
      const node = map.nodes.find(item => item.id === id);
      if (node) applyCardSize(node, change);
      if (grew.size) this.mapLayout.tidyAfterResize(map, grew);
    }, false);
  }
  /**
   * Draws the cards `ids` at the size `change` gives them before it is written and returns the ones taller than the height
   * settling last saw (a handle drag has drawn its card already), so the write that sets the size also pushes apart what they
   * now cover: one Map.md write and one undo step (B19c-x). The repaint after the write draws them for real; a failed write
   * repaints the old sizes.
   */
  drawCardSize(ids: Iterable<string>, change: BatchSizeChange): Set<string> {
    const grew = new Set<string>();
    const seen =
      this.mapLayout.heightsSeenMap === this.map?.id ? this.mapLayout.heightsSeen : new Map<string, number>();
    for (const id of ids) {
      const card = this.mapCanvas.cardEls.get(id),
        node = this.cardPaintPass.mapNodeById(id);
      if (!card || !node) continue;
      const before = seen.get(id) ?? card.offsetHeight,
        next = { ...node };
      applyCardSize(next, change);
      card.style.width = next.width ? `${next.width}px` : "";
      if (this.inlineSummary?.id !== id) card.style.height = next.height ? `${next.height}px` : "";
      this.host.fitKindShapeBody(card, this.cardContext.shapeKindOf(id));
      if (card.offsetHeight > before) grew.add(id);
    }
    return grew;
  }
  /**
   * The height handle on a card's bottom edge, also an ARIA (horizontal) splitter. It behaves like the width handle: a drag
   * writes once on release, Up/Down step by CARD_HEIGHT_STEP, Home/End jump to the limits, Enter or a double click goes
   * back to "as tall as the content" (the field is removed). Without a set height the value is the card's real height,
   * read when the handle is used (a card may not be laid out yet at render).
   */
  attachHeightHandle(card: HTMLElement, node: MapNode): void {
    const handle = card.createSpan({
      cls: "vam-card-resize-y",
      attr: {
        role: "separator",
        "aria-orientation": "horizontal",
        "aria-label": t("ui.card_height_label"),
        "aria-valuemin": String(CARD_HEIGHT_MIN),
        "aria-valuemax": String(CARD_HEIGHT_MAX)
      }
    });
    const setHeight = (): number | undefined => this.cardPaintPass.mapNodeById(node.id)?.height;
    const heightOf = (): number => setHeight() ?? clampCardHeight(card.offsetHeight) ?? CARD_HEIGHT_MIN;
    const sync = (height: number): void => handle.setAttr("aria-valuenow", String(height));
    handle.tabIndex = -1;
    // An unset height is written by refreshCardHeightState once the paint's batched fit has laid the card out: reading
    // offsetHeight here would lay out the whole stage once per card (1024 cards: about 2.3 s of a 3.1 s open).
    const known = setHeight();
    if (known !== undefined) sync(known);
    handle.addEventListener("focus", () => sync(heightOf()));
    const commit = (height: number | undefined): void => {
      this.mapCanvas.focusResizeNodeId = node.id;
      this.mapCanvas.focusResizeAxis = "height";
      this.mapQueue.enqueue(() => this.resizeCard(node.id, { height }));
    };
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      this.host.dropHoverCard();
      const startY = event.clientY,
        zoom = this.map.viewport.zoom || 1,
        before = setHeight(),
        from = heightOf();
      let height = from;
      handle.setPointerCapture?.(event.pointerId);
      const show = (): void => {
        if (height === from && before === undefined) card.style.removeProperty("height");
        else {
          card.style.height = `${height}px`;
          this.host.ensureClipParts(card);
        }
        this.host.markClipped(card, card.style.height !== "");
        sync(height);
      };
      const move = (e: PointerEvent): void => {
        height = clampCardHeight(from + (e.clientY - startY) / zoom) ?? from;
        show();
      };
      const restore = (): void => {
        height = from;
        if (before === undefined) card.style.removeProperty("height");
        else card.style.height = `${before}px`;
        this.host.markClipped(card, before !== undefined);
        sync(from);
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          if (height === from) return restore();
          this.canvasHold.suppressClickUntil = Date.now() + 250;
          commit(height);
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      if (setHeight() !== undefined) commit(undefined);
    });
    handle.addEventListener("keydown", event => {
      if (this.presentation) return;
      const current = heightOf();
      let next: number | undefined | null = null;
      if (event.key === "ArrowDown") next = current + CARD_HEIGHT_STEP;
      else if (event.key === "ArrowUp") next = current - CARD_HEIGHT_STEP;
      else if (event.key === "Home") next = CARD_HEIGHT_MIN;
      else if (event.key === "End") next = CARD_HEIGHT_MAX;
      else if (event.key === "Enter") next = undefined;
      else return;
      event.preventDefault();
      event.stopPropagation();
      if (next === undefined) {
        if (setHeight() !== undefined) commit(undefined);
        return;
      }
      const height = clampCardHeight(next) ?? current;
      if (height === current) return;
      commit(height);
    });
  }
  /**
   * The corner handle (bottom right): a mouse-only shortcut that drags width and height together and writes once on
   * release (one undo step). It is not in the tab order (the two splitters are the keyboard way) and the screen reader skips it.
   * Only the dimension that changed is written; a double click clears both.
   */
  attachCornerHandle(card: HTMLElement, node: MapNode): void {
    const handle = card.createSpan({ cls: "vam-card-resize-corner", attr: { "aria-hidden": "true" } });
    const nodeNow = (): MapNode | undefined => this.map?.nodes.find(item => item.id === node.id);
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      this.host.dropHoverCard();
      const startX = event.clientX,
        startY = event.clientY,
        zoom = this.map.viewport.zoom || 1,
        beforeWidth = nodeNow()?.width,
        beforeHeight = nodeNow()?.height,
        fromWidth = beforeWidth ?? CARD_WIDTH,
        fromHeight = beforeHeight ?? clampCardHeight(card.offsetHeight) ?? CARD_HEIGHT_MIN;
      let width = fromWidth,
        height = fromHeight;
      handle.setPointerCapture?.(event.pointerId);
      const paint = (): void => {
        if (width === fromWidth && beforeWidth === undefined) card.style.removeProperty("width");
        else card.style.width = `${width}px`;
        if (height === fromHeight && beforeHeight === undefined) card.style.removeProperty("height");
        else {
          card.style.height = `${height}px`;
          this.host.ensureClipParts(card);
        }
        this.host.markClipped(card, card.style.height !== "");
      };
      const move = (e: PointerEvent): void => {
        width = clampCardWidth(fromWidth + (e.clientX - startX) / zoom) ?? fromWidth;
        height = clampCardHeight(fromHeight + (e.clientY - startY) / zoom) ?? fromHeight;
        paint();
      };
      const restore = (): void => {
        width = fromWidth;
        height = fromHeight;
        paint();
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          const change: { width?: number | undefined; height?: number | undefined } = {};
          if (width !== fromWidth) change.width = width === CARD_WIDTH ? undefined : width;
          if (height !== fromHeight) change.height = height;
          if (!("width" in change) && !("height" in change)) return restore();
          this.canvasHold.suppressClickUntil = Date.now() + 250;
          this.mapCanvas.focusResizeNodeId = null;
          this.mapQueue.enqueue(() => this.resizeCard(node.id, change));
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      const current = nodeNow();
      const change: { width?: undefined; height?: undefined } = {};
      if (current?.width !== undefined) change.width = undefined;
      if (current?.height !== undefined) change.height = undefined;
      if (!("width" in change) && !("height" in change)) return;
      this.mapCanvas.focusResizeNodeId = null;
      this.mapQueue.enqueue(() => this.resizeCard(node.id, change));
    });
  }
}
