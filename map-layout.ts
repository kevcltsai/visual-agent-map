import { assignSides, greedySides, sideFromOffset, sideFromTextBox, type BalancedSide } from "./layouts/balanced";
import { allowsBranchLayout, branchDirectionOf, composePositions, layoutDirectionFor } from "./layouts/compose";
import { fishbonePositions } from "./layouts/fishbone";
import { radialPositions } from "./layouts/radial";
import { timelinePositions } from "./layouts/timeline";
import { verticalPositions } from "./layouts/vertical";
import { pushAffected, type PushDecoration, type PushOptions } from "./layouts/push";
import { CARD_WIDTH, childIndex, parentIdsForNode, visibleNodes, type MapNode } from "./map-graph";

const WIDTH = 300;

/** How far a card sticks out past the standard width; cards at or under the standard width add nothing. */
function widthExcess(node: MapNode): number {
  return Math.max(0, (node.width ?? CARD_WIDTH) - CARD_WIDTH);
}
/** A text block laid out as a leaf (empty path) has its own drawn width; a card keeps the standard width in the engines that read this. */
function textBlockWidth(node: MapNode): number {
  return node.path === "" ? (node.width ?? CARD_WIDTH) : CARD_WIDTH;
}
/** The width an already placed card or block takes up when another one is placed beside it: a text block wider than a card is as wide as it is drawn. */
function obstacleWidth(node: MapNode): number {
  return node.path === "" ? Math.max(WIDTH, node.width ?? 0) : WIDTH;
}
/** Growing left, a text block narrower than a card keeps its right edge where a card's would be, so the column of what follows it is measured from there; cards and wider blocks give 0. */
function textParentNarrow(parent: MapNode): number {
  return parent.path === "" ? Math.max(0, CARD_WIDTH - textBlockWidth(parent)) : 0;
}
/** The side a first-level topic stands on now: a text block by its own box, a card by its x against the root's. */
function knownSide(topic: MapNode, root: MapNode): BalancedSide | undefined {
  return topic.path === "" ? sideFromTextBox(topic.x, textBlockWidth(topic), root.x) : sideFromOffset(topic.x - root.x);
}
/** Vertical space kept between two stacked cards at the standard spacing, in canvas units. */
export const LAYOUT_GAP = 24;

/** Extra space kept above a new analysis tree for the kind label over its root card. */
const TREE_LABEL_ROOM = 32;
/** Space between a tree's cards and the edge of its tinted area (`ZONE_PAD` in tree-zones.ts). */
const TREE_ZONE_PAD = 16;

/** How tightly cards are packed: column distance and the gap between stacked cards, in canvas units. */
export type LayoutSpacing = "compact" | "standard" | "spacious";

const SPACING: Record<LayoutSpacing, { column: number; gap: number }> = {
  compact: { column: 330, gap: 12 },
  standard: { column: 360, gap: LAYOUT_GAP },
  spacious: { column: 420, gap: 48 }
};

/** The spacings a map file may store; "standard" is the default and is never written. */
export function isStoredLayoutSpacing(value: unknown): value is "compact" | "spacious" {
  return value === "compact" || value === "spacious";
}
/** Card height assumed when the rendered height is unknown (not yet rendered or hidden). */
export const DEFAULT_CARD_HEIGHT = 180;

/** Which way a map's branches grow from their root: "right" (the original layout) or "left" (the root on the right). */
export type LayoutDirection = "right" | "left";

/** Every arrangement the data format can name; engines other than right and left arrive one packet at a time. */
export type LayoutKind = LayoutDirection | "down" | "up" | "balanced" | "radial" | "timeline" | "fishbone";

/** A map's stored layout choice; absent means "right" at standard spacing. */
export interface MapLayout {
  direction: LayoutKind;
  spacing?: LayoutSpacing;
}

/** The arrangements a map file may store: every one of them has an engine. */
export function isLayoutKind(value: unknown): value is LayoutKind {
  return (
    value === "right" ||
    value === "left" ||
    value === "down" ||
    value === "up" ||
    value === "balanced" ||
    value === "radial" ||
    value === "timeline" ||
    value === "fishbone"
  );
}

/** The direction the cards below a card grow in: the nearest branch layout at or above it, else the map's direction. */
export { layoutDirectionFor };

/** The full layout choice of a map (direction and spacing). AIM maps always grow to the right at standard spacing. */
export function layoutOf(map: { layout?: MapLayout; aim?: unknown } | null | undefined): MapLayout {
  const stored = map && !map.aim ? map.layout?.direction : undefined;
  const direction: LayoutKind = isLayoutKind(stored) ? stored : "right";
  const spacing = map && !map.aim ? map.layout?.spacing : undefined;
  return isStoredLayoutSpacing(spacing) ? { direction, spacing } : { direction };
}

/** Direction, column distance and card gap an arrange call works with; a bare direction string means standard spacing. */
export function resolveLayout(layout: LayoutKind | MapLayout): { direction: LayoutKind; column: number; gap: number } {
  const direction = typeof layout === "string" ? layout : layout.direction;
  const spacing = typeof layout === "string" ? undefined : layout.spacing;
  return { direction, ...SPACING[isStoredLayoutSpacing(spacing) ? spacing : "standard"] };
}

const isVertical = (direction: LayoutKind): boolean => direction === "down" || direction === "up";

/** +1 when columns grow to the right, -1 when they grow to the left. */
const signOf = (direction: LayoutKind): number => (direction === "left" ? -1 : 1);

/** Rendered card height in canvas units, or undefined when unknown. */
export type HeightOf = (id: string) => number | undefined;

