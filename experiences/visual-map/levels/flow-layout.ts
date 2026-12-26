// The whole map of 逐層看 for a tree that runs to the right or to the left: the topic and every first-level card with its whole
// conclusion, and beside each card a small card for every card below it, so three levels are in sight at once. The words set the
// heights; what is still too much for one screen runs on below.
import type { LayoutKind } from "../../../map-layout";
import type { LevelTree } from "./level-tree";
import { levelWith } from "./trunk";
import { LEVEL_FOOT, LEVEL_TOP, type Heights, type LevelBox, type LevelFace, type WholeLayout } from "./whole-layout";

/** Narrower than this everything stands under each other. The screen alone decides, never a title. */
const STACKED = 720;
const SIDES = 48;
/** With both side panels open a tab can be 230 wide: narrower than this no map gets, and what does not fit is cut off at the left. */
const NARROWEST = 180;
const GAP = 9;
/** Cards stand this near before anything is made smaller, and two lists of small cards never nearer than LISTS. */
const LEAST_GAP = 5;
export const LISTS = 12;
/** The most that cards get apart where there is room left. */
const WIDEST_GAP = 22;
/** Between two small cards of the third level that stand side by side. */
const BESIDE_EACH_OTHER = 9;
/** And under each other: nearer than two groups ever are. */
const UNDER_EACH_OTHER = 4;
/** Its name is as large as it was before the reading page: 14 (whole-measure.ts, styles.css). */
const SMALL_CARD = 24;
/** Columns that have to share the room are no wider than this. */
const LONGEST_NAME = 284;
/** Where there is room to spare a column is as wide as a name of some thirty characters. */
const WIDEST_NAME = 510;
/** A column is as wide as this share of the names needs. */
const MOST_NAMES = 0.8;
/** No conclusion gets a card narrower than this for the sake of another column of small cards. */
const LEAST_CARD = 340;
/** And none narrower than this for a column wider than most names need. */
const LEAST_BESIDE_WIDE = 520;
/** The most columns of small cards, and the smallest the whole map gets so that a tree fits on the screen. */
export const MOST_COLUMNS = 3;
export const SMALLER: ReadonlyArray<{ zoom: number; tight?: boolean }> = [
  { zoom: 1 },
  { zoom: 0.93 },
  { zoom: 0.86 },
  { zoom: 0.86, tight: true }
];

export interface FlowColumns {
  stacked: boolean;
  above: boolean;
  topic: number;
  card: number;
  names: number;
  /** Small cards side by side in `names`. */
  across: number;
  /** Between the topic and the cards, and between a card and its names. */
  gaps: readonly [number, number];
}
/** How much the topics of a map say, by the longest: every tree of a map has the same columns. "above": too much for a column. */
export type TopicSize = "short" | "long" | "above";
export function topicSize(conclusions: readonly string[]): TopicSize {
  const longest = Math.max(0, ...conclusions.map(line => line.length));
  return longest > 400 ? "above" : longest > 100 ? "long" : "short";
}
/** The third level of a map: how many small cards stand side by side, each as wide as the longest name needs. */
export interface SmallCards {
  across: number;
  each: number;
  /** The column of the topic gives up what it can. */
  narrow?: boolean;
  /** A long name stands on two lines in its own column, instead of taking two columns. */
  fold?: boolean;
  /** Its names are a size smaller: the last thing that gives way before a conclusion is cut short. */
  tight?: boolean;
}
/**
 * The columns to try for names this wide, the better one first: as wide as the longest name, so that all stand in even columns; or as wide
 * as most of them, where a longer one takes two columns; or half as wide as the longest, where a longer one takes a second line. No name is
 * cut for the sake of a column.
 */
