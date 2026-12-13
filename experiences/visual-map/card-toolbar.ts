import { t } from "../../i18n";
import { Notice } from "obsidian";
import { type MapNode } from "../../map-model";
import { cardToolsPlacement, chooseCardToolsSpot, cardToolsSideGap, type ScreenRect } from "./viewport-inset";
import {
  actionsFor,
  CARD_ACTION_REASONS,
  titleKeyFor,
  type CardAction,
  type CardActionContext,
  type CardActionId,
  type CardAvailability
} from "./card-actions";
import { type CanvasHold } from "./canvas-hold";
import { type MapCanvas } from "./map-canvas";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";

/** Each card's toolbar, so a refresh finds it without a selector query. */
export const cardToolbars = new WeakMap<HTMLElement, HTMLElement>();
/** The class of each card toolbar button (paintCardTool): the styles and the tests find a button by it. */
const CARD_TOOL_CLASSES: Partial<Record<CardActionId, string>> = {
  research: "vam-ai-explore",
  style: "vam-card-tool-style",
  "open-note": "vam-detail-button",
  "run-stop": "vam-card-tool-run",
  "ai-lock": "vam-card-tool-ai-lock",
  "ai-settings": "vam-card-tool-ai-settings"
};

/** What a card's toolbar needs from the map view. */
export interface CardToolbarHost {
  session(): MapSession;
  selection(): TopicSelection;
  uiParts(): UiParts;
  mapCanvas(): MapCanvas;
  cardActionContext(target: MapNode): CardActionContext;
  whenEditing(action: () => void): void;
  openCardMoreMenu(button: HTMLElement, node: MapNode): void;
  contentEl(): HTMLElement;
  floatingControlRects(): { left: number; top: number; right: number; bottom: number }[];
  canvasHold(): CanvasHold;
  transform(): void;
}

