import { hasSvgShape, shapeInsets } from "./topic-kind-shape";
import { clampCardHeight } from "../../map-graph";
import { cardsChangedHeight, cardsOverlapAny } from "../../map-layout";
import { type TopicKind } from "../../note-values";
import type VisualAgentMapPlugin from "../../main";
import { type CanvasHold } from "./canvas-hold";
import { type CardPaintPass } from "./card-paint-pass";
import { type EdgeLayer } from "./edge-layer";
import { type NoteLoading } from "./note-loading";
import { type CardTaskContext } from "./card-task-context";
import { type CardCoverLayer } from "./card-cover-layer";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type MapWrite } from "./map-write";
import { type MapSession } from "./session/map-session";

/** What fitting and measuring cards needs from the map view. */
export interface CardFitHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapCanvas(): MapCanvas;
  cardContext(): CardTaskContext;
  cardCoverLayer(): CardCoverLayer;
  mapLayout(): MapLayout;
  mapWrite(): MapWrite;
  cardPaintPass(): CardPaintPass;
  closed(): boolean;
  canvasHold(): CanvasHold;
  renderHold(): number;
  noteLoading(): NoteLoading;
  edgeLayer(): EdgeLayer;
}

/** The height of a drawn card: fitting its shape, marking what it cuts, and tidying the map when a card grew late. */
export class CardFit {
  private settling = false;
  /** Cards that grew while a settle write was waiting (see settleCardHeights). */
  private settleLater = new Set<string>();
  constructor(private readonly host: CardFitHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get cardCoverLayer(): CardCoverLayer {
    return this.host.cardCoverLayer();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get renderHold(): number {
    return this.host.renderHold();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  /**
   * Sizes an SVG-shaped card's padding so its text sits inside the shape: the side padding comes from the width, then the
   * text block is measured and the top and bottom padding follow its height. The card then grows with its text, and
   * dragging, arranging and the relation lines read its real height. A card that is not laid out yet (a hidden pane) is
   * left with the stylesheet's fallback padding and fitted by the next resize.
   */
  fitKindShape(card: HTMLElement, kind: TopicKind): void {
    this.fitKindShapeBody(card, kind);
    this.refreshCardHeightState(card);
  }
  /**
   * Called after every fit (so after every render and text change, when the card is laid out): a card with a set height is
   * marked .is-clipped while its content does not fit (the fade and the ellipsis show), and a card without one tells the
   * height handle its real height, which only exists once it is laid out.
   */
  private refreshCardHeightState(card: HTMLElement): void {
    const node = this.host.cardPaintPass().mapNodeById(card.dataset?.nodeId);
    if (!node) return;
    // A card that loses its height is rebuilt by the repaint, so only a set height has a state to refresh here.
    if (node.height && card.style.height !== "") this.measureClipped(card);
    else if (card.offsetHeight && !node.height)
      card
        .querySelector<HTMLElement>(".vam-card-resize-y")
        ?.setAttribute("aria-valuenow", String(clampCardHeight(card.offsetHeight)));
  }
  /**
   * Whether a fixed-height card cuts its content. The clipped layout shrinks the content to fit, so the check runs with
   * the class off (the card then overflows by the hidden part) and puts it back when it does.
   */
  private measureClipped(card: HTMLElement): boolean {
    card.toggleClass("is-clipped", false);
    const clipped = this.overflows(card);
    card.toggleClass("is-clipped", clipped);
    return clipped;
  }
  private overflows(card: HTMLElement): boolean {
    return card.scrollHeight > card.clientHeight + 1;
  }
  /** measureClipped over many cards without interleaving: all classes off, then all reads (one layout), then all classes on. */
  private measureClippedBatch(cards: HTMLElement[]): void {
    for (const card of cards) card.toggleClass("is-clipped", false);
    const clipped = cards.map(card => this.overflows(card));
    cards.forEach((card, i) => card.toggleClass("is-clipped", clipped[i]));
  }
  markClipped(card: HTMLElement, fixed: boolean): void {
    if (fixed) this.measureClipped(card);
    else card.toggleClass("is-clipped", false);
  }
  /** The fade and the ellipsis of a fixed-height card are real elements (the card's ::after is the running scan line). */
  ensureClipParts(card: HTMLElement): void {
    if (card.querySelector(":scope > .vam-card-fade")) return;
    card.createSpan({ cls: "vam-card-fade", attr: { "aria-hidden": "true" } });
    card.createSpan({ cls: "vam-card-more", text: "…", attr: { "aria-hidden": "true" } });
  }
  fitKindShapeBody(card: HTMLElement, kind: TopicKind): void {
    if (!hasSvgShape(kind)) return;
    const width = card.offsetWidth;
    if (!width) return;
    // A set height must not feed the measure below: the padding follows the text's natural height.
    const fixedHeight = card.style.height;
    if (fixedHeight) card.style.removeProperty("height");
    try {
      this.fitKindShapePadding(card, kind, width);
    } finally {
      if (fixedHeight) card.style.height = fixedHeight;
    }
  }
  private fitKindShapePadding(card: HTMLElement, kind: TopicKind, width: number): void {
    const sides = shapeInsets(kind, { width, height: 0 });
    card.style.padding = `0 ${sides.right}px 0 ${sides.left}px`;
    const height = card.clientHeight;
    const insets = shapeInsets(kind, { width, height });
    card.style.padding = `${insets.top}px ${insets.right}px ${insets.bottom}px ${insets.left}px`;
  }
  fitKindShapes(): void {
    if (!this.mapCanvas.stageEl) return;
    for (const node of this.map?.nodes ?? []) {
      const card = this.mapCanvas.cardEls.get(node.id);
      if (card) this.fitKindShape(card, this.cardContext.topicKindOf(node.id));
    }
  }
  /**
   * A layout runs before a card is drawn at its final size: a cover's picture arrives later, a diamond's padding is fitted after
   * the card is built. A card that ended up taller than it was and now covers another gets the map laid out again with the real
   * heights; when nothing is covered nothing moves. The first paint of a map only records heights, and so does a cover picture that
   * arrives for that first paint (opening or restoring a map never moves a card, so Map.md is not rewritten on every start).
   */
  settleCardHeights(): void {
    if (!this.map || this.closed || !this.mapCanvas.cardEls || this.mapCanvas.hiddenTab()) return;
    // Notes are still being read: cards are not at their final size, so nothing is recorded or tidied. The final paint is this map's first look.
    if (this.noteLoading.noteLoad) return;
    // B12-x: cards painted while in the detail tier get the normal height they had (a no-op when none is new).
    if (this.mapCanvas.zoomTier !== "normal") this.holdDetailHeights(false);
    // A zoom tier (overview / detail) changes card heights on purpose: that is never a reason to push a neighbour. Looked at again at normal zoom.
    if (this.mapCanvas.zoomTier === "overview" || this.mapCanvas.zoomTier === "detail") return;
    // A chat reply or an active drag has not finished placing its cards. Preserve the previous heights until it is done.
    if (this.renderHold > 0 || this.history.grouping || this.canvasHold.dragging) return;
    const now = new Map<string, number>();
    for (const [id, card] of this.mapCanvas.cardEls) now.set(id, card.offsetHeight);
    const first = this.mapLayout.heightsSeenMap !== this.map.id;
    const previous = this.mapLayout.heightsSeen;
    const grew = cardsChangedHeight(first ? new Map() : previous, now);
    this.mapLayout.heightsSeenMap = this.map.id;
    this.mapLayout.heightsSeen = now;
    // Remembered past a fold: a card unfolded again is laid out at the height it had, not a guess.
    if (first) this.mapLayout.heightsKnown = new Map();
    for (const [id, height] of now) if (height) this.mapLayout.heightsKnown.set(this.mapLayout.foldKey(id), height);
    if (first) {
      this.cardCoverLayer.recordOpeningCovers(this.mapCanvas.cardEls);
    }
    if (!grew.size) return;
    if (this.settling) {
      // A write is already waiting: these cards join it (or the one after it) instead of being lost as already seen.
      for (const id of grew) this.settleLater.add(id);
      return;
    }
    this.queueSettle(new Set(grew), previous);
  }
  private queueSettle(grew: Set<string>, previous: Map<string, number>): void {
    if (!this.map) return;
    if (
      !cardsOverlapAny(this.map.nodes, grew, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf) &&
      !this.mapLayout.ringTidyNeeded(grew)
    )
      return;
    this.settling = true;
    const mapId = this.map.id;
    // One write at a time with every other Map.md write: it waits in the plugin queue. With no step of the
    // user's or the AI's behind it (opening, a cover arriving) it is an undo step of its own.
    void this.plugin
      .mutate(async () => {
        if (!this.map || this.closed || this.map.id !== mapId) return;
        // A reply began while this waited: it lays out its own cards; look again at the next render.
        if (this.renderHold > 0 || this.history.grouping) {
          this.mapLayout.heightsSeen = previous;
          this.settleLater.clear();
          return;
        }
        for (const id of this.settleLater) grew.add(id);
        this.settleLater.clear();
        // What was seen may be stale after the wait (another job moved cards): write only for an overlap that is still there.
        if (
          !cardsOverlapAny(this.map.nodes, grew, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf) &&
          !this.mapLayout.ringTidyNeeded(grew)
        )
          return;
        // With "tidy map after fold / unfold" on, a card that grew late (a cover picture) tidies the whole map too.
        await this.mapWrite.mapChange(
          map =>
            this.plugin.settings.autoTidyOnFold
              ? this.mapLayout.arrangeAll(map)
              : this.mapLayout.tidyAfterResize(map, grew),
          false
        );
      })
      .catch(() => {
        // Only the tidy-up failed; the user can lay the map out by hand.
      })
      .finally(() => {
        this.settling = false;
        if (!this.settleLater.size || this.map?.id !== mapId) return;
        const later = new Set(this.settleLater);
        this.settleLater.clear();
        this.queueSettle(later, this.mapLayout.heightsSeen);
      });
  }
  /**
   * B12-x: the detail tier shows more of a card inside its own frame; the frame keeps its normal height (nothing is pushed,
   * export and share read the same box). The card is held at that height and cuts the rest by the existing .is-clipped layout (fade and ellipsis).
   * `live`: read the heights from the DOM (entering the tier); otherwise from the last normal-zoom heights (cards painted inside the tier).
   */
  holdDetailHeights(live: boolean): void {
    if (!this.mapCanvas.cardEls) return;
    // Reads first, writes after: no layout is forced between two cards.
    const held: Array<[HTMLElement, number]> = [];
    const unknown: HTMLElement[] = [];
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (card.dataset.detailHold || card.style.height !== "") continue;
      const height = live
        ? card.offsetHeight
        : this.mapLayout.heightsSeenMap === this.map?.id
          ? this.mapLayout.heightsSeen.get(id)
          : undefined;
      if (height) held.push([card, height]);
      else if (!live) unknown.push(card);
    }
    // A map opened already zoomed out (or in) has no normal-zoom height yet: read it with the tier class off for one layout.
    const tierClass = this.mapCanvas.zoomTier === "overview" ? "is-zoom-overview" : "is-zoom-detail";
    if (
      unknown.length &&
      this.mapCanvas.viewportEl &&
      this.mapCanvas.zoomTier !== "normal" &&
      this.mapCanvas.zoomTierEl === this.mapCanvas.viewportEl
    ) {
      this.mapCanvas.viewportEl.toggleClass(tierClass, false);
      for (const card of unknown) if (card.offsetHeight) held.push([card, card.offsetHeight]);
      this.mapCanvas.viewportEl.toggleClass(tierClass, true);
    }
    for (const [card, height] of held) {
      card.style.height = `${height}px`;
      card.dataset.detailHold = "1";
      this.ensureClipParts(card);
    }
    if (!live) this.measureClippedBatch(held.map(([card]) => card));
    // The areas were drawn from the zoomed-out card heights; the cards now hold their normal ones.
    if (!live && held.length) this.host.edgeLayer().drawTreeZones();
  }
  /** Cards with a set height changed their content lines too: their clipped state is looked at again after the class is on. */
  remeasureDetailClips(): void {
    this.measureClippedBatch([...(this.mapCanvas.cardEls?.values() ?? [])].filter(card => card.style.height !== ""));
  }
  releaseDetailHeights(): void {
    const remeasure: HTMLElement[] = [];
    for (const card of this.mapCanvas.cardEls?.values() ?? []) {
      if (card.dataset.detailHold) {
        card.style.removeProperty("height");
        delete card.dataset.detailHold;
        card.toggleClass("is-clipped", false);
      } else if (card.style.height !== "") remeasure.push(card);
    }
    this.measureClippedBatch(remeasure);
  }
}
