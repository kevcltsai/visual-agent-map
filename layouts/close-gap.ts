import { childIndex, visibleNodes, walkDescendants, type MapNode } from "../map-graph";
import { layoutDirectionFor } from "./compose";

/** A drawn box in canvas units. */
export interface GapBox {
  l: number;
  t: number;
  r: number;
  b: number;
}
export interface CloseGapOptions {
  direction: string;
  /** The least space between two branches. */
  gap: number;
  /** The drawn box of a card where `node` says it stands. */
  boxOf: (node: MapNode) => GapBox;
  /** Cards that keep their place (the cards around a picture): a side of the row that holds one stays as it is. */
  fixed?: ReadonlySet<string>;
  /** What else stands on the canvas and does not move with a card (pictures, loose texts): never newly covered. */
  still?: readonly GapBox[];
  /** How many rows close up, from the branch's own on; absent: all, up to the trees. */
  rows?: number;
}
interface Span {
  start: number;
  end: number;
}

const crosses = (a: GapBox, b: GapBox): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/** How far the cards before and after the branch came closer, for each level from its parent to the root, then for the trees. */
export type ClosedGap = [before: number, after: number][];

/** One row of branches: those before and those after the one a level is about, with the way the row runs. */
interface Row {
  across: boolean;
  was: Span;
  before: { ids: string[]; span: Span }[];
  after: { ids: string[]; span: Span }[];
}

/** The shown tree with the boxes of its cards. */
class Boxes {
  readonly byId: Map<string, MapNode>;
  readonly old: Map<string, GapBox>;
  readonly now: Map<string, GapBox>;
  private readonly kids: Map<string, MapNode[]>;
  constructor(
    private readonly nodes: MapNode[],
    private readonly opts: CloseGapOptions,
    /** Cards that take no part: they leave, or have just come back. */
    private readonly out: ReadonlySet<string>
  ) {
    const shown = visibleNodes(nodes);
    this.byId = new Map(shown.map(node => [node.id, node]));
    this.kids = childIndex(shown);
    this.old = new Map(shown.map(node => [node.id, opts.boxOf(node)]));
    this.now = new Map([...this.old].filter(([id]) => !out.has(id)));
  }
  branchOf(id: string): string[] {
    const ids = new Set([id]);
    walkDescendants(this.kids, id, ids);
    return [...ids];
  }
  spanOf(ids: readonly string[], boxes: ReadonlyMap<string, GapBox>, across: boolean): Span {
    const span = { start: Infinity, end: -Infinity };
    for (const id of ids) {
      const box = boxes.get(id);
      if (!box) continue;
      span.start = Math.min(span.start, across ? box.l : box.t);
      span.end = Math.max(span.end, across ? box.r : box.b);
    }
    return span;
  }
  /** The row `child` stands in under `parent`. `isBefore` decides where a sibling belongs; absent: by where its middle is. */
  rowOf(
    child: MapNode,
    parent: MapNode | undefined,
    from: ReadonlyMap<string, GapBox>,
    isBefore?: (id: string) => boolean | undefined
  ): Row {
    if (!parent) return this.treeRowOf(child, from, isBefore);
    const way = layoutDirectionFor(this.nodes, parent.id, this.opts.direction);
    const across = way === "down" || way === "up";
    // A card with cards on both sides (balanced) has a row on each: only the row of the branch counts.
    const middle = (id: string): number => this.old.get(id)!.l + this.old.get(id)!.r;
    const side = (id: string): boolean => middle(id) >= middle(parent.id);
    const was = this.spanOf(this.branchOf(child.id), from, across);
    const row: Row = { across, was, before: [], after: [] };
    for (const node of this.kids.get(parent.id) ?? []) {
      if (node.id === child.id || this.out.has(node.id)) continue;
      if (way === "balanced" && side(node.id) !== side(child.id)) continue;
      const ids = this.branchOf(node.id);
      const span = this.spanOf(ids, from, across);
      const before = isBefore?.(node.id) ?? span.start + span.end < was.start + was.end;
      (before ? row.before : row.after).push({ ids, span });
    }
    return row;
  }
  /** The trees that stand in one line with the tree of `root`; those beside it take no part. */
  private treeRowOf(
    root: MapNode,
    from: ReadonlyMap<string, GapBox>,
    isBefore?: (id: string) => boolean | undefined
  ): Row {
    const across = this.opts.direction === "down" || this.opts.direction === "up";
    const own = this.branchOf(root.id);
    const line = this.spanOf(own, this.old, !across);
    const row: Row = { across, was: this.spanOf(own, from, across), before: [], after: [] };
    for (const node of this.byId.values()) {
      if (node.parentId || node.id === root.id || this.out.has(node.id)) continue;
      const ids = this.branchOf(node.id);
      const side = this.spanOf(ids, this.old, !across);
      if (side.start >= line.end || side.end <= line.start) continue;
      const span = this.spanOf(ids, from, across);
      const known = isBefore?.(node.id);
      if (known ?? span.end <= row.was.start) row.before.push({ ids, span });
      else if (known === false || span.start >= row.was.end) row.after.push({ ids, span });
    }
    return row;
  }
  /** What a level really moves by: a side of the row that holds a card that keeps its place stays. */
  movesOf(row: Row, before: number, after: number): { by: [number, number]; moves: Map<string, number> } {
    const moves = new Map<string, number>();
    const by = ([row.before, row.after] as const).map((items, index) => {
      const distance = index ? after : before;
      const ids = items.flatMap(item => item.ids);
      if (!distance || !ids.length || ids.some(id => this.opts.fixed?.has(id))) return 0;
      for (const id of ids) moves.set(id, distance);
      return distance;
    });
    return { by: [by[0], by[1]], moves };
  }
  /** The nodes at the places their boxes came to. */
  placed(nodes: MapNode[]): MapNode[] {
    return nodes.map(node => {
      const from = this.old.get(node.id);
      const to = this.now.get(node.id);
      if (!from || !to || (from.l === to.l && from.t === to.t)) return node;
      return { ...node, x: node.x + Math.round(to.l - from.l), y: node.y + Math.round(to.t - from.t) };
    });
  }
}

