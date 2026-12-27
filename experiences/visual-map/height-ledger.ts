import { cardsChangedHeight } from "../../map-layout";
import { type MapDocument } from "../../map-model";
import { type GrowthMove } from "./map-write";

/**
 * What is done about cards that got taller. "none": everything stays. "covered": only what they really cover is pushed on, with
 * no undo step (the map was only opened). "usual": what stands closer than the arrangement's space is pushed on too.
 */
export type Room = "none" | "covered" | "usual";
/**
 * Why cards take more room. "itself": a text, a picture or an AI run made the card taller. "resized", "dropped": the user did it.
 * "shown": on screen only (a tab's texts, an open list), worked out on a copy of the map. "reply": a chat reply wrote longer texts.
 * "placed": a new card on a picture's ring was placed at a guessed height and is measured now.
 */
export type GrowthReason = "itself" | "resized" | "dropped" | "shown" | "reply" | "placed";

/** What the ledger asks about the open map, and the one thing it has done: making room. Values and callbacks only, so a test needs no view. */
export interface HeightLedgerHost {
  map(): MapDocument | null;
  /** Views with the same owner share what each map was last drawn with. */
  owner(): object;
  /** What the card says now. */
  textOf(id: string): string;
  /** What an AI run does to this card now (see CardFitHost). */
  workOn(id: string): { writing: boolean; running: boolean };
  /** The newest undo step. */
  lastStep(): unknown;
  /** Selection mode, where every card has a row more. */
  selecting(): boolean;
  /** A reply is still placing its own cards. */
  placing(): boolean;
  dragging(): boolean;
  /** Whether these cards cover another ("covered") or left it less than the usual space ("close"), or are in the way of a picture's ring. */
  inTheWay(map: MapDocument, ids: ReadonlySet<string>, how: "covered" | "close" | "ring"): boolean;
  /** Whether a card was placed for this one ending at height `bare`, and `height` reaches over it. */
  placedUnder(map: MapDocument, id: string, bare: number, height: number): boolean;
  /** Those of these cards that are drawn with a picture. */
  picturesOf(ids: ReadonlySet<string>): ReadonlyMap<string, PicturedCard>;
  /** Pictures load when they are scrolled to; these are needed now. */
  loadPictures(ids: readonly string[]): void;
  /** Waits for its turn among the writes of Map.md. Not run any more when the view was closed. */
  enqueue(job: () => Promise<void>): Promise<void>;
  makeRoom(
    ids: ReadonlySet<string>,
    room: Room,
    options: { waits: boolean; instead?: readonly GrowthMove[] }
  ): Promise<GrowthMove | null>;
}

/** A drawn card, as measured. */
export interface DrawnCard {
  height: number;
  /** Its summary field is open. */
  typing?: boolean;
  /** It shows a picture. */
  pictured?: boolean;
  /** Its picture has no size yet, so the card is shorter than it will be. */
  waiting?: boolean;
}
/** A drawn card with a picture. `bare`: how high the card is without it. */
export interface PicturedCard {
  height: number;
  bare: number;
  waiting: boolean;
}
/** A look at the drawn cards. What is a function is read only when it is needed. */
export interface Look {
  cards: ReadonlyMap<string, DrawnCard>;
  /** Not at normal zoom: the cards are held at their normal height. */
  zoomed: boolean;
  /** For a map's first look: cards that show more lines than summaries were once cut at. */
  long(): ReadonlySet<string>;
  /** For a map's first look: the cards with a picture. */
  pictured(): ReadonlyMap<string, PicturedCard>;
}

/** The card heights each map was last drawn with since the plugin started, also by a view that is closed now (by owner and map id). */
const lastDrawn = new WeakMap<object, Map<string, ReadonlyMap<string, number>>>();

/** What laying out cards asks of the ledger, and tells it. */
export type LayoutHeights = Pick<
  HeightLedger,
  | "roomFor"
  | "assumedHeight"
  | "drawnAnywhere"
  | "seenHeight"
  | "foldHeight"
  | "last"
  | "pin"
  | "assume"
  | "layOutAgain"
>;

