/** What a copied map (all of it, or one branch) says about its cards, naming the copies. Pure: the notes and files are the caller's. */
import { clone, type MapDocument, type MapNode } from "../../../map-model";
import { isRecord } from "../../../core/is-record";
import type { CanvasItem } from "../canvas-items";
import { fillBranch, linkedPicture } from "../branch-split/split-maps";
import { duplicatedCardLinks } from "../duplicated-map";

const SETTINGS = ["outputLanguage", "aiMode", "layout", "detailTemplateId", "toneId"] as const;

/** The branch under `rootId` as a map of its own: its cards keep their ids and their places beside each other. */
export function branchAsMap(source: MapDocument, rootId: string): MapDocument {
  const nodes: MapNode[] = source.nodes.filter(node => node.id === rootId);
  const below = new Map<string | null, MapNode[]>();
  for (const node of source.nodes) below.set(node.parentId, [...(below.get(node.parentId) ?? []), node]);
  for (let at = 0; at < nodes.length; at++)
    nodes.push(...(below.get(nodes[at].id) ?? []).filter(node => !nodes.includes(node)));
  if (!nodes.length) throw new Error(rootId);
  const branch: MapDocument = { ...source, nodes: [], viewport: { x: 40, y: 40, zoom: 1 } };
  delete branch.canvasItems;
  delete branch.topicRelations;
  delete branch.knowledgeRefs;
  delete branch.plainTabs;
  // As they stand in the map, so the cards keep their order.
  const ids = new Set(nodes.map(node => node.id));
  const ordered = [nodes[0], ...source.nodes.filter(node => ids.has(node.id) && node.id !== rootId)];
  fillBranch(branch, source, ordered, undefined, linkedPicture);
  // The tabs of a tree are kept by its top card, and the notes of all its cards hold their texts.
  let top = nodes[0];
  for (let up: MapNode | undefined = top; up; up = source.nodes.find(node => node.id === up?.parentId)) top = up;
  const stored = isRecord(source.plainTabs) ? source.plainTabs : {};
  const kept: Record<string, unknown> = stored[top.id] ? { [rootId]: clone(stored[top.id]) } : {};
  // Those of a picture are kept by the picture, which may come along.
  for (const { id } of branch.canvasItems ?? []) if (stored[id]) kept[id] = clone(stored[id]);
  if (Object.keys(kept).length) branch.plainTabs = kept;
  return branch;
}

/** Fills `target` (id, title and an empty map) with `source`, its cards under the ids and note paths of `copies` and its pictures under `files`. */
export function fillCopy(
  target: MapDocument,
  source: MapDocument,
  copies: ReadonlyMap<string, { id: string; path: string }>,
  files: ReadonlyMap<string, string>
): void {
  const fresh = (id: string): string => copies.get(id)?.id ?? id;
  const freshIds = (ids: string[]): string[] => ids.map(fresh);
  target.nodes = source.nodes.map(node => {
    const copy = copies.get(node.id)!;
    return {
      ...clone(node),
      id: copy.id,
      path: copy.path,
      parentId: node.parentId && copies.has(node.parentId) ? fresh(node.parentId) : null
    };
  });
  target.viewport = { ...source.viewport };
  for (const key of SETTINGS)
    if (source[key] !== undefined) (target as unknown as Record<string, unknown>)[key] = clone(source[key]);
  Object.assign(target, duplicatedCardLinks(source, new Map([...copies].map(([id, copy]) => [id, copy.id]))));
  if (!source.canvasItems) return;
  target.canvasItems = source.canvasItems.map(item => {
    const next = clone(item) as Record<string, unknown>;
    if (typeof next.path === "string") next.path = files.get(next.path) ?? next.path;
    // Boundaries, summaries and text notes name topics by id; a copy of them names the copied topics.
    if (typeof next.parentId === "string") next.parentId = fresh(next.parentId);
    if (Array.isArray(next.members)) next.members = freshIds(next.members as string[]);
    if (Array.isArray(next.links)) next.links = freshIds(next.links as string[]);
    // An annotated image's root topic is the copied topic.
    if (next.kind === "annotated-image" && typeof next.topicId === "string") next.topicId = fresh(next.topicId);
    // An annotated image's anchor relations: the topic end is the copied topic, the anchor id stays.
    if (next.kind === "annotated-image" && Array.isArray(next.relations)) {
      const anchors = new Set(
        (Array.isArray(next.anchors) ? (next.anchors as Array<{ id?: unknown }>) : []).map(anchor => anchor.id)
      );
      next.relations = (next.relations as Array<{ from: string; to: string }>).map(relation => ({
        ...relation,
        from: anchors.has(relation.from) ? relation.from : fresh(relation.from),
        to: anchors.has(relation.to) ? relation.to : fresh(relation.to)
      }));
    }
    return next as unknown as CanvasItem;
  });
}
