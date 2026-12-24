// How tall the cards of 逐層看 are with their words, which only the page itself can say, and the whole map laid out with that.
import type { MapDocument } from "../../../map-model";
import type { LayoutKind } from "../../../map-layout";
import { drawFace } from "./level-face";
import { statusOf, type LevelCards } from "./level-cards";
import type { LevelTree } from "./level-tree";
import {
  acrossUnder,
  flowColumns,
  flowLayout,
  groupHeight,
  leavesRoom,
  looseLayout,
  looseWidth,
  noWider,
  MOST_COLUMNS,
  smallCard,
  SMALLER,
  type SmallCards,
  type TopicSize
} from "./flow-layout";
import { drawNames } from "./reading-flow";
import { shortName } from "./text-outline";
import { LEVEL_FOOT, LEVEL_TOP, saidLayout, type Heights, type LevelBox, type WholeLayout } from "./whole-layout";

/** The tabs of a tree (plain-tab-bar.ts) stand right of it. */
export const BESIDE = 40;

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
  /** No card that stands alone is wider than the trees around it. */
  widest?: number;
}
interface Drawn {
  tree: LevelTree;
  direction: LayoutKind;
}

/** What is in a card: a small card for each card below it, `across` of them side by side, or the names of the parts of its text. */
export function drawInside(
  parent: HTMLElement,
  cards: Pick<LevelCards, "of">,
  id: string,
  { x, y, w, h }: LevelBox,
  across: number,
  openPart: (event: MouseEvent, part: string) => void = () => {}
): HTMLElement {
  const el = parent.createDiv("vam-level-inside");
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  const { below, parts } = cards.of(id);
  if (below.length) {
    const group = el.createDiv("vam-level-small");
    group.style.setProperty("--vam-across", String(across));
    for (const { id: kid } of below) {
      const card = cards.of(kid);
      const face = drawFace(group, card, {
        box: { x: 0, y: 0, w: w / across, h: 22 },
        face: "name",
        font: 13,
        more: card.below.length
      });
      // The grid of the group places it.
      for (const side of ["left", "top", "width", "height"]) face.style.removeProperty(side);
    }
  } else if (parts.length) drawNames(el.createDiv("vam-read-inside-parts"), parts, openPart, shortName);
  return el;
}

