/**
 * The image root: one ordinary topic that stands for an annotated picture (`AnnotatedImageItem.topicId`). Its children are
 * the picture's parts. Pure: no DOM, no view, no obsidian. A map without `topicId` is never touched by anything here.
 */
import { isAnnotatedImage, type AnchorRelation, type AnnotatedImageItem, type CanvasItem } from "./canvas-items";

/** The root card sits as a one-line title bar of this height (px) on the picture's top edge. The mockup may change it. */
export const IMAGE_ROOT_BAR_HEIGHT = 44;

type NodeRef = { id: string; parentId: string | null };

/**
 * Image id -> its root topic id, for the images whose `topicId` names an existing topic. A topic stands for one picture only
 * (the first image in list order keeps it). Empty when no image has a `topicId`.
 */
export function imageRoots(items: readonly CanvasItem[], nodes: readonly { id: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!items.some(item => isAnnotatedImage(item) && item.topicId !== undefined)) return out;
  const known = new Set(nodes.map(node => node.id));
  const taken = new Set<string>();
  for (const item of items) {
    if (!isAnnotatedImage(item) || item.topicId === undefined) continue;
    if (!known.has(item.topicId) || taken.has(item.topicId)) continue;
    taken.add(item.topicId);
    out.set(item.id, item.topicId);
  }
  return out;
}

/** Root topic id -> its picture, built once: a pass over every card asks this map instead of scanning the nodes for each card. Empty when no image has a `topicId`. */
export function imageRootIndex(
  items: readonly CanvasItem[],
  nodes: readonly { id: string }[]
): Map<string, AnnotatedImageItem> {
  const roots = imageRoots(items, nodes);
  const out = new Map<string, AnnotatedImageItem>();
  if (!roots.size) return out;
  for (const item of items) {
    if (!isAnnotatedImage(item)) continue;
    const rootId = roots.get(item.id);
    if (rootId !== undefined) out.set(rootId, item);
  }
  return out;
}

/** The picture this topic is the root of, or undefined. */
export function imageOfRoot(
  items: readonly CanvasItem[],
  nodes: readonly { id: string }[],
  topicId: string
): AnnotatedImageItem | undefined {
  for (const [imageId, rootId] of imageRoots(items, nodes))
    if (rootId === topicId) return items.find((i): i is AnnotatedImageItem => isAnnotatedImage(i) && i.id === imageId);
  return undefined;
}