/** Typical card height from measured ones (median of the positive finite values); undefined when none. */
export function medianHeight(values: number[]): number | undefined {
  const sorted = values.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const cardHeight = (heightOf: HeightOf | undefined, id: string): number => {
  const value = heightOf?.(id);
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : DEFAULT_CARD_HEIGHT;
};

/** The parent-to-children structure of a node list; the caller decides what is collapsed or joined. */
function structureOf(nodes: MapNode[], folded: boolean) {
  const ids = new Map(nodes.map(node => [node.id, node]));
  const children = new Map<string, MapNode[]>();
  const joins = new Map<string, MapNode[]>();
  const add = (map: Map<string, MapNode[]>, key: string, node: MapNode): void => {
    const list = map.get(key);
    if (list) list.push(node);
    else map.set(key, [node]);
  };
  for (const node of nodes) {
    if (!node.parentId) continue;
    // A conclusion converging on sibling sources joins after all of them instead of hanging under one.
    const sources =
      node.aimKind !== "question" && node.aimConvergesFromNodeIds?.length
        ? parentIdsForNode(node).map(id => ids.get(id))
        : [];
    const anchor = sources[0]?.parentId;
    if (anchor && ids.has(anchor) && sources.every(source => source && source.parentId === anchor))
      add(joins, anchor, node);
    else add(children, node.parentId, node);
  }
  const kidsOf = (node: MapNode) => (folded && node.collapsed ? [] : (children.get(node.id) ?? []));
  const joinsOf = (node: MapNode) =>
    folded && node.collapsed
      ? []
      : (joins.get(node.id) ?? []).filter(join => !(folded && ids.get(join.parentId!)?.collapsed));
  return { kidsOf, joinsOf };
}

interface HorizontalInput {
  roots: MapNode[];
  kidsOf: (node: MapNode) => MapNode[];
  joinsOf: (node: MapNode) => MapNode[];
  heightFor: (node: MapNode) => number;
  column: number;
  gap: number;
  /** +1 grows columns to the right, -1 to the left. */
  sign: number;
  left: number;
  top: number;
}

/** The right and left engine: depth decides x, siblings stack along y, a parent is centred beside its children. */
function horizontalPositions(input: HorizontalInput): {
  placed: Map<string, { x: number; y: number }>;
  sizes: Map<string, number>;
} {
  const { roots, kidsOf, joinsOf, heightFor, column: COLUMN, gap: LAYOUT_GAP, sign, left, top } = input;
  const result = new Map<string, { x: number; y: number }>();
  const sizes = new Map<string, number>();
  const spans = new Map<string, number>();
  const depths = new Map<string, number>();
  const byId = new Map<string, MapNode>();
  /** Total height of stacked subtrees, with the fixed gap between neighbours. */
  const stackHeight = (list: MapNode[]) =>
    list.reduce((total, item) => total + sizes.get(item.id)!, 0) + Math.max(0, list.length - 1) * LAYOUT_GAP;
  const measure = (node: MapNode): void => {
    const kids = kidsOf(node);
    const extra = joinsOf(node);
    byId.set(node.id, node);
    for (const child of [...kids, ...extra]) measure(child);
    sizes.set(node.id, Math.max(heightFor(node), stackHeight(kids), stackHeight(extra)));
    spans.set(node.id, 1 + Math.max(0, ...kids.map(kid => spans.get(kid.id)!)));
  };
  /** Places a subtree inside the band starting at topY; returns the card's top y. */
  const place = (node: MapNode, depth: number, topY: number): number => {
    const kids = kidsOf(node);
    const extra = joinsOf(node);
    const size = sizes.get(node.id)!;
    const stack = (list: MapNode[], column: number) => {
      let next = topY + (size - stackHeight(list)) / 2;
      return list.map(item => {
        const y = place(item, column, next);
        next += sizes.get(item.id)! + LAYOUT_GAP;
        return y;
      });
    };
    const kidYs = stack(kids, depth + 1);
    const joinYs = stack(extra, depth + spans.get(node.id)!);
    const list = kidYs.length ? kids : extra;
    const ys = kidYs.length ? kidYs : joinYs;
    const own = heightFor(node);
    let y = topY + (size - own) / 2;
    if (ys.length) {
      const first = ys[0] + heightFor(list[0]) / 2;
      const last = ys[ys.length - 1] + heightFor(list[list.length - 1]) / 2;
      y = (first + last) / 2 - own / 2;
    }
    result.set(node.id, { x: 0, y: top + y });
    depths.set(node.id, depth);
    return y;
  };
  let offset = 0;
  for (const root of roots) {
    measure(root);
    place(root, 0, offset);
    offset += sizes.get(root.id)! + LAYOUT_GAP;
  }
  // A wider card pushes the columns after it (right) or itself (left) further out; without custom widths every excess is 0.
  const widest: number[] = [];
  for (const [id, depth] of depths) widest[depth] = Math.max(widest[depth] ?? 0, widthExcess(byId.get(id)!));
  // All cards at a depth share the same shift. Accumulate once in the original summation order.
  // Right includes the preceding column; left includes the current one (not the root).
  const shifts: number[] = [0];
  for (let depth = 1; depth < widest.length; depth++)
    shifts[depth] = shifts[depth - 1] + (widest[sign > 0 ? depth - 1 : depth] ?? 0);
  for (const [id, point] of result) {
    const depth = depths.get(id)!;
    // Growing left, a text block narrower than a card keeps its right edge where a card's would be (next to its topic).
    const narrow = sign < 0 ? Math.max(0, CARD_WIDTH - textBlockWidth(byId.get(id)!)) : 0;
    point.x = left + sign * (depth * COLUMN + shifts[depth]) + narrow;
  }
  return { placed: result, sizes };
}

/**
 * Balanced: each root's first-level topics are split between a right half and a left half (see `assignSides`), each half
 * is laid out with the right or left engine, and the root card sits between them. All roots share one x.
 * `reset` ignores where the topics stand now and deals them out again.
 */
function balancedPositions(
  nodes: MapNode[],
  input: HorizontalInput,
  reset: boolean
): Map<string, { x: number; y: number }> {
  const { roots, kidsOf, joinsOf, heightFor, gap, left, top } = input;
  const sizes = horizontalPositions({ ...input, sign: 1 }).sizes;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const halves = roots.map(root => {
    const rootNode = byId.get(root.id) ?? root;
    const sides = assignSides(
      kidsOf(root),
      topic => sizes.get(topic.id)!,
      gap,
      topic => (reset ? undefined : knownSide(byId.get(topic.id) ?? topic, rootNode))
    );
    const half = (side: BalancedSide) =>
      horizontalPositions({
        ...input,
        roots: [root],
        kidsOf: node => (node.id === root.id ? kidsOf(node).filter(kid => sides.get(kid.id) === side) : kidsOf(node)),
        joinsOf: node => (node.id === root.id && side === "left" ? [] : joinsOf(node)),
        sign: side === "left" ? -1 : 1,
        left: 0,
        top: 0
      }).placed;
    return { root, right: half("right"), left: half("left") };
  });
  const reach = Math.max(0, ...halves.flatMap(({ left: placed }) => [...placed.values()].map(point => -point.x)));
  const rootX = left + reach;
  const result = new Map<string, { x: number; y: number }>();
  let offset = 0;
  for (const { root, right, left: leftHalf } of halves) {
    const centreOf = (placed: Map<string, { x: number; y: number }>) => placed.get(root.id)!.y + heightFor(root) / 2;
    const middle = Math.max(centreOf(right), centreOf(leftHalf));
    const entries: [string, { x: number; y: number }][] = [];
    for (const half of [
      { placed: right, isLeft: false },
      { placed: leftHalf, isLeft: true }
    ]) {
      const { placed, isLeft } = half;
      const shift = middle - centreOf(placed);
      for (const [id, point] of placed)
        if (!(isLeft && id === root.id)) entries.push([id, { x: rootX + point.x, y: point.y + shift }]);
    }
    const heightOfId = (id: string) => heightFor(byId.get(id)!);
    const first = Math.min(...entries.map(([, point]) => point.y));
    const last = Math.max(...entries.map(([id, point]) => point.y + heightOfId(id)));
    for (const [id, point] of entries) result.set(id, { x: point.x, y: top + offset + point.y - first });
    offset += last - first + gap;
  }
  return result;
}

function positions(
  nodes: MapNode[],
  roots: MapNode[],
  left: number,
  top: number,
  folded = false,
  heightOf?: HeightOf,
  layout: LayoutKind | MapLayout = "right",
  reset = false
): Map<string, { x: number; y: number }> {
  const { direction, column: COLUMN, gap: LAYOUT_GAP } = resolveLayout(layout);
  const { kidsOf, joinsOf } = structureOf(nodes, folded);
  const heightFor = (node: MapNode) => cardHeight(heightOf, node.id);
  type Tree = {
    roots: MapNode[];
    kidsOf: (node: MapNode) => MapNode[];
    joinsOf: (node: MapNode) => MapNode[];
    heightFor: (node: MapNode) => number;
  };
  /** One arrangement for the given tree; branches with their own layout call this once per direction. */
  const engine = (kind: string, tree: Tree): Map<string, { x: number; y: number }> => {
    if (kind === "down" || kind === "up")
      return verticalPositions({
        ...tree,
        column: COLUMN,
        rowGap: COLUMN - WIDTH,
        flip: kind === "up",
        left,
        top,
        widthFor: textBlockWidth
      });
    const flat = { ...tree, column: COLUMN, gap: LAYOUT_GAP, left, top };
    if (kind === "radial") return radialPositions({ ...flat, width: WIDTH });
    if (kind === "timeline") return timelinePositions({ ...flat, width: WIDTH });
    if (kind === "fishbone") return fishbonePositions({ ...flat, width: WIDTH });
    const input = { ...flat, sign: signOf(kind as LayoutKind) };
    if (kind === "balanced") return balancedPositions(nodes, input, reset);
    return horizontalPositions(input).placed;
  };
  const tree = { roots, kidsOf, joinsOf, heightFor };
  // Branches with a layout of their own are arranged as blocks (decision D9); the other maps ignore them.
  if (allowsBranchLayout(direction) && nodes.some(node => branchDirectionOf(node)))
    return composePositions({ ...tree, width: WIDTH, column: COLUMN, mapDirection: direction, engine });
  return engine(direction, tree);
}

/**
 * How far each card moves down so that the tinted areas of trees stacked under each other do not overlap: an area reaches
 * `TREE_ZONE_PAD` past its cards, and `TREE_LABEL_ROOM` more above them for its name. A lone unmarked root has no area.
 */
function treeZoneRoom(nodes: MapNode[], roots: MapNode[], direction: string): Map<string, number> {
  const room = new Map<string, number>();
  if (roots.length < 2 || !(direction === "right" || direction === "left" || direction === "balanced")) return room;
  const kids = new Map<string, string[]>();
  for (const node of nodes) if (node.parentId) kids.set(node.parentId, [...(kids.get(node.parentId) ?? []), node.id]);
  let shift = 0;
  let above = false;
  roots.forEach((root, index) => {
    const zone = kids.has(root.id) || root.treeKind === "analysis" || root.treeKind === "book";
    if (index) shift += (above ? TREE_ZONE_PAD : 0) + (zone ? TREE_ZONE_PAD + TREE_LABEL_ROOM : 0);
    above = zone;
    const tree = [root.id];
    for (const id of tree) {
      room.set(id, shift);
      tree.push(...(kids.get(id) ?? []));
    }
  });
  return room;
}

/** Lays out what is on screen: a collapsed topic is a leaf, and its hidden branch keeps its coordinates until it is shown again. */
export function arrangeMap(
  nodes: MapNode[],
  hidden?: Set<string>,
  heightOf?: HeightOf,
  layout: LayoutKind | MapLayout = "right",
  /** `treeAreas`: the map draws a tinted area behind each tree, so stacked trees need room for it. */
  options: { reset?: boolean; treeAreas?: boolean } = {}
): MapNode[] {
  const laidOut = hidden?.size ? nodes.filter(node => !hidden.has(node.id)) : nodes;
  const roots = laidOut.filter(node => !node.parentId);
  const placed = positions(laidOut, roots, 80, 80, true, heightOf, layout, options.reset === true);
  if (!options.treeAreas) return nodes.map(node => ({ ...node, ...placed.get(node.id) }));
  const down = treeZoneRoom(nodes, roots, resolveLayout(layout).direction);
  return nodes.map(node => {
    const point = placed.get(node.id);
    return point ? { ...node, x: point.x, y: point.y + (down.get(node.id) ?? 0) } : { ...node };
  });
}

/** Radial, timeline and fishbone maps lay the whole map out again when a branch is added; hand-placed cards are reset (decision D5). */
function rearrangeWhole(nodes: MapNode[], heightOf: HeightOf | undefined, layout: LayoutKind | MapLayout): MapNode[] {
  const roots = nodes.filter(node => !node.parentId);
  if (!roots.length) return nodes;
  const placed = positions(nodes, roots, 80, 80, true, heightOf, layout);
  // The first root stays where it is, so adding a topic does not make the whole map jump.
  const anchor = roots[0];
  const dx = anchor.x - placed.get(anchor.id)!.x;
  const dy = anchor.y - placed.get(anchor.id)!.y;
  return nodes.map(node => {
    const point = placed.get(node.id);
    if (!point || node.id === anchor.id) return node;
    return { ...node, x: Math.round(point.x + dx), y: Math.round(point.y + dy) };
  });
}

/** What the caller measured on screen; `arrangeNewBranch` hands it to `pushAffected` so the push sees drawn boxes, brackets and frames. */
export interface PushHints {
  boxOf?: PushOptions["boxOf"];
  decorations?: PushDecoration[];
  /** Cards the push must not move: ring members (text blocks are found by their empty path). */
  fixed?: ReadonlySet<string>;
  /** Only what has to make room moves: a free space further on takes the push (see PushOptions.spare). */
  spare?: boolean;
}

/** The sibling just before the first new card among the parent's older children, in array order; undefined if none. */
function previousSibling(nodes: MapNode[], parentId: string, newIds: Set<string>): MapNode | undefined {
  let previous: MapNode | undefined;
  for (const node of nodes) {
    if (node.parentId !== parentId) continue;
    if (newIds.has(node.id)) return previous;
    previous = node;
  }
  return previous;
}

/** Pushes apart what the freshly placed cards overlap; a whole-map-only arrangement never reaches here. */
function pushNew(
  nodes: MapNode[],
  newIds: Set<string>,
  heightOf: HeightOf | undefined,
  direction: string,
  gap: number,
  hints: PushHints | undefined
): MapNode[] {
  const fixed = new Set([...(hints?.fixed ?? [])].filter(id => !newIds.has(id)));
  for (const node of nodes) if (node.path === "" && !newIds.has(node.id)) fixed.add(node.id);
  return pushAffected(nodes, newIds, {
    fixed,
    boxOf: hints?.boxOf,
    heightOf: id => cardHeight(heightOf, id),
    // Several new cards count as one block, so a later sibling is pushed past all of them, not into a gap between two.
    decorations: [
      ...(hints?.decorations ?? []),
      ...(newIds.size > 1 ? [{ members: [...newIds], pad: { l: 0, t: 0, r: 0, b: 0 } }] : [])
    ],
    layout: { direction, gap },
    spare: hints?.spare
  }).nodes;
}

/** A new branch in a down or up map: one row below (above) the parent, centred under it, sliding along x past older cards. */
function arrangeVerticalBranch(
  nodes: MapNode[],
  parent: MapNode,
  fresh: MapNode[],
  roots: MapNode[],
  newIds: Set<string>,
  heightOf: HeightOf | undefined,
  layout: LayoutKind | MapLayout,
  hints?: PushHints
): MapNode[] {
  const { direction, column: COLUMN, gap: LAYOUT_GAP } = resolveLayout(layout);
  const placed = positions(fresh, roots, 0, 0, false, heightOf, layout);
  // Under a text block the cards are centred as drawn (CARD_WIDTH wide, like Auto layout); under a card the standard width stays.
  const cardSpan = parent.path === "" ? CARD_WIDTH : WIDTH;
  const rootCentres = roots.map(root => placed.get(root.id)!.x + cardSpan / 2);
  const middle = rootCentres.length ? (Math.min(...rootCentres) + Math.max(...rootCentres)) / 2 : cardSpan / 2;
  let shiftX = parent.x + (parent.path === "" ? (parent.width ?? WIDTH) : WIDTH) / 2 - middle;
  // Row 0 of the branch is the roots; they start one row gap below the parent's bottom edge (above its top edge for up).
  const rowGap = COLUMN - WIDTH;
  const rootTop = Math.min(...roots.map(root => placed.get(root.id)!.y));
  const rootBottom = Math.max(...roots.map(root => placed.get(root.id)!.y + cardHeight(heightOf, root.id)));
  const shiftY =
    direction === "up" ? parent.y - rowGap - rootBottom : parent.y + cardHeight(heightOf, parent.id) + rowGap - rootTop;
  // After a previous sibling the new cards start right behind it along x (as a right or left map goes below it along y); the
  // first child is centred under its parent. They then slide only past the parent's own older descendants; whatever else they
  // overlap (later siblings, other branches and trees) is pushed away by `pushNew`, never slid past.
  const before = previousSibling(nodes, parent.id, newIds);
  const own = new Set<string>();
  if (before) {
    const drawn = hints?.boxOf?.(before.id);
    const edge = before.x + (drawn?.dx ?? 0) + (drawn?.w ?? obstacleWidth(before));
    shiftX = Math.max(shiftX, edge + LAYOUT_GAP - Math.min(...roots.map(root => placed.get(root.id)!.x)));
    const kids = new Map<string, string[]>();
    for (const node of nodes) if (node.parentId) kids.set(node.parentId, [...(kids.get(node.parentId) ?? []), node.id]);
    const walk = (id: string): void => {
      own.add(id);
      for (const kid of kids.get(id) ?? []) walk(kid);
    };
    // The later siblings and what hangs under them are pushed, so they are no obstacle to slide past.
    const later = new Set<string>();
    let seen = false;
    for (const node of nodes) {
      if (node.parentId !== parent.id) continue;
      if (node.id === before.id) seen = true;
      else if (seen && !newIds.has(node.id)) later.add(node.id);
    }
    own.add(parent.id);
    for (const kid of kids.get(parent.id) ?? []) if (!later.has(kid)) walk(kid);
  }
  // Slides the new cards along x from `start` until none overlaps a card in `fixed`.
  const slide = (start: number, fixed: MapNode[]): number => {
    let shift = start;
    for (;;) {
      let next = shift;
      for (const [id, point] of placed) {
        const height = cardHeight(heightOf, id);
        const topY = point.y + shiftY;
        for (const node of fixed) {
          // The drawn box, when the caller measured one, replaces the stored size.
          const drawn = hints?.boxOf?.(node.id);
          const other = drawn?.h ?? cardHeight(heightOf, node.id);
          const left = node.x + (drawn?.dx ?? 0);
          const top = node.y + (drawn?.dy ?? 0);
          const right = left + (drawn?.w ?? obstacleWidth(node));
          const x = point.x + shift;
          if (
            x < right + LAYOUT_GAP &&
            left < x + WIDTH + LAYOUT_GAP &&
            topY < top + other + LAYOUT_GAP &&
            top < topY + height + LAYOUT_GAP
          )
            next = Math.max(next, right + LAYOUT_GAP - point.x);
        }
      }
      if (next === shift) return shift;
      shift = next;
    }
  };
  const place = (shift: number): MapNode[] =>
    nodes.map(node => {
      const point = placed.get(node.id);
      return point ? { ...node, x: Math.round(point.x + shift), y: Math.round(point.y + shiftY) } : node;
    });
  const out = place(
    slide(
      shiftX,
      nodes.filter(node => !newIds.has(node.id) && !!before && own.has(node.id))
    )
  );
  const pushed = pushNew(out, newIds, heightOf, direction, LAYOUT_GAP, hints);
  // A push that moves the parent or one of its ancestors drags the new cards' own branch along (an outer branch the centred
  // cards overlap counts as "earlier"), so the selected card would jump. Then this call slides past every older card, no push.
  const chain = new Set<string>();
  for (let id: string | null | undefined = parent.id; id && !chain.has(id);) {
    chain.add(id);
    const above: string | null | undefined = nodes.find(node => node.id === id)?.parentId;
    id = above;
  }
  const byId = new Map(pushed.map(node => [node.id, node]));
  const moved = nodes.some(node => {
    const after = byId.get(node.id);
    return chain.has(node.id) && !!after && (after.x !== node.x || after.y !== node.y);
  });
  if (!moved) return pushed;
  return place(
    slide(
      parent.x + (parent.path === "" ? (parent.width ?? WIDTH) : WIDTH) / 2 - middle,
      nodes.filter(node => !newIds.has(node.id))
    )
  );
}

/** The side of the root a card's branch is on, from where the topic under the root stands now; undefined if unknown. */
function branchSide(byId: Map<string, MapNode>, node: MapNode): BalancedSide | undefined {
  let topic = node;
  while (topic.parentId && byId.get(topic.parentId)?.parentId) topic = byId.get(topic.parentId)!;
  const root = topic.parentId ? byId.get(topic.parentId) : undefined;
  return root ? knownSide(topic, root) : undefined;
}

/**
 * A new branch in a balanced map. Under a sub-topic it follows that branch's side. New first-level topics go to the
 * shorter side (one at a time, so several new topics are dealt out between both sides); each side is then placed as a
 * right or left branch, with older cards staying where they are.
 */
function arrangeBalancedBranch(
  nodes: MapNode[],
  parent: MapNode,
  fresh: MapNode[],
  roots: MapNode[],
  newIds: Set<string>,
  heightOf: HeightOf | undefined,
  minTop: number | undefined,
  layout: LayoutKind | MapLayout,
  hints?: PushHints
): MapNode[] {
  const { gap } = resolveLayout(layout);
  const spacing = typeof layout === "string" ? undefined : layout.spacing;
  const as = (direction: "right" | "left"): MapLayout => (spacing ? { direction, spacing } : { direction });
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (parent.parentId)
    return arrangeNewBranch(nodes, parent.id, newIds, heightOf, minTop, as(branchSide(byId, parent) ?? "right"), hints);
  const older = nodes.filter(node => !newIds.has(node.id));
  const { kidsOf } = structureOf(older, true);
  const { sizes } = horizontalPositions({
    roots: [parent],
    kidsOf,
    joinsOf: () => [],
    heightFor: node => cardHeight(heightOf, node.id),
    column: 0,
    gap,
    sign: 1,
    left: 0,
    top: 0
  });
  const loads = { left: 0, right: 0 };
  for (const kid of kidsOf(parent)) {
    const side = knownSide(kid, parent);
    if (side) loads[side] += sizes.get(kid.id)! + gap;
  }
  const freshChildren = childIndex(fresh);
  const { sizes: freshSizes } = horizontalPositions({
    roots,
    kidsOf: node => freshChildren.get(node.id) ?? [],
    joinsOf: () => [],
    heightFor: node => cardHeight(heightOf, node.id),
    column: 0,
    gap,
    sign: 1,
    left: 0,
    top: 0
  });
  const sides = greedySides(roots, root => freshSizes.get(root.id)!, gap, loads);
  const below = (id: string): string[] => [id, ...(freshChildren.get(id) ?? []).flatMap(item => below(item.id))];
  let current = nodes;
  const pending = new Set(newIds);
  for (const side of ["right", "left"] as const) {
    const mine = new Set(roots.filter(root => sides.get(root.id) === side).flatMap(root => below(root.id)));
    if (!mine.size) continue;
    for (const id of mine) pending.delete(id);
    const others = new Set(pending);
    const placed = arrangeNewBranch(
      current.filter(node => !others.has(node.id)),
      parent.id,
      mine,
      heightOf,
      minTop,
      as(side),
      hints
    );
    const moved = new Map(placed.map(node => [node.id, node]));
    current = current.map(node => moved.get(node.id) ?? node);
  }
  return current;
}

export function arrangeNewBranch(
  nodes: MapNode[],
  parentId: string,
  newIds: Set<string>,
  heightOf?: HeightOf,
  /** The new branch's top edge starts at or below this y (before collision avoidance); undefined keeps the centred start. */
  minTop?: number,
  layout: LayoutKind | MapLayout = "right",
  hints?: PushHints
): MapNode[] {
  const { direction, column: COLUMN, gap: LAYOUT_GAP } = resolveLayout(layout);
  const parent = nodes.find(node => node.id === parentId);
  if (!parent || !newIds.size) return nodes;
  // Inside a branch with its own layout the new cards grow the way that branch does.
  const actual = layoutDirectionFor(nodes, parentId, direction);
  if (actual !== direction) {
    const spacing = typeof layout === "string" ? undefined : layout.spacing;
    const own = { direction: actual as LayoutKind, ...(spacing ? { spacing } : {}) };
    return arrangeNewBranch(nodes, parentId, newIds, heightOf, minTop, own, hints);
  }
  const fresh = nodes.filter(node => newIds.has(node.id));
  const roots = fresh.filter(node => node.parentId === parentId);
  if (direction === "radial" || direction === "timeline" || direction === "fishbone")
    return rearrangeWhole(nodes, heightOf, layout);
  if (isVertical(direction)) return arrangeVerticalBranch(nodes, parent, fresh, roots, newIds, heightOf, layout, hints);
  if (direction === "balanced")
    return arrangeBalancedBranch(nodes, parent, fresh, roots, newIds, heightOf, minTop, layout, hints);
  // Wide cards need room: a wide parent pushes its children right; wide new children step further left.
  const startX =
    signOf(direction) > 0
      ? parent.x + COLUMN + widthExcess(parent)
      : parent.x - COLUMN - Math.max(0, ...roots.map(widthExcess)) - textParentNarrow(parent);
  const placed = positions(fresh, roots, startX, 0, false, heightOf, layout);
  const centers = roots.map(root => placed.get(root.id)!.y + cardHeight(heightOf, root.id) / 2);
  const center = centers.length ? (Math.min(...centers) + Math.max(...centers)) / 2 : 0;
  let offset = parent.y + cardHeight(heightOf, parent.id) / 2 - center;
  // The new cards go after their previous sibling; whatever they then overlap is pushed away.
  const before = previousSibling(nodes, parentId, newIds);
  if (before)
    offset =
      before.y + cardHeight(heightOf, before.id) + LAYOUT_GAP - Math.min(...[...placed.values()].map(point => point.y));
  if (minTop !== undefined && placed.size)
    offset = Math.max(offset, minTop - Math.min(...[...placed.values()].map(point => point.y)));
  const out = nodes.map(node => {
    const point = placed.get(node.id);
    return point ? { ...node, x: point.x, y: Math.round(point.y + offset) } : node;
  });
  return pushNew(out, newIds, heightOf, direction, LAYOUT_GAP, hints);
}

/** Lays out a new top-level tree below every existing node, in the leftmost root column; existing nodes never move. */
export function arrangeNewTree(
  nodes: MapNode[],
  rootId: string,
  newIds: Set<string>,
  heightOf?: HeightOf,
  layout: LayoutKind | MapLayout = "right"
): MapNode[] {
  const { direction, column: COLUMN, gap: LAYOUT_GAP } = resolveLayout(layout);
  const root = nodes.find(node => node.id === rootId);
  if (!root || !newIds.has(rootId)) return nodes;
  // An analysis tree and a book tree carry a kind label above its root; the space between trees is shorter than that label.
  const gap = LAYOUT_GAP + (root.treeKind === "analysis" || root.treeKind === "book" ? TREE_LABEL_ROOM : 0);
  const fixed = nodes.filter(node => !newIds.has(node.id));
  const fixedRoots = fixed.filter(node => !node.parentId);
  if (isVertical(direction)) {
    // A new top-level tree goes to the right of every existing card, on the root row.
    const anchors = fixedRoots.length ? fixedRoots : fixed;
    const x = fixed.length ? Math.max(...fixed.map(node => node.x)) + COLUMN : 80;
    const placed = positions(
      nodes.filter(node => newIds.has(node.id)),
      [root],
      x,
      0,
      false,
      heightOf,
      layout
    );
    const rootPoint = placed.get(rootId)!;
    const rowTop = anchors.length ? Math.min(...anchors.map(node => node.y)) : 80;
    const rowBottom = anchors.length
      ? Math.max(...anchors.map(node => node.y + cardHeight(heightOf, node.id)))
      : 80 + cardHeight(heightOf, rootId);
    const shiftY = direction === "up" ? rowBottom - (rootPoint.y + cardHeight(heightOf, rootId)) : rowTop - rootPoint.y;
    return nodes.map(node => {
      const point = placed.get(node.id);
      return point ? { ...node, x: Math.round(point.x), y: Math.round(point.y + shiftY) } : node;
    });
  }
  if (direction === "balanced") {
    // The new tree is dealt out between both sides from scratch and shares the root column of the older trees.
    const top = fixed.length ? Math.max(...fixed.map(node => node.y + cardHeight(heightOf, node.id))) + gap : 80;
    const placed = positions(
      nodes.filter(node => newIds.has(node.id)),
      [root],
      fixedRoots.length ? 0 : 80,
      top,
      false,
      heightOf,
      layout,
      true
    );
    const shiftX = fixedRoots.length ? Math.min(...fixedRoots.map(node => node.x)) - placed.get(rootId)!.x : 0;
    return nodes.map(node => {
      const point = placed.get(node.id);
      return point ? { ...node, x: point.x + shiftX, y: point.y } : node;
    });
  }
  const left = Math.min(...(fixedRoots.length ? fixedRoots : fixed).map(node => node.x), fixed.length ? Infinity : 80);
  const top = fixed.length ? Math.max(...fixed.map(node => node.y + cardHeight(heightOf, node.id))) + gap : 80;
  const placed = positions(
    nodes.filter(node => newIds.has(node.id)),
    [root],
    left,
    top,
    false,
    heightOf,
    layout
  );
  return nodes.map(node => {
    const point = placed.get(node.id);
    return point ? { ...node, x: point.x, y: Math.round(point.y) } : node;
  });
}

/**
 * Puts `movedId` in front of `beforeId` among the children of `parentId` (both must already be children of it). Only those
 * children change places with each other in the array, which is the order every arrangement lays them out in; every other
 * card keeps its index. An unknown id, a card that is not a child of `parentId` or `movedId === beforeId` returns `nodes` itself.
 */
export function reorderSiblings<T extends { id: string; parentId?: string | null; afterTextId?: string }>(
  nodes: T[],
  parentId: string,
  movedId: string,
  beforeId: string
): T[] {
  if (movedId === beforeId) return nodes;
  // Topics that follow a text block are siblings of each other only, never of the block's own topic's direct children.
  const group = nodes.find(node => node.id === movedId)?.afterTextId;
  const slots = nodes.flatMap((node, index) =>
    node.parentId === parentId && node.afterTextId === group ? [index] : []
  );
  const kids = slots.map(index => nodes[index]);
  const moved = kids.find(node => node.id === movedId);
  if (!moved || !kids.some(node => node.id === beforeId)) return nodes;
  const others = kids.filter(node => node !== moved);
  const at = others.findIndex(node => node.id === beforeId);
  const order = [...others.slice(0, at), moved, ...others.slice(at)];
  const result = nodes.slice();
  slots.forEach((index, place) => {
    result[index] = order[place];
  });
  return result;
}
/**
 * Puts the children `orderedIds` of `parentId` in that order. Only the listed cards change places, and only among the places
 * they hold in the array (the order every arrangement lays siblings out in); an unlisted sibling and every other card keep
 * their index. An id that is not a child of `parentId`, a repeated id, fewer than two ids, or an order that already holds
 * returns `nodes` itself.
 */
export function orderSiblings<T extends { id: string; parentId?: string | null; afterTextId?: string }>(
  nodes: T[],
  parentId: string,
  orderedIds: readonly string[]
): T[] {
  if (orderedIds.length < 2 || new Set(orderedIds).size !== orderedIds.length) return nodes;
  // The listed ids are ordered among the siblings that share the first one's text block (or none); a mixed list changes nothing.
  const group = nodes.find(node => node.id === orderedIds[0])?.afterTextId;
  const slots = nodes.flatMap((node, index) =>
    node.parentId === parentId && node.afterTextId === group ? [index] : []
  );
  const listed = new Set(orderedIds);
  const wanted = orderedIds.map(id => slots.map(index => nodes[index]).find(node => node.id === id));
  if (wanted.some(node => !node)) return nodes;
  const places = slots.filter(index => listed.has(nodes[index].id));
  if (places.every((index, at) => nodes[index] === wanted[at])) return nodes;
  const result = nodes.slice();
  places.forEach((index, at) => {
    result[index] = wanted[at]!;
  });
  return result;
}
/**
 * Moves `id` one place earlier (`-1`) or later (`1`) among the children of its parent, in the array order every arrangement
 * lays them out in. Only those children change places with each other; every other card keeps its index. An unknown id, a card
 * without a parent or one that is already first (or last) returns `nodes` itself.
 */
export function shiftSibling<T extends { id: string; parentId?: string | null; afterTextId?: string }>(
  nodes: T[],
  id: string,
  offset: -1 | 1
): T[] {
  const moved = nodes.find(node => node.id === id);
  if (!moved?.parentId) return nodes;
  // Topics that follow a text block are siblings of each other, not of the block's own topic children.
  const slots = nodes.flatMap((node, index) =>
    node.parentId === moved.parentId && node.afterTextId === moved.afterTextId ? [index] : []
  );
  const order = slots.map(index => nodes[index]);
  const from = order.indexOf(moved);
  const to = from + offset;
  if (to < 0 || to >= order.length) return nodes;
  [order[from], order[to]] = [order[to], order[from]];
  const result = nodes.slice();
  slots.forEach((index, place) => {
    result[index] = order[place];
  });
  return result;
}
/**
 * Moves a first-level topic of `rootId` to the place `dropX` (the canvas x of the dragged card's centre) points at: it goes
 * in front of the first other topic whose centre is right of `dropX`, or last when there is none. Only the topics change
 * places with each other in the array; every other card keeps its index. An unknown id, a card that is not a first-level
 * topic of that root or a `dropX` that is not a finite number returns `nodes` itself.
 */
export function reorderTopLevel<T extends { id: string; parentId?: string | null; x: number; afterTextId?: string }>(
  nodes: T[],
  rootId: string,
  movedId: string,
  dropX: number
): T[] {
  if (!Number.isFinite(dropX)) return nodes;
  // A topic that follows a text block is not a first-level topic of the root.
  const slots = nodes.flatMap((node, index) => (node.parentId === rootId && !node.afterTextId ? [index] : []));
  const moved = slots.map(index => nodes[index]).find(node => node.id === movedId);
  if (!moved) return nodes;
  const others = slots.map(index => nodes[index]).filter(node => node !== moved);
  const at = others.findIndex(node => node.x + WIDTH / 2 > dropX);
  const order = at < 0 ? [...others, moved] : [...others.slice(0, at), moved, ...others.slice(at)];
  const result = nodes.slice();
  slots.forEach((index, place) => {
    result[index] = order[place];
  });
  return result;
}

/**
 * True when a shown card of `ids` covers another shown card (rectangles of the card width and the given heights). Used after a
 * card grew: only the cards that changed are checked, so an overlap that was already there is left for the user to tidy.
 */
export function cardsOverlapAny(
  nodes: MapNode[],
  ids: ReadonlySet<string>,
  heightOf?: HeightOf,
  /** A card's drawn width when it is not the stored one (an image root is as wide as its picture); absent: stored width, else the card width. */
  widthOf?: (id: string) => number | undefined,
  /** Free space a card of `ids` needs under it: a card that stands closer below counts as covered. */
  room = 0
): boolean {
  const shown = visibleNodes(nodes);
  if (!shown.some(node => ids.has(node.id))) return false;
  // Each card is measured once: the height and the width can be read from the page.
  const boxes = shown.map(node => ({
    id: node.id,
    left: node.x,
    right: node.x + (widthOf?.(node.id) ?? node.width ?? CARD_WIDTH),
    top: node.y,
    bottom: node.y + cardHeight(heightOf, node.id)
  }));
  for (const a of boxes) {
    if (!ids.has(a.id)) continue;
    for (const b of boxes) {
      if (b.id === a.id) continue;
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom + room) return true;
    }
  }
  return false;
}

