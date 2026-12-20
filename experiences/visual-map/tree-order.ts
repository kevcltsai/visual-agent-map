// Pure rules for moving a whole tree up or down among the trees of a map. The order of the trees is the order of their
// root cards in the map's card list (the layout stacks trees in that order), so a move changes that order, not coordinates.
import type { Zone } from "./tree-zones";

/** How far the grip was dragged, in the map's own units: `along` is the axis the trees are stacked on. */
export interface TreeDrop {
  rootId: string;
  /** Dragged distance along the stacking axis, in map units. */
  delta: number;
}

/**
 * The roots in the order they should have after `drop`: the dragged tree takes the place its centre was dropped at among the
 * other trees' centres. `axis` is the direction the trees are stacked on ("y" for down-stacked trees, "x" for side by side).
 * `current` is the roots in the card list's order; when that is the reverse of the on-screen order (a layout that stacks
 * upward) the result is reversed back so it can be written to the card list as it is.
 */
export function treeOrderAfterDrop(
  zones: readonly Zone[],
  current: readonly string[],
  drop: TreeDrop,
  axis: "x" | "y"
): string[] {
  const centre = (zone: Zone): number => (axis === "y" ? zone.rect.y + zone.rect.h / 2 : zone.rect.x + zone.rect.w / 2);
  const known = new Set(zones.map(zone => zone.rootId));
  const listed = current.filter(id => known.has(id));
  if (!known.has(drop.rootId) || listed.length < 2) return [...current];
  const centreOf = new Map(zones.map(zone => [zone.rootId, centre(zone)]));
  // On screen, first to last.
  const screen = [...listed].sort((a, b) => centreOf.get(a)! - centreOf.get(b)!);
  const reversed = listed.length > 1 && listed.every((id, i) => id === screen[screen.length - 1 - i]);
  const at = centreOf.get(drop.rootId)! + drop.delta;
  const others = screen.filter(id => id !== drop.rootId);
  const place = others.filter(id => centreOf.get(id)! < at).length;
  const next = [...others.slice(0, place), drop.rootId, ...others.slice(place)];
  return reversed ? next.reverse() : next;
}

/**
 * Writes `order` (some of the roots) into the card list: the listed roots trade slots among themselves, every other card
 * keeps its index. Returns `nodes` itself when the order is already that.
 */
export function withTreeOrder<T extends { id: string; parentId?: string | null }>(
  nodes: T[],
  order: readonly string[]
): T[] {
  const wanted = new Set(order);
  const slots: number[] = [];
  nodes.forEach((node, index) => {
    if (!node.parentId && wanted.has(node.id)) slots.push(index);
  });
  if (slots.length !== order.length || slots.every((slot, i) => nodes[slot].id === order[i])) return nodes;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const result = nodes.slice();
  slots.forEach((slot, i) => {
    result[slot] = byId.get(order[i])!;
  });
  return result;
}
