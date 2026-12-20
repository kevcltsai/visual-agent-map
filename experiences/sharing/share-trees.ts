import { bookKindOf, type BookKind } from "../../core/book-pipeline/book-kind";
import { bookIds, bookRecord } from "../../core/book-pipeline/books";
import { bookTreeIds, readBookPipeline } from "../../core/book-pipeline/model";
import { plainWikilinks } from "./share-build";
import type { ShareSource } from "./share-exporter";

/**
 * The trees of a shared map (each parentless root and the cards under it) and the source cut down to one of them. Pure.
 *
 * A tree is a book when a book's progress record belongs to it (matched by `bookTreeIds`), or when its root is marked
 * `treeKind: "book"` and no card of it has a book role (a book tree not started yet: the root card says the kind). A tree whose
 * book was given up (its record removed, its roles left on the notes) is a knowledge tree. A record that cannot be read or matched
 * goes to the trees that look like a book (marked `book`, or with book roles) and is shown as unreadable.
 */

export type ShareTreeType = "knowledge" | "analysis" | "book";

export interface ShareTree {
  rootId: string;
  /** The root card's title (plain text; empty when it has none). */
  title: string;
  type: ShareTreeType;
  /** Book only: the kind the root card's `book-kind` says (absent = illustrated). */
  rootKind?: BookKind;
  /** Book only: the kind of its progress record; "unreadable" when the record cannot be read; absent when the book has no record. */
  runKind?: BookKind | "unreadable";
  /** Book only: its progress record as saved. */
  record?: unknown;
}

type Node = ShareSource["map"]["nodes"][number];

function rootIndex(nodes: readonly Node[]): (id: string) => string | null {
  const byId = new Map(nodes.map(node => [node.id, node]));
  return id => {
    const seen = new Set<string>();
    let cur = byId.get(id);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (!cur.parentId) return cur.id;
      cur = byId.get(cur.parentId);
    }
    return null;
  };
}

/** The card ids of the tree under `rootId`, the root included. */
export function shareTreeIds(nodes: readonly Node[], rootId: string): Set<string> {
  const rootOf = rootIndex(nodes);
  return new Set(nodes.filter(node => rootOf(node.id) === rootId).map(node => node.id));
}

/** Every tree of the map, in map order. */
export function shareTrees(source: Pick<ShareSource, "map" | "notes">): ShareTree[] {
  const { map, notes } = source;
  const rootOf = rootIndex(map.nodes);
  const matched = new Map<string, unknown>();
  const unmatched: unknown[] = [];
  for (const id of bookIds(map)) {
    const record = bookRecord(map, id);
    if (record === undefined) continue;
    const read = readBookPipeline({ bookPipeline: record });
    const ids = read.kind === "usable" ? bookTreeIds(map.nodes, read.data) : null;
    if (!ids) {
      unmatched.push(record);
      continue;
    }
    for (const cardId of ids) {
      const root = rootOf(cardId);
      if (root && !matched.has(root)) matched.set(root, record);
    }
  }
  return map.nodes
    .filter(node => !node.parentId)
    .map(root => {
      const title = plainWikilinks(notes.get(root.id)?.title ?? "").trim();
      if (root.treeKind === "analysis") return { rootId: root.id, title, type: "analysis" as const };
      const rootKind = bookKindOf(notes.get(root.id)?.bookKind);
      const book = (runKind?: ShareTree["runKind"], record?: unknown): ShareTree => ({
        rootId: root.id,
        title,
        type: "book",
        rootKind,
        ...(runKind ? { runKind } : {}),
        ...(record !== undefined ? { record } : {})
      });
      if (matched.has(root.id)) {
        const record = matched.get(root.id);
        const read = readBookPipeline({ bookPipeline: record });
        return book(read.kind === "usable" ? bookKindOf(read.data.kind) : "unreadable", record);
      }
      const ids = shareTreeIds(map.nodes, root.id);
      const roles = [...ids].some(id => !!notes.get(id)?.bookRole);
      if (unmatched.length && (roles || root.treeKind === "book")) return book("unreadable", unmatched[0]);
      if (root.treeKind === "book" && !roles) return book();
      return { rootId: root.id, title, type: "knowledge" as const };
    });
}

/** The kinds of a book tree disagree (root card against record), or its record cannot be read: the owner decides before export. */
export function bookKindConflict(tree: ShareTree): boolean {
  return tree.type === "book" && tree.runKind !== undefined && tree.runKind !== tree.rootKind;
}

/**
 * The source with only `tree`'s cards: their notes, covers, ring heights, the links and canvas items that touch them, the file
 * titled with the root's title. A book carries its own record and `kind`; any other tree carries no book record and is never a book.
 */
export function sourceForTree(source: ShareSource, tree: ShareTree, kind?: BookKind): ShareSource {
  const ids = shareTreeIds(source.map.nodes, tree.rootId);
  const has = (id: unknown): boolean => typeof id === "string" && ids.has(id);
  const keep = <V>(values: ReadonlyMap<string, V> | undefined): Map<string, V> | undefined =>
    values ? new Map([...values].filter(([id]) => ids.has(id))) : undefined;
  const canvasItems = (source.map.canvasItems ?? []).filter(item => {
    const raw = item as unknown as Record<string, unknown>;
    const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    switch (raw.kind) {
      case "text":
        return has(raw.parentId) || list(raw.links).some(has);
      case "summary":
        return has(raw.parentId);
      case "boundary":
        return list(raw.members).some(has);
      case "annotated-image":
        return (
          has(raw.topicId) ||
          list(raw.relations).some(rel => has((rel as { from?: unknown })?.from) || has((rel as { to?: unknown })?.to))
        );
      default:
        return false;
    }
  });
  const {
    bookPipeline: _active,
    bookPipelines: _others,
    activeBookId: _activeId,
    canvasItems: _items,
    topicRelations,
    ...rest
  } = source.map;
  const relations = (topicRelations ?? []).filter(relation => has(relation.from) && has(relation.to));
  const book = tree.type === "book";
  const covers = keep(source.covers);
  const coverLooks = keep(source.coverLooks);
  const ringHeights = keep(source.ringHeights);
  return {
    ...source,
    map: {
      ...rest,
      title: tree.title || source.map.title,
      nodes: source.map.nodes.filter(node => ids.has(node.id)),
      ...(relations.length ? { topicRelations: relations } : {}),
      ...(canvasItems.length ? { canvasItems } : {}),
      ...(book && tree.record !== undefined ? { bookPipeline: tree.record } : {})
    },
    notes: keep(source.notes)!,
    ...(covers ? { covers } : {}),
    ...(coverLooks ? { coverLooks } : {}),
    ...(ringHeights ? { ringHeights } : {}),
    tree: book ? { book: true, kind: kind ?? tree.rootKind ?? "illustrated" } : { book: false },
    whole: source.whole ?? { map: source.map, notes: source.notes }
  };
}
