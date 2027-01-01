import { hasSvgShape, shapeInsets } from "./topic-kind-shape";
import { CLIP_PARTS } from "./card-face";
import { clampCardHeight } from "../../map-graph";
import { type TopicKind } from "../../note-values";
import type VisualAgentMapPlugin from "../../main";
import { type CanvasHold } from "./canvas-hold";
import { type CardPaintPass } from "./card-paint-pass";
import { type EdgeLayer } from "./edge-layer";
import { type NoteLoading } from "./note-loading";
import { type CardTaskContext } from "./card-task-context";
import { type CardCoverLayer } from "./card-cover-layer";
import { type MapCanvas } from "./map-canvas";
import { HeightLedger, type DrawnCard, type PicturedCard } from "./height-ledger";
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
  /**
   * What an AI run does to this card now. "writing": its text is still being written. "running": its progress and preview
   * are shown on the card, which makes it taller for that time.
   */
  workOn(id: string): { writing: boolean; running: boolean };
  /** True in selection mode, where every card has a row more (its checkbox). */
  selecting(): boolean;
}

/** A cover's frame before the picture's shape is known (styles.css `.vam-card-cover`). */
const COVER_PLACEHOLDER = 96;

const TITLE = ":scope > .vam-card-title";
const HEIGHT_HANDLE = ".vam-card-resize-y";
/** A map with so many cards that what touches all of them at once stops the hand on the wheel. */
export const BIG_MAP_CARDS = 60;
export const isBig = (cards: ReadonlyMap<string, HTMLElement> | undefined): boolean =>
  (cards?.size ?? 0) > BIG_MAP_CARDS;
/** How many cards are let go at once after the overview, how long the wheel rests first, and the pause between two lots. */
const LET_GO_AT_ONCE = 30;
const HOLD_AT_ONCE = 100;
const LET_GO_REST_MS = 200;
const LET_GO_NEXT_MS = 30;

