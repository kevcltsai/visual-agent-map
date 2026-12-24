// Takes the places an arrangement gave into what the page draws from.
import type { MapNode } from "../../../map-graph";
import type { AnnotatedImageItem, CanvasItem, TextItem } from "../../visual-map/canvas-items";

/** A picture or a text block, as far as its place goes. */
export type Spot = { id: string } & Record<string, unknown>;

/** A picture stands on the map, a text block at its distance from its topic. */
export function takePlaces(
  nodes: MapNode[],
  drawn: { images: Spot[]; texts: Spot[] },
  out: { nodes: readonly MapNode[]; items: readonly CanvasItem[] }
): void {
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const { id, x, y } of out.nodes) {
    const node = byId.get(id);
    if (node) Object.assign(node, { x, y });
  }
  for (const item of out.items as readonly (AnnotatedImageItem | TextItem)[]) {
    if (item.kind === "annotated-image")
      Object.assign(drawn.images.find(image => image.id === item.id) ?? {}, { x: item.x, y: item.y });
    if (item.kind !== "text") continue;
    const text = drawn.texts.find(one => one.id === item.id);
    const topic = byId.get(String(text?.parentId));
    if (text) Object.assign(text, { dx: item.x - (topic?.x ?? 0), dy: item.y - (topic?.y ?? 0) });
  }
}
