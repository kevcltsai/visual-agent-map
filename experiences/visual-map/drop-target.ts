import { canParent, descendants, type MapNode } from "../../map-model";

type CardBounds = { offsetLeft: number; offsetTop: number; offsetWidth: number; offsetHeight: number };
type Point = { x: number; y: number };

/** True when a picked card dropped with the group's offset has its middle over a card of a dragged branch that stays put. */
export function groupDroppedInsideOwnBranch(
  nodes: MapNode[],
  cards: ReadonlyMap<string, CardBounds>,
  group: ReadonlyMap<string, CardBounds>,
  origins: ReadonlyMap<string, Point>,
  delta: Point
): boolean {
  const inside = new Set<string>();
  for (const id of group.keys()) for (const below of descendants(nodes, id)) if (!group.has(below)) inside.add(below);
  for (const [id, el] of group) {
    const from = origins.get(id);
    if (!from) continue;
    const px = from.x + delta.x + el.offsetWidth / 2;
    const py = from.y + delta.y + el.offsetHeight / 2;
    for (const below of inside) {
      const other = cards.get(below);
      if (!other) continue;
      if (px >= other.offsetLeft && px < other.offsetLeft + other.offsetWidth)
        if (py >= other.offsetTop && py < other.offsetTop + other.offsetHeight) return true;
    }
  }
  return false;
}

/**
 * The card under a dragged branch's pointer (map coordinates) that may become its parent, or null when the pointer is
 * over empty space, the dragged card itself (single drag) or the parent every dragged branch already has. A card
 * inside the dragged branches (or a picked card of a group) is returned with `invalid`: it would make a loop.
 */
export function reparentTargetAt(
  nodes: MapNode[],
  cards: ReadonlyMap<string, CardBounds>,
  px: number,
  py: number,
  roots: MapNode[],
  selfId: string
): { node: MapNode; invalid: boolean } | null {
  if (!roots.length) return null;
  let found: MapNode | null = null;
  for (const [id, el] of cards) {
    // The dragged card is under its own pointer and can sort after the card behind it: it never hides that card.
    if (id === selfId) continue;
    if (px < el.offsetLeft || px >= el.offsetLeft + el.offsetWidth) continue;
    if (py < el.offsetTop || py >= el.offsetTop + el.offsetHeight) continue;
    found = nodes.find(item => item.id === id) ?? found;
  }
  if (!found) return null;
  const target = found;
  // A topic that follows a text block can be dropped on its own topic: that makes it a direct child.
  if (roots.every(root => root.parentId === target.id && !root.afterTextId)) return null;
  const inside = roots.some(root => root.id === target.id || descendants(nodes, root.id).has(target.id));
  return { node: target, invalid: inside || !roots.every(root => canParent(nodes, root.id, target.id)) };
}