/** The selected card's toolbar: its buttons, and where the row sits so it covers no other card. */
export class CardToolbar {
  constructor(private readonly host: CardToolbarHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  /**
   * The selected card's toolbar, from the card action list (card-actions.ts CARD_TOOLBAR, B08): an ordinary card "AI explore |
   * Style | Note | ⋯", an AI card "Run or Stop | Lock | AI explore | Settings | Note | ⋯". A button the moment refuses for
   * loading or a picture-book lock is not drawn (read-only leaves Note alone); another refusal says why on click. Every
   * button has a text label.
   */
  paintCardToolbar(tools: HTMLElement, node: MapNode): CardActionContext {
    const ctx = { ...this.host.cardActionContext(node), surface: "toolbar" as const };
    for (const entry of actionsFor("toolbar", ctx))
      this.paintCardTool(tools, node, ctx, entry.action, entry.availability);
    // ⋯ opens while the notes load too: its rows that write are greyed with the reason (decision #35, P1.1).
    const more = this.uiParts.button(tools, "⋯", () => {});
    more.addEventListener("click", () => this.host.openCardMoreMenu(more, node));
    more.addClass("vam-card-tool", "vam-card-tool-more");
    more.setAttr("aria-label", t("ui.card_tool_more"));
    more.setAttr("aria-haspopup", "menu");
    return ctx;
  }
  /** One toolbar button for `action`, or nothing when it is not drawn now; returns the button. */
  private paintCardTool(
    tools: HTMLElement,
    node: MapNode,
    ctx: CardActionContext,
    action: CardAction,
    availability: CardAvailability
  ): HTMLButtonElement | null {
    const stop = action.id === "stop-run-all" || (action.id === "run-stop" && ctx.aiRunning(node.id));
    // A Stop shows only when it works; Note only reads. Neither goes through whenEditing.
    const plain = stop || action.id === "open-note";
    if (
      !availability.ok &&
      (stop ||
        availability.reasonKey === CARD_ACTION_REASONS.readOnly ||
        availability.reasonKey === CARD_ACTION_REASONS.bookLock)
    )
      return null;
    const cls = stop ? "vam-card-tool-stop" : CARD_TOOL_CLASSES[action.id];
    const button = this.uiParts.button(tools, t(titleKeyFor(action, "toolbar", ctx)), () => {});
    button.addClass("vam-card-tool", cls ?? `vam-card-tool-${action.id}`);
    const run = (event: MouseEvent): void => {
      const now = { ...this.host.cardActionContext(node), surface: "toolbar" as const };
      const state = action.available(now);
      if (!state.ok) new Notice(t(state.reasonKey, ...(state.reasonArgs ?? [])));
      else action.run(now, { opener: button, newTab: event.metaKey || event.ctrlKey });
    };
    button.addEventListener("click", event => (plain ? run(event) : this.host.whenEditing(() => run(event))));
    if (action.id === "open-note") button.setAttr("aria-label", t("ui.card_tool_note_label"));
    if (action.id === "style") button.setAttr("aria-haspopup", "dialog");
    if (action.id === "ai-lock") button.setAttr("aria-pressed", String(ctx.note(node.id)?.aiLocked === true));
    return button;
  }
  /**
   * The AI card's first toolbar button again (Run, its Stop, or Run all's Stop) after its state changed: the old one goes,
   * the new one comes first. Not while picking topics (no toolbar) or before the toolbar is drawn.
   */
  repaintRunTool(tools: HTMLElement, node: MapNode, painted?: CardActionContext): void {
    for (const child of Array.from(tools.children))
      if (child.classList.contains("vam-card-tool-run") || child.classList.contains("vam-card-tool-stop"))
        child.remove();
    if (this.selection.state.multiSelectMode) return;
    const ctx = { ...(painted ?? this.host.cardActionContext(node)), surface: "toolbar" as const };
    const first = actionsFor("toolbar", ctx).filter(
      entry => entry.action.id === "stop-run-all" || entry.action.id === "run-stop"
    );
    for (const entry of first.reverse()) {
      const button = this.paintCardTool(tools, node, ctx, entry.action, entry.availability);
      if (button) tools.prepend(button);
    }
  }
  /** Fits the row for a pointer entering the card without moving the canvas: hovering is not navigating. */
  alignCardToolsOnHover(card: HTMLElement): void {
    this.host.canvasHold().hoverHoldsCanvas = true;
    try {
      this.alignCardTools(card);
    } finally {
      this.host.canvasHold().hoverHoldsCanvas = false;
    }
  }
  /**
   * Hangs the card's tool row from the card's left edge when, right-aligned, its left end would be under the chat window
   * or past the canvas edge (a row wider than a card on the left edge); a row wider than the visible canvas wraps. Measured,
   * so it follows panning and zooming.
   */
  alignCardTools(card: HTMLElement): void {
    if (!this.mapCanvas.viewportEl) return;
    const tools = card.querySelector<HTMLElement>(":scope > .vam-node-tools");
    if (!tools) return;
    const cardRect = card.getBoundingClientRect(),
      zoom = this.map?.viewport.zoom || 1;
    const chat = this.host.contentEl().querySelector<HTMLElement>(".vam-map-chat.is-overlay");
    const visibleLeft = Math.max(
      this.mapCanvas.viewportEl.getBoundingClientRect().left,
      chat ? chat.getBoundingClientRect().right : 0
    );
    // Measured in its natural single row: forget what an earlier fit did first.
    tools.toggleClass("is-wrapped", false);
    tools.style.removeProperty("max-width");
    tools.style.removeProperty("margin-left");
    const canvasRect = this.mapCanvas.viewportEl.getBoundingClientRect();
    const visible = { left: visibleLeft, right: canvasRect.right };
    const place = cardToolsPlacement(cardRect, tools.getBoundingClientRect().width, visible, 10 * zoom);
    tools.toggleClass("is-align-left", place.side === "left");
    if (place.maxWidth !== null) {
      tools.toggleClass("is-wrapped", true);
      // The row is drawn at `zoom * toolsScale` on screen (the stylesheet counter-scales it below 100%); max-width is in its own units.
      tools.style.maxWidth = `${place.maxWidth / (zoom * Math.max(1, 1 / zoom))}px`;
    }
    if (place.shift) tools.style.marginLeft = `${place.shift / zoom}px`;
    this.placeCardTools(card, tools, cardRect, place, zoom, canvasRect, visibleLeft);
  }
  /**
   * Puts the selected card's tool row on a side where it covers no other card (above, below, then beside), and pans the
   * canvas when the row or the card would sit under a floating control or past the canvas edge. Measured, so it follows
   * panning and zooming. A host that cannot measure (no card rectangles) keeps the row above the card.
   */
  private placeCardTools(
    card: HTMLElement,
    tools: HTMLElement,
    cardRect: DOMRect,
    place: { side: "left" | "right"; shift: number },
    zoom: number,
    canvasRect: DOMRect,
    visibleLeft: number
  ): void {
    for (const name of ["is-below", "is-side-left", "is-side-right"]) tools.toggleClass(name, false);
    tools.style.removeProperty("--vam-tools-inset");
    tools.style.removeProperty("translate");
    tools.style.removeProperty("--vam-tools-gap");
    if (cardRect.top === undefined || cardRect.bottom === undefined || !this.mapCanvas.cardEls) return;
    const box = tools.getBoundingClientRect();
    const width = box.width,
      height = box.height || 32;
    if (!(width > 0)) return;
    const gap = 10 * zoom;
    const rowRight = place.side === "left" ? undefined : cardRect.right - gap;
    const rowLeft = place.side === "left" ? cardRect.left + gap + place.shift : rowRight! - width;
    const others: ScreenRect[] = [];
    for (const other of this.mapCanvas.cardEls.values()) {
      if (other === card || !other.isConnected) continue;
      const rect = other.getBoundingClientRect?.();
      if (rect && rect.right > rect.left && rect.bottom > rect.top) others.push(rect);
    }
    // The edge entries (V3.3 A6/B28) sit outside the card on the side children grow toward; the row keeps off them.
    const edge = card.querySelector<HTMLElement>(":scope > .vam-card-edge")?.getBoundingClientRect();
    const titleBox = card.querySelector<HTMLElement>(":scope > .vam-card-title")?.getBoundingClientRect();
    const spot = chooseCardToolsSpot({
      card: cardRect,
      row: { left: rowLeft, right: rowLeft + width },
      size: { width, height },
      others,
      controls: this.host.floatingControlRects(),
      visible: { left: visibleLeft, right: canvasRect.right, top: canvasRect.top, bottom: canvasRect.bottom },
      rightGap: cardToolsSideGap("right", zoom) * zoom,
      avoid: edge && edge.right > edge.left && edge.bottom > edge.top ? [edge] : [],
      title: titleBox && titleBox.right > titleBox.left && titleBox.bottom > titleBox.top ? titleBox : undefined
    });
    // Panning moves every card alike, so the side and inset chosen here stay right. In memory only, like keyboard navigation.
    if (spot.side === "bottom") tools.toggleClass("is-below", true);
    if (spot.side === "left" || spot.side === "right") {
      tools.toggleClass("is-align-left", false);
      tools.toggleClass(spot.side === "left" ? "is-side-left" : "is-side-right", true);
      tools.style.removeProperty("margin-left");
      tools.style.setProperty("--vam-tools-gap", `${cardToolsSideGap(spot.side, zoom)}px`);
    }
    if (spot.inset) tools.style.setProperty("--vam-tools-inset", `${spot.inset / zoom}px`);
    // `translate` moves the row in card units before the counter-scale, so it does not disturb the reveal transform.
    if (spot.slide) tools.style.setProperty("translate", `${spot.slide / zoom}px 0`);
    // A framing action (Show all) is mid-way: its viewport is the answer, so the row stays where it fits instead of moving the canvas.
    // Likewise a repaint putting focus back (opening or closing a card's title/summary field redraws the card, which is taller
    // or shorter by the field and its hint): the user did not navigate, so the canvas must stay where it is.
    if ((spot.pan.dx || spot.pan.dy) && this.map && !this.host.canvasHold().canvasHeld()) {
      this.map.viewport = {
        ...this.map.viewport,
        x: this.map.viewport.x + spot.pan.dx,
        y: this.map.viewport.y + spot.pan.dy
      };
      this.host.transform();
    }
  }
  /** With several cards selected only the hovered or focused card shows its tool row (see styles.css). */
  syncToolsVisibility(): void {
    const { selected, multiSelected } = this.selection.state;
    const total = new Set([...multiSelected, ...(selected ? [selected] : [])]).size;
    this.mapCanvas.viewportEl?.toggleClass("is-multi-selected", total > 1);
  }
}
