import { contentHash } from "./content-hash";
import { sentenceWithList, summaryLead } from "./deep-summary";
import { detailAiHash } from "./detail-ai-hash";
import type { Note } from "./repository-note-types";

/**
 * Frontmatter `points-from`: the points of the Summary were written from the text of the card (core/text-points.ts). It holds the hash of
 * that text and the hash of those points, so it says nothing any more once someone wrote other points.
 */
export const POINTS_FROM_KEY = "points-from";
const pointsHash = (summary: string): string =>
  contentHash((sentenceWithList(summary)?.points ?? []).map(point => point.trim()).join("\n"));

export const pointsFromMark = (summary: string, detail: string): string =>
  `${detailAiHash(detail)} ${pointsHash(summary)}`;
export const readPointsFrom = (value: unknown): string =>
  typeof value === "string" && /^v1:[0-9a-f]{14} [0-9a-f]{14}$/.test(value) ? value : "";

/** The Summary without points that only say again what the text says: what a book is planned from, and what its pages show. */
export const withoutTextPoints = (note: Pick<Note, "summary" | "detail" | "pointsFrom">): string =>
  pointsFromText(note) ? summaryLead(note.summary) : note.summary;

/** "now": the points say what the text says; "before": the text was changed after they were written; undefined: they are no such points. */
export function pointsFromText(note: Pick<Note, "summary" | "detail" | "pointsFrom">): "now" | "before" | undefined {
  const [text, points] = (note.pointsFrom ?? "").split(" ");
  if (!points || !sentenceWithList(note.summary) || points !== pointsHash(note.summary)) return undefined;
  return text === detailAiHash(note.detail) ? "now" : "before";
}
