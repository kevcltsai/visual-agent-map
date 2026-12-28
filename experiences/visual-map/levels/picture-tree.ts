// A picture explained by cards, read as one tree: the picture (or its topic) on top, its parts in the order the eye goes over the picture,
// and below each what hangs under it. Pure, no DOM. Which cards belong to a picture is decided by image-ring.ts alone.
import { CARD_WIDTH, type MapNode } from "../../../map-graph";
import { DEFAULT_CARD_HEIGHT } from "../../../map-layout";
import { isAnnotatedImage, type AnnotatedImageItem, type CanvasItem } from "../canvas-items";
import { ringMembers, ringSide } from "../image-ring";
import { imageRoots } from "../image-root";
import { LevelTree, type LevelText } from "./level-tree";

export interface PictureTree {
  image: AnnotatedImageItem;
  tree: LevelTree;
  /** The topic that stands for the picture; null for an older picture, whose tree has the picture's own id on top. */
  topic: string | null;
  /** The parts in reading order, each with its dots on the picture (none for a card nobody joined to one). */
  parts: ReadonlyMap<string, readonly string[]>;
}

/** Dots this close in height, as a share of the picture, stand in one row and are read from left to right. */
const ROW = 0.05;

/** The pictures that have at least one card around them. */
export function picturesWithParts(
  items: readonly CanvasItem[] | undefined,
  nodes: readonly { id: string; parentId: string | null }[]
): Set<string> {
  return items?.some(isAnnotatedImage) ? new Set(ringMembers(items, nodes).map(({ imageId }) => imageId)) : new Set();
}

export function pictureTree(
  items: readonly CanvasItem[],
  nodes: readonly MapNode[],
  texts: readonly LevelText[],
  imageId: string
): PictureTree | null {
  const image = items.find((item): item is AnnotatedImageItem => isAnnotatedImage(item) && item.id === imageId);
  if (!image) return null;
  const topic = imageRoots(items, nodes).get(imageId) ?? null;
  const rootId = topic ?? imageId;
  const ids = ringMembers(items, nodes).flatMap(member => (member.imageId === imageId ? [member.topicId] : []));
  if (!ids.length) return null;
  // The topic of a picture hung on this one stands in no ring, but it is a card below this topic like any other.
  if (topic) for (const { id, parentId } of nodes) if (parentId === topic && !ids.includes(id)) ids.push(id);
  const places = new Map<string, { x: number; y: number }>();
  for (const { id, at } of image.anchors)
    if (at.kind === "image-2d") places.set(id, { x: at.x as number, y: at.y as number });
  const dotsOf = (id: string): string[] => {
    const joined = (image.relations ?? []).flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : []));
    return image.anchors.flatMap(dot => (places.has(dot.id) && joined.includes(dot.id) ? [dot.id] : []));
  };
  const parts = new Map(inRows(ids.map(id => ({ id, dots: dotsOf(id) }))).map(({ id, dots }) => [id, dots]));
  function inRows(all: Array<{ id: string; dots: string[] }>): Array<{ id: string; dots: string[] }> {
    const first = (dots: string[]) =>
      dots.map(dot => places.get(dot)!).reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a));
    const placed = all.filter(({ dots }) => dots.length).map(each => ({ ...each, at: first(each.dots), row: 0 }));
    placed.sort((a, b) => a.at.y - b.at.y);
    let top = -Infinity;
    for (const each of placed) {
      if (each.at.y - top > ROW) top = each.at.y;
      each.row = top;
    }
    placed.sort((a, b) => a.row - b.row || a.at.x - b.at.x);
    return [...placed, ...all.filter(({ dots }) => !dots.length)];
  }

  // Below a part the cards are read in the order they stand on the ring: a branch above or under the picture spreads sideways.
  const sideways = new Set<string>();
  for (const node of nodes) {
    if (!parts.has(node.id)) continue;
    const box = { x: node.x, y: node.y, w: node.width ?? CARD_WIDTH, h: node.height ?? DEFAULT_CARD_HEIGHT };
    if (["top", "bottom"].includes(ringSide(image, box))) sideways.add(node.id);
  }
  const under = new Map<string, string[]>();
  for (const { id, parentId } of nodes) if (parentId) under.set(parentId, [...(under.get(parentId) ?? []), id]);
  const across = new Set<string>();
  for (const queue = [...sideways]; queue.length;) {
    const id = queue.pop()!;
    if (across.has(id)) continue;
    across.add(id);
    queue.push(...(under.get(id) ?? []));
  }
  const order = [...parts.keys()];
  const placed = <T extends LevelText | MapNode>(item: T): T => {
    const at = order.indexOf(item.id);
    if (at >= 0) return { ...item, parentId: rootId, x: at, y: at };
    // What is hung on the topic itself comes after its parts.
    if (item.parentId === rootId) return { ...item, y: item.y + 1e9 };
    return item.parentId && across.has(item.parentId) ? { ...item, x: item.y, y: item.x } : item;
  };
  return { image, topic, parts, tree: new LevelTree(rootId, nodes.map(placed), texts.map(placed), "right") };
}
