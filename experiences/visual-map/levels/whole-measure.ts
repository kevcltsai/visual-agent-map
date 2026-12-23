// How tall the cards of 逐層看 are with their words, which only the page itself can say, and the whole map laid out with that.
import type { MapDocument } from "../../../map-model";
import type { LayoutKind } from "../../../map-layout";
import { drawFace, type LevelCard } from "./level-face";
import { statusOf, type LevelCards } from "./level-cards";
import type { LevelTree } from "./level-tree";
import { flowColumns, flowLayout, looseLayout, looseWidth, type TopicSize } from "./flow-layout";
import { drawCardNames, drawNames } from "./reading-flow";
import { shortName } from "./text-outline";
import { saidLayout, type Heights, type LevelBox, type WholeLayout } from "./whole-layout";

/** The tabs of a tree (plain-tab-bar.ts) stand right of it. */
export const BESIDE = 40;

/** `full`: the names stand under their card and have its whole width: nothing is shortened. */
export function drawInside(
  parent: HTMLElement,
  card: LevelCard,
  { x, y, w, h }: LevelBox,
  full: boolean,
  openPart: (event: MouseEvent, part: string) => void = () => {}
): HTMLElement {
  const el = parent.createDiv("vam-level-inside");
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  const { below, parts } = card;
  if (below.length) {
    const names = el.createDiv("vam-level-inside-cards");
    drawCardNames(names, below, full ? undefined : shortName);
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
  /** The whole map with whole conclusions. To the right and to the left the names of what is in a card have room beside it, else under it. */
  flowWhole(
    { tree, direction }: { tree: LevelTree; direction: LayoutKind },
    viewport: HTMLElement,
    map: MapDocument,
    /** What the trees of the map have in common, and whether there is only this one. */
    { size, alone }: { size: TopicSize; alone: boolean }
  ): WholeLayout {
    const width = viewport.clientWidth - BESIDE,
      height = viewport.clientHeight;
    const root = tree.rootId;
    if (!tree.kids(root).length) {
      const columns = flowColumns(width, this.cards.of(root).parts.length > 0);
      const card = looseWidth(columns);
      const names = columns.stacked ? card - 12 : columns.names;
      return looseLayout(root, columns, this.measure(tree, card, null, names, columns.stacked));
    }
    const names = tree.kids(root).some(id => tree.kids(id).length || this.cards.of(id).parts.length);
    const columns = flowColumns(width, names, size);
    if (columns.stacked || direction === "right" || direction === "left") {
      const heights = this.measure(tree, columns.card, columns.topic, columns.names, columns.stacked);
      return flowLayout({ tree, direction, height, columns, heights, alone });
    }
    const nodes = new Map(map.nodes.map(node => [node.id, node]));
    return saidLayout({ tree, direction, width, height, at: id => nodes.get(id) ?? { x: 0, y: 0 } }, (card, topic) =>
      this.measure(tree, card, topic, card - 10, true)
    );
  }
  /** How tall the cards of the whole map are at these widths, and the names of what is in them. `topic` null: it is a card like the others. */
  private measure(tree: LevelTree, card: number, topic: number | null, names: number, full: boolean): Heights {
    const branches = tree.kids(tree.rootId);
    const known = this.heights;
    const isTopic = (id: string): boolean => topic !== null && id === tree.rootId;
    const cardKey = (id: string): string => {
      const { title, line, look, tag } = this.cards.of(id);
      const root = isTopic(id);
      const status = root && !!this.cards.chipOf(id);
      return JSON.stringify([root, root ? topic : card, title, line, look, tag?.text, status]);
    };
    const namesKey = (id: string): string => {
      const { below, parts } = this.cards.of(id);
      return JSON.stringify([names, full, below.map(({ title }) => title), parts]);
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
      const look = { face: "full", font: root ? 20 : 15.5, more: 0, topic: root, whole: true } as const;
      const box = { x: 0, y: 0, w: root ? topic! : card, h: 0 };
      probe(cardKey(id), () => {
        const face = drawFace(this.layer(), this.cards.of(id), { ...look, box });
        const chip = root && this.cards.chipOf(id);
        if (chip) face.querySelector(".vam-level-title")?.after(statusOf(chip, face.createSpan()));
        return face;
      });
      if (!root)
        probe(namesKey(id), () => drawInside(this.layer(), this.cards.of(id), { x: 0, y: 0, w: names, h: 0 }, full));
    }
    for (const [key, el] of probes) known.set(key, el.childElementCount ? el.offsetHeight : 0);
    for (const [, el] of probes) el.remove();
    return { card: id => known.get(cardKey(id))!, names: id => known.get(namesKey(id))! };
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
