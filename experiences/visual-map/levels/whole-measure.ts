// How tall the cards of 逐層看 are with their words, which only the page itself can say, and the whole map laid out with that.
import type { MapDocument } from "../../../map-model";
import type { LayoutKind } from "../../../map-layout";
import { drawFace, statusOf, type LevelCard } from "./level-face";
import type { CardSource } from "./level-host";
import type { LevelTree } from "./level-tree";
import { smallPictureRoom } from "./level-picture";
import { countBelow } from "./planned-cards";
import {
  acrossUnder,
  eachOf,
  flowColumns,
  flowLayout,
  leavesRoom,
  LISTS,
  looseLayout,
  looseWidth,
  noWider,
  MOST_COLUMNS,
  placeSmall,
  SMALLER,
  smallCards,
  smallHeight,
  type SmallCards,
  type TopicSize,
  better,
  isEven,
  type Tried
} from "./flow-layout";
import { drawPartList, drawPoints, FEW_NAMES, MOST_POINTS } from "./point-list";
import {
  BESIDE,
  LEVEL_FOOT,
  LEVEL_TOP,
  saidLayout,
  type Heights,
  type LevelBox,
  type WholeLayout
} from "./whole-layout";

/** Less than a row of cards is no reason for columns that are less even. */
const CLEARLY = 40;
/** The title of a topic with what is around its words, and one line of its conclusion. */
const TOPIC_AROUND = 120;
const TOPIC_LINE = 25.6;
/** The widest card of the second level while the third is folded. */
const FOLDED_CARD = 960;

/** A changed card shows a dot there; what else a card says about itself keeps its words. */
const tagRoom = ({ text, look }: NonNullable<LevelCard["tag"]>): number =>
  look.includes("vam-change-tag") ? 14 : text.length * 12 + 36;
/** What the trees of a map have in common, so that they look the same. */
export interface SameForAll {
  size: TopicSize;
  /** There is only one tree, which fills the screen. */
  alone: boolean;
  /** The third level, if the map has one. */
  small?: SmallCards;
  zoom: number;
  /** The most lines of a conclusion. */
  lines?: number;
  /** The same for the topic, which gives way first. */
  topicLines?: number;
  /** No card that stands alone is wider than the trees around it. */
  widest?: number;
  /** The third level is folded: the topic stays as wide as it is with it. */
  topic?: number;
}
interface Drawn {
  tree: LevelTree;
  /** With its third level, where `tree` leaves it out. */
  full?: LevelTree;
  direction: LayoutKind;
}
const roomIn = (viewport: HTMLElement): number => viewport.clientHeight - LEVEL_TOP - LEVEL_FOOT;
/** What gives way when a map is higher than the screen, in this order: the size, then the conclusions, the topic's first. */
function* waysToFit(
  size: TopicSize,
  room: number
): Generator<{ cut: number; zoom: number; tight?: boolean; lines?: number; topicLines?: number }> {
  for (const cut of size === "short" ? [0, 2, 1] : [0, 3, 2, 1])
    for (const { zoom, tight } of SMALLER) {
      const lines = cut === 3 ? undefined : cut || undefined;
      const topicLines = !cut
        ? undefined
        : size === "above"
          ? Math.min(3, cut + 1)
          : Math.max(3, Math.floor((room / zoom - TOPIC_AROUND) / TOPIC_LINE));
      yield { cut, zoom, tight, lines, topicLines };
    }
}

