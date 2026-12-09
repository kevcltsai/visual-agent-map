/** Plugin-only read models used to assemble topic and canvas context. Shared map/viewer primitives stay independent. */
import type { MapNode } from "../../map-graph";
import { effectiveSummaryRange, treeTextNodes, type CanvasItem, type SummaryItem, type TextItem } from "./canvas-items";

/** Read-only text written under a topic, including the text block it follows. */
export function userTextContextFor(items: readonly CanvasItem[], nodes: readonly MapNode[], nodeId: string): string {
  const { attached } = treeTextNodes(
    items,
    nodes.map(node => node.id)
  );
  const after = nodes.find(node => node.id === nodeId)?.afterTextId;
  const first = after ? attached.filter(text => text.id === after) : [];
  return [...first, ...attached.filter(text => text.parentId === nodeId)]
    .map(text => `- ${text.text.replace(/\n/g, "\n  ")}`)
    .join("\n");
}

/** Read-only projection of text blocks and their topic links, in map order. */
export function canvasTextContext(items: readonly CanvasItem[], nodes: readonly MapNode[]) {
  const ids = new Set(nodes.map(node => node.id));
  const followers = new Map<string, string[]>();
  for (const node of nodes)
    if (node.afterTextId) {
      const list = followers.get(node.afterTextId);
      if (list) list.push(node.id);
      else followers.set(node.afterTextId, [node.id]);
    }
  return items
    .filter((item): item is TextItem => item.kind === "text")
    .map(text => ({
      id: text.id,
      parentId: text.parentId && ids.has(text.parentId) ? text.parentId : null,
      text: text.text,
      ...(text.links?.length ? { links: text.links } : {}),
      ...(followers.has(text.id) ? { followedBy: followers.get(text.id) } : {})
    }));
}

/** Read-only projection of summary brackets and their effective member ranges. */
export function canvasSummaryContext(items: readonly CanvasItem[], nodes: readonly MapNode[]) {
  if (!items.some(item => item.kind === "summary")) return undefined;
  return items
    .filter((item): item is SummaryItem => item.kind === "summary")
    .flatMap(summary => {
      const members = effectiveSummaryRange(summary, nodes);
      return members.length ? [{ id: summary.id, parentId: summary.parentId, members, text: summary.text }] : [];
    });
}

/** Ancestors in root-to-parent order, stopping at a missing parent or cycle. */
export function ancestorChain(nodes: readonly MapNode[], node: MapNode): MapNode[] {
  const byId = new Map<string, MapNode>();
  for (const item of nodes) if (!byId.has(item.id)) byId.set(item.id, item);
  const chain: MapNode[] = [];
  const seen = new Set([node.id]);
  let parent = node.parentId;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const item = byId.get(parent);
    if (!item) break;
    chain.push(item);
    parent = item.parentId;
  }
  return chain.reverse();
}
