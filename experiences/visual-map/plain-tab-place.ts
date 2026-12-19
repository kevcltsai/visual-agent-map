// Where each tree's bookmarks stand (pure; the tab bar draws what this returns). Screen pixels of the map's canvas.

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface MarkPlace {
  x: number;
  y: number;
  /** The tree's right edge is off screen: the bookmarks sit inside the canvas's right edge. */
  edge: boolean;
  /** Another tree stands where the column would be: it is drawn as a thin strip until pointed at. */
  narrow?: true;
}

/** How much of a tree must show for it to have bookmarks, and the room kept from the canvas and its floating controls. */
const SEEN = 30;
const GAP = 8;
/** The width of a column beside a tree with a neighbour (styles.css `.is-narrow`). */
const STRIP = 14;

/** How far the middle of the canvas is from a tree. */
const away = (tree: Box, width: number, height: number): number =>
  Math.hypot(
    Math.max(0, tree.left - width / 2, width / 2 - tree.right),
    Math.max(0, tree.top - height / 2, height / 2 - tree.bottom)
  );

/** The canvas's height a column at `x` may use: between the floating controls it would otherwise cover. */
export function roomAt(x: number, width: number, height: number, obstacles: readonly Box[]): [number, number] {
  let min = GAP,
    max = height - GAP;
  for (const box of obstacles) {
    if (box.right <= x || box.left >= x + width) continue;
    if (box.top + box.bottom < height) min = Math.max(min, box.bottom + GAP);
    else max = Math.min(max, box.top - GAP);
  }
  return [min, max];
}

/**
 * One place per tree, or null when it has none: outside the tree's right edge, else inside the canvas's right edge; in the
 * middle of the part of the tree that shows. The trees nearest the middle of the screen come first: only one of them uses
 * the canvas's edge, and none is laid on another.
 */
export function placeMarks(
  trees: readonly Box[],
  sizes: ReadonlyArray<{ width: number; height: number }>,
  area: { width: number; height: number },
  obstacles: readonly Box[]
): (MarkPlace | null)[] {
  const { width, height } = area;
  const places: (MarkPlace | null)[] = trees.map(() => null);
  const taken: Box[] = [];
  let edgeUsed = false;
  const order = trees.map((_, i) => i).sort((a, b) => away(trees[a], width, height) - away(trees[b], width, height));
  for (const i of order) {
    const tree = trees[i],
      size = sizes[i];
    if (tree.right < SEEN || tree.left > width - SEEN || tree.bottom < SEEN || tree.top > height - SEEN) continue;
    const edge = tree.right + size.width > width;
    if (edge && edgeUsed) continue;
    // Of another tree only a strip shows at the canvas's top or bottom: its column would hang beside the tree in the middle.
    const shows = Math.min(height, tree.bottom) - Math.max(0, tree.top);
    if (taken.length && (tree.top < 0 || tree.bottom > height) && shows < size.height / 2) continue;
    const x = edge ? width - size.width : tree.right;
    const [min, max] = roomAt(x, size.width, height, obstacles);
    const middle = (Math.max(0, tree.top) + Math.min(height, tree.bottom)) / 2 - size.height / 2;
    const y = Math.max(min, Math.min(max - size.height, middle));
    let mine = { left: x, top: y, right: x + size.width, bottom: y + size.height };
    const narrow =
      !edge &&
      trees.some(
        (o, j) => j !== i && o.left < mine.right && o.right > mine.left && o.top < mine.bottom && o.bottom > mine.top
      );
    if (narrow) mine = { ...mine, right: x + STRIP };
    if (taken.some(o => mine.left < o.right && o.left < mine.right && mine.top < o.bottom && o.top < mine.bottom))
      continue;
    taken.push(mine);
    edgeUsed ||= edge;
    places[i] = { x, y, edge, ...(narrow && { narrow }) };
  }
  return places;
}
