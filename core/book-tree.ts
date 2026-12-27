import type { MapNode } from "../map-graph";
import type { TopicRelation } from "../map-model";

/**
 * A book tree made from a research topic: a new root (the book) and one chapter for each branch right under the topic. Nothing of
 * the research is copied; the book points back instead, with the existing "derived from" link (`from` is the book card, `to` the
 * research card). The research tree is only read. Pure.
 */

/** The most chapters a first draft of the tree starts with; the plan counts the rest (`over`) and the start card and the notice say it. */
// Cut: says ui.book_tree_over_0_1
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
  /** How many branches or picks did not fit ({@link BOOK_TREE_MAX_CHAPTERS}). */
  over: number;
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
  if (picks) {
    const chapters = pickedChapters(nodes, picks, titleOf, newId);
    return { root, chapters, over: Math.max(0, chapters.length && picks.length - chapters.length) };
  }
  const all = nodes.filter(node => node.parentId === sourceId);
  const branches = all.slice(0, BOOK_TREE_MAX_CHAPTERS);
  if (!branches.length) return null;
  return {
    root,
    chapters: branches.map(branch => ({ id: newId(), title: titleOf(branch.id), sourceId: branch.id })),
    over: all.length - branches.length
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

type TreeCard = Pick<MapNode, "id" | "parentId" | "treeKind">;
/** What tells which book of a map is open: its cards and the open book's record (books.ts). */
export interface BookMap<T extends TreeCard = TreeCard> {
  nodes: readonly T[];
  bookPipeline?: unknown;
  activeBookId?: string;
}

/** The roots marked as book trees, in the map's order. */
export const bookTreeRoots = <T extends TreeCard>(nodes: readonly T[]): T[] =>
  nodes.filter(node => !node.parentId && node.treeKind === "book");

/** The root above each card; a card under a missing parent or in a parent loop has none. */
function rootFinder<T extends TreeCard>(nodes: readonly T[]): (id: string) => string | undefined {
  const byId = new Map(nodes.map(node => [node.id, node]));
  return id => {
    const seen = new Set<string>();
    for (let cur = byId.get(id); cur && !seen.has(cur.id); cur = byId.get(cur.parentId ?? "")) {
      if (!cur.parentId) return cur.id;
      seen.add(cur.id);
    }
    return undefined;
  };
}

/** The book tree a run's record was made for: the one holding most of the record's cards. Undefined when it holds none of them. */
export function treeOfRecord(nodes: readonly TreeCard[], record: unknown): string | undefined {
  const order = (record as { order?: unknown } | null | undefined)?.order;
  if (!Array.isArray(order)) return undefined;
  const marked = new Set(bookTreeRoots(nodes).map(root => root.id));
  const rootOf = rootFinder(nodes);
  const hits = new Map<string, number>();
  for (const id of order) {
    const root = typeof id === "string" ? rootOf(id) : undefined;
    if (root && marked.has(root)) hits.set(root, (hits.get(root) ?? 0) + 1);
  }
  return [...hits].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Whether a record lists cards that are still on the map. */
const listsCardsOf = (nodes: readonly TreeCard[], record: unknown): boolean => {
  const order = (record as { order?: unknown } | null | undefined)?.order;
  return Array.isArray(order) && nodes.some(node => order.includes(node.id));
};

/**
 * The marked root of the open book: the only one, unless the open record was made for other cards on the map; of several, the one the map
 * names, else the one the open record was made for. A record is never taken for the book of a tree it was not made for.
 */
export function openBookRoot<T extends TreeCard>(map: BookMap<T>): T | undefined {
  const marked = bookTreeRoots(map.nodes);
  if (marked.length < 2)
    return marked[0] && listsCardsOf(map.nodes, map.bookPipeline) && !treeOfRecord(map.nodes, map.bookPipeline)
      ? undefined
      : marked[0];
  const named = marked.find(root => root.id === map.activeBookId);
  if (named) return named;
  const of = treeOfRecord(map.nodes, map.bookPipeline);
  return marked.find(root => root.id === of);
}

/**
 * The root a book's own settings (its kind among them) live on: the open book tree's root; else, on a map with no marked root
 * (an older one-book map), its only root. With several roots and no answer there is none, never "the first one".
 */
export function bookRootOf<T extends TreeCard>(map: BookMap<T>): T | undefined {
  const open = openBookRoot(map);
  if (open) return open;
  const roots = map.nodes.filter(node => !node.parentId);
  return roots.length === 1 ? roots[0] : undefined;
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
 * The cards a picture book is made of when the map holds its tree beside other trees: the open book tree's cards (`openBookRoot`). Any
 * other map (no book tree, one root, or several book trees with none opened yet) comes back whole. The other trees are only read,
 * never part of the book. Pure.
 */
export function bookScopeNodes<T extends TreeCard>(map: BookMap<T>): T[] {
  const open = openBookRoot(map);
  if (!open || !map.nodes.some(node => !node.parentId && node.id !== open.id)) return [...map.nodes];
  const rootOf = rootFinder(map.nodes);
  return map.nodes.filter(node => rootOf(node.id) === open.id);
}

/**
 * The root of the book as the book sees the map (see `bookScopeNodes`): the open book tree's root when the map holds other trees
 * beside it, else the map's first root. Never "the first root of the whole map" while a research tree sits beside the book.
 */
export function bookScopeRoot<T extends TreeCard>(map: BookMap<T>): T | undefined {
  return bookScopeNodes(map).find(node => !node.parentId);
}

/** `map` seen as the book sees it (see `bookScopeNodes`); the same object when nothing is left out. */
export function bookScopedMap<M extends BookMap>(map: M): M {
  const nodes = bookScopeNodes(map);
  return nodes.length === map.nodes.length ? map : { ...map, nodes };
}
