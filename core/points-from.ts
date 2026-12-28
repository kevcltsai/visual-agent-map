import { sentenceWithList, summaryLead } from "./deep-summary";
import { detailAiHash, pointsHash, pointsStand } from "./detail-ai-hash";
import type { Note } from "./repository-note-types";

/**
 * Frontmatter `points-from`: the points of the Summary were written from the text of the card (core/text-points.ts). It holds the hash of
 * that text and the hash of those points, so it says nothing any more once someone wrote other points.
 */
export const POINTS_FROM_KEY = "points-from";

export const pointsFromMark = (summary: string, detail: string): string =>
  `${detailAiHash(detail)} ${pointsHash(summary)}`;
export const readPointsFrom = (value: unknown): string =>
  typeof value === "string" && /^v1:[0-9a-f]{14} [0-9a-f]{14}$/.test(value) ? value : "";

/** The Summary without points that only say again what the text says: what a book is planned from, and what its pages show. */
export const withoutTextPoints = (note: Pick<Note, "summary" | "detail" | "pointsFrom">): string =>
  pointsFromText(note) ? summaryLead(note.summary) : note.summary;

/** Its points came from its text, and the text is another now. Points the user took out of the file since do not make it one. */
export const textIsAnother = (note: Pick<Note, "detail" | "pointsFrom">): boolean =>
  !!note.pointsFrom && note.pointsFrom.split(" ")[0] !== detailAiHash(note.detail);

/** "now": the points say what the text says; "before": the text was changed after they were written; undefined: they are no such points. */
export function pointsFromText(note: Pick<Note, "summary" | "detail" | "pointsFrom">): "now" | "before" | undefined {
  if (!pointsStand(note) || !sentenceWithList(note.summary)) return undefined;
  return note.pointsFrom!.split(" ")[0] === detailAiHash(note.detail) ? "now" : "before";
}