export class WholeMeasure {
  private heights = new Map<string, number>();
  /** `layer`: where the cards to be measured are drawn for a moment. */
  constructor(
    private readonly cards: LevelCards,
    private readonly layer: () => HTMLElement
  ) {}
  /**
   * What fits the trees of this map on the screen one at a time, three levels each: first the cards move together, then the small cards
   * take more columns and the topic a narrower one, then everything gets a little smaller. What does not fit even so keeps its size.
   */
  sameForAll(trees: readonly Drawn[], viewport: HTMLElement, size: TopicSize): SameForAll {
    const alone = trees.length === 1;
    const third = trees.flatMap(({ tree }) =>
      tree
        .kids(tree.rootId)
        .flatMap(id => this.cards.of(id).below.map(kid => ({ title: kid.title, more: tree.kids(kid.id).length > 0 })))
    );
    if (!third.length) return { size, alone, zoom: 1 };
    const each = smallCard(this.longest(third));
    const whole: SameForAll = { size, alone, small: { across: 1, each }, zoom: 1 };
    const rows = trees.filter(
      ({ tree, direction }) => tree.kids(tree.rootId).length && (direction === "right" || direction === "left")
    );
    const width = viewport.clientWidth - BESIDE,
      room = viewport.clientHeight - LEVEL_TOP - LEVEL_FOOT;
    if (!rows.length || flowColumns(width, true, size).stacked) return whole;
    let least = { same: whole, tall: Infinity };
    for (const lines of [undefined, 2, 1])
      for (const zoom of SMALLER)
        for (const narrow of [false, true]) {
          let best = { same: whole, tall: Infinity };
          for (let across = 1; across <= MOST_COLUMNS; across++) {
            const small = { across, each, narrow };
            if (!leavesRoom(flowColumns(width / zoom, true, size, small), small)) continue;
            const same = { size, alone, small, zoom, lines };
            const layouts = rows.map(tree => this.flowWhole(tree, viewport, null, { ...same, alone: false }));
            const tall = Math.max(...layouts.map(layout => layout.height)) * zoom;
            if (tall < best.tall - 1) best = { same, tall };
          }
          if (best.tall <= room) return best.same;
          if (!lines && zoom === 1 && best.tall < least.tall - 1) least = best;
        }
    return least.same;
  }
  /** The width the longest of these names takes in a small card. */
  private longest(cards: ReadonlyArray<{ title: string; more: boolean }>): number {
    const key = JSON.stringify(["longest", cards]);
    const known = this.heights.get(key);
    if (known) return known;
    const probe = this.layer().createDiv("vam-level-inside is-measuring");
    const names = cards.map(({ title, more }) => ({
      el: probe.createSpan({ cls: "vam-level-small-name", text: title }),
      more
    }));
    const width = Math.ceil(Math.max(...names.map(({ el, more }) => el.offsetWidth + (more ? 34 : 0)))) + 20;
    probe.remove();
    this.heights.set(key, width);
    return width;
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
    { size, alone, small, zoom, lines, widest }: SameForAll
  ): WholeLayout {
    const width = (viewport.clientWidth - BESIDE) / zoom,
      height = (viewport.clientHeight - LEVEL_TOP - LEVEL_FOOT) / zoom + LEVEL_TOP + LEVEL_FOOT;
    const root = tree.rootId;
    if (!tree.kids(root).length) {
      const columns = noWider(flowColumns(width, this.cards.of(root).parts.length > 0, size, small), widest);
      const card = looseWidth(columns);
      const names = columns.stacked ? card - 12 : columns.names;
      return { ...looseLayout(root, columns, this.measure(tree, card, null, names, 1, lines)), zoom, lines };
    }
    const names = tree.kids(root).some(id => tree.kids(id).length || this.cards.of(id).parts.length);
    const columns = flowColumns(width, names, size, small);
    if (columns.stacked || direction === "right" || direction === "left") {
      const heights = this.measure(tree, columns.card, columns.topic, columns.names, columns.across, lines);
      return {
        ...flowLayout({ tree, direction, height, columns, heights, alone }),
        across: columns.across,
        zoom,
        lines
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
        return this.measure(tree, card, topic, card - 10, across);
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
    across: number,
    lines?: number
  ): Heights {
    const branches = tree.kids(tree.rootId);
    const known = this.heights;
    const isTopic = (id: string): boolean => topic !== null && id === tree.rootId;
    const cardKey = (id: string): string => {
      const { title, line, look, tag } = this.cards.of(id);
      const root = isTopic(id);
      const status = root && !!this.cards.chipOf(id);
      return JSON.stringify([root, root ? topic : card, title, line, look, tag?.text, status, lines]);
    };
    const namesKey = (id: string): string => {
      const { parts } = this.cards.of(id);
      return JSON.stringify([names, parts]);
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
        more: 0,
        topic: root,
        whole: true,
        lines: root ? undefined : lines
      } as const;
      const box = { x: 0, y: 0, w: root ? topic! : card, h: 0 };
      probe(cardKey(id), () => {
        const face = drawFace(this.layer(), this.cards.of(id), { ...look, box });
        const chip = root && this.cards.chipOf(id);
        if (chip) face.querySelector(".vam-level-title")?.after(statusOf(chip, face.createSpan()));
        return face;
      });
      if (!root && !tree.kids(id).length)
        probe(namesKey(id), () => drawInside(this.layer(), this.cards, id, { x: 0, y: 0, w: names, h: 0 }, 1));
    }
    for (const [key, el] of probes) known.set(key, el.childElementCount ? el.offsetHeight : 0);
    for (const [, el] of probes) el.remove();
    return {
      card: id => known.get(cardKey(id))!,
      names: id => (tree.kids(id).length ? groupHeight(tree.kids(id).length, across) : known.get(namesKey(id))!)
    };
  }
  /** The topic says its whole conclusion: it is as tall as that needs. */
  rootHeight(id: string, width: number, room: number): number {
    const card = this.cards.of(id);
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