export function smallCards(widths: readonly number[]): Pick<SmallCards, "each" | "fold">[] {
  const sorted = [...widths].sort((a, b) => a - b);
  const most = Math.min(LONGEST_NAME, Math.max(118, sorted[Math.floor((sorted.length - 1) * MOST_NAMES)] ?? 0));
  const longest = Math.min(WIDEST_NAME, Math.max(118, sorted.at(-1) ?? 0));
  if (longest - most <= 8) return [{ each: Math.max(longest, most) }];
  // Two lines of this hold the longest name, with room for the word that does not fit at the end of the first.
  const half = Math.min(LONGEST_NAME, Math.max(118, Math.ceil(longest / 2) + 40));
  return [{ each: longest }, { each: most }, { each: half, fold: true }];
}
export interface SmallPlace {
  /** How many columns it takes, and on how many lines its name stands. */
  span: number;
  lines: 1 | 2;
}
/** The small cards of a group, in reading order, and how tall the group is. `pictured`: which of them show a picture, which needs the height of two lines. */
export function placeSmall(
  widths: readonly number[],
  { across, each, fold, tight }: SmallCards,
  pictured: readonly boolean[] = []
): { places: SmallPlace[]; height: number } {
  const wide = (span: number): number => sideBySide({ across: span, each });
  const rows: number[] = [];
  let used = across;
  const places = widths.map((width, i): SmallPlace => {
    let span = 1;
    while (!fold && span < across && wide(span) < width) span++;
    const lines = wide(span) < width - 1 ? 2 : 1;
    if (used + span > across) {
      rows.push(1);
      used = 0;
    }
    used += span;
    if (lines === 2 || (pictured[i] && !tight)) rows[rows.length - 1] = 2;
    return { span, lines };
  });
  const height =
    rows.reduce((sum, lines) => sum + smallHeight(lines, tight), 0) + Math.max(0, rows.length - 1) * UNDER_EACH_OTHER;
  return { places, height };
}
/** Every small card is one column wide, with its name on one line. */
export const isEven = (groups: readonly (readonly number[])[], small: SmallCards): boolean =>
  groups.every(widths => placeSmall(widths, small).places.every(({ span, lines }) => span * lines === 1));
/** A way to divide the small cards that was tried, and how tall the tallest tree gets with it. */
export interface Tried<Same> {
  same: Same;
  tall: number;
  even: boolean;
}
/** Of two that fit the screen: even columns first, then the one that is lower, by more than `lower`. */
export const better = (one: Tried<unknown>, other: Tried<unknown> | null, lower: number): boolean =>
  !other || (one.even === other.even ? one.tall < other.tall - lower : one.even);
export const smallHeight = (lines: number, tight?: boolean): number =>
  tight ? SMALL_CARD - 2 + (lines - 1) * 16 : SMALL_CARD + (lines - 1) * 17;
const sideBySide = ({ across, each }: SmallCards): number => across * each + (across - 1) * BESIDE_EACH_OTHER;
const howMany = (width: number, each: number): number =>
  Math.max(1, Math.min(MOST_COLUMNS, Math.floor((width + BESIDE_EACH_OTHER) / (each + BESIDE_EACH_OTHER))));
/** `small`: the map has cards below its first-level cards; without them only words stand there. */
/** How wide a map with its third level is drawn; folded it keeps this left edge, so the switch stays where it was pressed. */
export const widthWithCards = (width: number): number =>
  Math.min(WIDEST_WITH_CARDS, Math.max(NARROWEST, width - SIDES));
