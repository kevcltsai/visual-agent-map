// "Auto layout" while some trees show a tone tab and others their original; the exported page arranges them with the same code.
import { visibleNodes, type MapNode } from "../../map-graph";
import { visibleDescendants } from "./visible-descendants";

/** What arranging the trees on a tab asks of the map. */
interface TabTreesHost {
  /** The cards as they stand now: an arrangement may replace them. */
  nodes(): MapNode[];
  /** The tree a card belongs to when that tree shows a tab. */
  treeOf(id: string): string | undefined;
  arrangeBranch(root: string, cards: Set<string>): void;
  box(node: MapNode): { x: number; y: number; w: number; h: number };
}

/**
 * Only the trees on a tab are arranged, around their roots, and one that then covers another tree is moved down past it
 * (the other trees keep their places).
 */
export function arrangeTabTrees(roots: Iterable<string>, host: TabTreesHost): void {
  const shown = new Set(visibleNodes(host.nodes()).map(node => node.id));
  for (const root of roots) {
    // A collapsed card is one card: what it hides keeps no room.
    host.arrangeBranch(root, visibleDescendants(host.nodes(), root));
    const seen = host.nodes().filter(node => shown.has(node.id));
    const others = seen.filter(node => host.treeOf(node.id) !== root).map(node => host.box(node));
    for (let guard = 0; guard <= others.length; guard++) {
      let down = 0;
      for (const card of seen.filter(node => host.treeOf(node.id) === root).map(node => host.box(node)))
        for (const other of others)
          if (
            card.x < other.x + other.w &&
            other.x < card.x + card.w &&
            card.y < other.y + other.h &&
            other.y < card.y + card.h
          )
            down = Math.max(down, other.y + other.h - card.y);
      if (!down) break;
      for (const node of host.nodes()) if (host.treeOf(node.id) === root) node.y += Math.ceil(down) + 24;
    }
  }
}
