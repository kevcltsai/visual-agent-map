/**
 * A branch that becomes a map of its own: what the new map gets and what the old one keeps. Pure: the notes, the files and the screen
 * are the caller's (branch-split.ts). The cards keep their ids and their places beside each other; nothing is written anew.
 */
import {
  clone,
  descendants,
  type MapDocument,
  type MapNode,
  removeRelationsForTopics,
  retargetTopicRelations
} from "../../../map-model";
import { isRecord } from "../../../core/is-record";
import {
  type BoundaryItem,
  type CanvasItem,
  isAnnotatedImage,
  isTextItem,
  removeLinksTo,
  removeSummaryMembers,
  type SummaryItem
} from "../canvas-items";
import { appendKnowledgeRef, type KnowledgeRef, rawKnowledgeRefs } from "../knowledge-refs";
import { HOME_REF, SPLIT_REF } from "./split-ref";

/** Where the branch's top card stands in its own map. */
const AT = { x: 80, y: 80 };
const SETTINGS = ["outputLanguage", "layout", "detailTemplateId", "toneId"] as const;

export interface SplitPlan {
  /** The cards that go, the top one first. */
  nodes: MapNode[];
  parentId: string;
  /** Stands for the branch in the old map, and leads back from the new one. */
  there: KnowledgeRef;
  home: KnowledgeRef;
}

/** Null when the card has nothing above or below it: then there is no branch to take off. */
export function planSplit(
  map: MapDocument,
  rootId: string,
  from: { mapPath: string },
  into: { mapId: string; mapPath: string }
): SplitPlan | null {
  const root = map.nodes.find(node => node.id === rootId);
  const parent = map.nodes.find(node => node.id === root?.parentId);
  const below = new Set(descendants(map.nodes, rootId));
  if (!root || !parent || !below.size) return null;
  const id = crypto.randomUUID();
  return {
    nodes: [root, ...map.nodes.filter(node => below.has(node.id))].map(node => clone(node)),
    parentId: parent.id,
    there: {
      id: `${SPLIT_REF}${id}`,
      mapId: into.mapId,
      nodeId: rootId,
      parentId: parent.id,
      x: root.x - parent.x,
      y: root.y - parent.y,
      pathHint: into.mapPath
    },
    home: {
      id: `${HOME_REF}${id}`,
      mapId: map.id,
      nodeId: parent.id,
      parentId: rootId,
      x: parent.x - root.x,
      y: parent.y - root.y,
      pathHint: from.mapPath
    }
  };
}

/** Whether a canvas item belongs to the branch and goes with it. A loose picture belongs to no card and stays. */
function goes(item: CanvasItem, ids: ReadonlySet<string>): boolean {
  if (isTextItem(item))
    return item.parentId ? ids.has(item.parentId) : !!item.links?.length && item.links.every(id => ids.has(id));
  if (item.kind === "summary") return ids.has((item as SummaryItem).parentId);
  if (item.kind === "boundary") return (item as BoundaryItem).members.every(id => ids.has(id));
  return isAnnotatedImage(item) && !!item.topicId && ids.has(item.topicId);
}

/** Fills the new, empty map with the branch as it stood in `was`. `pathOf` gives where a card's note is now. */
export function fillSplitMap(
  map: MapDocument,
  was: MapDocument,
  plan: SplitPlan,
  pathOf: (path: string) => string
): void {
  fillBranch(map, was, plan.nodes, pathOf);
  appendKnowledgeRef(map, plan.home);
}
/** A loose picture whose lines lead to cards of the branch: a copy takes it along, a split leaves it on the map it stands on. */
export const linkedPicture = (item: CanvasItem, ids: ReadonlySet<string>): boolean =>
  isAnnotatedImage(item) && !item.topicId && !!item.relations?.some(line => ids.has(line.from) || ids.has(line.to));

/** Fills an empty map with the cards `nodes` of `was` (one branch, its top card first) and with what belongs to them alone, and what `also` names. */
export function fillBranch(
  map: MapDocument,
  was: MapDocument,
  nodes: readonly MapNode[],
  pathOf: (path: string) => string = path => path,
  also: (item: CanvasItem, ids: ReadonlySet<string>) => boolean = () => false
): void {
  const ids = new Set(nodes.map(node => node.id));
  const [top] = nodes;
  const by = { x: AT.x - top.x, y: AT.y - top.y };
  map.nodes = nodes.map((node, i) => {
    const card: MapNode = { ...clone(node), path: pathOf(node.path), x: node.x + by.x, y: node.y + by.y };
    if (i) return card;
    // The text block it followed belongs to the card above, which stays.
    delete card.afterTextId;
    return { ...card, parentId: null, collapsed: false };
  });
  for (const key of SETTINGS)
    if (was[key] !== undefined) (map as unknown as Record<string, unknown>)[key] = clone(was[key]);
  const relations = (was.topicRelations ?? []).filter(link => ids.has(link.from) && ids.has(link.to));
  if (relations.length) map.topicRelations = clone(relations);
  const items = (was.canvasItems ?? [])
    .filter(item => goes(item, ids) || also(item, ids))
    .map((item): CanvasItem => {
      const at = item as { x?: unknown; y?: unknown };
      const next = clone(item) as CanvasItem & { x?: number; y?: number };
      if (typeof at.x === "number" && typeof at.y === "number") Object.assign(next, { x: at.x + by.x, y: at.y + by.y });
      return next;
    });
  const others = was.nodes.filter(node => !ids.has(node.id)).map(node => node.id);
  if (items.length) map.canvasItems = removeSummaryMembers(removeLinksTo(items, others), others);
  removeRelationsForTopics(map, others);
  const refs = rawKnowledgeRefs(was).filter(ref => isRecord(ref) && ids.has(ref.parentId as string));
  if (refs.length) map.knowledgeRefs = clone(refs);
}

/**
 * Takes the branch off the old map and puts the reference in its place. A relation line between the branch and a card that stays ends at the
 * reference from now on. Returns how many lines could not be kept that way.
 */
export function leaveSplitBranch(map: MapDocument, plan: SplitPlan): number {
  const ids = new Set(plan.nodes.map(node => node.id));
  map.nodes = map.nodes.filter(node => !ids.has(node.id));
  const refs = rawKnowledgeRefs(map).filter(ref => !(isRecord(ref) && ids.has(ref.parentId as string)));
  if (refs.length) map.knowledgeRefs = refs;
  else delete map.knowledgeRefs;
  appendKnowledgeRef(map, plan.there);
  const moved = retargetTopicRelations(map, ids, plan.there.id);
  let lost = moved.droppedCycles + moved.droppedSamePair;
  if (map.canvasItems) {
    map.canvasItems = map.canvasItems.filter(item => !goes(item, ids));
    map.canvasItems = removeSummaryMembers(removeLinksTo(map.canvasItems, ids), ids).flatMap((item): CanvasItem[] => {
      if (item.kind !== "boundary") return [item];
      const members = (item as BoundaryItem).members.filter(id => !ids.has(id));
      return [members.length === (item as BoundaryItem).members.length ? item : { ...(item as BoundaryItem), members }];
    });
  }
  lost += removeRelationsForTopics(map, ids).droppedAnchorRelations;
  if (map.canvasItems && !map.canvasItems.length) delete map.canvasItems;
  return lost;
}
