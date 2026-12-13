import type { MapCanvas } from "./map-canvas";
import type { TopicSelection } from "./topic-selection";
import type { ChatHighlight } from "./chat-highlight";
import type { MapSession } from "./session/map-session";
import type { CardActionId } from "./card-actions";
import type { MapDocument, MapNode } from "../../map-model";

/** How far (px) the pointer moves from a completed click before its tool-row pan runs: past a double-click's jitter. */
const CLICK_PAN_SLOP = 8;

/** What holding the canvas still needs from the map view. */
export interface CanvasHoldHost {
  session(): MapSession;
  mapCanvas(): MapCanvas;
  selection(): TopicSelection;
  chatHighlight(): ChatHighlight;
  contentEl(): HTMLElement;
  closed(): boolean;
  render(): void;
  alignCardTools(card: HTMLElement): void;
  cardKeyAction(id: CardActionId, node: MapNode, event?: KeyboardEvent): (() => void) | null | undefined;
}

/** The pointer and key states that keep the canvas from panning or repainting under the user. */
export class CanvasHold {
  constructor(private readonly host: CanvasHoldHost) {}
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get chatHighlight(): ChatHighlight {
    return this.host.chatHighlight();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  dragging = false;
  // A repaint asked for mid-drag waits here; the drag's settle runs it once.
  renderAfterDrag = false;
  /** Ends the drag in progress (listeners, pending frame, flag); set only while a card is being dragged. */
  dragCleanup: (() => void) | null = null;
  /** The map a card drag started on; a drag that outlives it must not write to, or add a reference from, another map. */
  dragOrigin: { id: string; path: string } | null = null;
  suppressClickUntil = 0;
  /** Space held down: a drag pans the map even while selecting topics. */
  spaceHeld = false;
  /** The card a plain Space press on it will fold or unfold when the key comes up (no pan started meanwhile). */
  spacePendingNodeId: string | null = null;
  /** True only while a repaint opens a card title/summary field or hands focus back from one: the tool row must not pan the canvas then. */
  keepCanvasOnFieldRestore = false;
  /** True while a framing action (fit) applies its viewport: tool-row placement must not pan the canvas then. */
  framingViewport = false;
  hoverHoldsCanvas = false;
  /** A press on a card or anything inside it (a tool button, a resize handle) holds the canvas through the focus the browser gives it in the same task. */
  pressHoldsCanvas = false;
  /** Counts drop work in flight: the repaint and focus restore after a drop leave the canvas where the user put it. */
  private dropHoldsCanvas = 0;
  /**
   * The tool-row pan a completed click asked for, held until the gesture is over: the pointer moving away from where it
   * clicked runs it, a key press drops it (keyboard focus pans by itself). A press in the meantime (a second click of a
   * double-click, a tool button) keeps it held, so nothing moves under that press, and asks again from where it is released.
   */
  clickPan: { stop: () => void } | null = null;
  /** Space down on a focused card: a plain press arms a fold that the key-up carries out unless a pan began. */
  onCardSpaceDown(event: KeyboardEvent, node: MapNode): boolean {
    if (event.code !== "Space" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing)
      return false;
    // The fold is the card action list's (cardKeyAction): offered only with subtopics, refused in selection mode, while
    // the notes load and while presenting.
    if (!this.host.cardKeyAction("toggle-collapse", node, event)) return false;
    event.preventDefault();
    if (!event.repeat) this.spacePendingNodeId = node.id;
    return true;
  }
  onWindowBlur(): void {
    this.spaceHeld = false;
    this.spacePendingNodeId = null;
  }
  onSpaceKeyUp(): void {
    const id = this.spacePendingNodeId;
    this.spacePendingNodeId = null;
    const node = id ? this.map?.nodes.find(item => item.id === id) : undefined;
    if (node) this.host.cardKeyAction("toggle-collapse", node)?.();
  }
  holdClickPan(id: string, at: { clientX: number; clientY: number }): void {
    this.clickPan?.stop();
    const doc = this.contentEl?.ownerDocument;
    if (typeof doc?.addEventListener !== "function") return;
    let from = { x: at.clientX, y: at.clientY },
      pressed = false;
    const move = (e: PointerEvent): void => {
      if (pressed || Math.hypot(e.clientX - from.x, e.clientY - from.y) <= CLICK_PAN_SLOP) return;
      stop();
      const card = this.mapCanvas.cardEls.get(id);
      const { selected, multiSelected } = this.selection.state;
      if (card?.isConnected && (selected === id || multiSelected.has(id))) this.host.alignCardTools(card);
    };
    const down = (): void => void (pressed = true);
    const up = (e: PointerEvent): void => {
      pressed = false;
      from = { x: e.clientX, y: e.clientY };
    };
    const stop = (): void => {
      doc.removeEventListener("pointermove", move, true);
      doc.removeEventListener("pointerdown", down, true);
      doc.removeEventListener("pointerup", up, true);
      doc.removeEventListener("pointercancel", up, true);
      doc.removeEventListener("keydown", stop, true);
      if (this.clickPan === pending) this.clickPan = null;
    };
    const pending = { stop };
    this.clickPan = pending;
    doc.addEventListener("pointermove", move, true);
    doc.addEventListener("pointerdown", down, true);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", up, true);
    doc.addEventListener("keydown", stop, true);
  }
  /** Wraps work so every focus restore it triggers (its render) leaves the viewport alone; works for sync and async work. */
  holdCanvas<T>(work: () => T): () => T {
    return () => {
      this.dropHoldsCanvas++;
      let result: T;
      try {
        result = work();
      } catch (error) {
        this.dropHoldsCanvas--;
        throw error;
      }
      if (typeof (result as { finally?: unknown } | undefined)?.finally === "function")
        return (result as unknown as Promise<unknown>).finally(() => void this.dropHoldsCanvas--) as T;
      this.dropHoldsCanvas--;
      return result;
    };
  }
  /**
   * The one place that says the tool-row fit must not pan the canvas: hover, a press (and its focusin), a drag, a framing action,
   * a field repaint restoring focus, or a selection that must not move the picture. Keyboard focus pans; a completed click's
   * selection pans once its gesture is over (holdClickPan).
   */
  canvasHeld(): boolean {
    return (
      this.hoverHoldsCanvas ||
      this.pressHoldsCanvas ||
      !!this.clickPan ||
      this.dropHoldsCanvas > 0 ||
      this.dragging ||
      this.framingViewport ||
      this.keepCanvasOnFieldRestore ||
      this.chatHighlight.keepCanvasOnSelect
    );
  }
  /** True while a card drag is running on a map that is no longer the one shown here. */
  dragStale(): boolean {
    const origin = this.dragOrigin;
    return !!origin && (!this.map || this.map.id !== origin.id || this.path !== origin.path);
  }
  /** The map changed under a running drag: end it without writing anything, then run the repaint that waited for it. */
  endStaleDrag(): void {
    this.dragCleanup?.();
    if (this.renderAfterDrag) {
      this.renderAfterDrag = false;
      if (!this.host.closed()) this.host.render();
    }
  }
}
