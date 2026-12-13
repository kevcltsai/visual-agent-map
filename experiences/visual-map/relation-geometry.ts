import type { LayoutKind } from "../../map-layout";

/** A card's rectangle on the stage. */
export interface RelationBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a line meets a card: the point, and the unit vector pointing away from the card there. */
export interface RelationAnchor {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

export const MIN_CONTROL = 16;
export const MAX_CONTROL = 60;
/**
 * The axis a map's semantic lines lean to: "sides" (left and right edges) in a map that grows sideways, "ends" (top and
 * bottom edges) in one that grows up or down. Undefined keeps the closer-axis rule alone.
 */
export type RelationAxis = "sides" | "ends";
/**
 * With a preferred axis, a semantic line uses it whenever the cards are at least this far apart along it (room for two
 * shortest arms), however far apart they are on the other axis. A column of evidence beside a hypothesis in a map that
 * grows sideways then meets it from the side, instead of leaving its bottom edge and running behind the cards between.
 */
export const AXIS_GAP = 2 * MIN_CONTROL;

/** The preferred axis of a map laid out in `direction`: sideways for right, left and balanced, up-down for down and up. */
export function relationAxisFor(direction: string): RelationAxis | undefined {
  if (direction === "right" || direction === "left" || direction === "balanced") return "sides";
  if (direction === "down" || direction === "up") return "ends";
  return undefined;
}

/** Distance between two cards along one axis; negative when they overlap on that axis. */
function axisGap(aStart: number, aSize: number, bStart: number, bSize: number): number {
  return Math.max(bStart - (aStart + aSize), aStart - (bStart + bSize));
}

const centreOf = (box: RelationBox): { x: number; y: number } => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2
});

/**
 * The two edge midpoints a semantic line joins. When the horizontal gap is at least the vertical gap the cards face each
 * other left and right; otherwise top and bottom. A preferred `axis` wins whenever the gap along it is at least
 * `AXIS_GAP`. Cards that overlap or touch on both axes join centre to centre (no normal).
 * `gap` is the distance the line crosses, which sets the length of the curve's control arms.
 */
export function nearestSides(
  a: RelationBox,
  b: RelationBox,
  axis: RelationAxis | undefined = undefined
): { from: RelationAnchor; to: RelationAnchor; gap: number } {
  const horizontal = axisGap(a.x, a.width, b.x, b.width),
    vertical = axisGap(a.y, a.height, b.y, b.height);
  // Cards that only touch (a gap of exactly 0) leave no edge-to-edge run either: it would be a zero-length line.
  if (horizontal <= 0 && vertical <= 0) {
    const from = centreOf(a),
      to = centreOf(b);
    return { from: { ...from, nx: 0, ny: 0 }, to: { ...to, nx: 0, ny: 0 }, gap: 0 };
  }
  const sideways =
    axis === "sides" && horizontal >= AXIS_GAP
      ? true
      : axis === "ends" && vertical >= AXIS_GAP
        ? false
        : horizontal >= vertical;
  if (sideways) {
    const rightward = centreOf(b).x >= centreOf(a).x,
      sign = rightward ? 1 : -1;
    return {
      from: { x: rightward ? a.x + a.width : a.x, y: a.y + a.height / 2, nx: sign, ny: 0 },
      to: { x: rightward ? b.x : b.x + b.width, y: b.y + b.height / 2, nx: -sign, ny: 0 },
      gap: horizontal
    };
  }
  const downward = centreOf(b).y >= centreOf(a).y,
    sign = downward ? 1 : -1;
  return {
    from: { x: a.x + a.width / 2, y: downward ? a.y + a.height : a.y, nx: 0, ny: sign },
    to: { x: b.x + b.width / 2, y: downward ? b.y : b.y + b.height, nx: 0, ny: -sign },
    gap: vertical
  };
}

const controlLength = (gap: number): number => Math.min(MAX_CONTROL, Math.max(MIN_CONTROL, gap / 2));

interface Curve {
  p1: { x: number; y: number };
  c1: { x: number; y: number };
  c2: { x: number; y: number };
  p2: { x: number; y: number };
}

