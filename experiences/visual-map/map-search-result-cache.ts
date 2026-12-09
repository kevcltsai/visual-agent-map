import { layoutOf } from "../../map-layout";
import { supersededAimNodeIds, type MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { searchMap, type MapSearchResult } from "./map-search-bar";

/**
 * Memoizes a map's current search result. Search results are reused while the query,
 * map structure, loaded Note identities, and searchable Note fields remain unchanged.
 */
export class MapSearchResultCache {
  private memo: {
    query: string;
    signature: string;
    notes: {
      note: Note | undefined;
      title: string | undefined;
      summary: string | undefined;
      detail: string | undefined;
    }[];
    result: MapSearchResult;
  } | null = null;

  private readonly bodies = new WeakMap<Note, { summary: string; detail: string; body: string }>();

  get(map: MapDocument | null, notes: ReadonlyMap<string, Note>, query: string): MapSearchResult | null {
    if (!map) return null;
    const direction = layoutOf(map).direction;
    const skip = supersededAimNodeIds(map);
    // Only the inputs to search order and filtering belong in this signature.
    // Canvas decorations and card sizes do not affect matching or traversal.
    const signature = JSON.stringify([
      direction,
      map.nodes.map(node => [node.id, node.parentId, node.x, node.y]),
      [...skip]
    ]);
    const loadedNotes = map.nodes.map(node => notes.get(node.id));
    const memo = this.memo;
    if (
      memo &&
      memo.query === query &&
      memo.signature === signature &&
      memo.notes.length === loadedNotes.length &&
      memo.notes.every((snapshot, index) => {
        const note = loadedNotes[index];
        return (
          snapshot.note === note &&
          snapshot.title === note?.title &&
          snapshot.summary === note?.summary &&
          snapshot.detail === note?.detail
        );
      })
    )
      return memo.result;

    const result = searchMap(
      map.nodes,
      skip,
      id => {
        const note = notes.get(id);
        return { title: note?.title ?? "", body: this.bodyOf(note) };
      },
      query,
      ["down", "up"].includes(direction) ? "x" : "y",
      direction === "balanced"
    );
    this.memo = {
      query,
      signature,
      notes: loadedNotes.map(note => ({
        note,
        title: note?.title,
        summary: note?.summary,
        detail: note?.detail
      })),
      result
    };
    return result;
  }

  private bodyOf(note: Note | undefined): string {
    if (!note) return "";
    const kept = this.bodies.get(note);
    if (kept && kept.summary === note.summary && kept.detail === note.detail) return kept.body;
    const body = `${note.summary}\n${note.detail}`;
    this.bodies.set(note, { summary: note.summary, detail: note.detail, body });
    return body;
  }
}
