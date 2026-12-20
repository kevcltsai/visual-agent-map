import { descendants, visibleNodes } from "../../map-graph";
import type { MapNode } from "../../map-model";

/** The descendants of `id` the canvas draws: those not under a collapsed branch (a collapsed card itself counts, what it hides does not). */
export function visibleDescendants(nodes: MapNode[], id: string): Set<string> {
  const shown = new Set(visibleNodes(nodes).map(node => node.id));
  return new Set([...descendants(nodes, id)].filter(node => shown.has(node)));
}