function curveOf(a: RelationBox, b: RelationBox, axis: RelationAxis | undefined = undefined): Curve {
  const { from, to, gap } = nearestSides(a, b, axis),
    length = gap > 0 ? controlLength(gap) : 0;
  return {
    p1: { x: from.x, y: from.y },
    c1: { x: from.x + from.nx * length, y: from.y + from.ny * length },
    c2: { x: to.x + to.nx * length, y: to.y + to.ny * length },
    p2: { x: to.x, y: to.y }
  };
}

/** Cubic Bezier from the nearest edge of `a` to the nearest edge of `b`; the arms follow the edges' normals, so it never takes a wide arc. */
export function relationPathData(a: RelationBox, b: RelationBox, axis: RelationAxis | undefined = undefined): string {
  const { p1, c1, c2, p2 } = curveOf(a, b, axis);
  return `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;
}

/** Where the label sits: the midpoint of the line (t = 0.5). */
export function relationLabelPoint(
  a: RelationBox,
  b: RelationBox,
  axis: RelationAxis | undefined = undefined
): { x: number; y: number } {
  const { p1, c1, c2, p2 } = curveOf(a, b, axis);
  return { x: (p1.x + 3 * c1.x + 3 * c2.x + p2.x) / 8, y: (p1.y + 3 * c1.y + 3 * c2.y + p2.y) / 8 };
}

/** An anchor's line starts this far from its centre (px), clear of the 7px anchor radius, so the anchor button stays hoverable and clickable. */
const ANCHOR_LINE_INSET = 8;

/**
 * The curve between a free point (an anchor on an image, in map coordinates) and the nearest edge midpoint of a card.
 * The card end leaves along the edge's normal; the point end heads straight towards the card. `pointIsFrom` says which
 * end the line starts at (so the arrowhead lands on the right one). A point inside the card joins its centre. Outside the
 * card the point end is pulled `ANCHOR_LINE_INSET` px along the line towards the card, so the line never covers the anchor.
 */
function pointToBoxCurve(original: { x: number; y: number }, box: RelationBox, pointIsFrom: boolean): Curve {
  let point = original;
  const horizontal = axisGap(point.x, 0, box.x, box.width),
    vertical = axisGap(point.y, 0, box.y, box.height);
  const centre = centreOf(box);
  let edge: RelationAnchor, gap: number;
  if (horizontal <= 0 && vertical <= 0) {
    edge = { ...centre, nx: 0, ny: 0 };
    gap = 0;
  } else if (horizontal >= vertical) {
    const rightOf = point.x > centre.x;
    edge = { x: rightOf ? box.x + box.width : box.x, y: centre.y, nx: rightOf ? 1 : -1, ny: 0 };
    gap = horizontal;
  } else {
    const below = point.y > centre.y;
    edge = { x: centre.x, y: below ? box.y + box.height : box.y, nx: 0, ny: below ? 1 : -1 };
    gap = vertical;
  }
  if (gap > 0) {
    const toEdge = Math.hypot(edge.x - original.x, edge.y - original.y) || 1,
      inset = Math.min(ANCHOR_LINE_INSET, toEdge / 2);
    point = {
      x: original.x + ((edge.x - original.x) / toEdge) * inset,
      y: original.y + ((edge.y - original.y) / toEdge) * inset
    };
  }
  const length = gap > 0 ? controlLength(gap) : 0,
    run = Math.hypot(edge.x - point.x, edge.y - point.y) || 1,
    near = { x: point.x + ((edge.x - point.x) / run) * length, y: point.y + ((edge.y - point.y) / run) * length },
    far = { x: edge.x + edge.nx * length, y: edge.y + edge.ny * length };
  return pointIsFrom
    ? { p1: { x: point.x, y: point.y }, c1: near, c2: far, p2: { x: edge.x, y: edge.y } }
    : { p1: { x: edge.x, y: edge.y }, c1: far, c2: near, p2: { x: point.x, y: point.y } };
}

/** Cubic Bezier between an anchor point and the nearest edge of a topic card (see `pointToBoxCurve`). */
export function pointToBoxPathData(point: { x: number; y: number }, box: RelationBox, pointIsFrom: boolean): string {
  const { p1, c1, c2, p2 } = pointToBoxCurve(point, box, pointIsFrom);
  return `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;
}

