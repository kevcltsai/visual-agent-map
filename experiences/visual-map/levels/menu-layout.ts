// The menu left of what is being read: the level you are in and the card above it. It says how much room it takes; the reading screen
// asks for nothing else, so another menu can take its place.
import type { LayoutKind } from "../../../map-layout";
import { edgePathData } from "../relation-geometry";
import { LEVEL_FOOT, levelRows, type LevelBox } from "./whole-layout";
import type { LevelTree } from "./level-tree";

export interface MenuLine {
  d: string;
  /** On the way to the card being read. */
  on: boolean;
  /** Drawn with an arrow head: time runs down, a cause points at its result. */
  arrow?: boolean;
}
export interface MenuLayout {
  boxes: Map<string, LevelBox>;
  lines: MenuLine[];
  /** Where the menu ends and how tall it is; longer than the screen, it scrolls. */
  end: number;
  height: number;
}

const ROW = 48;
/** Two lines of a name. */
const CARD = 40;

export function menuLayout(input: {
  tree: LevelTree;
  at: string;
  direction: LayoutKind;
  height: number;
  /** Where the whole map has a first-level card from the top of the screen, when it was made for this screen. */
  rowOf?: (id: string) => number;
  /** Little room: only the level you are in. */
  thin: boolean;
}): MenuLayout {
  const { tree, at, direction, height, rowOf, thin } = input;
  const parent = tree.parent(at) ?? at;
  const level = tree.kids(parent);
  const boxes = new Map<string, LevelBox>();
  const middle = new Map<string, number>();
  const room = height - LEVEL_FOOT;
  if (parent === tree.rootId) {
    // The first level stays where the whole map had it.
    const { rows } = levelRows(tree, height);
    level.forEach(id => middle.set(id, rowOf?.(id) ?? rows.get(id)!.y));
  } else {
    const start = Math.max(64, Math.min(131, room - 24 - (level.length - 1) * ROW));
    level.forEach((id, i) => middle.set(id, start + i * ROW));
  }
  const left = 14,
    parentW = 132,
    gap = 30,
    cardW = 158;
  const x = thin ? left : left + parentW + gap;
  for (const id of level) boxes.set(id, { x, y: middle.get(id)! - CARD / 2, w: cardW, h: CARD });
  const first = middle.get(level[0]) ?? 131,
    last = middle.get(level[level.length - 1]) ?? first;
  const lines: MenuLine[] = [];
  if (!thin) {
    const y = (first + last) / 2;
    const above = { x: left, y: y - 26, w: parentW, h: 52 };
    boxes.set(parent, above);
    const meaning = parent === tree.rootId && level.length > 0 ? direction : null;
    const end = left + parentW;
    if (meaning === "timeline") {
      const axis = x - 15;
      lines.push({ d: `M ${end} ${y} H ${axis}`, on: false });
      lines.push({ d: `M ${axis} ${first - 20} V ${last + 20}`, on: false, arrow: true });
      for (const id of level) lines.push({ d: `M ${axis} ${middle.get(id)!} H ${x}`, on: id === at });
    } else if (meaning === "fishbone") {
      for (const id of level) lines.push({ d: `M ${x} ${middle.get(id)!} L ${end + 12} ${y}`, on: id === at });
      lines.push({ d: `M ${end + 12} ${y} H ${end + 3}`, on: true, arrow: true });
    } else for (const id of level) lines.push({ d: edgePathData(end, y, x, middle.get(id)!), on: id === at });
  }
  return { boxes, lines, end: x + cardW, height: Math.max(height, last + CARD / 2 + LEVEL_FOOT) };
}
