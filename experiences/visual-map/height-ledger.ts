import { type MapDocument } from "../../map-model";

/** What the ledger asks about the open map. */
export interface HeightLedgerHost {
  map(): MapDocument | null;
}

/** What laying out cards asks of the ledger, and tells it. */
export type LayoutHeights = Pick<
  HeightLedger,
  "assumedHeight" | "seenHeight" | "foldHeight" | "last" | "pin" | "assume" | "layOutAgain"
>;

/**
 * The card heights of one map view: what each card was last seen with, on which map, what it had when it was folded away, and
 * what a layout is to assume meanwhile. It reads no DOM: the heights are measured by {@link CardFit} and handed in.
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
  /** What a layout under way is to take for this card before anything measured; see {@link pin} and {@link assume}. */
  assumedHeight(id: string): number | undefined {
    return (this.pinned?.id === id ? this.pinned.height : undefined) || this.drawnAs?.get(id);
  }

  /** A look at all the cards of `mapId`. The first one of a map forgets the map before it. True for a first look. */
  look(mapId: string, heights: Map<string, number>): boolean {
    const first = this.seenOn !== mapId;
    this.seenOn = mapId;
    this.seen = heights;
    if (first) {
      this.known = new Map();
      this.relaid = false;
    }
    // Remembered past a fold: a card unfolded again is laid out at the height it had, not a guess.
    for (const [id, height] of heights) if (height) this.known.set(this.foldKey(id), height);
    return first;
  }
  /** These cards alone were measured again: they grew. The others keep what they were seen with. */
  lookAgain(grown: ReadonlyMap<string, number>): void {
    this.seen = new Map([...this.seen, ...grown]);
    for (const [id, height] of grown) this.known.set(this.foldKey(id), height);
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
  /** Goes back to an earlier look, so that the next one still sees what grew since. */
  goBackTo(earlier: Map<string, number>): void {
    this.seen = earlier;
  }
  /** The user has the map (or a part) laid out again. */
  layOutAgain(): void {
    this.relaid = true;
  }
  /** Whether a picture on this card counts as growth in a zoom tier. After a new layout, a card unfolded just now has no seen height: its picture gets room too. */
  expects(id: string): boolean {
    return this.relaid || this.seen.has(id);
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
