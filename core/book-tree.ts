import type { MapNode } from "../map-graph";
import type { TopicRelation } from "../map-model";

/**
 * A book tree made from a research topic: a new root (the book) and one chapter for each branch right under the topic. Nothing of
 * the research is copied; the book points back instead, with the existing "derived from" link (`from` is the book card, `to` the
 * research card). The research tree is only read. Pure.
 */

/** The most chapters a first draft of the tree starts with; more branches are left for the book's own planning. */
export const BOOK_TREE_MAX_CHAPTERS = 40;

export interface BookTreeCard {
  id: string;
  title: string;
  /** The research card this one is derived from. */
  sourceId: string;
  /** The book card this one is a section of; absent: a chapter. */
  under?: string;
}

export interface BookTreePlan {
  root: BookTreeCard;
  /** The chapters, each followed by its sections. */
  chapters: BookTreeCard[];
}

/**
 * The plan for the topic `sourceId`, or null when it is not on the map or has no branch under it. With `picks` (in reading order) the
 * chapters are those cards instead of the branches: a pick below another pick is a section of it. An empty list is a book with a title
 * and no chapter yet.
 */
export function planBookTree(
  nodes: readonly MapNode[],
  sourceId: string,
  titleOf: (id: string) => string,
  rootTitle: (sourceTitle: string) => string,
  newId: () => string,
  picks?: readonly string[]
): BookTreePlan | null {
  const source = nodes.find(node => node.id === sourceId);
  if (!source) return null;
  const root = { id: newId(), title: rootTitle(titleOf(sourceId)), sourceId };
  if (picks) return { root, chapters: pickedChapters(nodes, picks, titleOf, newId) };
  const branches = nodes.filter(node => node.parentId === sourceId).slice(0, BOOK_TREE_MAX_CHAPTERS);
  if (!branches.length) return null;
  return {
    root,
    chapters: branches.map(branch => ({ id: newId(), title: titleOf(branch.id), sourceId: branch.id }))
  };
}

function pickedChapters(
  nodes: readonly MapNode[],
  picks: readonly string[],
  titleOf: (id: string) => string,
  newId: () => string
): BookTreeCard[] {
  const parentOf = new Map(nodes.map(node => [node.id, node.parentId]));
  const ids = new Map(
    picks
      .filter(id => parentOf.has(id))
      .slice(0, BOOK_TREE_MAX_CHAPTERS)
      .map(id => [id, newId()])
  );
  // The nearest picked card above; a parent cycle ends the walk.
  const above = (id: string): string | undefined => {
    const seen = new Set([id]);
    for (let up = parentOf.get(id); up && !seen.has(up); up = parentOf.get(up)) {
      if (ids.has(up)) return ids.get(up);
      seen.add(up);
    }
    return undefined;
  };
  return [...ids].map(([sourceId, id]) => {
    const under = above(sourceId);
    return { id, title: titleOf(sourceId), sourceId, ...(under ? { under } : {}) };
  });
}

/**
 * The root a book's own settings (its kind among them) live on: the root marked as a book tree; else, on a map with no marked root
 * (an older one-book map), its only root. With several roots and none marked there is no answer, never "the first one".
 */
export function bookRootOf<T extends Pick<MapNode, "parentId" | "treeKind">>(nodes: readonly T[]): T | undefined {
  const roots = nodes.filter(node => !node.parentId);
  const marked = roots.filter(node => node.treeKind === "book");
  if (marked.length === 1) return marked[0];
  return marked.length === 0 && roots.length === 1 ? roots[0] : undefined;
}

/** The cards of the book tree, in note order (root first): the root carries the mark, a chapter hangs on it, a section on its chapter. */
export function bookTreeNodes(plan: BookTreePlan, notes: readonly MapNode[]): MapNode[] {
  return [plan.root, ...plan.chapters].map((card, index) => {
    const node = { ...notes[index], id: card.id, parentId: index === 0 ? null : (card.under ?? plan.root.id) };
    return index === 0 ? { ...node, treeKind: "book" as const } : node;
  });
}

/** The links from the book back to the research: the book to the topic, each chapter to its branch. */
export function bookTreeRelations(plan: BookTreePlan): TopicRelation[] {
  return [plan.root, ...plan.chapters].map(card => ({ kind: "derives_from", from: card.id, to: card.sourceId }));
}

/**
 * The cards of the research side of a map: every card that is not in a book tree (a tree whose root is marked `treeKind: "book"`).
 * Counting research progress over these keeps the empty book cards out of the total. Pure; a map with no book tree comes back whole.
 */
export function withoutBookTrees<T extends Pick<MapNode, "id" | "parentId" | "treeKind">>(nodes: readonly T[]): T[] {
  if (!nodes.some(node => node.treeKind === "book")) return [...nodes];
  const byId = new Map(nodes.map(node => [node.id, node]));
  const inBook = (node: T): boolean => {
    const seen = new Set<string>();
    let cur: T | undefined = node;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (!cur.parentId) return cur.treeKind === "book";
      cur = byId.get(cur.parentId);
    }
    return false;
  };
  return nodes.filter(node => !inBook(node));
}

/**
 * The cards a picture book is made of when the map holds a book tree beside other trees: exactly one root marked `treeKind: "book"`
 * and more than one root on the map gives that tree's cards; any other map (no book tree, one root, or several book trees, where
 * there is no single answer yet) comes back whole. The research tree is only read, never part of the book. Pure.
 */
export function bookScopeNodes<T extends Pick<MapNode, "id" | "parentId" | "treeKind">>(nodes: readonly T[]): T[] {
  const roots = nodes.filter(node => !node.parentId);
  const marked = roots.filter(node => node.treeKind === "book");
  if (roots.length < 2 || marked.length !== 1) return [...nodes];
  const research = new Set(withoutBookTrees(nodes).map(node => node.id));
  return nodes.filter(node => !research.has(node.id));
}

/**
 * The root of the book as the book sees the map (see `bookScopeNodes`): the marked book tree's root when the map holds other trees
 * beside it, else the map's first root. Never "the first root of the whole map" while a research tree sits beside the book.
 */
export function bookScopeRoot<T extends Pick<MapNode, "id" | "parentId" | "treeKind">>(
  nodes: readonly T[]
): T | undefined {
  return bookScopeNodes(nodes).find(node => !node.parentId);
}

/** `map` seen as the book sees it (see `bookScopeNodes`); the same object when nothing is left out. */
export function bookScopedMap<M extends { nodes: readonly Pick<MapNode, "id" | "parentId" | "treeKind">[] }>(
  map: M
): M {
  const nodes = bookScopeNodes(map.nodes);
  return nodes.length === map.nodes.length ? map : { ...map, nodes };
}
