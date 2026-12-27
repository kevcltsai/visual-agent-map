// Where the trees of a map stand in 逐層看. In the look read from top to bottom they follow each other in one column, in the order they have
// on the map; in the earlier look each stays near its own place. Pure geometry.
import { ZONE_PAD, ZONE_TITLE, type Zone } from "../tree-zones";
import { widthWithCards } from "./flow-layout";
import { BESIDE, LEVEL_FOOT, LEVEL_TOP, type LevelBox, type WholeLayout } from "./whole-layout";

export interface Placed {
  at: { x: number; y: number };
  layout?: { width: number; height: number; loose?: boolean };
}
/** The frame of a tree in this view stands this far from its cards; its name is above that. */
const FRAME_PAD = ZONE_PAD + 8;
/** Between two trees, or a tree and what stands beside it. */
const ROOM = 96;
/** Between the frames of two trees that follow each other, and between two topics without cards. */
const BETWEEN = 12;
const LOOSE_GAP = 9;

export interface Held {
  /** Where the first tree's corner stood on the canvas. */
  left: number;
  top: number;
  /** The start of the map was above the canvas: this card stays level instead. */
  card: { id: string; y: number } | null;
}
type Camera = { x: number; y: number; zoom: number };
/** What a map keeps in its place while its trees get narrower or lower. `cards`: how far below the canvas's top each one stands. */
export function hold({ at }: Placed, { x, y, zoom }: Camera, cards: readonly { id: string; y: number }[]): Held {
  const top = at.y * zoom + y;
  const first = cards.filter(card => card.y >= 0).sort((a, b) => a.y - b.y)[0];
  return { left: at.x * zoom + x, top, card: top < 0 && first ? first : null };
}
/** The camera that puts it back. `yOf`: where a card stands now, for the camera given. */
export function putBack(
  { left, top, card }: Held,
  { at }: Placed,
  { y, zoom }: Camera,
  yOf: (id: string) => number | undefined
): Camera {
  const now = card && yOf(card.id);
  return {
    x: left - at.x * zoom,
    y: card ? (now === undefined ? y : y + card.y - now!) : top - at.y * zoom,
    zoom
  };
}

/** The camera that shows one tree; `all`: the trees of its column, empty when it stands alone. */
export function framed(input: {
  one: { at: { x: number; y: number }; layout: WholeLayout };
  all: readonly Placed[];
  width: number;
  height: number;
  /** The card read last, or the topic: it stays in sight in a tree wider than the screen. */
  box: LevelBox;
  /** The map opens, instead of coming back from a card. */
  opens: boolean;
  folded: boolean;
}): Camera {
  const { all, width, height, box, opens, folded } = input;
  const { layout, at } = input.one;
  const zoom = layout.zoom;
  // Trees in one column start at the same left edge, so the widest one that fits says where that is.
  const widths = all.map(other => other.layout?.width ?? 0).filter(wide => wide * zoom <= width - 40);
  const widest = Math.max(layout.width, ...widths, folded ? widthWithCards(width / zoom) : 0);
  let left = (width - widest * zoom) / 2;
  if (all.length && opens) left = Math.max(24, left);
  else if (layout.width * zoom > width - 40)
    left = Math.min(30, Math.max(width - 30 - layout.width * zoom, width / 2 - (box.x + box.w / 2) * zoom));
  const room = height - LEVEL_TOP - LEVEL_FOOT;
  const top = layout.top ?? LEVEL_TOP + (all.length ? 0 : Math.max(0, (room - layout.height * zoom) / 2));
  // The column shows from its start as long as the tree still fits below it.
  const start = all.length && (at.y + layout.height - all[0].at.y) * zoom <= room ? all[0].at.y : at.y;
  return { x: left - at.x * zoom, y: top - start * zoom, zoom };
}

export const areaOf = (
  at: { x: number; y: number },
  { width, height }: { width: number; height: number }
): LevelBox => ({
  ...at,
  w: width,
  h: height
});
/** Whether a tree alone on its map is all in sight at the size it was laid out for; right of it stand its tabs. `foot`: how much is covered below. */
export function fitsScreen(
  { layout }: { layout?: WholeLayout },
  canvas: HTMLElement | null | undefined,
  foot = 0
): boolean {
  if (!layout || !canvas) return true;
  const { zoom, top, width, height } = layout;
  const bottom = (top ?? LEVEL_TOP) + height * zoom;
  return width * zoom <= canvas.clientWidth - BESIDE && bottom <= canvas.clientHeight - Math.max(LEVEL_FOOT, foot) + 1;
}
/** The areas behind the trees: in this view they take less room. */
export const smallerZones = (zones: readonly Zone[], trees: ReadonlyMap<string, Placed>): readonly Zone[] =>
  zones.map(zone => {
    const shown = trees.get(zone.rootId);
    if (!shown?.layout) return zone;
    const { x, y, w, h } = areaOf(shown.at, shown.layout);
    const pad = FRAME_PAD;
    return { ...zone, rect: { x: x - pad, y: y - pad - ZONE_TITLE, w: w + 2 * pad, h: h + 2 * pad + ZONE_TITLE } };
  });
const touches = (a: LevelBox, b: LevelBox): boolean =>
  a.x < b.x + b.w + ROOM / 2 && b.x < a.x + a.w + ROOM / 2 && a.y < b.y + b.h + ROOM && b.y < a.y + a.h + ROOM;
/** Down until it is clear of all of `taken`. */
export function pushClear(area: LevelBox, taken: readonly LevelBox[]): void {
  for (let guard = 0; guard < 50; guard++) {
    const hit = taken.find(other => touches(area, other));
    if (!hit) return;
    area.y = hit.y + hit.h + ROOM;
  }
}
/** The trees are smaller here than on the map: one that stands far below another moves up until it stands just below it. */
export function closeGaps(trees: readonly Placed[]): void {
  const placed: LevelBox[] = [];
  for (const shown of [...trees].sort((a, b) => a.at.y - b.at.y)) {
    const area = areaOf(shown.at, shown.layout!);
    const above = placed.filter(other => area.x < other.x + other.w + ROOM / 2 && other.x < area.x + area.w + ROOM / 2);
    if (above.length) area.y = Math.min(area.y, Math.max(...above.map(other => other.y + other.h)) + ROOM);
    shown.at = { x: area.x, y: area.y };
    placed.push(area);
  }
}
/**
 * Under each other without a gap, in their order. `others`: what is not a tree of this view and stays where it is (pictures, loose text);
 * where the column would stand on one of them, it stands left of all of them.
 */
export function inColumn(trees: readonly Placed[], others: readonly LevelBox[]): void {
  if (!trees.length) return;
  const x = Math.min(...trees.map(({ at }) => at.x));
  let y = Math.min(...trees.map(({ at }) => at.y));
  trees.forEach((shown, i) => {
    const before = trees[i - 1]?.layout,
      layout = shown.layout!;
    if (before)
      y +=
        before.loose && layout.loose
          ? LOOSE_GAP
          : BETWEEN + (before.loose ? 0 : FRAME_PAD) + (layout.loose ? 0 : FRAME_PAD + ZONE_TITLE);
    shown.at = { x, y };
    y += layout.height;
  });
  if (!trees.some(({ at, layout }) => others.some(other => touches(areaOf(at, layout!), other)))) return;
  const left = Math.min(...others.map(other => other.x)) - ROOM;
  const width = Math.max(...trees.map(({ layout }) => layout!.width));
  for (const shown of trees) shown.at = { x: left - width, y: shown.at.y };
}