/** Where the label of an anchor line sits: the midpoint of the curve (t = 0.5). */
export function pointToBoxLabelPoint(
  point: { x: number; y: number },
  box: RelationBox,
  pointIsFrom: boolean
): { x: number; y: number } {
  const { p1, c1, c2, p2 } = pointToBoxCurve(point, box, pointIsFrom);
  return { x: (p1.x + 3 * c1.x + 3 * c2.x + p2.x) / 8, y: (p1.y + 3 * c1.y + 3 * c2.y + p2.y) / 8 };
}

/** Which side of the picture a ring card lies on; the line meets the card's edge that faces the picture. */
export type AnchorLineSide = "top" | "bottom" | "left" | "right";

/** The straight line of a ring card: from the anchor (pulled `ANCHOR_LINE_INSET` px towards the card) to the middle of the card's edge that faces the picture. */
function pointToBoxStraight(
  original: { x: number; y: number },
  box: RelationBox,
  side: AnchorLineSide,
  pointIsFrom: boolean,
  anchorInset: number = ANCHOR_LINE_INSET
): { p1: { x: number; y: number }; p2: { x: number; y: number } } {
  const end =
    side === "top"
      ? { x: box.x + box.width / 2, y: box.y + box.height }
      : side === "bottom"
        ? { x: box.x + box.width / 2, y: box.y }
        : side === "left"
          ? { x: box.x + box.width, y: box.y + box.height / 2 }
          : { x: box.x, y: box.y + box.height / 2 };
  const run = Math.hypot(end.x - original.x, end.y - original.y) || 1,
    inset = Math.min(anchorInset, run / 2),
    start = {
      x: original.x + ((end.x - original.x) / run) * inset,
      y: original.y + ((end.y - original.y) / run) * inset
    };
  return pointIsFrom ? { p1: start, p2: end } : { p1: end, p2: start };
}

/** A straight line between an anchor and the facing edge midpoint of a ring card (see `pointToBoxStraight`). */
export function pointToBoxStraightPathData(
  point: { x: number; y: number },
  box: RelationBox,
  side: AnchorLineSide,
  pointIsFrom: boolean,
  /** How far the line starts from the point towards the card; 0 starts exactly on it. */
  inset?: number
): string {
  const { p1, p2 } = pointToBoxStraight(point, box, side, pointIsFrom, inset);
  return `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`;
}

/** The label of a straight anchor line sits at its midpoint. */
export function pointToBoxStraightLabelPoint(
  point: { x: number; y: number },
  box: RelationBox,
  side: AnchorLineSide,
  pointIsFrom: boolean
): { x: number; y: number } {
  const { p1, p2 } = pointToBoxStraight(point, box, side, pointIsFrom);
  return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
}