export interface CardBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** More pairs than this (a very large group on a very large map) are not worth the wait at a drop: the cards stay where they were let go. */
const MAX_PLACE_PAIRS = 20_000;
/** A place on the other side of the parent has to be this much nearer to be taken: from there the line goes back around the card. */
const OTHER_SIDE_COST = 1.5;

/**
 * Whether a card let go at `drop` is, once moved on, still on the side of its parent it belongs to: the side it was let go on,
 * or, let go over the parent itself, the side it came from (`from`).
 */
export function sameSideOf(parent: CardBox, from: CardBox, drop: CardBox): (dx: number, dy: number) => boolean {
  const across = (box: CardBox): number => (box.x >= parent.x + parent.w ? 1 : box.x + box.w <= parent.x ? -1 : 0);
  const along = (box: CardBox): number => (box.y >= parent.y + parent.h ? 1 : box.y + box.h <= parent.y ? -1 : 0);
  const side = across(from) ? across : along;
  const wanted = side(drop) || side(from);
  return (dx, dy) => !wanted || side({ ...drop, x: drop.x + dx, y: drop.y + dy }) === wanted;
}

/**
 * How far dropped cards have to move to stand clear of the others, by the shortest way and as one block; no move when they
 * cover none. The others never move. `gap`: the space kept once they do have to move; between two cards half of it is enough, so
 * a card fits back into the row it was dragged out of. `keepsSide`: whether a move leaves the cards on their parents' side,
 * which is preferred when the ways are about as long.
 */
