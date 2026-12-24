import { readBookPipeline } from "../../core/book-pipeline/model";
import { cardDepth } from "../../core/card-depth";
import { trustLevel } from "../../core/card-trust";
import { isPlaceholder } from "../../core/note-placeholder";
import type { MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { TOPIC_KIND_SHAPES } from "../visual-map/topic-kind-shape";
import { treesNamed } from "../visual-map/tree-zones";
import type { ShareNoteInput } from "./share-format";

/** What the map shows on a card and its note alone does not tell. */
export interface ShownMarks {
  /** topic id -> how many claims its 查不到來源 tag speaks of; a tag the user put away is not in it. */
  unsourced?: ReadonlyMap<string, number>;
}
/**
 * How the map draws a card, worked out the way the map does: type, shape, trust, sheets, markers, colour and style. Of the note's
 * records about research and proofreading only what the card shows goes in (a level, a number of sheets, a count), never the record.
 */
export function cardLook(note: Note, unsourced?: number): Omit<ShareNoteInput, "title" | "summary" | "status"> {
  return {
    ...(note.topicKind ? { kind: note.topicKind } : {}),
    shape: TOPIC_KIND_SHAPES[note.topicKind ?? "topic"].shape,
    trust: trustLevel(note),
    ...(unsourced === undefined ? {} : { unsourced }),
    depth: cardDepth(note),
    ...(note.topicKind === "hypothesis"
      ? { leaning: note.hypothesisLeaning ?? "undecided", strength: note.hypothesisStrength ?? "none" }
      : {}),
    ...(note.markers?.length ? { markers: note.markers } : {}),
    ...(note.color ? { color: note.color } : {}),
    ...(note.style?.length ? { style: note.style } : {})
  };
}
/** A card that has no conclusion yet shows none on the map. */
export const shownSummary = (note: Note): string => (isPlaceholder(note.summary) ? "" : note.summary);
/** Whether the map draws a named area behind each of its trees. */
export const hasTreeAreas = (map: MapDocument): boolean => treesNamed(map, readBookPipeline(map)?.kind === "usable");
