import { layoutOf } from "../../map-layout";
import { supersededAimNodeIds, type MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { searchMap, type MapSearchResult } from "./map-search-bar";
import { mapSignature } from "./layout-preview";

/**
 * Memoizes a map's current search result. Search results are reused while the query,
 * map structure and loaded Note object identities remain unchanged.
 */
export class MapSearchResultCache {
  private memo: {
    query: string;
    signature: string;
    notes: Note[];
    result: MapSearchResult;
  } | null = null;

  private readonly bodies = new WeakMap<Note, { summary: string; detail: string; body: string }>();

  get(map: MapDocument | null, notes: ReadonlyMap<string, Note>, query: string): MapSearchResult | null {
    if (!map) return null;
    const direction = layoutOf(map).direction;
    const signature = `${direction}|${mapSignature(map)}`;
    const loadedNotes = map.nodes.map(node => notes.get(node.id) as Note);
    const memo = this.memo;
    if (
      memo &&
      memo.query === query &&
      memo.signature === signature &&
      memo.notes.length === loadedNotes.length &&
      memo.notes.every((note, index) => note === loadedNotes[index])
    )
      return memo.result;

    const result = searchMap(
      map.nodes,
      supersededAimNodeIds(map),
      id => {
        const note = notes.get(id);
        return { title: note?.title ?? "", body: this.bodyOf(note) };
      },
      query,
      ["down", "up"].includes(direction) ? "x" : "y",
      direction === "balanced"
    );
    this.memo = { query, signature, notes: loadedNotes, result };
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