export class WholeMeasure {
  private heights = new Map<string, number>();
  /** `layer`: where the cards to be measured are drawn for a moment. `two`: the map shows two levels, so nothing is told of what is in a card. */
  constructor(
    private readonly cards: CardSource,
    private readonly layer: () => HTMLElement,
    private readonly two: () => boolean = () => false
  ) {}
  /** While the third level is folded: what the map would look like with it. */
  private asShown = false;
  private folded(): boolean {
    return this.two() && !this.asShown;
  }
  private of(id: string): LevelCard {
    const card = this.cards.of(id);
    return this.folded() ? { ...card, below: [], bullets: [], parts: [] } : card;
  }
  /** Something of its own text stands beside it. */
  private tells(id: string): boolean {
    const { bullets, parts } = this.of(id);
    return bullets.length + parts.length > 0;
  }
  /** How many cards under this one the whole map leaves out. */
  hidden(id: string, tree: LevelTree): number {
    return this.folded() && id !== tree.rootId ? countBelow(this.cards.of(id)) : 0;
  }
  /** What is in a card: a small card for each card below it, in `across` columns, or its points, or the names of the parts of its text. */
  drawInside(
    parent: HTMLElement,
    id: string,
    { x, y, w, h }: LevelBox,
    { across = 1, fold, tight }: Pick<WholeLayout, "across" | "fold" | "tight">,
    openPart: (event: MouseEvent, part: string) => void = () => {}
  ): HTMLElement {
    const el = parent.createDiv("vam-level-inside");
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    const { below, bullets, parts } = this.of(id);
    if (below.length) {
      const group = el.createDiv("vam-level-small");
      group.style.setProperty("--vam-across", String(across));
      group.toggleClass("is-tight", !!tight);
      const { places } = this.placed(id, { across, each: eachOf(w, across), fold, tight });
      below.forEach(({ id: kid }, i) => {
        const card = this.of(kid);
        const { span, lines } = places[i];
        const face = drawFace(group, card, {
          box: { x: 0, y: 0, w: w / across, h: smallHeight(1) },
          face: "name",
          font: tight ? 13 : 14,
          fold: fold && !tight,
          more: countBelow(card)
        });
        // The grid of the group places it.
        for (const side of ["left", "top", "width", "height"]) face.style.removeProperty(side);
        if (span > 1) face.style.gridColumn = `span ${span}`;
        face.toggleClass("is-long", lines > 1);
      });
    } else if (bullets.length) drawPoints(el, bullets, MOST_POINTS, openPart);
    else if (parts.length) drawPartList(el, parts, FEW_NAMES, openPart);
    return el;
  }
  /**
   * What fits the trees of this map on the screen one at a time, three levels each: first the cards move together, then the small cards
   * take more columns and the topic a narrower one, then everything gets a little smaller, then conclusions are cut short, the topic's
   * first. What does not fit even so keeps its size and its words.
   */
  sameForAll(trees: readonly Drawn[], viewport: HTMLElement, size: TopicSize): SameForAll {
    const alone = trees.length === 1;
    if (this.folded()) {
      this.asShown = true;
      const shown = this.sameForAll(
        trees.map(({ tree, full = tree, direction }) => ({ tree: full, direction })),
        viewport,
        size
      );
      this.asShown = false;
      const { topic } = flowColumns((viewport.clientWidth - BESIDE) / shown.zoom, true, size, shown.small);
      const all: SameForAll = { size, alone, zoom: 1, topic: topic * shown.zoom };
      const rows = this.rowsOf(trees, viewport, size);
      if (!rows.length) return all;
      // Folding makes a map lower, never higher: what gives way with the third level gives way without it, as far as it has to.
      const room = roomIn(viewport);
      for (const { zoom, tight, lines, topicLines } of waysToFit(size, room)) {
        if (tight) continue;
        const same = { ...all, zoom, lines, topicLines, topic: all.topic! / zoom };
        if (this.tallest(rows, viewport, same) <= room) return same;
      }
      return all;
    }
    const firsts = trees.map(({ tree }) => tree.kids(tree.rootId));
    const columnsFor = (tight?: boolean): ReturnType<typeof smallCards> =>
      smallCards(firsts.flat().flatMap(id => this.namesOf(id, tight)));
    if (!firsts.flat().some(id => this.of(id).below.length)) return { size, alone, zoom: 1 };
    const wide = columnsFor();
    const whole: SameForAll = { size, alone, small: { across: 1, each: (wide[1] ?? wide[0]).each }, zoom: 1 };
    const rows = this.rowsOf(trees, viewport, size);
    const width = viewport.clientWidth - BESIDE,
      room = roomIn(viewport);
    if (!rows.length) return whole;
    /** The small cards alone, so that nothing is measured for what cannot fit. */
    const least = (small: SmallCards): number =>
      Math.max(
        ...rows.map(({ tree }) =>
          tree.kids(tree.rootId).reduce((sum, id) => sum + this.placed(id, small).height + LISTS, 0)
        )
      ) - LISTS;
    const groups = (tight?: boolean): number[][] =>
      rows.flatMap(({ tree }) => tree.kids(tree.rootId).map(id => this.namesOf(id, tight)));
    let nearest: Tried<SameForAll> = { same: whole, tall: Infinity, even: false };
    for (const { cut, zoom, tight, lines, topicLines } of waysToFit(size, room)) {
      // Of those that fit the earlier one, with its evener columns, unless another makes the tree clearly lower.
      let fits: Tried<SameForAll> | null = null;
      for (const column of tight ? columnsFor(tight) : wide)
        for (const narrow of [false, true]) {
          let best: Tried<SameForAll> | null = null;
          for (let across = 1; across <= MOST_COLUMNS; across++) {
            const small = { across, ...column, narrow, tight };
            if (!leavesRoom(flowColumns(width / zoom, true, size, small), small)) continue;
            if ((cut || zoom < 1) && least(small) * zoom > room) continue;
            const same = { size, alone, small, zoom, lines, topicLines };
            const tall = this.tallest(rows, viewport, same);
            const tried = { same, tall, even: isEven(groups(tight), small) };
            if (tall <= room && better(tried, best, 1)) best = tried;
            // What does not fit keeps the lowest: the less of it runs on below the screen, the better.
            if (!cut && zoom === 1 && tall < nearest.tall - 1) nearest = tried;
          }
          if (best && better(best, fits, CLEARLY)) fits = best;
        }
      if (fits) return fits.same;
    }
    return nearest.same;
  }
  /** The trees that stand in rows, which is what can be fitted to the screen; none in a window where everything stands in one column. */
  private rowsOf(trees: readonly Drawn[], viewport: HTMLElement, size: TopicSize): Drawn[] {
    if (flowColumns(viewport.clientWidth - BESIDE, true, size).stacked) return [];
    return trees.filter(
      ({ tree, direction }) => tree.kids(tree.rootId).length && (direction === "right" || direction === "left")
    );
  }
  /** On the screen. */
  private tallest(rows: readonly Drawn[], viewport: HTMLElement, same: SameForAll): number {
    const layouts = rows.map(tree => this.flowWhole(tree, viewport, null, { ...same, alone: false }));
    return Math.max(...layouts.map(layout => layout.height)) * same.zoom;
  }
  /** The small cards below this one in their columns; one with a picture is as tall as two lines. */
  private placed(id: string, small: SmallCards): ReturnType<typeof placeSmall> {
    const names = this.namesOf(id, small.tight);
    return placeSmall(names, small, this.pictured.get(this.of(id).below));
  }
  /** Of the cards below a card, for as long as the cards are read once (LevelCards.still): a layout asks for them hundreds of times. */
  private readonly names = { wide: new WeakMap<object, number[]>(), tight: new WeakMap<object, number[]>() };
  private readonly pictured = new WeakMap<object, boolean[]>();
  /** How wide the names of the cards below this one are on one line, with what else stands in a small card. */
  private namesOf(id: string, tight = false): number[] {
    const { below } = this.of(id);
    const known = tight ? this.names.tight : this.names.wide;
    let names = known.get(below);
    if (!names) {
      known.set(below, (names = this.measureNames(below, tight)));
      this.pictured.set(
        below,
        below.map(kid => !!this.of(kid.id).picture)
      );
    }
    return names;
  }
  private measureNames(cards: LevelCard["below"], tight: boolean): number[] {
    const below = cards.map(kid => {
      const { title, below: more, status, failed, tag, picture } = this.of(kid.id);
      const beside =
        20 +
        (more.length ? 34 : 0) +
        (status || failed || this.cards.runOf(kid.id)?.chip ? 20 : 0) +
        (tag ? tagRoom(tag) : 0) +
        (picture ? smallPictureRoom(tight) : 0);
      return { title, key: `name|${title}`, beside };
    });
    const unknown = below.filter(({ key }) => !this.heights.has(key));
    if (unknown.length) {
      const probe = this.layer().createDiv("vam-level-inside is-measuring");
      const els = unknown.map(({ title }) => probe.createSpan({ cls: "vam-level-small-name", text: title }));
      const widths = els.map(el => Math.ceil(el.offsetWidth));
      unknown.forEach(({ key }, i) => this.heights.set(key, widths[i]));
      probe.remove();
    }
    return below.map(({ key, beside }) => Math.ceil(this.heights.get(key)! * (tight ? 13 / 14 : 1)) + beside);
  }
  /** How wide the widest tree of the map is, if it has one with cards. */
  widest(
    trees: readonly Drawn[],
    viewport: HTMLElement,
    map: MapDocument | null,
    same: SameForAll
  ): number | undefined {
    const layouts = trees
      .filter(({ tree }) => tree.kids(tree.rootId).length)
      .map(tree => this.flowWhole(tree, viewport, map, same));
    if (!layouts.length) return undefined;
    return Math.max(
      ...layouts.map(({ boxes, inside, zoom }) => {
        const all = [...boxes.values(), ...(inside?.values() ?? [])];
        return (Math.max(...all.map(({ x, w }) => x + w)) * zoom) / same.zoom;
      })
    );
  }
  /** The whole map with whole conclusions. To the right and to the left the cards below have room beside a card, else under it. */
  flowWhole(
    { tree, direction }: Drawn,
    viewport: HTMLElement,
    map: MapDocument | null,
    { size, alone, small, zoom, lines, topicLines, widest, topic }: SameForAll
  ): WholeLayout {
    const width = (viewport.clientWidth - BESIDE) / zoom,
      height = (viewport.clientHeight - LEVEL_TOP - LEVEL_FOOT) / zoom + LEVEL_TOP + LEVEL_FOOT;
    const root = tree.rootId;
    if (!tree.kids(root).length) {
      const columns = noWider(flowColumns(width, this.tells(root), size, small), widest);
      const card = looseWidth(columns);
      const names = columns.stacked ? card - 12 : columns.names;
      return {
        ...looseLayout(root, columns, this.measure(tree, card, null, names, { across: 1 }, lines)),
        zoom,
        lines
      };
    }
    const names = tree.kids(root).some(id => tree.kids(id).length || this.tells(id));
    const columns = flowColumns(width, names, size, small);
    const { fold, tight } = small ?? {};
    // Alone on a wide screen a line of a conclusion would get too long to follow.
    if (topic && !columns.stacked && !columns.above) {
      columns.card += columns.topic - topic;
      columns.topic = topic;
    }
    if (this.folded()) columns.card = Math.min(columns.card, FOLDED_CARD);
    if (columns.stacked || direction === "right" || direction === "left") {
      const heights = this.measure(
        tree,
        columns.card,
        columns.topic,
        columns.names,
        { across: columns.across, fold, tight },
        lines,
        topicLines
      );
      return {
        ...flowLayout({ tree, direction, height, columns, heights, alone }),
        across: columns.across,
        fold,
        tight,
        zoom,
        lines,
        topicLines
      };
    }
    const nodes = new Map(map?.nodes.map(node => [node.id, node]));
    let across = 1;
    const said = saidLayout(
      {
        tree,
        direction,
        width: width * zoom,
        height: viewport.clientHeight,
        at: id => nodes.get(id) ?? { x: 0, y: 0 }
      },
      (card, topic) => {
        across = small ? acrossUnder(card - 10, small.each) : 1;
        return this.measure(tree, card, topic, card - 10, { across }, undefined, undefined, false);
      }
    );
    return { ...said, across };
  }
  /** How tall the cards of the whole map are at these widths, and the names of what is in them. `topic` null: it is a card like the others. */
  private measure(
    tree: LevelTree,
    card: number,
    topic: number | null,
    names: number,
    { across, fold, tight }: Pick<SmallCards, "across" | "fold" | "tight">,
    lines?: number,
    topicLines?: number,
    fluid = true
  ): Heights {
    const branches = tree.kids(tree.rootId);
    const known = this.heights;
    const isTopic = (id: string): boolean => topic !== null && id === tree.rootId;
    const cardKey = (id: string): string => {
      const { title, line, look, tag, picture } = this.of(id);
      const root = isTopic(id);
      const run = root ? this.cards.runOf(id) : null;
      // That the AI is slow can take a second line.
      const status = !!run?.chip && (run.slow ? "slow" : "on time");
      return JSON.stringify([
        root,
        root ? topic : card,
        title,
        line,
        look,
        tag?.text,
        !!picture,
        fluid,
        this.hidden(id, tree),
        status,
        root ? topicLines : lines
      ]);
    };
    const namesKey = (id: string): string => {
      const { bullets, parts } = this.of(id);
      return JSON.stringify([names, bullets, parts]);
    };
    // All at once: measuring one by one would lay the page out anew for each.
    const probes: Array<[string, HTMLElement]> = [];
    const probe = (key: string, draw: () => HTMLElement): void => {
      if (known.has(key)) return;
      const el = draw();
      el.addClass("is-measuring");
      el.style.removeProperty("height");
      probes.push([key, el]);
    };
    for (const id of [tree.rootId, ...branches]) {
      const root = isTopic(id);
      const look = {
        face: "full",
        font: root ? 20 : 15.5,
        more: this.hidden(id, tree),
        topic: root,
        whole: true,
        fluid,
        lines: root ? topicLines : lines
      } as const;
      const box = { x: 0, y: 0, w: root ? topic! : card, h: 0 };
      probe(cardKey(id), () => {
        const face = drawFace(this.layer(), this.of(id), { ...look, box });
        const run = root ? this.cards.runOf(id) : null;
        if (run?.chip) face.querySelector(".vam-level-title")?.after(statusOf(run.chip, run.slow, face.createSpan()));
        return face;
      });
      if (!root && !tree.kids(id).length)
        probe(namesKey(id), () => this.drawInside(this.layer(), id, { x: 0, y: 0, w: names, h: 0 }, {}));
    }
    for (const [key, el] of probes) known.set(key, el.childElementCount ? el.offsetHeight : 0);
    for (const [, el] of probes) el.remove();
    return {
      card: id => known.get(cardKey(id))!,
      names: id =>
        tree.kids(id).length
          ? this.placed(id, { across, each: eachOf(names, across), fold, tight }).height
          : known.get(namesKey(id))!
    };
  }
  /** The topic says its whole conclusion: it is as tall as that needs. */
  rootHeight(id: string, width: number, room: number): number {
    const card = this.of(id);
    const key = `${Math.round(width)}|${Math.round(room)}|${card.title}|${card.line}`;
    const known = this.heights.get(key);
    if (known) return known;
    const probe = drawFace(this.layer(), card, {
      box: { x: 0, y: 0, w: width, h: 0 },
      face: "full",
      font: 20,
      more: 0,
      topic: true
    });
    probe.addClass("is-measuring");
    probe.style.removeProperty("height");
    // Its whole conclusion, as far as the screen is high; what is longer ends in an ellipsis (level-face.ts).
    const height = Math.min(Math.max(300, room), Math.max(60, probe.offsetHeight));
    probe.remove();
    this.heights.set(key, height);
    return height;
  }
}
