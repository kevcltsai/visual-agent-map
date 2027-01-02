import { movedPaths } from "../../core/moved-paths";
import { bookScopeNodes, bookScopeRoot } from "../../core/book-tree";
import { closeBook } from "../../core/book-pipeline/books";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { t } from "../../i18n";
import { descendants, type MapNode } from "../../map-graph";
import { clone, removeRelationsForTopics, type MapDocument } from "../../map-model";
import { sayCited } from "./cited-notice";
import { bracketsOver, wordsOf } from "./branch-marks";
import { type SummaryItem } from "./canvas-items";
import { BookPipelineRunError } from "./book-pipeline-run-error";
import type { TopicRemovalHost } from "./topic-removal";

/** What taking a given-up book off the map needs from the map view. */
export type BookTreeRemovalHost = Pick<
  TopicRemovalHost,
  "app" | "session" | "plugin" | "mapWrite" | "selection" | "crossMapPaste" | "aiWriting"
>;

/** Which cards leave the map with the book, and the research cards someone hung under it, each with the parent it goes to. */
export interface BookTreeRemoval {
  leave: MapNode[];
  stay: Map<string, string | null>;
}

/**
 * The cards that leave when a book is given up: its whole tree, chapters the user added or edited included (their notes are kept in
 * Unassigned). A research card the book was made from (the far end of a "derived from" link) is not the book's: moved under the book by
 * hand, it goes back beside the research with everything below it. Null when the book has no tree of its own beside another one: those
 * cards are the user's only map, and giving up only ends the run. Pure.
 */
export function bookTreeRemoval(
  map: Pick<MapDocument, "nodes" | "topicRelations" | "bookPipeline" | "activeBookId">
): BookTreeRemoval | null {
  const book = bookScopeNodes(map);
  const root = bookScopeRoot(map);
  if (!root || root.treeKind !== "book" || book.length === map.nodes.length) return null;
  const inBook = new Set(book.map(node => node.id));
  const links = (map.topicRelations ?? []).filter(link => link.kind === "derives_from" && inBook.has(link.from));
  const topic = links.find(link => link.from === root.id)?.to;
  const home = topic && !inBook.has(topic) ? topic : null;
  const research = new Set(links.map(link => link.to).filter(id => inBook.has(id) && id !== root.id));
  const kept = new Set([...research].flatMap(id => [id, ...descendants(map.nodes, id)]));
  const stay = new Map<string, string | null>();
  // Only the top card of each kept branch moves; what hangs below it comes along.
  for (const node of book)
    if (research.has(node.id) && !(node.parentId && kept.has(node.parentId))) stay.set(node.id, home);
  return { leave: book.filter(node => !kept.has(node.id)), stay };
}

/**
 * Takes the given-up book's tree off the open map and its run out of Map.md, as one undo step: undo brings back the cards, their
 * notes as they were and the stopped run. No note is written or deleted; each goes to Unassigned. False (nothing written) when the
 * open map is another one, holds another run, or the book has no tree of its own. The caller holds the write queue.
 */
export async function removeBookTree(host: BookTreeRemovalHost, mapPath: string, runId: string): Promise<boolean> {
  const session = host.session();
  const open = session.map;
  if (!open || !movedPaths.same(session.path, mapPath) || !bookTreeRemoval(open)) return false;
  const repo = host.plugin().repo;
  const parkFolder = repo.topicFolder(mapPath, "Unassigned");
  // The cards as saved now: the notes to park are named before the map edit runs.
  const saved = await repo.readMap(mapPath);
  const removal = bookTreeRemoval(saved);
  const run = readBookPipeline(saved);
  if (!removal || run.kind !== "usable" || run.data.runId !== runId || session.map?.id !== saved.id) return false;
  if (removal.leave.some(node => host.aiWriting?.(node))) throw new BookPipelineRunError("blocked");
  const gone = new Set(removal.leave.map(node => node.id));
  const tx = host.mapWrite().beginMapTransaction();
  // A card whose note file is already gone is only taken off the map: there is nothing to park.
  for (const node of removal.leave)
    if (host.app().vault.getAbstractFileByPath(node.path)) tx.park(node.path, parkFolder, saved.id, "unassigned");
  let left: SummaryItem[] = [];
  const entry = await tx
    .editMap(mapPath, map => {
      const was = clone(map);
      map.nodes = map.nodes
        .filter(node => !gone.has(node.id))
        .map(node => (removal.stay.has(node.id) ? { ...node, parentId: removal.stay.get(node.id) ?? null } : node));
      removeRelationsForTopics(map, gone);
      left = host.crossMapPaste().carryMarks(map, was);
      // A bracket over chapters only has no card left to stand over: what the user wrote on it stays as a text block.
      const alone = bracketsOver(was, gone);
      host.crossMapPaste().keepWords(map, wordsOf(was, alone, map));
      left.push(...alone);
      host.crossMapPaste().dropTextLinks(map, gone);
      closeBook(map);
    })
    .commit({ label: t("ui.book_abandon") });
  host.selection().afterRemove();
  session.history.push(entry);
  host.crossMapPaste().sayLeft(left);
  const titles = removal.leave.map((node): [string, string] => [
    node.id,
    session.notes.get(node.id)?.title ?? node.path
  ]);
  await host.mapWrite().refreshAfterSavedChange();
  sayCited(host.plugin(), { id: saved.id, path: mapPath }, new Map(titles), entry);
  return true;
}
