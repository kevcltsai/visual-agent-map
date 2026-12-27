import { isStoredBookKind, type StoredBookKind } from "../../core/book-pipeline/book-kind";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { bookRootOf, bookScopeRoot } from "../../core/book-tree";
import { plainWikilinks } from "./share-build";
import type { MapDocument } from "../../map-model";
import type { ShareSource } from "./share-exporter";

/** What a share asks about the book on its map: whether it is one, its title, its kind and the cards the book left out. Pure. */

/** The book's title: the root card's title (empty when the root has none, then the map's name is used). */
export function illustratedBookTitle(source: Pick<ShareSource, "map" | "notes">): string {
  const root = bookScopeRoot(source.map);
  const note = root ? source.notes.get(root.id) : undefined;
  return plainWikilinks(note?.title ?? "").trim();
}

/** The name the share file is suggested under: an illustrated book's title, else (or when untitled) the map's name. */
export function shareTitleOf(source: Pick<ShareSource, "map" | "notes" | "everyTree">): string {
  return (sharedAsBook(source) ? illustratedBookTitle(source) : "") || source.map.title;
}

/**
 * An illustrated book: the map carries a book pipeline, or any card has a book role. The pipeline is the state of the
 * writing run (an abandoned or restarted book loses it); the roles stay on the notes.
 */
export function isIllustratedBook(source: Pick<ShareSource, "map" | "notes">): boolean {
  if (source.map.bookPipeline !== undefined) return true;
  for (const note of source.notes?.values() ?? []) if (note.bookRole) return true;
  return false;
}
/** The file is that of a book: its title, its reading page and the ebook layout. The whole of a map with several trees never is. */
export function sharedAsBook(source: Pick<ShareSource, "map" | "notes" | "everyTree">): boolean {
  return !source.everyTree && isIllustratedBook(source);
}
/**
 * The cards of an illustrated book that are on the map but not in the book: the run's `leftOut` (left out, or merged into another
 * card), the new cards the owner kept out with "carry on as before" (`ignored`) and the chapters the run marked `removed`. Empty for
 * a map with no run, an older run, unreadable run data and the retired v2 engine.
 */
export function bookLeftOutIds(map: Pick<MapDocument, "bookPipeline">): Set<string> {
  const read = readBookPipeline(map);
  if (read.kind !== "usable") return new Set();
  return new Set([...Object.keys(read.data.leftOut ?? {}), ...(read.data.ignored ?? []), ...(read.data.removed ?? [])]);
}
/** The kind a run stored for its book (`figures` or `atlas`); undefined for an illustrated book, no run, an older run or unreadable run data. */
export function bookKindOfRun(map: Pick<MapDocument, "bookPipeline">): StoredBookKind | undefined {
  const read = readBookPipeline(map);
  return read.kind === "usable" && isStoredBookKind(read.data.kind) ? read.data.kind : undefined;
}
/**
 * The kind of the book being shared, taken from the book tree's own root (`book-kind` on the book root; the only root of an older
 * one-book map). A map with several books keeps each kind on its own tree, so the run's copy (the active book's) is only the answer
 * when the root's note is not available. A `book-kind` this version cannot read is reported as `unreadable`, never as illustrated.
 */
export function bookKindOfSource(source: Pick<ShareSource, "map" | "notes">): {
  kind: StoredBookKind | undefined;
  unreadable: boolean;
} {
  const root = bookRootOf(source.map);
  const note = root ? source.notes?.get(root.id) : undefined;
  if (!note) return { kind: bookKindOfRun(source.map), unreadable: false };
  if (note.bookKindUnreadable) return { kind: undefined, unreadable: true };
  return { kind: isStoredBookKind(note.bookKind) ? note.bookKind : undefined, unreadable: false };
}
