import type { MapDocument, MapNode } from "../../map-model";
import { DEFAULT_CARD_HEIGHT, layoutOf, orderSiblings, type LayoutKind } from "../../map-layout";
import { directionWithRings, ringMemberIds } from "../../map-layout-text";
import { sideFromOffset } from "../../layouts/balanced";
import { alignSiblingsToScreen, bySiblingAxis } from "./presentation-order";

/**
 * `map.nodes` with every parent's children in on-screen order: sorted along the sibling axis of the arrangement they sit in
 * (y for right/left, x for down/up). A first level of a timeline, and the roots of a balanced, radial or fishbone map, keep
 * the array order, which is what those arrangements lay out. A manual move or drag changes a position only, so the array
 * order can differ from this.
 */
export function onScreenSiblingOrder(
  map: MapDocument,
  rings: ReadonlyMap<string, string>,
  onlyParentId?: string
): MapNode[] {
  const base = layoutOf(map).direction;
  return alignSiblingsToScreen(map.nodes, (parentId, childId) => {
    if (onlyParentId !== undefined && parentId !== onlyParentId) return null;
    const direction = directionWithRings(map.nodes, rings, childId, base) as LayoutKind;
    if (direction === "down" || direction === "up") return "x";
    if (direction === "right" || direction === "left") return "y";
    return null;
  });
}

/**
 * A balanced, radial, timeline or fishbone map lays siblings out in array order while the picture book reads them by y
 * (bookReadingOrder), so a card dropped past a sibling moves to its place in the array too, or Auto layout would put it back.
 * `moved` holds the dropped cards (one, or a picked group) with where each was before. Only those cards move; the others keep
 * their order, and dropped cards that land in the same gap keep their on-screen order. A drop that crosses no sibling changes
 * nothing. In a balanced root the siblings are those on the card's own side (`sideFromOffset`, as bookReadingOrder).
 */
export function reorderDroppedByRow(
  map: MapDocument,
  moved: ReadonlyMap<string, { x: number; y: number }>,
  directionOf: (id: string) => string
): void {
  const rings = ringMemberIds(map.nodes, map.canvasItems ?? []);
  const byKey = new Map<string, MapNode[]>();
  for (const id of moved.keys()) {
    const card = map.nodes.find(item => item.id === id);
    if (!card?.parentId || rings.has(card.id)) continue;
    if (!["balanced", "radial", "timeline", "fishbone"].includes(directionOf(card.id))) continue;
    const key = `${card.parentId}\u0000${card.afterTextId ?? ""}`;
    const list = byKey.get(key);
    if (list) list.push(card);
    else byKey.set(key, [card]);
  }
  const byRow = bySiblingAxis("y");
  for (const cards of byKey.values()) {
    const { parentId, afterTextId } = cards[0];
    const parent = map.nodes.find(item => item.id === parentId);
    if (!parent) continue;
    const split = directionOf(cards[0].id) === "balanced" && !parent.parentId && !afterTextId;
    const halfAt = (x: number): string =>
      split ? (sideFromOffset(x - parent.x) ?? (x < parent.x ? "left" : "right")) : "";
    const dropped = new Set(cards.map(card => card.id));
    const siblings = map.nodes.filter(item => item.parentId === parentId && item.afterTextId === afterTextId);
    const rowOf = (half: string) =>
      siblings.filter(item => !dropped.has(item.id) && halfAt(item.x) === half).sort(byRow);
    const belowAt = (at: { x: number; y: number }) => rowOf(halfAt(at.x)).filter(item => byRow(item, at) < 0).length;
    const crossed = cards.some(card => {
      const before = moved.get(card.id)!;
      return halfAt(before.x) !== halfAt(card.x) || belowAt(before) !== belowAt(card);
    });
    if (!crossed) continue;
    const placed = cards.filter(card => rowOf(halfAt(card.x)).length).sort(byRow);
    const ids = siblings.filter(item => !placed.includes(item)).map(item => item.id);
    const lastAfter = new Map<string, string>();
    for (const card of placed) {
      const half = halfAt(card.x);
      const row = rowOf(half);
      const next = row[belowAt(card)];
      if (next) {
        ids.splice(ids.indexOf(next.id), 0, card.id);
        continue;
      }
      ids.splice(ids.indexOf(lastAfter.get(half) ?? row[row.length - 1].id) + 1, 0, card.id);
      lastAfter.set(half, card.id);
    }
    map.nodes = orderSiblings(map.nodes, parentId!, ids);
  }
}

/**
 * Whether a dropped card sits in its siblings' lane: close to their column (right/left maps) or row (down/up maps), and
 * between them or within one card of the first or last. Anywhere else is empty canvas, where a drop only moves the card.
 */
export function droppedAmongSiblings(
  map: MapDocument,
  card: MapNode,
  directionOf: (id: string) => string,
  dropped?: ReadonlySet<string>
): boolean {
  // A ring card is placed by hand: dropping it only moves it.
  if (ringMemberIds(map.nodes, map.canvasItems ?? []).has(card.id)) return false;
  // In a group drop the lane is that of the siblings left in place, not of the other dropped cards.
  const others = map.nodes.filter(
    item =>
      item.parentId === card.parentId &&
      item.afterTextId === card.afterTextId &&
      item.id !== card.id &&
      !dropped?.has(item.id)
  );
  if (!others.length) return false;
  const direction = directionOf(card.id) as LayoutKind;
  const vertical = direction === "down" || direction === "up";
  if (!vertical && direction !== "right" && direction !== "left") return false;
  const along = (item: MapNode): number => (vertical ? item.x : item.y);
  const across = (item: MapNode): number => (vertical ? item.y : item.x);
  const reach = vertical ? 300 : DEFAULT_CARD_HEIGHT;
  const lane = vertical ? DEFAULT_CARD_HEIGHT : 300;
  const first = Math.min(...others.map(along)) - reach;
  const last = Math.max(...others.map(along)) + reach;
  return (
    along(card) >= first && along(card) <= last && others.some(item => Math.abs(across(item) - across(card)) < lane)
  );
}