const wholeMapOnly = (direction: string): boolean =>
  direction === "radial" || direction === "timeline" || direction === "fishbone";

/**
 * The map without the branch `removedId`, with the place it took closed up. At each level from its parent to the root, what stands
 * before the branch and what stands after it come together by half of the freed space each. So a parent stays in the middle of its
 * cards, and the cards from the removed one up to the root never move: the place the user looks at stays on screen.
 * The trees before and after this one come closer in the same way.
 *
 * Only the freed space goes: the distances somebody made by hand stay. Nothing moves in a map whose arrangement is whole-map only
 * (radial, timeline, fishbone), under a folded card, or where a card would come to lie on another one or on a picture.
 * `closed` is what {@link reopenGap} needs when the branch comes back.
 */
export function closeGap(
  nodes: MapNode[],
  removedId: string,
  opts: CloseGapOptions
): { nodes: MapNode[]; closed: ClosedGap } {
  const removed = new Set([removedId]);
  walkDescendants(childIndex(nodes), removedId, removed);
  const rest = nodes.filter(node => !removed.has(node.id));
  const closed: ClosedGap = [];
  if (wholeMapOnly(opts.direction)) return { nodes: rest, closed };
  const boxes = new Boxes(nodes, opts, removed);
  for (
    let child = boxes.byId.get(removedId);
    child && closed.length < (opts.rows ?? nodes.length);
    child = above(boxes, child)
  ) {
    const parent = above(boxes, child);
    if (child.parentId && !parent) break;
    const row = boxes.rowOf(child, parent, boxes.old);
    let forward: number;
    let back: number;
    if (child.id === removedId) {
      const freed = Math.max(0, freedBy(row, opts.gap));
      forward = Math.floor(freed / 2);
      back = Math.ceil(freed / 2);
      if (opts.rows && parent) {
        // Only this row closes: one that hangs to one side of its parent comes closer to it with the freed space, not just together.
        const off = offCentre(row, boxes.old.get(parent.id), forward, back);
        const more = off > 0 ? Math.min(off, forward) : Math.max(off, -back);
        forward -= more;
        back += more;
      }
    } else {
      const left = boxes.spanOf(boxes.branchOf(child.id), boxes.now, row.across);
      forward = Math.max(0, Math.round(left.start - row.was.start));
      back = Math.max(0, Math.round(row.was.end - left.end));
      if (!forward && !back) break;
    }
    const { by, moves } = boxes.movesOf(row, forward, -back);
    if (!shift(boxes.now, boxes.old, moves, row.across, opts.still)) break;
    closed.push(by);
  }
  return { nodes: boxes.placed(rest), closed };
}