/**
 * The card heights of one map view, and whether the others make room for a card that got taller. It keeps what each card was
 * last seen with, on which map, what it had when it was folded away, how the map was when it was opened, and what a layout is to
 * assume meanwhile. It reads no DOM: the heights are measured by CardFit and handed in with {@link look}.
 */
export class HeightLedger {
  /** Heights (canvas units) the cards had at the last look, and the map they belong to. */
  private seen = new Map<string, number>();
  private seenOn: string | null = null;
  /** Last normal-zoom height of every card drawn on this map, kept while the card is folded away. */
  private known = new Map<string, number>();
  /** The user had the map laid out again since its first look: a picture still on its way is no longer part of opening. */
  private relaid = false;
  private pinned: { id: string; height: number } | null = null;
  private drawnAs: ReadonlyMap<string, number> | null = null;
  /** Whether the heights last seen were those of selection mode. */
  private seenSelecting = false;
  /** The newest undo step at the map's first look (null: none). */
  private openedWith: unknown = null;
  /** What the cards said at the map's first look. */
  private openedTexts: ReadonlyMap<string, string> = new Map();
  /** Cards to look at again when their picture is there: a summary with more lines than it was once cut at, or moved by the opening itself. */
  private openedLong: ReadonlySet<string> = new Set();
  /** A write that makes room waits for its turn or runs. */
  private settling = false;
  /** Cards that grew meanwhile. */
  private settleLater = new Set<string>();
  /** The moves made while cards were running. When the runs are over they are put back, and the cards get the room their text needs. */
  private running: { mapId: string; ids: Set<string>; moves: GrowthMove[] } | null = null;
  constructor(private readonly host: HeightLedgerHost) {}

  /** True when the open map had its first look, so the heights kept here are its own. */
  get looked(): boolean {
    return this.seenOn === this.host.map()?.id;
  }
  /** The heights of the last look, of whichever map that was. */
  get last(): Map<string, number> {
    return this.seen;
  }
  /** The height a card of the open map was last seen with. */
  seenHeight(id: string): number | undefined {
    return this.looked ? this.seen.get(id) : undefined;
  }
  /** The height a card of the open map last had while folded or open (`collapsed`; without it, as it is now). */
  foldHeight(id: string, collapsed?: boolean): number | undefined {
    return this.looked ? this.known.get(this.foldKey(id, collapsed)) : undefined;
  }
  /** The height this card was last drawn with on whichever map it stands: its copy will be as tall. */
  drawnAnywhere(id: string): number | undefined {
    for (const heights of lastDrawn.get(this.host.owner())?.values() ?? []) if (heights.has(id)) return heights.get(id);
    return this.seenHeight(id);
  }
  /** What a layout under way is to take for this card before anything measured; see {@link pin} and {@link assume}. */
  assumedHeight(id: string): number | undefined {
    return (this.pinned?.id === id ? this.pinned.height : undefined) || this.drawnAs?.get(id);
  }

