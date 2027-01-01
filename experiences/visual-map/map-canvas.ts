import type { RelationBox } from "./relation-geometry";
import { type TextItem } from "./canvas-items";
import { describeFocus, focusIsLost, resolveFocus, type MapFocusAnchor } from "./map-focus";
import { TopicSelection } from "./topic-selection";
import { type ZoomTier } from "./zoom-tier";
import { MapSession } from "./session/map-session";
import { type Rect as RingRect } from "./image-ring";
import { MapChatPanel } from "./map-chat";
import { PaintPace } from "./paint-pace";

/** One anchor relation as drawn: where it starts (the anchor, map units) and which topic it meets. */
export interface AnchorLine {
  imageId: string;
  anchorId: string;
  topicId: string;
  point: { x: number; y: number };
  /** True when the relation runs from the anchor to the topic (the arrowhead is on the card). */
  fromAnchor: boolean;
  /** The anchor's note, for the label. */
  anchorNote: string;
  /** The picture when the line belongs to a ring card (straight line, map units); absent for a curved line. */
  image?: RingRect;
}

/** What the map canvas needs from the map view. */
export interface MapCanvasHost {
  session(): MapSession;
  selection(): TopicSelection;
  chat(): MapChatPanel | null;
  contentEl(): HTMLElement;
  closed(): boolean;
  externalRefresh(): boolean;
  editingTextId(): string | null;
  /** A pointer button is down: a redraw now would replace the pressed control before its click. */
  pointerHeld(): boolean;
  render(): void;
  /** Shows a step of a run by changing only its cards; false when the whole map has to be drawn (step-paint.ts). */
  followStep(): boolean;
}

/** A redraw of a large map stops the window for longer than a key press may take: one that comes while the user types waits for this pause. */
const TYPING_PAUSE_MS = 500;
/** The field last typed in, in any pane, and when. One for all the maps that are open: each would stop the same window. */
let typed: { field: EventTarget | null; at: number } | null = null;

/** The canvas on the screen (`left` to `height`) and the room inside it (`clientWidth`, `clientHeight`). */
export interface CanvasPlace {
  el: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
  clientWidth: number;
  clientHeight: number;
}