/** Path data for the curve from a parent card's right edge to a child card's left edge. */
export function edgePathData(x1: number, y1: number, x2: number, y2: number): string {
  const run = x2 - x1;
  const bend = run >= 40 ? run / 2 : run >= 0 ? 60 - run : Math.max(60, -run / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

/**
 * The curve from a parent card to its child in a tree laid out in `direction`. "right" runs from the parent's right edge
 * to the child's left edge, exactly as `edgePathData`; "left" mirrors it, from the parent's left edge to the
 * child's right edge, with both arms bending outward.
 * "down" runs from the parent's bottom edge midpoint to the child's top edge midpoint; "up" runs from the parent's top
 * edge midpoint to the child's bottom edge midpoint.
 * "radial" runs between the nearest edge midpoints of the two cards (see `nearestSides`), so a ring of children fans out
 * in every direction.
 * "fishbone" draws straight lines. A first-level topic (depth 1) is joined by its bone: from the spine point on the
 * head's middle line to the midpoint of the topic card's edge that faces the spine, leaning 60 degrees towards the head. A
 * detail of a topic (depth 2) hangs on that bone by a horizontal rib that ends at the right edge midpoint of the detail
 * card; whether the topic is above or below the spine follows from where the detail stands. Deeper cards (depth 3 and more)
 * use the "left" curve. `depth` is the child's distance from its root and is only read for "fishbone".
 * "timeline" joins a first-level topic as "right" does (along the axis) and a detail of it (depth 2 and more) as "down"
 * when the detail stands below its parent and as "up" when it stands above.
 * "balanced" uses the "left" curve when the child's centre is left of the parent's centre and the "right" curve otherwise.
 */
export function treeEdgePathData(parent: RelationBox, child: RelationBox, direction: LayoutKind, depth = 1): string {
  if (direction === "radial") return relationPathData(parent, child);
  // A timeline's first level follows the axis like "right"; a detail hangs below or above its topic like "down" or "up".
  if (direction === "timeline" && depth >= 2)
    return treeEdgePathData(parent, child, child.y + child.height / 2 >= parent.y + parent.height / 2 ? "down" : "up");
  if (direction === "fishbone")
    return depth >= 3 ? treeEdgePathData(parent, child, "left") : fishboneEdgePathData(parent, child, depth);
  if (direction === "down" || direction === "up") {
    const x1 = parent.x + parent.width / 2,
      x2 = child.x + child.width / 2,
      down = direction === "down",
      y1 = down ? parent.y + parent.height : parent.y,
      y2 = down ? child.y : child.y + child.height,
      run = down ? y2 - y1 : y1 - y2,
      bend = run >= 40 ? run / 2 : run >= 0 ? 60 - run : Math.max(60, -run / 2),
      sign = down ? 1 : -1;
    return `M ${x1} ${y1} C ${x1} ${y1 + sign * bend}, ${x2} ${y2 - sign * bend}, ${x2} ${y2}`;
  }
  const y1 = parent.y + parent.height / 2,
    y2 = child.y + child.height / 2;
  const leftward =
    direction === "balanced" ? child.x + child.width / 2 < parent.x + parent.width / 2 : direction === "left";
  if (leftward) {
    const x1 = parent.x,
      x2 = child.x + child.width,
      run = x1 - x2,
      bend = run >= 40 ? run / 2 : run >= 0 ? 60 - run : Math.max(60, -run / 2);
    return `M ${x1} ${y1} C ${x1 - bend} ${y1}, ${x2 + bend} ${y2}, ${x2} ${y2}`;
  }
  const x1 = parent.x + parent.width,
    x2 = child.x,
    run = x2 - x1,
    bend = run >= 40 ? run / 2 : run >= 0 ? 60 - run : Math.max(60, -run / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

/** Horizontal run of a 60 degree bone for each unit of height it climbs (the same angle the fishbone layout uses). */
const BONE_RUN = 1 / Math.tan(Math.PI / 3);

/**
 * Where a first-level topic's bone meets the spine: the joint on the head's middle line (`jointX`, `parentY`) and the
 * topic card's edge midpoint (`x`, `y`) the bone ends at. The bone and the spine both read this, so they meet at one point.
 */
function fishboneBone(
  parent: RelationBox,
  child: RelationBox
): { jointX: number; parentY: number; x: number; y: number } {
  const parentY = parent.y + parent.height / 2,
    childY = child.y + child.height / 2,
    above = childY < parentY,
    x = child.x + child.width / 2,
    y = above ? child.y + child.height : child.y;
  return { jointX: x + Math.abs(parentY - y) * BONE_RUN, parentY, x, y };
}

/**
 * The spine of a fishbone: a horizontal line on the head's middle line, from the head's left edge to the leftmost joint
 * of its first-level bones. `topics` are the visible first-level topic cards; no topics, no spine (empty string).
 */
export function fishboneSpinePathData(head: RelationBox, topics: RelationBox[]): string {
  if (!topics.length) return "";
  const end = Math.min(...topics.map(topic => fishboneBone(head, topic).jointX));
  return `M ${head.x} ${head.y + head.height / 2} L ${end} ${head.y + head.height / 2}`;
}

/** The straight line of a fishbone: a bone for a first-level topic, a rib for one of its details. */
function fishboneEdgePathData(parent: RelationBox, child: RelationBox, depth: number): string {
  if (depth <= 1) {
    const { jointX, parentY, x, y } = fishboneBone(parent, child);
    return `M ${jointX} ${parentY} L ${x} ${y}`;
  }
  const parentY = parent.y + parent.height / 2,
    childY = child.y + child.height / 2;
  // The topic is the parent: above the spine its details lie below it, and the bone leaves its bottom edge midpoint.
  const above = childY > parentY,
    x = parent.x + parent.width / 2,
    y = above ? parent.y + parent.height : parent.y,
    boneX = x + Math.abs(childY - y) * BONE_RUN;
  return `M ${boneX} ${childY} L ${child.x + child.width} ${childY}`;
}