  /**
   * A layout runs before a card is drawn at its final size: a cover's picture arrives later, a diamond's padding is fitted after
   * the card is built. A card that ended up taller than it was and now covers another gets the map laid out again with the real
   * heights; when nothing is covered or crowded nothing moves. The first look at a map only records heights
   * (opening or restoring a map never moves a card, so Map.md is not rewritten on every start).
   * The exception is a card that got a longer text while no view showed the map: it is taller than it was last drawn, and gets its room now.
   * Returns, for a map's first look only, the cards whose picture must be loaded now (see {@link uncover}).
   */
  look(look: Look): string[] | null {
    const map = this.host.map();
    // A chat reply or an active drag has not finished placing its cards. Preserve the previous heights until it is done.
    if (!map || this.host.placing() || this.host.dragging()) return null;
    const first = !this.looked;
    // A zoom tier (overview / detail) changes card heights on purpose: that is never a reason to push a neighbour. Looked at again at normal zoom.
    // The first look of a map opened zoomed out is the exception: the cards are held at the height they have at normal zoom, so
    // their places can be settled now (a long summary no longer makes the boxes cover each other behind the titles).
    if (look.zoomed && !first) {
      this.lookAtPictures(map.id, look.cards);
      return null;
    }
    const now = new Map<string, number>();
    // A card with its summary field open keeps the height seen before: the field (its own padding, a half-typed text) is not
    // content, and a move made for it would be written to Map.md with no step to undo it. Closed, its text is measured.
    for (const [id, card] of look.cards) now.set(id, (card.typing && this.seen.get(id)) || card.height);
    const previous = this.seen;
    // Going in or out of selection mode changes every card's height: that moves nothing.
    const selecting = this.host.selecting();
    const grew = first
      ? this.grewUnseen(map.id, now)
      : cardsChangedHeight(selecting !== this.seenSelecting ? new Map() : previous, now);
    this.seenSelecting = selecting;
    this.seenOn = map.id;
    this.seen = now;
    if (first) this.known = new Map();
    // Remembered past a fold: a card unfolded again is laid out at the height it had, not a guess.
    for (const [id, height] of now) if (height) this.known.set(this.foldKey(id), height);
    let load: string[] | null = null;
    if (first) {
      this.openedWith = this.host.lastStep() ?? null;
      this.openedTexts = new Map([...now.keys()].map(id => [id, this.host.textOf(id)]));
      // A map saved when summaries were cut at 3 lines has its cards placed for those heights. Cards whose summary now shows
      // more lines are looked at once; only a card really covering another moves, so a map without overlap is not written.
      this.openedLong = look.long();
      for (const id of this.openedLong) grew.add(id);
      this.relaid = false;
      load = this.uncover(look.pictured(), false);
    }
    if (!selecting) this.rememberDrawn(map.id, look.cards);
    if (this.runsOver() && !this.settling) {
      for (const id of this.running?.ids ?? []) if (now.has(id)) grew.add(id);
    }
    this.settle(grew, previous);
    return load;
  }
  /**
   * A zoom tier's own heights never push, but a card that is taller because its picture arrived does, at once: the same
   * room, written the same way, as at normal zoom. Zooming alone changes no seen height, so it writes nothing.
   */
  private lookAtPictures(mapId: string, cards: Look["cards"]): void {
    const previous = this.seen;
    const pictured = new Map<string, number>();
    for (const [id, card] of cards)
      // After a new layout, a card unfolded just now has no seen height: its picture gets room too.
      if ((previous.has(id) || this.relaid) && card.pictured) pictured.set(id, card.height);
    const grew = cardsChangedHeight(previous, pictured);
    if (!grew.size) return;
    this.seen = new Map(previous);
    for (const id of grew) {
      this.seen.set(id, pictured.get(id) as number);
      this.known.set(this.foldKey(id), pictured.get(id) as number);
    }
    this.rememberDrawn(mapId, cards);
    this.settle(grew, previous);
  }
  /**
   * A map saved before its pictures arrived: the layout put a card exactly its usual space under a card as high as that one
   * is without the picture, so the picture now covers it. That is pushed apart and saved, with no undo step. A card the user
   * put over another does not stand on that exact spot, and stays.
   * `arrived`: these pictures just came. Returns the cards that need theirs now: pictures load when they are scrolled to, and all
   * the room is to be made at the opening and not while the user scrolls.
   */
  uncover(pictured: ReadonlyMap<string, PicturedCard>, arrived: boolean): string[] {
    const map = this.host.map();
    if (!map) return [];
    const ids = new Set<string>(),
      soon: string[] = [];
    for (const [id, { height, bare, waiting }] of pictured) {
      if (this.openedLong.has(id)) {
        // With its picture there it got its room at the first look itself; without, it is looked at again when the picture arrives.
        if (!arrived && !waiting) continue;
      } else if (!this.host.placedUnder(map, id, bare, waiting ? Infinity : height)) continue;
      if (waiting) soon.push(id);
      else ids.add(id);
    }
    if (ids.size)
      void this.host
        .enqueue(async () => {
          const now = this.host.map();
          if (now?.id !== map.id || this.host.placing() || !this.host.inTheWay(now, ids, "covered")) return;
          this.lookAtMoved(await this.host.makeRoom(ids, "covered", { waits: false }));
        })
        .catch(() => {
          // Only the tidy-up failed; the user can lay the map out by hand.
        });
    return soon;
  }
  /**
   * Cards an opening moved were given a place while their own picture may not have been there: with it they can cover the next
   * card. Their pictures load now, and with them they are looked at once more. Ends when a look moves nothing.
   */
  private lookAtMoved(move: GrowthMove | null): void {
    if (!move) return;
    const was = new Map(move.before.nodes.map(node => [node.id, node]));
    const moved = move.after.nodes.filter(({ id, x, y }) => was.get(id)?.x !== x || was.get(id)?.y !== y);
    const pictured = this.host.picturesOf(new Set(moved.map(node => node.id)));
    if (!pictured.size) return;
    this.openedLong = new Set([...this.openedLong, ...pictured.keys()]);
    this.host.loadPictures(this.uncover(pictured, true));
  }
  /**
   * Looks at cards again after an undo or redo moved their neighbours: one that kept its longer text (no shorter than in
   * `before`) still needs its room. A card that went back to its old text is where it was, also when the user had put it over another.
   */
  settleAgain(ids: ReadonlySet<string>, before: ReadonlyMap<string, number>): void {
    const kept = new Set([...ids].filter(id => (this.seen.get(id) ?? 0) >= (before.get(id) ?? Infinity)));
    if (kept.size && !this.settling) this.queueSettle(kept, this.seen);
  }
  /** Whether room is to be made for these cards, and which: the one place this is judged. */
  roomFor(map: MapDocument, grew: ReadonlySet<string>, reason: GrowthReason = "itself"): Room {
    if (!grew.size) return "none";
    // It goes with the write (or the drawing) that is under way, which moves only what is in the way.
    if (reason === "resized" || reason === "dropped" || reason === "shown") return "usual";
    // These take a write of their own: only when a card is really covered, or in the way of a ring.
    if (reason !== "itself") {
      const covers = reason === "reply" && this.host.inTheWay(map, grew, "covered");
      return covers || this.host.inTheWay(map, grew, "ring") ? "usual" : "none";
    }
    const opening = this.onlyOpened(grew);
    const needed =
      this.host.inTheWay(map, grew, "covered") ||
      (!opening && this.host.inTheWay(map, grew, "close")) ||
      this.host.inTheWay(map, grew, "ring");
    return needed ? (opening ? "covered" : "usual") : "none";
  }
  private settle(grew: Set<string>, previous: Map<string, number>): void {
    if (!grew.size) return;
    // A write is already waiting: these cards join it (or the one after it) instead of being lost as already seen.
    if (this.settling) for (const id of grew) this.settleLater.add(id);
    else this.queueSettle(grew, previous);
  }
  /** `previous`: the heights before these cards grew. */
  private queueSettle(grew: Set<string>, previous: Map<string, number>): void {
    const map = this.host.map();
    if (!map || (!this.runsOver() && this.roomFor(map, grew) === "none")) return;
    this.settling = true;
    // One write at a time with every other Map.md write: it waits in the plugin queue. Undo takes it back together with the
    // step that made the cards grow.
    void this.host
      .enqueue(() => this.settleNow(map.id, grew, previous))
      .catch(() => {
        // Only the tidy-up failed; the user can lay the map out by hand.
      })
      .finally(() => {
        this.settling = false;
        if (this.host.map()?.id !== map.id || (!this.settleLater.size && !this.runsOver())) return;
        const later = new Set(this.settleLater);
        this.settleLater.clear();
        this.queueSettle(later, this.seen);
      });
  }
  private async settleNow(mapId: string, grew: Set<string>, previous: Map<string, number>): Promise<void> {
    const map = this.host.map();
    if (map?.id !== mapId) return;
    // A reply began while this waited: it lays out its own cards; look again at the next render.
    if (this.host.placing()) {
      this.seen = previous;
      this.settleLater.clear();
      return;
    }
    for (const id of this.settleLater) grew.add(id);
    this.settleLater.clear();
    // What was seen may be stale after the wait (another job moved cards): write only when a card is still in the way.
    const over = this.runsOver() ? this.running : null;
    const room = over ? "usual" : this.roomFor(map, grew);
    if (room === "none") return;
    for (const id of over?.ids ?? []) grew.add(id);
    // "Tidy map after fold / unfold" tidies the whole map at the fold itself, never here: a card that grew is no fold.
    const move = await this.host.makeRoom(grew, room, {
      waits: [...grew].some(id => this.host.workOn(id).writing),
      instead: over?.moves
    });
    if (room === "covered") this.lookAtMoved(move);
    if (over) this.running = null;
    else if (move && (this.running || [...grew].some(id => this.host.workOn(id).running))) {
      this.running ??= { mapId, ids: new Set(), moves: [] };
      for (const id of grew) this.running.ids.add(id);
      this.running.moves.push(move);
    }
  }
  /** True when moves were made for running cards and none of those runs goes on. */
  private runsOver(): boolean {
    if (this.running && this.running.mapId !== this.host.map()?.id) this.running = null;
    return !!this.running && ![...this.running.ids].some(id => this.host.workOn(id).running);
  }
  /**
   * The map was only opened (also after the plugin was reloaded): nothing was changed on it since, these cards say what they
   * said and no work runs on them. Cards are often drawn taller a moment after the first look, so this is not only the first look itself. Only cards
   * that really cover another make room then, the rest of the map stays where the user left it, and there is no undo step for it.
   */
  private onlyOpened(grew: ReadonlySet<string>): boolean {
    if ((this.host.lastStep() ?? null) !== this.openedWith || this.running) return false;
    return [...grew].every(id => {
      const work = this.host.workOn(id);
      return this.openedTexts.get(id) === this.host.textOf(id) && !work.running && !work.writing;
    });
  }
  /** At a map's first look: the cards that are taller than when a view last drew them. None for a map not drawn since the start. */
  private grewUnseen(mapId: string, now: ReadonlyMap<string, number>): Set<string> {
    const before = lastDrawn.get(this.host.owner())?.get(mapId);
    if (!before) return new Set();
    return cardsChangedHeight(before, new Map([...now].filter(([id]) => before.has(id))));
  }
  /** A cover that has no picture yet makes its card shorter than it is: that height is not kept. */
  private rememberDrawn(mapId: string, cards: Look["cards"]): void {
    const owner = this.host.owner();
    const maps = lastDrawn.get(owner) ?? new Map<string, ReadonlyMap<string, number>>();
    lastDrawn.set(owner, maps);
    const kept = maps.get(mapId);
    const heights = new Map<string, number>();
    for (const [id, height] of this.seen) {
      const known = cards.get(id)?.waiting ? kept?.get(id) : height;
      if (known) heights.set(id, known);
    }
    maps.set(mapId, heights);
  }
  /** A picture that belongs to the map's first look arrived: its height is recorded and is no growth. */
  record(id: string, height: number): void {
    this.seen.set(id, height);
  }
  /** A picture that was still on its way at the first look arrived. True while it is part of opening; then its height is recorded. */
  recordOpened(id: string, height: number): boolean {
    if (!this.looked || this.relaid) return false;
    this.record(id, height);
    return true;
  }
  /** The user has the map (or a part) laid out again. */
  layOutAgain(): void {
    this.relaid = true;
  }

  /** Runs a layout in which one card has this height: a fold or unfold is laid out at the height the card had in its new state. */
  pin(id: string, height: number | undefined, layOut: () => void): void {
    this.pinned = height ? { id, height } : null;
    try {
      layOut();
    } finally {
      this.pinned = null;
    }
  }
  /** Runs a layout in which these cards are as tall as given, at any zoom: a tab's texts, a card with its list open. */
  assume<T>(heights: ReadonlyMap<string, number>, layOut: () => T): T {
    this.drawnAs = heights;
    try {
      return layOut();
    } finally {
      this.drawnAs = null;
    }
  }

  /** A card's remembered height depends on whether it is folded (`id|1`) or not (`id|0`). */
  private foldKey(id: string, collapsed = !!this.host.map()?.nodes.find(node => node.id === id)?.collapsed): string {
    return `${id}|${collapsed ? 1 : 0}`;
  }
}
