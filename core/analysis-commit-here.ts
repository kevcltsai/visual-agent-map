import type { CompiledNode } from "./analysis-draft";
import { arrangeNewTree, type HeightOf, type MapLayout } from "../map-layout";
import type { MapNode } from "../map-model";

/**
 * Bottom-up analysis tree nodes, shared by both ways of writing a tree ("a new map" and "this map, a new tree"): the compiled
 * draft becomes parent-linked cards, and only the root carries `treeKind: "analysis"` (every other card takes its kind from
 * its root, so nothing else is marked).
 */

/** An analysis tree always grows downwards from its root, whatever arrangement the map around it has (the spacing is the map's). */
export const analysisTreeLayout = (mapLayout?: MapLayout): MapLayout =>
  mapLayout?.spacing ? { direction: "down", spacing: mapLayout.spacing } : { direction: "down" };

/** One card of the tree: the note's card linked to its parent; the root alone carries the mark. */
export function analysisTreeNode(item: CompiledNode, note: MapNode): MapNode {
  const node = { ...note, id: item.id, parentId: item.parentId };
  return item.parentId === null ? { ...node, treeKind: "analysis" as const } : node;
}

/** `notes[i]` is the card created for `compiled[i]` (a fresh note, parent not set yet). */
export function analysisTreeNodes(compiled: readonly CompiledNode[], notes: readonly MapNode[]): MapNode[] {
  return compiled.map((item, index) => analysisTreeNode(item, notes[index]));
}

/**
 * Puts a new analysis tree to the right of every card already on the map, on the first row; the cards already there keep
 * every field and their order (the new cards are appended). Returns a new array.
 */
export function addAnalysisTree(
  existing: readonly MapNode[],
  tree: readonly MapNode[],
  heightOf?: HeightOf,
  mapLayout?: MapLayout
): MapNode[] {
  const root = tree.find(node => node.parentId === null);
  if (!root) return [...existing];
  return arrangeNewTree(
    [...existing, ...tree],
    root.id,
    new Set(tree.map(node => node.id)),
    heightOf,
    analysisTreeLayout(mapLayout)
  );
}