/** The drawn map: its elements by id, where the keyboard is on it, and handing focus back after a repaint. */
export class MapCanvas {
  /** The user dragged or resized something where it stands: only a redraw of the whole map puts back what is not kept. */
  byHand = false;
  viewportEl: HTMLElement | null = null;
  stageEl: HTMLElement | null = null;
  edgesEl: SVGSVGElement | null = null;
  zoneEls = new Map<string, { rect: SVGRectElement; label: SVGTextElement; grip: SVGElement }>();
  /** The canvas image that had keyboard focus when a change repainted the canvas; focus goes back to it. */
  focusItemId: string | null = null;
  /** Persistent, visually hidden live region for research stage changes; outside contentEl so a render never rebuilds it. */
  announcer: HTMLElement | null = null;
  edgeEls = new Map<string, SVGPathElement>();
  /** The dashed line from a picture to each part of its root that has no anchor, by part id (redrawn with the edges). */
  partLineEls = new Map<string, { path: SVGPathElement; line: AnchorLine }>();
  /** The single card in the tab order (roving tabindex); arrows move between the rest. */
  /** Node whose card should hold keyboard focus once the next render finishes. */
  focusNodeId: string | null = null;
  /** After a render, the resize handle of this card takes focus back (keyboard resizing rebuilds the canvas). */
  focusResizeNodeId: string | null = null;
  /** Which of the card's two splitters takes the focus back: the width one (right edge) or the height one (bottom edge). */
  focusResizeAxis: "width" | "height" = "width";
  /** Card element per topic id, rebuilt on every render, so a selection change touches only the affected cards. */
  cardEls = new Map<string, HTMLElement>();
  /** Text node element per id (tree-attached and free), rebuilt on every render. */
  textEls = new Map<string, HTMLElement>();
  /** Image element per image id, rebuilt on every render (the place mode finds its image here). */
  canvasImageEls = new Map<string, HTMLElement>();
  summaryEls = new Map<string, HTMLElement>();
  /** Set while render hands focus back to a card, so that refocus does not restart its preview. */
  restoringFocus = false;
  /** A focus restore was skipped because another window was active; done when this window is focused again. */
  focusRestorePending = false;
  /** The last control that had focus inside the map, by identity: where a closed dialog or menu sends focus back to. */
  lastMapFocus: MapFocusAnchor | null = null;
  /** The zoom tier the viewport classes show now, and the viewport element they were put on. */
  zoomTier: ZoomTier = "normal";
  zoomTierEl: HTMLElement | null = null;
  private place: CanvasPlace | null = null;
  /**
   * Where the canvas is on the screen and how large, read by the wheel, the camera and the bookmarks in one turn. Each look after
   * something was written makes the browser lay the map out again, so the first one is kept until this turn is over.
   */
  canvasPlace(): CanvasPlace | null {
    const el = this.viewportEl;
    if (!el || typeof el.getBoundingClientRect !== "function") return null;
    if (this.place?.el === el) return this.place;
    const { left, top, width, height } = el.getBoundingClientRect();
    this.place = { el, left, top, width, height, clientWidth: el.clientWidth, clientHeight: el.clientHeight };
    void Promise.resolve().then(() => (this.place = null));
    return this.place;
  }
  constructor(private readonly host: MapCanvasHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get externalRefresh(): boolean {
    return this.host.externalRefresh();
  }
  get pointerHeld(): boolean {
    return this.host.pointerHeld();
  }
  private get editingTextId(): string | null {
    return this.host.editingTextId();
  }
  private render(): void {
    this.host.render();
  }
  renderPreservingFocus(): void {
    const doc = this.contentEl?.ownerDocument;
    const current = doc?.activeElement ?? null;
    // The chat field is restored by render() itself (captureFocus / restoreChatFocus); an open text editor is reopened by paint.
    if (
      !doc ||
      !current ||
      !this.contentEl.contains(current) ||
      this.chat?.isInput(current) ||
      current.closest(".vam-text-node")
    ) {
      this.render();
      return;
    }
    const focusedContainer = current === this.contentEl;
    // The control is found again by what it is (card id, label, class, text), never by its position in the view.
    const anchor = this.describeMapFocus(current);
    const active = current as HTMLInputElement;
    const selection =
      active.tagName === "INPUT" || active.tagName === "TEXTAREA"
        ? ([active.selectionStart, active.selectionEnd] as const)
        : null;
    this.render();
    // Another window (Settings in a pop-out) is the active one: a focus move here would make Obsidian blur the element the user is on there.
    if (!this.mapWindowIsActive()) return;
    const target = anchor ? this.resolveMapFocus(anchor) : null;
    if (focusedContainer) this.contentEl.focus();
    else if (target) target.focus();
    else this.restoreMapFocus(anchor);
    if (
      selection &&
      (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") &&
      selection[0] !== null &&
      selection[1] !== null
    )
      (target as HTMLInputElement).setSelectionRange(selection[0], selection[1]);
  }
  /**
   * The one gate for the focus the map gives itself during an external refresh (refreshFromPlugin: a setting changed in another
   * window). False then while another Obsidian window (for example Settings in a pop-out) is the active one: the map must not take
   * focus. Repaints from the map's own work are never gated (activeWindow stays the pop-out even after clicks in the main window). It remembers the skipped restore and does it when the
   * map's own window gets focus again (see onOpen).
   */
  mapWindowIsActive(): boolean {
    if (!this.externalRefresh) return true;
    const active = typeof activeWindow === "undefined" ? undefined : activeWindow;
    const own = this.contentEl?.ownerDocument?.defaultView;
    if (!active || !own || active === own) return true;
    this.focusRestorePending = true;
    return false;
  }
  private mapFocusLookup(): {
    card: (id: string) => HTMLElement | undefined;
    text: (id: string) => HTMLElement | undefined;
  } {
    return { card: id => this.cardEls.get(id), text: id => this.textEls.get(id) };
  }
  describeMapFocus(el: Element | null): MapFocusAnchor | null {
    return describeFocus(el, this.contentEl, id => {
      const text = (this.session.map?.canvasItems ?? []).find(
        (item): item is TextItem => item.kind === "text" && item.id === id
      );
      // A block that is already gone (undo removed it) is remembered from when it still had focus.
      return text ? text.parentId : this.lastMapFocus?.itemId === id ? this.lastMapFocus.parentId : null;
    });
  }
  /** The element that now stands for the anchor in the view. */
  resolveMapFocus(anchor: MapFocusAnchor): HTMLElement | null {
    return resolveFocus(anchor, this.contentEl, this.mapFocusLookup());
  }
  /**
   * Before a repaint: remembers a focused control that paint does not give back by itself (not a card, a field, the chat or the
   * search bar) and returns the function that puts focus back on it once the view is rebuilt.
   */
  holdMapFocus(): () => void {
    // This repaint takes the field out of the page: a composition in it is over, and the redraw waiting for it is this one.
    this.composing = null;
    this.renderAfterComposing = false;
    if (this.typingTimer !== null) window.clearTimeout(this.typingTimer);
    this.typingTimer = null;
    const current = this.contentEl?.ownerDocument?.activeElement ?? null;
    // A card is handed back by paint's own card path; fields, the chat and the search bar restore themselves.
    const ownRestore = [
      ".vam-node",
      "input",
      "textarea",
      "select",
      "[contenteditable=true]",
      ".vam-map-chat",
      ".vam-map-search"
    ];
    if (!current || current.closest(ownRestore.join(","))) return () => {};
    const anchor = this.describeMapFocus(current);
    if (!anchor) return () => {};
    return () => {
      if (!this.editingTextId) this.restoreMapFocus(anchor);
    };
  }
  /** The card drawn first. */
  get firstId(): string | undefined {
    return [...this.cardEls.keys()][0];
  }
  /**
   * Gives focus back to the map when it has been lost (on the page body, or on an element that left the document). Order: the
   * same control (new element), the card a removed text block hung from, `fallbackNodeId`, the selected card, the canvas.
   * Focus that is in a dialog, the chat, the search bar or another leaf is not lost, so it is never taken.
   */
  restoreMapFocus(anchor: MapFocusAnchor | null, fallbackNodeId?: string): void {
    const doc = this.contentEl?.ownerDocument;
    if (!doc || this.closed || !this.mapWindowIsActive() || !focusIsLost(doc, this.contentEl)) return;
    const selected = this.selection.state.selected;
    const candidates = [
      anchor ? this.resolveMapFocus(anchor) : null,
      anchor?.parentId ? this.cardEls.get(anchor.parentId) : undefined,
      fallbackNodeId ? this.cardEls.get(fallbackNodeId) : undefined,
      selected ? this.cardEls.get(selected) : undefined
    ];
    this.restoringFocus = true;
    try {
      for (const el of candidates) {
        el?.focus({ preventScroll: true });
        if (el && doc.activeElement === el) return;
      }
      if (this.contentEl.getAttribute("tabindex") === null) this.contentEl.tabIndex = -1;
      this.contentEl.focus({ preventScroll: true });
    } finally {
      this.restoringFocus = false;
    }
  }
  /** True while the user is typing in a text field of the view. The chat field counts only during IME composition (as in changed()). */
  typingInField(): boolean {
    const active = this.contentEl.ownerDocument?.activeElement ?? null;
    return this.chat?.isInput(active)
      ? this.chat.isComposing
      : this.contentEl.contains(active) && !!active?.matches("input, textarea, select");
  }
  /** The field an input method is composing in, and whether a redraw waits for it. */
  private composing: EventTarget | null = null;
  private renderAfterComposing = false;
  composingStarts(field: EventTarget | null): void {
    this.composing = field;
  }
  composingEnds(): void {
    this.composing = null;
    if (!this.renderAfterComposing) return;
    this.renderAfterComposing = false;
    // After the field has taken the composed text, and after the click of a press that ended the composition.
    window.setTimeout(() => this.drawHeld(), 0);
  }
  /** How often the steps of runs may redraw the map. */
  readonly pace = new PaintPace();
  private stepTimer: number | null = null;
  /** A step of a run changed what the map shows: drawn at once, or on a map that is slow to draw after a pause for the run's work. */
  renderForRun(): void {
    if (this.closed || this.stepTimer !== null) return;
    const wait = this.pace.wait();
    if (!wait) {
      if (this.host.followStep()) return;
      if (this.pace.slow) this.renderPreservingFocus();
      else this.render();
    } else
      this.stepTimer = window.setTimeout(() => {
        this.stepTimer = null;
        if (this.closed || !this.host.followStep()) this.drawHeld();
      }, wait);
  }
  /** Runs a paint and keeps how long it took. A map drawn anew shows every step so far: none has to be drawn after it. */
  timed(paint: () => void): void {
    const from = Date.now(),
      stage = this.stageEl;
    paint();
    if (this.stageEl === stage) return;
    this.pace.drew(from);
    // What follows a paint at once (the cards' heights) is part of what it costs.
    const drawn = this.stageEl;
    window.setTimeout(() => this.stageEl === drawn && this.pace.drew(from), 0);
    if (this.stepTimer !== null) window.clearTimeout(this.stepTimer);
    this.stepTimer = null;
  }
  private drawHeld(): void {
    if (this.closed) return;
    if (this.pointerHeld) window.setTimeout(() => this.drawHeld(), 50);
    else this.renderPreservingFocus();
  }
  private typingTimer: number | null = null;
  /**
   * Text was typed somewhere in the window. The map search is left out: the map answers to what is typed there. So is a
   * choice in a list, a tick or a slider: it reports an input too, but it is an action of its own.
   */
  typedIn(field: EventTarget | null): void {
    const { tagName, type } = (field ?? {}) as Partial<HTMLInputElement>;
    if (tagName === "SELECT" || ["checkbox", "radio", "range", "color"].includes(type ?? "")) return;
    const search = (field as Partial<Element> | null)?.closest?.(".vam-map-search");
    typed = search ? null : { field, at: Date.now() };
  }
  /** The user did something else than type (a press, a key that confirms or leaves a field): its redraw comes at once. */
  typingOver(): void {
    typed = null;
  }
  /** True while the user is in the middle of typing: the redraw happens once they pause. */
  holdWhileTyping(): boolean {
    const field = typed?.field as HTMLElement | null | undefined;
    const left = typed ? typed.at + TYPING_PAUSE_MS - Date.now() : 0;
    if (!field || left <= 0 || this.closed || this.externalRefresh) return false;
    if (!field.isConnected || field.ownerDocument.activeElement !== field) return false;
    this.typingTimer ??= window.setTimeout(() => {
      this.typingTimer = null;
      this.drawHeld();
    }, left);
    return true;
  }
  /** The card the keyboard is on. */
  describeCard(): string | undefined {
    const active = this.contentEl?.ownerDocument?.activeElement;
    return active?.closest<HTMLElement>(".vam-node")?.dataset.nodeId;
  }
  /** True while a key press or a composition would be disturbed by a redraw. Unlike the two holds it leaves no redraw waiting. */
  typingNow(): boolean {
    const doc = this.contentEl?.ownerDocument;
    const at = (field: EventTarget | null | undefined): boolean => !!field && field === doc?.activeElement;
    return at(this.composing) || (!!typed && at(typed.field) && Date.now() < typed.at + TYPING_PAUSE_MS);
  }
  /**
   * True while an input method composes in a field of the view: a redraw would replace or move the field, which breaks the
   * composition off half way, so it happens when the composition ends. A field that lost focus or its place holds nothing.
   */
  holdWhileComposing(): boolean {
    const field = this.composing as HTMLElement | null;
    if (!field) return false;
    if (this.closed || !field.isConnected || field.ownerDocument.activeElement !== field) {
      this.composing = null;
      this.renderAfterComposing = false;
      return false;
    }
    return (this.renderAfterComposing = true);
  }
  /** A client point in the stage's own units (what `x` and `y` of a canvas item mean). Null when there is no canvas. */
  stagePoint(client: { x: number; y: number } | null): { x: number; y: number } | null {
    const viewport = this.viewportEl,
      v = this.session.map?.viewport;
    if (!viewport || !v) return null;
    const rect = viewport.getBoundingClientRect(),
      zoom = v.zoom || 1,
      inside =
        client && client.x >= rect.left && client.x <= rect.right && client.y >= rect.top && client.y <= rect.bottom;
    const local = inside
      ? { x: client.x - rect.left, y: client.y - rect.top }
      : { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
    return { x: Math.round((local.x - v.x) / zoom), y: Math.round((local.y - v.y) / zoom) };
  }
  /** True while the tab is in the background (display:none): its boxes measure 0, so nothing is measured or saved from them then. */
  hiddenTab(): boolean {
    const el = this.contentEl as { isShown?: () => boolean } | undefined;
    return typeof el?.isShown === "function" && !el.isShown();
  }
}
/** A drawn element's box, from its layout offsets. */
export const boxOf = (card: HTMLElement): RelationBox => ({
  x: card.offsetLeft,
  y: card.offsetTop,
  width: card.offsetWidth,
  height: card.offsetHeight
});
