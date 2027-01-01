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
const PRESSED_TAGS = [":scope > button.vam-change-tag", ":scope > button.vam-proof-tag"];

export const cardToolbars = new WeakMap<HTMLElement, HTMLElement>();
/** The class of each card toolbar button (paintCardTool): the styles and the tests find a button by it. */
const CARD_TOOL_CLASSES: Partial<Record<CardActionId, string>> = {
  ai: "vam-card-tool-ai",
  style: "vam-card-tool-style",
  "open-note": "vam-detail-button"
};

/** What a card's toolbar needs from the map view. */
export interface CardToolbarHost {
  session(): MapSession;
  selection(): TopicSelection;
  uiParts(): UiParts;
  mapCanvas(): MapCanvas;
  cardActionContext(target: MapNode): CardActionContext;
  whenEditing(action: () => void, ids: readonly string[]): void;
  openCardMoreMenu(button: HTMLElement, node: MapNode): void;
  contentEl(): HTMLElement;
  floatingControlRects(): { left: number; top: number; right: number; bottom: number }[];
  canvasHold(): CanvasHold;
  /** The camera, and whether 逐層看 draws this card in place of the map. */
  mapCamera(): { transform(): void; inLevels(id: string): boolean };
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
   * The selected card's toolbar, from the card action list (card-actions.ts CARD_TOOLBAR, B08): an ordinary card "AI |
   * Style | Note | ⋯". A button the moment refuses for
   * loading or a picture-book lock is not drawn (read-only leaves Note alone); another refusal says why on click. Every
   * button has a text label. `firstText`: on the reading screen of a card without a text, only what gives it one, AI and Note.
   */
  paintCardToolbar(tools: HTMLElement, node: MapNode, firstText = false): void {
    const ctx = { ...this.host.cardActionContext(node), surface: "toolbar" as const };
    for (const { action, availability } of actionsFor("toolbar", ctx))
      if (!firstText || action.id === "ai" || action.id === "open-note")
        this.paintCardTool(tools, node, ctx, action, availability);
    if (firstText) return;
    // ⋯ opens while the notes load too: its rows that write are greyed with the reason (decision #35, P1.1).
    const more = this.uiParts.button(tools, "⋯", () => {});
    more.addEventListener("click", () => this.host.openCardMoreMenu(more, node));
    more.addClass("vam-card-tool", "vam-card-tool-more");
    more.setAttr("aria-label", t("ui.card_tool_more"));
    more.setAttr("aria-haspopup", "menu");
  }
  /** One toolbar button for `action`, or nothing when it is not drawn now; returns the button. */
  private paintCardTool(
    tools: HTMLElement,
    node: MapNode,
    ctx: CardActionContext,
    action: CardAction,
    availability: CardAvailability
  ): void {
    // Note only reads, so it does not go through whenEditing.
    const plain = action.id === "open-note";
    if (
      !availability.ok &&
      (availability.reasonKey === CARD_ACTION_REASONS.readOnly ||
        availability.reasonKey === CARD_ACTION_REASONS.folderCopy ||
        availability.reasonKey === CARD_ACTION_REASONS.bookLock)
    )
      return;
    const cls = CARD_TOOL_CLASSES[action.id];
    const button = this.uiParts.button(tools, t(titleKeyFor(action, "toolbar", ctx)), () => {});
    button.addClass("vam-card-tool", cls ?? `vam-card-tool-${action.id}`);
    const run = (event: MouseEvent): void => {
      const now = { ...this.host.cardActionContext(node), surface: "toolbar" as const };
      const state = action.available(now);
      if (!state.ok) new Notice(t(state.reasonKey, ...(state.reasonArgs ?? [])));
      else action.run(now, { opener: button, newTab: event.metaKey || event.ctrlKey });
    };
    button.addEventListener("click", event => (plain ? run(event) : this.host.whenEditing(() => run(event), [])));
    if (action.id === "open-note") button.setAttr("aria-label", t("ui.card_tool_note_label"));
    if (action.id === "style") button.setAttr("aria-haspopup", "dialog");
    if (action.id === "ai") {
      button.setAttr("aria-haspopup", "menu");
      button.setAttr("aria-label", t("ui.card_tool_ai_label"));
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
    // A card that 逐層看 hides has no row to make room for. Asked of the view, not of the card's class: a repaint gives the
    // focus back before that class is on, and the camera would go to the card's place on the map, far from what shows.
    if (!this.mapCanvas.viewportEl || this.host.mapCamera().inLevels(card.dataset?.nodeId ?? "")) return;
    const tools = card.querySelector<HTMLElement>(":scope > .vam-node-tools");
    // Selection mode leaves the row empty.
    if (!tools || this.host.selection().state.multiSelectMode) return;
    const cardRect = card.getBoundingClientRect(),
      zoom = this.map?.viewport.zoom || 1;
    const chat = this.host.contentEl().querySelector<HTMLElement>(".vam-map-chat.is-overlay");
    const visibleLeft = Math.max(
      this.mapCanvas.viewportEl.getBoundingClientRect().left,
      chat ? chat.getBoundingClientRect().right : 0
    );
    // Rows that do not show are left at the size of an earlier zoom (counter-zoom.ts).
    // Written only when it is another size: the legend takes any write on the map for a map that still moves (map-legend.ts).
    const size = String(Math.min(zoom, 1));
    const has = [tools, this.mapCanvas.stageEl].map(el => el?.style?.getPropertyValue?.("--vam-zoom")).find(Boolean);
    if (has !== size) tools.style.setProperty("--vam-zoom", size);
    // Measured in its natural single row: forget what an earlier fit did first.
    tools.toggleClass("is-wrapped", false);
    tools.style.removeProperty("max-width");
    tools.style.removeProperty("margin-left");
    const canvasRect = this.mapCanvas.viewportEl.getBoundingClientRect();
    // Tab bookmarks standing inside the canvas's right edge take that strip of it.
    const marks = Array.from(
      this.host.contentEl().querySelectorAll?.<HTMLElement>(".vam-plain-bar.is-edge") ?? []
    ).filter(mark => mark.style.visibility !== "hidden");
    const right = Math.min(canvasRect.right, ...marks.map(mark => mark.getBoundingClientRect().left));
    const visible = { left: visibleLeft, right };
    const place = cardToolsPlacement(cardRect, tools.getBoundingClientRect().width, visible, 10 * zoom);
    tools.toggleClass("is-align-left", place.side === "left");
    if (place.maxWidth !== null) {
      tools.toggleClass("is-wrapped", true);
      // The row is drawn at `zoom * toolsScale` on screen (the stylesheet counter-scales it below 100%); max-width is in its own units.
      tools.style.maxWidth = `${place.maxWidth / (zoom * Math.max(1, 1 / zoom))}px`;
    }
    if (place.shift) tools.style.marginLeft = `${place.shift / zoom}px`;
    this.placeCardTools(card, tools, cardRect, place, zoom, {
      ...visible,
      top: canvasRect.top,
      bottom: canvasRect.bottom
    });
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
    visible: ScreenRect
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
    // So does a folded card's Expand button, in the corner where the row would otherwise lie.
    const fold = card.querySelector<HTMLElement>(".vam-node-header > .vam-collapse-button")?.getBoundingClientRect();
    // And the tags on the card's top edge that open a menu: under the row they could not be pressed.
    const tags = PRESSED_TAGS.map(tag => card.querySelector<HTMLElement>(tag)?.getBoundingClientRect());
    // And 「逐層看／摘要全開」, the only way back to the other view.
    const switches = Array.from(
      this.mapCanvas.viewportEl!.querySelectorAll?.<HTMLElement>(".vam-level-switch:not(.is-cut)") ?? []
    ).map(bar => bar.getBoundingClientRect());
    const titleBox = card.querySelector<HTMLElement>(":scope > .vam-card-title")?.getBoundingClientRect();
    const spot = chooseCardToolsSpot({
      card: cardRect,
      row: { left: rowLeft, right: rowLeft + width },
      size: { width, height },
      others,
      controls: this.host.floatingControlRects(),
      visible,
      rightGap: cardToolsSideGap("right", zoom) * zoom,
      avoid: [edge, fold, ...tags, ...switches].filter(
        rect => !!rect && rect.right > rect.left && rect.bottom > rect.top
      ) as DOMRect[],
      still: this.host.canvasHold().canvasHeld(),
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
      this.host.mapCamera().transform();
    }
  }
  /** With several cards selected only the hovered or focused card shows its tool row (see styles.css). */
  syncToolsVisibility(): void {
    const { selected, multiSelected } = this.selection.state;
    const total = new Set([...multiSelected, ...(selected ? [selected] : [])]).size;
    this.mapCanvas.viewportEl?.toggleClass("is-multi-selected", total > 1);
  }
}