/** The root card's rect for a picture: exactly the picture's width, {@link IMAGE_ROOT_BAR_HEIGHT} high, directly above its top edge. Nothing is clamped: the card's stored width limits do not apply (no width is stored). */
export function imageRootBar(image: { x: number; y: number; w: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return { x: image.x, y: image.y - IMAGE_ROOT_BAR_HEIGHT, width: image.w, height: IMAGE_ROOT_BAR_HEIGHT };
}

/**
 * The nodes with every image root's card moved onto its picture (position only: the bar's width is the picture's, so no width
 * is stored on an image root and a stored one is dropped). `only` limits it to those pictures. Returns the same array when
 * nothing changes, and never changes a node that is not a root, so a map without `topicId` comes back untouched.
 */
export function dockImageRoots<N extends { id: string; x: number; y: number; width?: number }>(
  nodes: readonly N[],
  items: readonly CanvasItem[],
  only?: ReadonlySet<string>
): N[] {
  const roots = imageRoots(items, nodes);
  if (!roots.size) return nodes as N[];
  const docked = new Map<string, { x: number; y: number }>();
  for (const item of items) {
    if (!isAnnotatedImage(item) || (only && !only.has(item.id))) continue;
    const rootId = roots.get(item.id);
    if (rootId !== undefined) docked.set(rootId, imageRootBar(item));
  }
  let changed = false;
  const out = nodes.map(node => {
    const bar = docked.get(node.id);
    if (!bar) return node;
    if (node.x === bar.x && node.y === bar.y && node.width === undefined) return node;
    changed = true;
    const { width: _old, ...rest } = node;
    void _old;
    return { ...rest, x: bar.x, y: bar.y } as N;
  });
  return changed ? out : (nodes as N[]);
}

/** One picture as the follower search sees it: its id, its root topic (if any) and the topics tied to it by a ring link. */
export interface FollowPicture {
  id: string;
  root?: string;
  members?: readonly string[];
}

/**
 * What moves together when `seeds` are dragged: the one rule behind a picture drag, a bar drag and a picked group (map and share viewer).
 * A picture that moves takes its root and every topic below it, and its ring members with their branches; a topic that is the root of a
 * picture takes that picture along. So an inner picture whose root hangs below an outer picture's part moves with the outer one, at any depth,
 * and each topic or picture is named once however many seeds reach it. A plain topic seed brings only itself (a card moves alone), so a
 * map without `topicId` and without picture seeds returns the seeds unchanged.
 */
export function imageRootFollowers(
  pictures: Iterable<FollowPicture>,
  below: (topicId: string) => Iterable<string>,
  seeds: { topics?: Iterable<string>; images?: Iterable<string> }
): { topics: Set<string>; images: Set<string> } {
  const topics = new Set(seeds.topics ?? []);
  const images = new Set(seeds.images ?? []);
  const list = [...pictures];
  const byRoot = new Map<string, string>();
  for (const picture of list) if (picture.root !== undefined) byRoot.set(picture.root, picture.id);
  const addBranch = (topicId: string): void => {
    topics.add(topicId);
    for (const id of below(topicId)) topics.add(id);
  };
  const expanded = new Set<string>();
  for (let again = true; again;) {
    again = false;
    for (const topicId of [...topics]) {
      const imageId = byRoot.get(topicId);
      if (imageId !== undefined && !images.has(imageId)) {
        images.add(imageId);
        again = true;
      }
    }
    for (const picture of list) {
      if (!images.has(picture.id) || expanded.has(picture.id)) continue;
      expanded.add(picture.id);
      again = true;
      if (picture.root !== undefined) addBranch(picture.root);
      for (const member of picture.members ?? []) addBranch(member);
    }
  }
  return { topics, images };
}

// --- converting an older picture ------------------------------------------------------------------------------------

export type ImageRootPlan =
  /** Nothing to convert: `already` it has a root, `no-parts` no topic is linked to it, `scattered` the linked topics hang under different parents or are fewer than half of their parent's children, `taken` the common parent already stands for another picture, `missing` there is no such picture. */
  | { kind: "none"; reason: "already" | "no-parts" | "scattered" | "taken" | "missing" }
  /** The parts already share one parent: that parent becomes the root. */
  | { kind: "adopt"; imageId: string; rootId: string }
  /** The parts are separate ring roots: a new topic is made as the root and `children` move under it. */
  | { kind: "create"; imageId: string; children: string[] };

/** The topics linked to the picture by its anchor relations that exist in the map, in relation order, with the relation that links them. */
function linkedTopics(
  image: AnnotatedImageItem,
  known: ReadonlySet<string>
): { topicId: string; relation: AnchorRelation }[] {
  const anchors = new Set(image.anchors.map(a => a.id));
  const out: { topicId: string; relation: AnchorRelation }[] = [];
  const seen = new Set<string>();
  for (const relation of image.relations ?? []) {
    const topicId = anchors.has(relation.from) ? relation.to : relation.from;
    if (!known.has(topicId) || seen.has(topicId)) continue;
    seen.add(topicId);
    out.push({ topicId, relation });
  }
  return out;
}

/**
 * What converting an older picture would do (a pure decision, nothing is written):
 * - the linked parts all hang under one parent: that parent becomes the root ("adopt", their relations become ring relations);
 * - the parts are ring roots (no parent): a new root topic takes them ("create");
 * - nothing is linked, or the linked topics sit under different parents: no conversion.
 */
export function planImageRootConversion(
  items: readonly CanvasItem[],
  nodes: readonly NodeRef[],
  imageId: string
): ImageRootPlan {
  const image = items.find((i): i is AnnotatedImageItem => isAnnotatedImage(i) && i.id === imageId);
  if (!image) return { kind: "none", reason: "missing" };
  const roots = imageRoots(items, nodes);
  if (roots.has(imageId)) return { kind: "none", reason: "already" };
  const byId = new Map(nodes.map(node => [node.id, node]));
  const linked = linkedTopics(image, new Set(byId.keys()));
  if (!linked.length) return { kind: "none", reason: "no-parts" };
  const parents = new Set(linked.map(each => byId.get(each.topicId)!.parentId));
  if (parents.size === 1 && !parents.has(null)) {
    const rootId = [...parents][0] as string;
    // One linked child among many others is not a picture's parts: adopting would pull all the others into the ring.
    if (linked.length * 2 < nodes.filter(node => node.parentId === rootId).length)
      return { kind: "none", reason: "scattered" };
    return [...roots.values()].includes(rootId)
      ? { kind: "none", reason: "taken" }
      : { kind: "adopt", imageId, rootId };
  }
  const children = linked
    .filter(each => each.relation.ring === true && byId.get(each.topicId)!.parentId === null)
    .map(each => each.topicId);
  return children.length ? { kind: "create", imageId, children } : { kind: "none", reason: "scattered" };
}

/** The start of the note a web-search picture gets (`ui.canvas_image_web_note_0` in each language): such a note is the search words, not a title. */
export const WEB_PICTURE_NOTE_PREFIXES = ["網路圖片：", "网络图片：", "Web picture: "] as const;

/** The title of a new root: the picture's note, or the map's name when there is no note or the note is a web-search note. */
export function imageRootTitle(note: string | undefined, mapTitle: string): string {
  const own = (note ?? "").trim();
  if (!own || WEB_PICTURE_NOTE_PREFIXES.some(prefix => own.startsWith(prefix))) return mapTitle.trim();
  return own;
}

/**
 * The map after a plan: a new list of items and nodes, the inputs are not changed (so undo is just the old ones). `rootId` is
 * the new root's id for "create" (the caller made the topic and has it in `nodes`); "adopt" uses its own. "none" returns the inputs.
 */
export function applyImageRootConversion<N extends NodeRef>(
  items: readonly CanvasItem[],
  nodes: readonly N[],
  plan: ImageRootPlan,
  rootId?: string
): { items: CanvasItem[]; nodes: N[] } {
  if (plan.kind === "none") return { items: [...items], nodes: [...nodes] };
  const root = plan.kind === "adopt" ? plan.rootId : rootId;
  if (root === undefined || !nodes.some(node => node.id === root)) return { items: [...items], nodes: [...nodes] };
  const moved = new Set(plan.kind === "create" ? plan.children : []);
  const adopt = plan.kind === "adopt";
  return {
    items: items.map(item => {
      if (!isAnnotatedImage(item) || item.id !== plan.imageId) return item;
      // Key order as `cleanAnnotatedImage` writes it (topicId just before the relations): the open map is compared with Map.md as text.
      const { relations, topicId: _old, ...head } = item;
      void _old;
      const ringed =
        adopt && relations ? relations.map(r => (r.ring === true ? r : { ...r, ring: true as const })) : relations;
      return { ...head, topicId: root, ...(ringed ? { relations: ringed } : {}) };
    }),
    nodes: nodes.map(node => (moved.has(node.id) ? { ...node, parentId: root } : node))
  };
}