/** The height of a drawn card: fitting its shape, marking what it cuts, and tidying the map when a card grew late. */
export class CardFit {
  private lettingGo = 0;
  /** The last hold made a card taller than it was (a tab's card, held at the original's height). */
  heldTaller = false;
  /** The card heights of this view between two looks. */
  readonly heights = new HeightLedger({
    map: () => this.map,
    owner: () => this.host.plugin(),
    textOf: id => {
      const note = this.host.session().notes.get(id);
      return `${note?.title ?? ""}\n${note?.summary ?? ""}`;
    },
    workOn: id => this.host.workOn(id),
    lastStep: () => this.history.undoEntry,
    selecting: () => this.host.selecting(),
    placing: () => this.host.renderHold() > 0 || !!this.history.grouping,
    dragging: () => !!this.host.canvasHold().dragging,
    inTheWay: (map, ids, how) =>
      how === "ring" ? this.mapLayout.ringTidyNeeded(ids) : this.mapLayout.crowded(map, ids, how === "covered"),
    placedUnder: (...args) => this.mapLayout.placedUnder(...args),
    picturesOf: ids => this.picturedCards([...this.mapCanvas.cardEls].filter(([id]) => ids.has(id))),
    loadPictures: ids => this.cardCoverLayer.loadNow(this.cardsOf(ids)),
    enqueue: job => this.host.plugin().mutate(async () => (this.closed ? undefined : job())),
    makeRoom: (ids, room, { waits, instead }) => {
      const opening = room === "covered";
      return this.host
        .mapWrite()
        .followGrowth(map => this.mapLayout.tidyAfterResize(map, ids, { opening }), { ids, waits }, instead, opening);
    }
  });
  constructor(private readonly host: CardFitHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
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
  private get closed(): boolean {
    return this.host.closed();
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
    this.fitCards([[card, kind]]);
  }
  /** fitKindShape over many cards without interleaving: every step reads all cards, then writes all cards. */
  fitCards(cards: Array<[HTMLElement, TopicKind]>): void {
    this.padCards(cards);
    this.refreshCardHeightStates(cards.map(([card]) => card));
  }
  /**
   * Called after every fit (so after every render and text change, when the card is laid out): a card with a set height is
   * marked .is-clipped while its content does not fit (the fade and the ellipsis show), and a card without one tells the
   * height handle its real height, which only exists once it is laid out.
   */
  private refreshCardHeightStates(cards: HTMLElement[]): void {
    const set: HTMLElement[] = [],
      free: HTMLElement[] = [];
    for (const card of cards) {
      const node = this.host.cardPaintPass().mapNodeById(card.dataset?.nodeId);
      if (!node) continue;
      // A card that loses its height is rebuilt by the repaint, so only a set height has a state to refresh here.
      if (!node.height) free.push(card);
      else if (card.style.height !== "") set.push(card);
    }
    this.measureClippedBatch(set);
    const heights = free.map(card => card.offsetHeight);
    free.forEach((card, i) => {
      if (heights[i])
        card
          .querySelector<HTMLElement>(HEIGHT_HANDLE)
          ?.setAttribute("aria-valuenow", String(clampCardHeight(heights[i])));
    });
  }
  /**
   * Whether a fixed-height card cuts its content. The clipped layout shrinks the content to fit, so the check runs with
   * the class off (the card then overflows by the hidden part) and puts it back when it does.
   */
  private measureClipped(card: HTMLElement): boolean {
    card.toggleClass("is-clipped", false);
    card.toggleClass("is-measuring", true);
    const clipped = this.overflows(card);
    card.toggleClass("is-measuring", false);
    card.toggleClass("is-clipped", clipped);
    return clipped;
  }
  private overflows(card: HTMLElement): boolean {
    return card.scrollHeight > card.clientHeight + 1;
  }
  /**
   * measureClipped over many cards without interleaving: all classes off, then all reads (one layout), then all classes on.
   * `read`: what else reads the cards, in the same layout; their size is set, so the classes do not change it.
   */
  private measureClippedBatch(cards: HTMLElement[], read?: () => void): void {
    for (const card of cards) {
      card.toggleClass("is-clipped", false);
      card.toggleClass("is-measuring", true);
    }
    const clipped = cards.map(card => this.overflows(card));
    read?.();
    cards.forEach((card, i) => {
      card.toggleClass("is-measuring", false);
      card.toggleClass("is-clipped", clipped[i]);
    });
  }
  markClipped(card: HTMLElement, fixed: boolean): void {
    if (fixed) this.measureClipped(card);
    else card.toggleClass("is-clipped", false);
  }
  ensureClipParts(card: HTMLElement): void {
    if (card.querySelector(":scope > .vam-card-fade")) return;
    for (const part of CLIP_PARTS) card.createSpan({ ...part, attr: { "aria-hidden": "true" } });
  }
  fitKindShapeBody(card: HTMLElement, kind: TopicKind): void {
    this.padCards([[card, kind]]);
  }
  /**
   * Runs a measure with the zoom tier's class off: zoomed out a card's title is laid over it,
   * so only this way has a card the height it has at normal zoom.
   */
  private atNormalZoom(measure: () => void): void {
    const { zoomTier, zoomTierEl, viewportEl } = this.mapCanvas;
    if (zoomTier === "normal" || !viewportEl || zoomTierEl !== viewportEl) return measure();
    const tierClass = zoomTier === "overview" ? "is-zoom-overview" : "is-zoom-detail";
    // On a big map the class comes a moment after the tier (map-camera.ts): until then the cards look as at normal zoom.
    if (viewportEl.hasClass?.(tierClass) === false) return measure();
    viewportEl.toggleClass(tierClass, false);
    try {
      measure();
    } finally {
      viewportEl.toggleClass(tierClass, true);
    }
  }
  private padCards(all: Array<[HTMLElement, TopicKind]>): void {
    const shaped = all.filter(([, kind]) => hasSvgShape(kind));
    if (shaped.length) this.atNormalZoom(() => this.padShaped(shaped));
  }
  private padShaped(cards: Array<[HTMLElement, TopicKind]>): void {
    const laid = cards
      .map(([card, kind]) => ({ card, kind, width: card.offsetWidth, fixedHeight: card.style.height }))
      .filter(({ width }) => width);
    try {
      for (const { card, kind, width, fixedHeight } of laid) {
        // A set height must not feed the measure below: the padding follows the text's natural height.
        if (fixedHeight) card.style.removeProperty("height");
        const sides = shapeInsets(kind, { width, height: 0 });
        card.style.padding = `0 ${sides.right}px 0 ${sides.left}px`;
      }
      const heights = laid.map(({ card }) => card.clientHeight);
      laid.forEach(({ card, kind, width }, i) => {
        const insets = shapeInsets(kind, { width, height: heights[i] });
        card.style.padding = `${insets.top}px ${insets.right}px ${insets.bottom}px ${insets.left}px`;
      });
    } finally {
      for (const { card, fixedHeight } of laid) if (fixedHeight) card.style.height = fixedHeight;
    }
  }
  fitKindShapes(): void {
    if (!this.mapCanvas.stageEl) return;
    const cards: Array<[HTMLElement, TopicKind]> = [];
    for (const node of this.map?.nodes ?? []) {
      const card = this.mapCanvas.cardEls.get(node.id);
      if (card) cards.push([card, this.cardContext.topicKindOf(node.id)]);
    }
    this.fitCards(cards);
  }
  /** The drawn cards are measured and looked at: a card that got taller may need room (see HeightLedger.look). */
  settleCardHeights(
    /** Cards whose cover picture arrived, and those of them (by id) whose picture is part of the map's first look. */
    sized: readonly HTMLElement[] = [],
    opened: ReadonlyMap<string, HTMLElement> = new Map()
  ): void {
    // A cover picture arrived on a card held in a zoom tier: the hold is the height without it. Let go; it is held again below.
    for (const card of sized) if (card.dataset?.detailHold) this.releaseHold(card);
    if (!this.map || this.closed || !this.mapCanvas.cardEls || this.mapCanvas.hiddenTab()) return;
    // A knowledge tree that shows a 白話 tab: its longer texts are a picture, never a reason to move cards in Map.md.
    // Zoomed out its cards still need their normal height: the overview title hangs in it.
    if (this.mapCanvas.stageEl?.querySelector?.(".vam-plain-held")) {
      this.holdPainted();
      return;
    }
    // Notes are still being read: cards are not at their final size, so nothing is recorded or tidied. The final paint is this map's first look.
    if (this.noteLoading.noteLoad) return;
    // B12-x: cards painted while in the detail tier get the normal height they had (a no-op when none is new).
    this.holdPainted();
    this.cardCoverLayer.loadNow(this.cardsOf(this.heights.uncover(this.picturedCards(opened), true)));
    // A picture of the map's first look is recorded and moves nothing, in a zoom tier like at normal zoom.
    if (this.mapCanvas.zoomTier !== "normal")
      for (const [id, card] of opened) this.heights.record(id, card.offsetHeight);
    const load = this.heights.look({
      cards: this.drawnCards(),
      zoomed: this.mapCanvas.zoomTier === "overview" || this.mapCanvas.zoomTier === "detail",
      long: () => this.cardsPastOldClamp(),
      pictured: () => this.picturedCards(this.mapCanvas.cardEls)
    });
    if (!load) return;
    this.cardCoverLayer.recordOpeningCovers(this.mapCanvas.cardEls);
    this.cardCoverLayer.loadNow(this.cardsOf(load));
  }
  /**
   * Cards painted in a zoom tier get their normal height: before what is drawn around them is measured, because a line must end on
   * its card and a frame must hold it. `drawn`: the lines are there already.
   */
  holdPainted(drawn = true): void {
    const { zoomTier, cardEls } = this.mapCanvas;
    if (this.noteLoading.noteLoad || this.mapCanvas.hiddenTab() || zoomTier === "normal") return;
    // Detail draws a card as normal zoom does: on a big map nothing is held there (map-camera.ts), so nothing is held again. Not when
    // the map is opened: its first look is the one that makes room, and it goes by the held heights like that of any other map.
    if (zoomTier === "detail" && isBig(cardEls) && this.heights.looked) return;
    if (this.holdDetailHeights(false) && drawn) this.host.edgeLayer().drawEdges();
  }
  private cardsOf(ids: readonly string[]): HTMLElement[] {
    return ids.flatMap(id => this.mapCanvas.cardEls.get(id) ?? []);
  }
  /** The cards on screen; each value is read from the DOM when the ledger asks for it. */
  private drawnCards(): Map<string, DrawnCard> {
    const { cardCoverLayer } = this;
    return new Map(
      [...this.mapCanvas.cardEls].map(([id, card]) => [
        id,
        {
          get height() {
            return card.offsetHeight;
          },
          get typing() {
            return !!card.querySelector?.(".vam-card-summary-input");
          },
          get pictured() {
            return !!card.querySelector(".vam-card-cover");
          },
          get waiting() {
            return cardCoverLayer.unsized(card);
          }
        }
      ])
    );
  }
  private picturedCards(cards: Iterable<[string, HTMLElement]>): Map<string, PicturedCard> {
    const pictured = new Map<string, PicturedCard>();
    for (const [id, card] of cards) {
      const cover = card.querySelector?.<HTMLElement>(".vam-card-cover");
      if (!cover) continue;
      const height = card.offsetHeight;
      const bare = height - cover.offsetHeight + COVER_PLACEHOLDER;
      pictured.set(id, { height, bare, waiting: this.cardCoverLayer.unsized(card) });
    }
    return pictured;
  }
  /** A map opened zoomed out had no first look yet (settleCardHeights skips the zoom tiers): when the zoom returns to normal it gets it. */
  settleFirstLookAfterTier(): void {
    // Also a map already seen: a card whose text grew while zoomed out (a research ended) was left alone in the tier and is looked at now.
    if (this.map) this.settleCardHeights();
  }
  /**
   * Cards of a free height whose summary runs over the lines it was cut at before it was shown whole (3; 2 on a diamond or an
   * ellipse). A card with a set height keeps it, so it is never one of these.
   */
  private cardsPastOldClamp(): Set<string> {
    const past = new Set<string>();
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (card.style?.height && !card.dataset?.detailHold) continue;
      const summary = card.querySelector?.<HTMLElement>(".vam-card-summary:not(.vam-book-points)");
      if (!summary?.offsetHeight) continue;
      const line = parseFloat(summary.ownerDocument.defaultView?.getComputedStyle(summary).lineHeight ?? "");
      if (!(line > 0)) continue;
      const kind = card.dataset.topicKind;
      const limit = kind === "hypothesis" || kind === "atomic" ? 2 : 3;
      if (summary.offsetHeight > line * limit + 2) past.add(id);
    }
    return past;
  }
  /** See HeightLedger.settleAgain. A zoom tier is no reason to look: the return to normal zoom does. */
  settleAgain(ids: ReadonlySet<string>, before: ReadonlyMap<string, number>): void {
    if (this.mapCanvas.zoomTier === "normal") this.heights.settleAgain(ids, before);
  }
  /**
   * B12-x: the detail tier shows more of a card inside its own frame; the frame keeps its normal height (nothing is pushed,
   * export and share read the same box). The card is held at that height and cuts the rest by the existing .is-clipped layout (fade and ellipsis).
   * `live`: read the heights from the DOM (entering the tier); otherwise from the last normal-zoom heights (cards painted inside the tier).
   * True when a card was held that was not.
   */
  holdDetailHeights(live: boolean, most = Infinity): boolean {
    if (!this.mapCanvas.cardEls) return false;
    // Reads first, writes after: no layout is forced between two cards.
    const held: Array<[HTMLElement, number]> = [];
    const unknown: Array<[HTMLElement, number]> = [];
    let taller = false;
    // In the overview nothing of a card shows that could be cut (styles.css): on a big map nobody looks for a cut there.
    const unseen = this.mapCanvas.zoomTier === "overview" && isBig(this.mapCanvas.cardEls);
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (held.length >= most) break;
      if (card.dataset.detailHold || card.style.height !== "") continue;
      // A tab's texts are longer than the original's and are shown whole: only the overview holds them (its title needs the frame).
      if (this.mapCanvas.zoomTier === "detail" && card.classList?.contains("vam-plain-held")) continue;
      // The seen heights are the original's. A card of a tab has its own texts and is measured, but in the overview it is never
      // held lower than the original: the title needs that room, and the original's places leave it free.
      const onTab = !!card.classList?.contains("vam-plain-held");
      const least = (onTab && this.mapCanvas.zoomTier === "overview" && this.heights.seenHeight(id)) || 0;
      // A picture's size arrives after the heights were seen: a card with one is measured, not held at what it was.
      const height = live
        ? card.offsetHeight
        : onTab || card.querySelector(".vam-card-cover")
          ? undefined
          : this.heights.seenHeight(id);
      if (height && least > height) taller = true;
      if (height) held.push([card, Math.max(height, least)]);
      else if (!live) unknown.push([card, least]);
    }
    // A map opened already zoomed out (or in) has no normal-zoom height yet: read it with the tier class off for one layout.
    if (
      unknown.length &&
      this.mapCanvas.zoomTier !== "normal" &&
      this.mapCanvas.zoomTierEl === this.mapCanvas.viewportEl
    )
      this.atNormalZoom(() => {
        for (const [card, least] of unknown)
          if (card.offsetHeight) held.push([card, Math.max(card.offsetHeight, least)]);
      });
    this.heldTaller = live && taller;
    for (const [card, height] of held) {
      card.style.height = `${height}px`;
      // The overview title shows as many whole lines as this height has room for (styles.css), never a line cut in half.
      // On the title alone: on the card, everything in every card would be worked out again at this one turn of the wheel.
      this.titleOf(card).style.setProperty("--vam-held-height", `${height}px`);
      card.dataset.detailHold = "1";
      // Painted in the overview, the handle was told the height of a card whose title is laid over it.
      if (!live) card.querySelector?.(HEIGHT_HANDLE)?.setAttribute("aria-valuenow", String(clampCardHeight(height)));
      if (!unseen) this.ensureClipParts(card);
    }
    if (live) return held.length > 0;
    // The areas were drawn from the zoomed-out card heights; the cards now hold their normal ones.
    // Behind 逐層看 nobody sees whether a held card is cut, and leaving that view draws the map again.
    this.measureClippedBatch(
      unseen ? [] : held.map(([card]) => card).filter(card => !card.classList?.contains("is-in-levels")),
      () => held.length && this.host.edgeLayer().drawTreeZones()
    );
    return held.length > 0;
  }
  /** Cards with a set height changed their content lines too: their clipped state is looked at again after the class is on. */
  remeasureDetailClips(): void {
    // From the overview a tab's cards come in held: they are let go.
    for (const card of this.mapCanvas.cardEls?.values() ?? [])
      if (card.dataset.detailHold && card.classList?.contains("vam-plain-held")) this.releaseHold(card);
    this.measureClippedBatch([...(this.mapCanvas.cardEls?.values() ?? [])].filter(card => card.style.height !== ""));
  }
  private releaseHold(card: HTMLElement): void {
    card.style.removeProperty("height");
    this.titleOf(card).style.removeProperty("--vam-held-height");
    delete card.dataset.detailHold;
    card.toggleClass("is-clipped", false);
  }
  /** A big map goes into the overview: holds the next cards at the height they have. False when none is left to hold. */
  holdSome(): boolean {
    window.clearTimeout(this.lettingGo);
    return this.holdDetailHeights(true, HOLD_AT_ONCE);
  }
  private titleOf(card: HTMLElement): HTMLElement {
    return card.querySelector<HTMLElement>(TITLE) ?? card;
  }
  private heldCards(): HTMLElement[] {
    return [...(this.mapCanvas.cardEls?.values() ?? [])].filter(card => card.dataset.detailHold);
  }
  /**
   * A big map leaves a zoom tier: to let all its cards go at once is a wait the hand on the wheel feels. A held card already has its
   * normal size, so that is done a few at a time once the wheel rests, and then the cards are looked at.
   */
  letGoLater(): void {
    window.clearTimeout(this.lettingGo);
    const held = new Map<HTMLElement, number>();
    const step = (): void => {
      if (this.closed || this.mapCanvas.zoomTier === "overview") return;
      // Cut: inside, the rest of the cards follow in the next lots.
      const next = this.heldCards().slice(0, LET_GO_AT_ONCE);
      for (const card of next) {
        held.set(card, parseFloat(card.style.height));
        this.releaseHold(card);
      }
      if (next.length) {
        this.lettingGo = window.setTimeout(step, LET_GO_NEXT_MS);
        return;
      }
      this.releaseDetailHeights();
      if ([...held].some(([card, height]) => card.isConnected && Math.abs(card.offsetHeight - height) > 1))
        this.host.edgeLayer().drawEdges();
      // In detail the cards are not looked at; the return to normal zoom does it.
      if (this.mapCanvas.zoomTier === "normal") this.settleFirstLookAfterTier();
    };
    this.lettingGo = window.setTimeout(step, LET_GO_REST_MS);
  }
  releaseDetailHeights(): void {
    const remeasure: HTMLElement[] = [];
    for (const card of this.mapCanvas.cardEls?.values() ?? []) {
      if (card.dataset.detailHold) this.releaseHold(card);
      else if (card.style.height !== "") remeasure.push(card);
    }
    this.measureClippedBatch(remeasure);
  }
}
