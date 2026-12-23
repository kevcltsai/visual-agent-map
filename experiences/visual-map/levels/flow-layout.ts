// The whole map of 逐層看 for a tree that runs to the right or to the left: the topic and every first-level card with its whole
// conclusion, and beside each card the names of what is in it. The words set the heights; a map with more than fits runs on below.
import type { LayoutKind } from "../../../map-layout";
import type { LevelTree } from "./level-tree";
import { levelWith } from "./trunk";
import { LEVEL_FOOT, LEVEL_TOP, type Heights, type LevelBox, type LevelFace, type WholeLayout } from "./whole-layout";

/** Narrower than this everything stands under each other. The screen alone decides, never a title. */
const STACKED = 720;
const SIDES = 48;
const GAP = 9;
/** The most that cards get apart where there is room left. */
const WIDEST_GAP = 22;

export interface FlowColumns {
  stacked: boolean;
  above: boolean;
  topic: number;
  card: number;
  names: number;
  /** Between the topic and the cards, and between a card and its names. */
  gaps: readonly [number, number];
}
/** How much the topics of a map say, by the longest: every tree of a map has the same columns. "above": too much for a column. */
export type TopicSize = "short" | "long" | "above";
export function topicSize(conclusions: readonly string[]): TopicSize {
  const longest = Math.max(0, ...conclusions.map(line => line.length));
  return longest > 400 ? "above" : longest > 100 ? "long" : "short";
}
export function flowColumns(width: number, names: boolean, size: TopicSize = "short"): FlowColumns {
  const room = Math.min(WIDEST, Math.max(240, width - SIDES));
  if (width < STACKED)
    return { stacked: true, above: false, topic: room, card: room - INDENT, names: room - INDENT - 12, gaps: [14, 5] };
  const above = size === "above";
  const topic = above ? room : Math.min(270, Math.max(size === "long" ? 250 : 166, room * 0.17));
  const inside = names ? Math.min(560, Math.max(240, room * 0.35)) : 0;
  const gaps = [above ? 14 : 30, names ? 18 : 0] as const;
  const left = above ? INDENT : topic + gaps[0];
  return { stacked: false, above, topic, card: room - left - inside - gaps[1], names: inside, gaps };
}
const INDENT = 16;
/** On a very wide screen the columns stay as near to each other as the eye can follow, in the middle. */
export const WIDEST = 1640;

export interface FlowInput {
  tree: LevelTree;
  direction: LayoutKind;
  height: number;
  columns: FlowColumns;
  heights: Heights;
  /** The only one of its map: it fills the screen. Others are as tall as their words, so the next one is in sight. */
  alone?: boolean;
}

export function flowLayout({ tree, direction, height, columns, heights, alone = true }: FlowInput): WholeLayout {
  const { stacked, above, topic, card, names, gaps } = columns;
  const { card: cardHeight, names: namesHeight } = heights;
  const branches = tree.kids(tree.rootId);
  const boxes = new Map<string, LevelBox>();
  const inside = new Map<string, LevelBox>();
  const room = height - LEVEL_TOP - LEVEL_FOOT;
  const rootH = cardHeight(tree.rootId);
  let y = 0;
  if (stacked) {
    boxes.set(tree.rootId, { x: 0, y: 0, w: topic, h: rootH });
    y = rootH + gaps[0];
    for (const id of branches) {
      const h = cardHeight(id),
        under = namesHeight(id);
      boxes.set(id, { x: INDENT, y, w: card, h });
      y += h;
      if (under) {
        inside.set(id, { x: INDENT + 12, y: y + gaps[1] + 3, w: names, h: under });
        y += gaps[1] + 3 + under;
      }
      y += 16;
    }
  } else {
    const tall = branches.map(id => Math.max(cardHeight(id), namesHeight(id)));
    const least = tall.reduce((sum, h) => sum + h, 0);
    const spare = alone && !above ? (room - least) / Math.max(1, branches.length - 1) : 0;
    const gap = Math.min(WIDEST_GAP, Math.max(GAP, spare));
    const left = above ? INDENT : topic + gaps[0];
    if (above) y = rootH + gaps[0];
    branches.forEach((id, i) => {
      const h = cardHeight(id),
        beside = namesHeight(id);
      boxes.set(id, { x: left, y: y + (tall[i] - h) / 2, w: card, h });
      if (beside) inside.set(id, { x: left + card + gaps[1], y: y + (tall[i] - beside) / 2, w: names, h: beside });
      y += tall[i] + gap;
    });
    // Beside the middle of its cards; at the top where they run on below the screen or another tree follows.
    const end = y - gap;
    const cards = branches.map(id => boxes.get(id)!).map(box => box.y + box.h / 2);
    const middle = levelWith(alone && end <= room ? end / 2 : rootH / 2, cards);
    boxes.set(tree.rootId, { x: 0, y: above ? 0 : Math.max(0, middle - rootH / 2), w: topic, h: rootH });
    const width = left + card + (names ? gaps[1] + names : 0);
    if (direction === "left" && !above)
      for (const box of [...boxes.values(), ...inside.values()]) box.x = width - box.x - box.w;
  }
  return asDrawn(boxes, inside, { stacked, above, beside: !stacked });
}

/** Its card takes the place of the topic too. */
export const looseWidth = ({ stacked, above, topic, card, gaps }: FlowColumns): number =>
  stacked ? topic : card + (above ? INDENT : topic + gaps[0]);
/** A topic without cards below it: one row over the whole width, with what is in it beside or under it. */
export function looseLayout(id: string, columns: FlowColumns, heights: Heights): WholeLayout {
  const { stacked, gaps } = columns;
  const card = looseWidth(columns);
  const h = heights.card(id),
    names = heights.names(id);
  const tall = stacked ? h : Math.max(h, names);
  const boxes = new Map<string, LevelBox>([[id, { x: 0, y: (tall - h) / 2, w: card, h }]]);
  const inside = new Map<string, LevelBox>();
  if (names)
    inside.set(
      id,
      stacked
        ? { x: 12, y: h + gaps[1] + 3, w: card - 12, h: names }
        : { x: card + gaps[1], y: (tall - names) / 2, w: columns.names, h: names }
    );
  return { ...asDrawn(boxes, inside, { stacked, beside: !stacked }), loose: true, fonts: [15.5, 15.5, 13] };
}

function asDrawn(
  boxes: Map<string, LevelBox>,
  inside: Map<string, LevelBox>,
  how: Pick<WholeLayout, "stacked" | "above" | "beside">
): WholeLayout {
  const all = [...boxes.values(), ...inside.values()];
  const faces = new Map<string, LevelFace>([...boxes.keys()].map(id => [id, "full"]));
  return {
    boxes,
    inside,
    ...how,
    faces,
    fonts: [20, 15.5, 13],
    folded: false,
    width: Math.max(...all.map(box => box.x + box.w)),
    height: Math.max(...all.map(box => box.y + box.h)),
    zoom: 1,
    top: LEVEL_TOP
  };
}
