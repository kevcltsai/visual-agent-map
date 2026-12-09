import { clone, type MapDocument, type MapNode } from "../../map-model";
import { CARD_WIDTH, clampCardHeight, clampCardWidth } from "../../map-graph";

/**
 * Applies the changed fields from a staged map-chat reply to the current map.
 * Concurrent edits win: unchanged fields are updated, independently changed fields
 * are preserved only for layout coordinates, and conflicting content edits abort.
 */
export function applyStagedDelta(target: MapDocument, base: MapDocument, final: MapDocument): void {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const baseNodes = new Map(base.nodes.map(node => [node.id, node]));
  const nodes = new Map(target.nodes.map(node => [node.id, node]));
  for (const node of final.nodes) {
    const was = baseNodes.get(node.id);
    const now = nodes.get(node.id);
    if (!was) {
      if (now) continue;
      if (node.parentId && !nodes.has(node.parentId)) throw new Error("changed-target");
      const added = clone(node);
      target.nodes.push(added);
      nodes.set(added.id, added);
      continue;
    }
    if (!now) {
      // A card the layout only pushed (x/y) was not touched by the reply.
      if (same({ ...was, x: 0, y: 0 }, { ...node, x: 0, y: 0 })) continue;
      throw new Error("changed-target");
    }
    const fields = now as unknown as Record<string, unknown>;
    const from = was as unknown as Record<string, unknown>;
    const to = node as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (same(from[key], to[key])) continue;
      if (!same(fields[key], from[key])) {
        // Layout is not content: a position another tab changed stays, the reply's push does not overwrite it.
        if (key === "x" || key === "y") continue;
        throw new Error("changed-target");
      }
      if (key in to) fields[key] = clone(to[key]);
      else delete fields[key];
    }
  }
  const fields = target as unknown as Record<string, unknown>;
  const from = base as unknown as Record<string, unknown>;
  const to = final as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key === "nodes" || key === "viewport" || same(from[key], to[key])) continue;
    if (!same(fields[key], from[key])) throw new Error("changed-target");
    if (key in to) fields[key] = clone(to[key]);
    else delete fields[key];
  }
}

/** Applies a partial batch size change, preserving fields the user did not edit. */
export type MapCardSizeChange = { width?: number | undefined; height?: number | undefined };

export function applyCardSize(node: MapNode, change: MapCardSizeChange): void {
  if ("width" in change) {
    if (change.width === undefined || change.width === CARD_WIDTH) delete node.width;
    else node.width = clampCardWidth(change.width);
  }
  if ("height" in change) {
    const height = change.height === undefined ? undefined : clampCardHeight(change.height);
    if (height === undefined) delete node.height;
    else node.height = height;
  }
}

/** Returns a card copy without the legacy AIM-only fields. */
export function withoutAimFields(node: MapNode): MapNode {
  const copy = { ...node };
  delete copy.aimKind;
  delete copy.aimQuestion;
  delete copy.aimConvergesFromNodeIds;
  delete copy.aimDismissedQuestionRequestIds;
  return copy;
}
