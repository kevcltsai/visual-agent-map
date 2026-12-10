import { descendants, type MapDocument, type MapNode } from "../../map-model";
import type { MapChatSummary, MapChatUserText } from "../../core/map-chat-context";
import { effectiveSummaryRange, treeTextNodes, type SummaryItem, type TextItem } from "./canvas-items";

export function followersOf(map: MapDocument, textId: string): Set<string> {
  const ids = new Set<string>();
  for (const node of map.nodes)
    if (node.afterTextId === textId) {
      ids.add(node.id);
      for (const below of descendants(map.nodes, node.id)) ids.add(below);
    }
  return ids;
}

export function ancestorChain(map: MapDocument | null, node: MapNode): MapNode[] {
  const chain: MapNode[] = [],
    seen = new Set([node.id]);
  let parent = node.parentId;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const n = map?.nodes.find(item => item.id === parent);
    if (!n) break;
    chain.unshift(n);
    parent = n.parentId;
  }
  return chain;
}

export function userTextContext(map: MapDocument | null, nodeId: string): string {
  if (!map?.canvasItems?.length) return "";
  const { attached } = treeTextNodes(
    map.canvasItems,
    map.nodes.map(node => node.id)
  );
  // A topic that follows a text block reads that block first (read-only context, like the topic's own text blocks).
  const after = map.nodes.find(node => node.id === nodeId)?.afterTextId;
  const first = after ? attached.filter(text => text.id === after) : [];
  return [...first, ...attached.filter(text => text.parentId === nodeId)]
    .map(text => `- ${text.text.replace(/\n/g, "\n  ")}`)
    .join("\n");
}

export function chatSummaries(map: MapDocument | null): MapChatSummary[] | undefined {
  if (!map?.canvasItems?.some(item => item.kind === "summary")) return undefined;
  return map.canvasItems
    .filter((item): item is SummaryItem => item.kind === "summary")
    .flatMap(summary => {
      const members = effectiveSummaryRange(summary, map.nodes);
      return members.length ? [{ id: summary.id, parentId: summary.parentId, members, text: summary.text }] : [];
    });
}

export function chatUserTexts(map: MapDocument | null): MapChatUserText[] {
  const items = map?.canvasItems ?? [];
  const ids = new Set((map?.nodes ?? []).map(node => node.id));
  // The topics that follow each text block, in map order; a map without any adds no field to any text.
  const followers = new Map<string, string[]>();
  for (const node of map?.nodes ?? [])
    if (node.afterTextId) followers.set(node.afterTextId, [...(followers.get(node.afterTextId) ?? []), node.id]);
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
