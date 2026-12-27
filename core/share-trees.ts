/**
 * Which tree a share is about. A map can hold several trees side by side (a knowledge tree, an issue tree, one or more book trees).
 * The share dialog's first step lists them; the file then carries only the chosen tree's cards. Pure: no vault, no UI.
 */
import { isStoredBookKind, type BookKind } from "./book-pipeline/book-kind";
import { bookIdOfTree, bookRecord, type BooksHolder } from "./book-pipeline/books";
import { readBookPipeline } from "./book-pipeline/model";
import { bookTreeRoots } from "./book-tree";
import type { MapNode } from "../map-graph";

export type ShareTreeType = "knowledge" | "question" | "book";

export interface ShareTree {
  /** The root card's id. */
  rootId: string;
  type: ShareTreeType;
  /** The root card's title ("" when it has none). */
  title: string;
}

interface TreeNode {
  id: string;
  parentId?: string | null;
  treeKind?: unknown;
}

/** The trees of a map in card order; a map with one tree (or none) has nothing to choose between. */
export function shareTrees(nodes: readonly TreeNode[], titleOf: (id: string) => string): ShareTree[] {
  const roots = nodes.filter(node => !node.parentId);
  if (roots.length < 2) return [];
  return roots.map(root => ({
    rootId: root.id,
    type: root.treeKind === "book" ? "book" : root.treeKind === "analysis" ? "question" : "knowledge",
    title: titleOf(root.id)
  }));
}

/** The ids of every card in the tree under `rootId` (the root included). */
export function treeCardIds(nodes: readonly TreeNode[], rootId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const node of nodes) if (node.parentId) kids.set(node.parentId, [...(kids.get(node.parentId) ?? []), node.id]);
  const ids = new Set<string>([rootId]);
  const todo = [rootId];
  for (let id = todo.pop(); id !== undefined; id = todo.pop())
    for (const child of kids.get(id) ?? [])
      if (!ids.has(child)) {
        ids.add(child);
        todo.push(child);
      }
  return ids;
}

/** What the root card's note says about its book's kind (`book-kind` on the root; see core/repository-note-types.ts). */
export interface RootKindNote {
  bookKind?: Exclude<BookKind, "illustrated">;
  bookKindUnreadable?: true;
}

/**
 * The kind of the book a book tree holds, or "unknown" when nothing reliable says. The kind lives on the tree's own root card: a
 * `book-kind` of figures or atlas is that kind, no key is an illustrated book, and a key this version cannot read is unknown (never
 * illustrated). Without the root's note, the run's saved kind counts when the run works on this tree; otherwise unknown. The caller
 * stops and tells the owner on unknown; it never falls back to a default.
 */
export function bookTreeKind(
  map: { bookPipeline?: unknown },
  ids: ReadonlySet<string>,
  rootNote?: RootKindNote
): BookKind | "unknown" {
  if (rootNote) {
    if (rootNote.bookKindUnreadable) return "unknown";
    return isStoredBookKind(rootNote.bookKind) ? rootNote.bookKind : "illustrated";
  }
  const read = readBookPipeline(map);
  if (read.kind === "usable" && read.data.order.some(id => ids.has(id)))
    return isStoredBookKind(read.data.kind) ? read.data.kind : "illustrated";
  return "unknown";
}

interface Refs {
  id?: unknown;
  kind?: unknown;
  parentId?: unknown;
  topicId?: unknown;
  members?: unknown;
}

const outside = (value: unknown, ids: ReadonlySet<string>): boolean => typeof value === "string" && !ids.has(value);

/** A canvas item travels with the tree only when it hangs on, or groups, cards of that tree and nothing outside it. */
function itemBelongs(item: Refs, ids: ReadonlySet<string>): boolean {
  const members = Array.isArray(item.members) ? (item.members as unknown[]) : [];
  const anchored =
    (typeof item.parentId === "string" && ids.has(item.parentId)) ||
    (typeof item.topicId === "string" && ids.has(item.topicId)) ||
    (members.length > 0 && members.every(m => typeof m === "string" && ids.has(m)));
  return anchored && !outside(item.parentId, ids) && !outside(item.topicId, ids) && !members.some(m => outside(m, ids));
}

export interface TreeSource<M, N> {
  map: M & {
    nodes: readonly TreeNode[];
    topicRelations?: readonly { from: string; to: string }[];
    canvasItems?: readonly unknown[];
  };
  notes: ReadonlyMap<string, N>;
  covers?: ReadonlyMap<string, string>;
  coverLooks?: ReadonlyMap<string, unknown>;
  previewCovers?: ReadonlyMap<string, unknown>;
  ringHeights?: ReadonlyMap<string, number>;
  /** What the tone tabs hold; what belongs to no card of the file is not read from it (share-tones.ts). */
  tones?: unknown;
  /** The whole map and notes a restricted source was cut from (see restrictSourceToTree). */
  whole?: { map: unknown; notes: ReadonlyMap<string, unknown> };
}

const onlyIds = <V>(map: ReadonlyMap<string, V> | undefined, ids: ReadonlySet<string>): Map<string, V> | undefined =>
  map && new Map([...map].filter(([id]) => ids.has(id)));

/**
 * A copy of the share source holding only the tree under `rootId`: its cards and notes, the links between them, and the canvas items
 * that belong to it. `whole` keeps the uncut map and notes: an embed of another tree's card is still known as a card (it gives only
 * what a card gives, never the raw note), and the leak scan still blocks every tree's note paths and model names. The run record stays only for a book tree, and it is that tree's own; for any other tree the
 * file is an ordinary mind map. The input is not changed.
 */
export function restrictSourceToTree<S extends TreeSource<object, unknown>>(source: S, rootId: string): S {
  const ids = treeCardIds(source.map.nodes, rootId);
  const isBook = source.map.nodes.some(node => node.id === rootId && node.treeKind === "book");
  const map = { ...source.map } as Record<string, unknown>;
  map.nodes = source.map.nodes.filter(node => ids.has(node.id));
  if (source.map.topicRelations) {
    const links = source.map.topicRelations.filter(link => ids.has(link.from) && ids.has(link.to));
    if (links.length) map.topicRelations = links;
    else delete map.topicRelations;
  }
  if (source.map.canvasItems) {
    const items = source.map.canvasItems.filter(item => itemBelongs(item as Refs, ids));
    if (items.length) map.canvasItems = items;
    else delete map.canvasItems;
  }
  if (isBook && bookTreeRoots(source.map.nodes as readonly MapNode[]).length > 1) {
    // The tree's own book, whichever one is open on the map.
    const all = source.map as unknown as BooksHolder & { nodes: MapNode[] };
    const own = bookIdOfTree(all, rootId);
    const run = own && bookRecord(all, own);
    if (run === undefined) delete map.bookPipeline;
    else map.bookPipeline = run;
    delete map.bookPipelines;
    delete map.activeBookId;
  } else if (!isBook) {
    delete map.bookPipeline;
    delete map.bookPipelines;
    delete map.activeBookId;
  }
  const out = {
    ...source,
    map,
    notes: onlyIds(source.notes, ids) ?? new Map(),
    whole: source.whole ?? { map: source.map, notes: source.notes }
  } as unknown as Record<string, unknown>;
  for (const key of ["covers", "coverLooks", "previewCovers", "ringHeights"] as const) {
    const kept = onlyIds(source[key], ids);
    if (kept?.size) out[key] = kept;
    else delete out[key];
  }
  return out as unknown as S;
}
