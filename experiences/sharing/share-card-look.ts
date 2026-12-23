import { readBookPipeline } from "../../core/book-pipeline/model";
import { cardDepth } from "../../core/card-depth";
import { trustLevel } from "../../core/card-trust";
import { isPlaceholder } from "../../core/note-placeholder";
import type { MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { TOPIC_KIND_SHAPES } from "../visual-map/topic-kind-shape";
import { treesNamed } from "../visual-map/tree-zones";
import type { ShareNoteInput } from "./share-format";

/** How the map draws a card, worked out the way the map does: type, shape, trust, sheets, markers, colour and style. */
export function cardLook(note: Note): Omit<ShareNoteInput, "title" | "summary" | "status"> {
  return {
    ...(note.topicKind ? { kind: note.topicKind } : {}),
    shape: TOPIC_KIND_SHAPES[note.topicKind ?? "topic"].shape,
    trust: trustLevel(note),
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