/** The space that is free once the branch in the middle of `row` is gone; the smaller of the distances it had on its sides stays. */
function freedBy(row: Row, gap: number): number {
  const end = Math.max(...row.before.map(item => item.span.end));
  const start = Math.min(...row.after.map(item => item.span.start));
  if (row.before.length && row.after.length)
    return start - end - Math.max(gap, Math.min(row.was.start - end, start - row.was.end));
  if (row.before.length) return row.was.end - end;
  return row.after.length ? start - row.was.start : 0;
}

/** How far the middle of `row`, closed by `forward` and `back`, lies past the middle of its parent. */
function offCentre(row: Row, parent: GapBox | undefined, forward: number, back: number): number {
  if (!parent || !row.before.length || !row.after.length) return 0;
  const start = Math.min(...row.before.map(item => item.span.start)) + forward;
  const end = Math.max(...row.after.map(item => item.span.end)) - back;
  const middle = row.across ? parent.l + parent.r : parent.t + parent.b;
  return Math.round((start + end - middle) / 2);
}

const above = (boxes: Boxes, node: MapNode | undefined): MapNode | undefined =>
  node?.parentId ? boxes.byId.get(node.parentId) : undefined;

/**
 * The other way round: the branch `backId` is on the map again where it stood, and what {@link closeGap} moved goes back by as much.
 * `isBefore` tells of a sibling on which side of the branch it was (undefined: not known, its place decides).
 */
export function reopenGap(
  nodes: MapNode[],
  backId: string,
  closed: ClosedGap,
  opts: CloseGapOptions,
  isBefore: (id: string) => boolean | undefined
): MapNode[] {
  if (wholeMapOnly(opts.direction)) return nodes;
  const back = new Set([backId]);
  walkDescendants(childIndex(nodes), backId, back);
  const boxes = new Boxes(nodes, opts, back);
  let child = boxes.byId.get(backId);
  for (const [before, after] of closed) {
    const parent = above(boxes, child);
    if (!child || (child.parentId && !parent)) break;
    // The branch itself is left out above its own level: only the others came closer.
    const row = boxes.rowOf(
      child,
      parent,
      child.id === backId ? boxes.old : without(boxes.old, back),
      child.id === backId ? isBefore : undefined
    );
    const { moves } = boxes.movesOf(row, -before, -after);
    move(boxes.now, moves, row.across);
    child = parent;
  }
  return boxes.placed(nodes);
}

const without = (boxes: ReadonlyMap<string, GapBox>, ids: ReadonlySet<string>): Map<string, GapBox> =>
  new Map([...boxes].filter(([id]) => !ids.has(id)));

function move(boxes: Map<string, GapBox>, moves: ReadonlyMap<string, number>, across: boolean): void {
  for (const [id, by] of moves) {
    const box = boxes.get(id);
    if (box)
      boxes.set(id, across ? { ...box, l: box.l + by, r: box.r + by } : { ...box, t: box.t + by, b: box.b + by });
  }
}

/** Moves the boxes; false, with every box where it was, when one would then cover a card it did not cover before. */
function shift(
  boxes: Map<string, GapBox>,
  first: ReadonlyMap<string, GapBox>,
  moves: ReadonlyMap<string, number>,
  across: boolean,
  still: readonly GapBox[] = []
): boolean {
  if (!moves.size) return true;
  const next = new Map(boxes);
  for (const [id, by] of moves) {
    const box = boxes.get(id);
    if (!box) continue;
    next.set(id, across ? { ...box, l: box.l + by, r: box.r + by } : { ...box, t: box.t + by, b: box.b + by });
  }
  const byTop = [...next].sort((a, b) => a[1].t - b[1].t);
  const tallest = byTop.reduce((most, [, box]) => Math.max(most, box.b - box.t), 0);
  for (const id of moves.keys()) {
    const box = next.get(id);
    if (!box) continue;
    if (still.some(item => crosses(box, item) && !crosses(first.get(id)!, item))) return false;
    let low = 0;
    let high = byTop.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (byTop[mid][1].t < box.t - tallest) low = mid + 1;
      else high = mid;
    }
    for (let at = low; at < byTop.length && byTop[at][1].t < box.b; at++) {
      const [other, there] = byTop[at];
      if (other !== id && crosses(box, there) && !crosses(first.get(id)!, first.get(other)!)) return false;
    }
  }
  for (const [id, box] of next) boxes.set(id, box);
  return true;
}