export function nearestFreeOffset(
  dropped: readonly CardBox[],
  others: readonly CardBox[],
  gap: number,
  keepsSide: (dx: number, dy: number) => boolean = () => true
): { x: number; y: number } {
  const none = { x: 0, y: 0 };
  const hits = (dx: number, dy: number, room: number): boolean =>
    dropped.some(a =>
      others.some(
        b =>
          a.x + dx < b.x + b.w + room &&
          b.x < a.x + dx + a.w + room &&
          a.y + dy < b.y + b.h + room &&
          b.y < a.y + dy + a.h + room
      )
    );
  if (dropped.length * others.length > MAX_PLACE_PAIRS || !hits(0, 0, 0)) return none;
  // The nearest free place touches the kept space of a card on one side, or did not move on that axis at all.
  const steps = (pairs: (a: CardBox, b: CardBox) => number[]): number[] =>
    [...new Set([0, ...dropped.flatMap(a => others.flatMap(b => pairs(a, b)))])].sort(
      (a, b) => Math.abs(a) - Math.abs(b)
    );
  const xs = steps((a, b) => [b.x - gap - a.w - a.x, b.x + b.w + gap - a.x]);
  const ys = steps((a, b) => [b.y - gap - a.h - a.y, b.y + b.h + gap - a.y]);
  let best = none;
  let far = Infinity;
  for (const x of xs) {
    if (Math.abs(x) >= far) break;
    for (const y of ys) {
      const straight = Math.hypot(x, y);
      if (straight >= far) break;
      const way = keepsSide(x, y) ? straight : straight * OTHER_SIDE_COST;
      if (way >= far || hits(x, y, gap / 2)) continue;
      best = { x, y };
      far = way;
    }
  }
  return best;
}

/**
 * The cards whose drawn height differs from the one last seen (a cover whose picture arrived, a diamond whose padding was
 * fitted, a card drawn for the first time after the layout guessed its height). `seen` empty means the first paint of a map:
 * nothing is reported, so opening a map never moves a card. A shrunk card frees room and is not reported.
 */
export function cardsChangedHeight(seen: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): Set<string> {
  const changed = new Set<string>();
  if (!seen.size) return changed;
  for (const [id, height] of now) {
    const before = seen.get(id);
    if (!(height > 0)) continue;
    if (before === undefined || height > before + 1) changed.add(id);
  }
  return changed;
}
