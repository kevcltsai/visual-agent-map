import type { Component } from "obsidian";
import type { ChatHighlight } from "./chat-highlight";
import type { MapSession } from "./session/map-session";
import type { CardActionId } from "./card-actions";
import type { MapDocument, MapNode } from "../../map-model";

/** What holding the canvas still needs from the map view. */
export interface CanvasHoldHost {
  session(): MapSession;
  chatHighlight(): ChatHighlight;
  closed(): boolean;
  render(): void;
  cardKeyAction(id: CardActionId, node: MapNode, event?: KeyboardEvent): (() => void) | null | undefined;
}

/** The pointer and key states that keep the canvas from panning or repainting under the user. */
export class CanvasHold {
  constructor(private readonly host: CanvasHoldHost) {}
  private get chatHighlight(): ChatHighlight {
    return this.host.chatHighlight();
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
   * The last thing the user did on this map was with the pointer. What is pressed is already in sight, so the canvas stays and
   * the tool row finds itself a place there; only a key that moves the focus takes the canvas along.
   */
  private byPointer = false;
  onInput(event: { type: string; key?: string }): void {
    if (event.type !== "keydown") this.byPointer = true;
    else if (/^(Tab|Arrow|Home|End|Page)/.test(event.key ?? "")) this.byPointer = false;
  }
  /** Hears every press, wheel and key on the map before anything on it acts. */
  listen(owner: Component, el: HTMLElement): void {
    const options = { capture: true, passive: true };
    for (const type of ["pointerdown", "wheel", "keydown"] as const)
      owner.registerDomEvent(el, type, event => this.onInput(event), options);
  }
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
   * The one place that says the tool-row fit must not pan the canvas: anything done with the pointer (hover, a press, a click,
   * a drag, zooming), a framing action, a field repaint restoring focus, or a selection that must not move the picture.
   * Focus moved by a key pans.
   */
  canvasHeld(): boolean {
    return (
      this.hoverHoldsCanvas ||
      this.pressHoldsCanvas ||
      this.byPointer ||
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
