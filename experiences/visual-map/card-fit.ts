import { hasSvgShape, shapeInsets } from "./topic-kind-shape";
import { clampCardHeight } from "../../map-graph";
import { cardsChangedHeight } from "../../map-layout";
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
import { type GrowthMove, type MapWrite } from "./map-write";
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

/** The card heights each map was last drawn with since the plugin started, also by a view that is closed now (by plugin and map id). */
const lastDrawn = new WeakMap<object, Map<string, ReadonlyMap<string, number>>>();

/** A cover's frame before the picture's shape is known (styles.css `.vam-card-cover`). */
const COVER_PLACEHOLDER = 96;

/** The height of a drawn card: fitting its shape, marking what it cuts, and tidying the map when a card grew late. */
export class CardFit {
  private settling = false;
  /** The moves made while cards were running. When the runs are over they are put back, and the cards get the room their text needs. */
  private running: { mapId: string; ids: Set<string>; moves: GrowthMove[] } | null = null;
  /** Whether the heights last seen were those of selection mode. */
  private seenSelecting = false;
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
          .querySelector<HTMLElement>(".vam-card-resize-y")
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
  /** The fade and the ellipsis of a fixed-height card are real elements (the card's ::after is the running scan line). */
  ensureClipParts(card: HTMLElement): void {
    if (card.querySelector(":scope > .vam-card-fade")) return;
    card.createSpan({ cls: "vam-card-fade", attr: { "aria-hidden": "true" } });
    card.createSpan({ cls: "vam-card-more", text: "…", attr: { "aria-hidden": "true" } });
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
  /**
   * A layout runs before a card is drawn at its final size: a cover's picture arrives later, a diamond's padding is fitted after
   * the card is built. A card that ended up taller than it was and now covers another gets the map laid out again with the real
   * heights; when nothing is covered or crowded nothing moves. The first paint of a map only records heights, and so does a cover picture that
   * arrives for that first paint (opening or restoring a map never moves a card, so Map.md is not rewritten on every start).
   * The exception is a card that got a longer text while no view showed the map: it is taller than it was last drawn, and gets its room now.
   */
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
      if (!this.noteLoading.noteLoad && this.mapCanvas.zoomTier !== "normal") {
        this.holdDetailHeights(false);
        // The paint drew the lines before the cards got these heights: a line must end on its card, or its arrow is under it.
        this.host.edgeLayer().drawEdges();
      }
      return;
    }
    // Notes are still being read: cards are not at their final size, so nothing is recorded or tidied. The final paint is this map's first look.
    if (this.noteLoading.noteLoad) return;
    // B12-x: cards painted while in the detail tier get the normal height they had (a no-op when none is new).
    if (this.mapCanvas.zoomTier !== "normal") this.holdDetailHeights(false);
    this.uncoverPictures(opened, true);
    // A picture of the map's first look is recorded and moves nothing, in a zoom tier like at normal zoom.
    if (this.mapCanvas.zoomTier !== "normal")
      for (const [id, card] of opened) this.mapLayout.heightsSeen.set(id, card.offsetHeight);
    // A zoom tier (overview / detail) changes card heights on purpose: that is never a reason to push a neighbour. Looked at again at normal zoom.
    // The first look of a map opened zoomed out is the exception: the cards are held at the height they have at normal zoom, so
    // their places can be settled now (a long summary no longer makes the boxes cover each other behind the titles).
    const firstLook = this.mapLayout.heightsSeenMap !== this.map.id;
    if ((this.mapCanvas.zoomTier === "overview" || this.mapCanvas.zoomTier === "detail") && !firstLook)
      return this.settlePicturesInTier();
    // A chat reply or an active drag has not finished placing its cards. Preserve the previous heights until it is done.
    if (this.renderHold > 0 || this.history.grouping || this.canvasHold.dragging) return;
    const now = new Map<string, number>();
    // A card with its summary field open keeps the height seen before: the field (its own padding, a half-typed text) is not
    // content, and a move made for it would be written to Map.md with no step to undo it. Closed, its text is measured.
    for (const [id, card] of this.mapCanvas.cardEls)
      now.set(
        id,
        (card.querySelector?.(".vam-card-summary-input") && this.mapLayout.heightsSeen.get(id)) || card.offsetHeight
      );
    const first = this.mapLayout.heightsSeenMap !== this.map.id;
    const previous = this.mapLayout.heightsSeen;
    // Going in or out of selection mode changes every card's height: that moves nothing.
    const selecting = this.host.selecting();
    const grew = first
      ? this.grewUnseen(this.map.id, now)
      : cardsChangedHeight(selecting !== this.seenSelecting ? new Map() : previous, now);
    this.seenSelecting = selecting;
    this.mapLayout.heightsSeenMap = this.map.id;
    this.mapLayout.heightsSeen = now;
    // Remembered past a fold: a card unfolded again is laid out at the height it had, not a guess.
    if (first) this.mapLayout.heightsKnown = new Map();
    for (const [id, height] of now) if (height) this.mapLayout.heightsKnown.set(this.mapLayout.foldKey(id), height);
    if (first) {
      this.openedWith = this.history.undoEntry ?? null;
      this.openedTexts = new Map([...now.keys()].map(id => [id, this.textOf(id)]));
      this.cardCoverLayer.recordOpeningCovers(this.mapCanvas.cardEls);
      // A map saved when summaries were cut at 3 lines has its cards placed for those heights. Cards whose summary now shows
      // more lines are looked at once; only a card really covering another moves, so a map without overlap is not written.
      this.openedLong = this.cardsPastOldClamp();
      for (const id of this.openedLong) grew.add(id);
      this.mapLayout.relaid = false;
      this.uncoverPictures(this.mapCanvas.cardEls, false);
    }
    if (!selecting) this.rememberDrawn(this.map.id, now);
    if (this.runsOver() && !this.settling) {
      for (const id of this.running?.ids ?? []) if (now.has(id)) grew.add(id);
    }
    if (!grew.size) return;
    if (this.settling) {
      // A write is already waiting: these cards join it (or the one after it) instead of being lost as already seen.
      for (const id of grew) this.settleLater.add(id);
      return;
    }
    this.queueSettle(new Set(grew), previous);
  }
  /**
   * A zoom tier's own heights never push, but a card that is taller because its picture arrived does, at once: the same
   * room, written the same way, as at normal zoom. Zooming alone changes no seen height, so it writes nothing.
   */
  private settlePicturesInTier(): void {
    // Not placed yet (a reply, a drag): the seen heights stay, so the return to normal zoom still sees the growth.
    if (this.renderHold > 0 || this.history.grouping || this.canvasHold.dragging) return;
    const previous = this.mapLayout.heightsSeen;
    const pictured = new Map<string, number>();
    for (const [id, card] of this.mapCanvas.cardEls)
      // After a new layout, a card unfolded just now has no seen height: its picture gets room too.
      if ((previous.has(id) || this.mapLayout.relaid) && card.querySelector(".vam-card-cover"))
        pictured.set(id, card.offsetHeight);
    const grew = cardsChangedHeight(previous, pictured);
    if (!grew.size) return;
    const now = new Map(previous);
    for (const id of grew) {
      now.set(id, pictured.get(id) as number);
      this.mapLayout.heightsKnown.set(this.mapLayout.foldKey(id), pictured.get(id) as number);
    }
    this.mapLayout.heightsSeen = now;
    this.rememberDrawn(this.map!.id, now);
    if (this.settling) for (const id of grew) this.settleLater.add(id);
    else this.queueSettle(grew, previous);
  }
  /**
   * A map saved before its pictures arrived: the layout put a card exactly its usual space under a card as high as that one
   * is without the picture, so the picture now covers it. That is pushed apart and saved, with no undo step. A card the user
   * put over another does not stand on that exact spot, and stays.
   */
  private uncoverPictures(cards: Iterable<[string, HTMLElement]>, arrived: boolean): void {
    const ids = new Set<string>(),
      soon: HTMLElement[] = [];
    for (const [id, card] of cards) {
      const cover = card.querySelector?.<HTMLElement>(".vam-card-cover");
      if (!cover) continue;
      const bare = card.offsetHeight - cover.offsetHeight + COVER_PLACEHOLDER;
      const unsized = this.cardCoverLayer.unsized(card);
      if (this.openedLong.has(id)) {
        // With its picture there it got its room at the first look itself; without, it is looked at again when the picture arrives.
        if (!arrived && !unsized) continue;
      } else if (!this.mapLayout.placedUnder(this.map!, id, bare, unsized ? Infinity : card.offsetHeight)) continue;
      if (unsized) soon.push(card);
      else ids.add(id);
    }
    // Pictures load when they are scrolled to; these cards need theirs now, so all the room is made at the opening and not while the user scrolls.
    this.cardCoverLayer.loadNow(soon);
    if (!ids.size) return;
    const mapId = this.map!.id;
    void this.plugin
      .mutate(async () => {
        if (!this.map || this.closed || this.map.id !== mapId || this.renderHold > 0 || this.history.grouping) return;
        if (!this.mapLayout.crowded(this.map, ids, true)) return;
        this.lookAtMoved(
          await this.mapWrite.followGrowth(
            map => this.mapLayout.tidyAfterResize(map, ids, { opening: true }),
            { ids, waits: false },
            [],
            true
          )
        );
      })
      .catch(() => {
        // Only the tidy-up failed; the user can lay the map out by hand.
      });
  }
  /**
   * Cards an opening moved were given a place while their own picture may not have been there: with it they can cover the next
   * card. Their pictures load now, and with them they are looked at once more. Ends when a look moves nothing.
   */
  private lookAtMoved(move: GrowthMove | null): void {
    if (!move || !this.map) return;
    const was = new Map(move.before.nodes.map(node => [node.id, node]));
    const moved: Array<[string, HTMLElement]> = [];
    for (const { id, x, y } of move.after.nodes) {
      const card = this.mapCanvas.cardEls.get(id);
      if (card && (was.get(id)?.x !== x || was.get(id)?.y !== y)) moved.push([id, card]);
    }
    if (!moved.length) return;
    this.openedLong = new Set([...this.openedLong, ...moved.map(([id]) => id)]);
    this.uncoverPictures(moved, true);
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
  /** At a map's first paint: the cards that are taller than when a view last drew them. None for a map not drawn since the start. */
  private grewUnseen(mapId: string, now: ReadonlyMap<string, number>): Set<string> {
    const before = lastDrawn.get(this.plugin)?.get(mapId);
    if (!before) return new Set();
    return cardsChangedHeight(before, new Map([...now].filter(([id]) => before.has(id))));
  }
  /** A cover that has no picture yet makes its card shorter than it is: that height is not kept. */
  private rememberDrawn(mapId: string, now: ReadonlyMap<string, number>): void {
    const maps = lastDrawn.get(this.plugin) ?? new Map<string, ReadonlyMap<string, number>>();
    lastDrawn.set(this.plugin, maps);
    const kept = maps.get(mapId);
    const heights = new Map<string, number>();
    for (const [id, height] of now) {
      const card = this.mapCanvas.cardEls.get(id);
      const known = card && this.cardCoverLayer.unsized(card) ? kept?.get(id) : height;
      if (known) heights.set(id, known);
    }
    maps.set(mapId, heights);
  }
  /** The drawn card heights last seen, to give to {@link settleAgain}. */
  heights(): ReadonlyMap<string, number> {
    return this.mapLayout.heightsSeen;
  }
  /**
   * Looks at cards again after an undo or redo moved their neighbours: one that kept its longer text (no shorter than in
   * `before`) still needs its room. A card that went back to its old text is where it was, also when the user had put it over another.
   */
  settleAgain(ids: ReadonlySet<string>, before: ReadonlyMap<string, number>): void {
    const seen = this.mapLayout.heightsSeen;
    const kept = new Set([...ids].filter(id => (seen.get(id) ?? 0) >= (before.get(id) ?? Infinity)));
    if (kept.size && !this.settling && this.mapCanvas.zoomTier === "normal") this.queueSettle(kept, seen);
  }
  /** True when moves were made for running cards and none of those runs goes on. */
  private runsOver(): boolean {
    if (this.running && this.running.mapId !== this.map?.id) this.running = null;
    return !!this.running && ![...this.running.ids].some(id => this.host.workOn(id).running);
  }
  /** The newest undo step at the map's first look (null: none). */
  private openedWith: unknown = null;
  /** What the cards said at the map's first look. */
  private openedTexts: ReadonlyMap<string, string> = new Map();
  /** Cards to look at again when their picture is there: a summary with more lines than it was once cut at, or moved by the opening itself. */
  private openedLong: ReadonlySet<string> = new Set();
  private textOf(id: string): string {
    const note = this.host.session().notes.get(id);
    return `${note?.title ?? ""}\n${note?.summary ?? ""}`;
  }
  /**
   * The map was only opened (also after the plugin was reloaded): nothing was changed on it since, these cards say what they
   * said and no work runs on them. Cards are often drawn taller a moment after the first look, so this is not only the first look itself. Only cards
   * that really cover another make room then, the rest of the map stays where the user left it, and there is no undo step for it.
   */
  private onlyOpened(grew: ReadonlySet<string>): boolean {
    if ((this.history.undoEntry ?? null) !== this.openedWith || this.running) return false;
    return [...grew].every(id => {
      const work = this.host.workOn(id);
      return this.openedTexts.get(id) === this.textOf(id) && !work.running && !work.writing;
    });
  }
  private queueSettle(grew: Set<string>, previous: Map<string, number>): void {
    if (!this.map) return;
    const inTheWay = (map: NonNullable<typeof this.map>): boolean =>
      this.mapLayout.crowded(map, grew, true) ||
      (this.mapLayout.crowded(map, grew) && !this.onlyOpened(grew)) ||
      this.mapLayout.ringTidyNeeded(grew);
    if (!this.runsOver() && !inTheWay(this.map)) return;
    this.settling = true;
    const mapId = this.map.id;
    // One write at a time with every other Map.md write: it waits in the plugin queue. Undo takes it back together with the
    // step that made the cards grow.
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
        // What was seen may be stale after the wait (another job moved cards): write only when a card is still in the way.
        const over = this.runsOver() ? this.running : null;
        if (!over && !inTheWay(this.map)) return;
        for (const id of over?.ids ?? []) grew.add(id);
        const opening = !over && this.onlyOpened(grew);
        // "Tidy map after fold / unfold" tidies the whole map at the fold itself, never here: a card that grew is no fold.
        const move = await this.mapWrite.followGrowth(
          map => this.mapLayout.tidyAfterResize(map, grew, { opening }),
          { ids: grew, waits: [...grew].some(id => this.host.workOn(id).writing) },
          over?.moves,
          opening
        );
        if (opening) this.lookAtMoved(move);
        if (over) this.running = null;
        else if (move && (this.running || [...grew].some(id => this.host.workOn(id).running))) {
          this.running ??= { mapId, ids: new Set(), moves: [] };
          for (const id of grew) this.running.ids.add(id);
          this.running.moves.push(move);
        }
      })
      .catch(() => {
        // Only the tidy-up failed; the user can lay the map out by hand.
      })
      .finally(() => {
        this.settling = false;
        if (this.map?.id !== mapId || (!this.settleLater.size && !this.runsOver())) return;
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
    const unknown: Array<[HTMLElement, number]> = [];
    const seen = this.mapLayout.heightsSeenMap === this.map?.id ? this.mapLayout.heightsSeen : undefined;
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (card.dataset.detailHold || card.style.height !== "") continue;
      // A tab's texts are longer than the original's and are shown whole: only the overview holds them (its title needs the frame).
      if (this.mapCanvas.zoomTier === "detail" && card.classList?.contains("vam-plain-held")) continue;
      // The seen heights are the original's. A card of a tab has its own texts and is measured, but in the overview it is never
      // held lower than the original: the title needs that room, and the original's places leave it free.
      const onTab = !!card.classList?.contains("vam-plain-held");
      const least = (onTab && this.mapCanvas.zoomTier === "overview" && seen?.get(id)) || 0;
      // A picture's size arrives after the heights were seen: a card with one is measured, not held at what it was.
      const height = live
        ? card.offsetHeight
        : onTab || card.querySelector(".vam-card-cover")
          ? undefined
          : seen?.get(id);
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
    for (const [card, height] of held) {
      card.style.height = `${height}px`;
      // The overview title shows as many whole lines as this height has room for (styles.css), never a line cut in half.
      card.style.setProperty("--vam-held-height", `${height}px`);
      card.dataset.detailHold = "1";
      this.ensureClipParts(card);
    }
    if (live) return;
    // The areas were drawn from the zoomed-out card heights; the cards now hold their normal ones.
    // Behind 逐層看 nobody sees whether a held card is cut, and leaving that view draws the map again.
    this.measureClippedBatch(
      held.map(([card]) => card).filter(card => !card.classList?.contains("is-in-levels")),
      () => held.length && this.host.edgeLayer().drawTreeZones()
    );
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
    card.style.removeProperty("--vam-held-height");
    delete card.dataset.detailHold;
    card.toggleClass("is-clipped", false);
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
