import { bookTreeIds, readBookPipeline } from "../../core/book-pipeline/model";
import { cardDepth } from "../../core/card-depth";
import { trustLevel } from "../../core/card-trust";
import { hasUncheckedPoints } from "../../core/unchecked-points";
import { isPlaceholder } from "../../core/note-placeholder";
import type { MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { t } from "../../i18n";
import { TOPIC_KIND_SHAPES } from "../visual-map/topic-kind-shape";
import { treesNamed } from "../visual-map/tree-zones";
import { plainWikilinks } from "./share-build";
import type { LevelsShown } from "./share-levels";
import type { ShareNoteInput } from "./share-format";

/** What the map shows on a card and its note alone does not tell. */
export interface ShownMarks {
  /** topic id -> how many claims its 查不到來源 tag speaks of; a tag the user put away is not in it. */
  unsourced?: ReadonlyMap<string, number>;
  /** Where the reader of the map stood. */
  levels?: LevelsShown;
}
/**
 * How the map draws a card, worked out the way the map does: type, shape, trust, sheets, markers, colour and style. Of the note's
 * records about research and proofreading only what the card shows goes in (a level, a number of sheets, a count), never the record.
 */
export function cardLook(
  note: Note,
  unsourced?: number,
  outOfBook?: string
): Omit<ShareNoteInput, "title" | "summary" | "status"> {
  return {
    ...(note.topicKind ? { kind: note.topicKind } : {}),
    shape: TOPIC_KIND_SHAPES[note.topicKind ?? "topic"].shape,
    trust: trustLevel(note),
    ...(hasUncheckedPoints(note) ? { uncheckedPoints: true as const } : {}),
    ...(unsourced === undefined ? {} : { unsourced }),
    ...(outOfBook ? { outOfBook } : {}),
    depth: cardDepth(note),
    ...(note.topicKind === "hypothesis"
      ? { leaning: note.hypothesisLeaning ?? "undecided", strength: note.hypothesisStrength ?? "none" }
      : {}),
    ...(note.markers?.length ? { markers: note.markers } : {}),
    ...(note.color ? { color: note.color } : {}),
    ...(note.style?.length ? { style: note.style } : {})
  };
}
/** What the map says on a card that the picture book made from it leaves out; undefined for every other card. */
export function outOfBook(
  { map, notes }: { map: MapDocument; notes: ReadonlyMap<string, Note> },
  id: string
): string | undefined {
  if (!map.bookPipeline) return undefined;
  const read = readBookPipeline(map);
  if (read.kind !== "usable") return undefined;
  const left = read.data.leftOut?.[id];
  // A card moved out of the book's tree has no mark on the map either.
  if (!left || !(bookTreeIds(map.nodes, read.data)?.has(id) ?? true)) return undefined;
  const into = left.into ? notes.get(left.into)?.title : undefined;
  return into ? t("ui.book_merged_into_0", plainWikilinks(into)) : t("ui.book_left_out");
}
/** A card that has no conclusion yet shows none on the map. */
export const shownSummary = (note: Note): string => (isPlaceholder(note.summary) ? "" : note.summary);
/** Whether the map draws a named area behind each of its trees. */
export const hasTreeAreas = (map: MapDocument): boolean => treesNamed(map, readBookPipeline(map)?.kind === "usable");