export function flowColumns(width: number, names: boolean, size: TopicSize = "short", small?: SmallCards): FlowColumns {
  const room = small ? widthWithCards(width) : Math.min(WIDEST, Math.max(NARROWEST, width - SIDES));
  if (width < STACKED)
    return {
      stacked: true,
      above: false,
      topic: room,
      card: room - INDENT,
      names: room - INDENT - 12,
      across: howMany(room - INDENT - 12, small?.each ?? LONGEST_NAME),
      gaps: [14, 5]
    };
  const above = size === "above";
  const least = size === "long" ? 250 : 166;
  const topic = above ? room : small?.narrow ? least : Math.min(270, Math.max(least, room * 0.17));
  const words = names ? Math.min(560, Math.max(240, room * 0.35)) : 0;
  const inside = small ? sideBySide(small) : words;
  const gaps = [above ? 14 : 30, small ? 26 : names ? 18 : 0] as const;
  const left = above ? INDENT : topic + gaps[0];
  const card = room - left - inside - gaps[1];
  return { stacked: false, above, topic, card, names: inside, across: small?.across ?? 1, gaps };
}
/** Whether this many columns of small cards leave the conclusions room to be read. */
export const leavesRoom = ({ card }: FlowColumns, { across, each }: SmallCards): boolean =>
  each > LONGEST_NAME ? card >= LEAST_BESIDE_WIDE : across === 1 || card >= LEAST_CARD;
/** How wide each is where `across` of them share this room. */
export const eachOf = (room: number, across: number): number => (room - (across - 1) * BESIDE_EACH_OTHER) / across;
/** Small cards under a card of this width. */
export const acrossUnder = (width: number, each: number): number => howMany(width, each);
const INDENT = 16;
/** On a very wide screen the columns stay as near to each other as the eye can follow, in the middle. */
export const WIDEST = 1640;
/** Small cards on the right need no reading from line to line: there it may be wider. */
const WIDEST_WITH_CARDS = 2000;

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
    const left = above ? INDENT : topic + gaps[0];
    const tall = branches.map(id => Math.max(cardHeight(id), namesHeight(id)));
    // From the middle of one row to the middle of the next: the cards keep `gap`, their lists stay apart enough to be told apart.
    const steps = (gap: number): number[] =>
      branches.slice(1).map((id, i) => {
        const cards = (cardHeight(branches[i]) + cardHeight(id)) / 2 + gap;
        const lists = [branches[i], id].map(namesHeight);
        return lists[0] && lists[1] ? Math.max(cards, (lists[0] + lists[1]) / 2 + LISTS) : Math.max(cards, 0);
      });
    const total = (gap: number): number =>
      steps(gap).reduce((sum, step) => sum + step, 0) + (tall[0] + tall[tall.length - 1]) / 2;
    const most = alone && !above ? WIDEST_GAP : GAP;
    let gap: number = most;
    while (gap > LEAST_GAP && total(gap) > room) gap--;
    // It runs on below the screen all the same: then the cards need not be that close.
    if (total(gap) > room) gap = GAP;
    if (above) y = rootH + gaps[0];
    y += tall[0] / 2;
    const step = steps(gap);
    branches.forEach((id, i) => {
      const h = cardHeight(id),
        beside = namesHeight(id);
      boxes.set(id, { x: left, y: y - h / 2, w: card, h });
      if (beside) inside.set(id, { x: left + card + gaps[1], y: y - beside / 2, w: names, h: beside });
      y += step[i] ?? tall[i] / 2;
    });
    // Beside the middle of its cards; at the top where they run on below the screen or another tree follows.
    const end = y;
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
/** The same columns, together no wider than this: the card gives way. */
export function noWider(columns: FlowColumns, widest = Infinity): FlowColumns {
  if (columns.stacked) return columns;
  const all = looseWidth(columns) + (columns.names ? columns.gaps[1] + columns.names : 0);
  return all <= widest
    ? columns
    : {
        ...columns,
        card: Math.max(LEAST_CARD, looseWidth(columns) - all + widest) - looseWidth(columns) + columns.card
      };
}
/** A topic without cards below it: one row over the whole width, with what is in it beside or under it. */
export function looseLayout(id: string, columns: FlowColumns, heights: Heights): WholeLayout {
  const { stacked, gaps } = columns;
  const card = looseWidth(columns);
  const h = heights.card(id),
    names = heights.names(id);
  const tall = stacked ? h : Math.max(h, names);
  const boxes = new Map<string, LevelBox>().set(id, { x: 0, y: (tall - h) / 2, w: card, h });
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
