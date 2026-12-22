import { childIndex, visibleNodes, type MapNode } from "../../map-graph";
import { treeTextNodes, type CanvasItem } from "./canvas-items";

/**
 * A layout or a push only moves what is shown. The hidden branch of a folded card goes with its card here, so that unfolding shows
 * the branch beside the card and not where the card once stood. What the run placed itself, and `fixed` cards (a picture's own
 * parts), stay. Null when nothing has to follow.
 */
export function carryFoldedBranches(
  before: readonly MapNode[],
  after: MapNode[],
  items: readonly CanvasItem[],
  fixed: ReadonlySet<string>
): { nodes: MapNode[]; items: CanvasItem[] } | null {
  const kids = childIndex(before);
  const was = new Map(before.map(node => [node.id, node]));
  const now = new Map(after.map(node => [node.id, node]));
  const shift = new Map<string, { dx: number; dy: number }>();
  const shown = visibleNodes([...before]);
  for (const card of shown) {
    const moved = now.get(card.id);
    if (!card.collapsed || !moved) continue;
    const by = { dx: moved.x - card.x, dy: moved.y - card.y };
    if (!by.dx && !by.dy) continue;
    const branch = [card.id];
    for (const id of branch) {
      if (shift.has(id)) continue;
      shift.set(id, by);
      for (const child of kids.get(id) ?? []) if (!fixed.has(child.id)) branch.push(child.id);
    }
  }
  if (!shift.size) return null;
  const shownIds = new Set(shown.map(node => node.id));
  const nodes = after.map(node => {
    const by = shownIds.has(node.id) ? undefined : shift.get(node.id);
    const old = was.get(node.id);
    return by && old && old.x === node.x && old.y === node.y ? { ...node, x: node.x + by.dx, y: node.y + by.dy } : node;
  });
  const texts = new Map(treeTextNodes(items, [...was.keys()]).attached.map(text => [text.id, text]));
  return {
    nodes,
    items: items.map(item => {
      const text = texts.get(item.id as string);
      const by = text?.parentId ? shift.get(text.parentId) : undefined;
      return text && by ? { ...text, x: text.x + by.dx, y: text.y + by.dy } : item;
    })
  };
}
