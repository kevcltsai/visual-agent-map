// The menu left of what is being read: the level you are in and the card above it. It says how much room it takes; the reading screen
// asks for nothing else, so another menu can take its place.
import type { LayoutKind } from "../../../map-layout";
import { LEVEL_FOOT, levelRows, type LevelBox } from "./whole-layout";
import type { LevelTree } from "./level-tree";
import { levelWith, trunkPath } from "./trunk";

export interface MenuLine {
  d: string;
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

/** What Obsidian's own status bar takes from the bottom of the canvas (canvas-chrome.ts measures it). */
export const clearanceOf = (canvas: HTMLElement): number =>
  parseFloat(getComputedStyle(canvas).getPropertyValue("--vam-status-clearance")) || 0;

export function menuLayout(input: {
  tree: LevelTree;
  at: string;
  direction: LayoutKind;
  height: number;
  /** Where the whole map has a first-level card from the top of the screen, when it was made for this screen. */
  rowOf?: (id: string) => number;
  /** Little room: only the level you are in. */
  thin: boolean;
  /** Where the list stops being visible; its rows move together to stay above it, as long as the names keep their lines apart. */
  floor?: number;
}): MenuLayout {
  const { tree, at, direction, height, rowOf, thin, floor = Infinity } = input;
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
  const ys = [...middle.values()];
  const from = Math.min(...ys),
    to = Math.max(...ys);
  const fit = (floor - CARD / 2 - from) / (to - from);
  if (to + CARD / 2 > floor && (floor - CARD / 2 - from) / (ys.length - 1) >= ROW) {
    // Moved together, a short card beside tall ones came to lie under its neighbour: each keeps its row, and the last stays above the floor.
    const order = [...middle].sort((one, other) => one[1] - other[1]).map(([id]) => id);
    order.forEach((id, i) => {
      const y = from + (middle.get(id)! - from) * fit;
      const latest = floor - CARD / 2 - (order.length - 1 - i) * ROW;
      middle.set(id, Math.min(latest, i ? Math.max(y, middle.get(order[i - 1])! + ROW) : y));
    });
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
    const y = levelWith((first + last) / 2, [...middle.values()]);
    const above = { x: left, y: y - 26, w: parentW, h: 52 };
    boxes.set(parent, above);
    const meaning = parent === tree.rootId && level.length > 0 ? direction : null;
    const end = left + parentW;
    if (meaning === "timeline") {
      const axis = x - 15;
      lines.push({ d: `M ${end} ${y} H ${axis}` });
      lines.push({ d: `M ${axis} ${first - 20} V ${last + 20}`, arrow: true });
      for (const id of level) lines.push({ d: `M ${axis} ${middle.get(id)!} H ${x}` });
    } else if (meaning === "fishbone") {
      for (const id of level) lines.push({ d: `M ${x} ${middle.get(id)!} L ${end + 12} ${y}` });
      lines.push({ d: `M ${end + 12} ${y} H ${end + 3}`, arrow: true });
    } else
      lines.push({
        d: trunkPath(
          { x: end, y },
          level.map(id => ({ x, y: middle.get(id)! })),
          "x"
        )
      });
  }
  return { boxes, lines, end: x + cardW, height: Math.max(height, last + CARD / 2 + LEVEL_FOOT) };
}

/** The place of the menu on the page; what is given back scrolls in it. In the look read from top to bottom it is no longer than its cards. */
export function drawMenu(page: HTMLElement, menu: MenuLayout, left: number, flows: boolean): HTMLElement {
  const side = page.createDiv("vam-level-menu");
  side.dataset.scroll = "menu";
  side.style.width = `${menu.end + 12}px`;
  side.style.left = `${left}px`;
  const inside = side.createDiv("vam-level-menu-in");
  const end = Math.max(...[...menu.boxes.values()].map(box => box.y + box.h)) + 16;
  inside.style.height = `${flows ? end : menu.height}px`;
  return inside;
}
