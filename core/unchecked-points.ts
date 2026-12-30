import { deepSummaryOf } from "./deep-summary";
import { summaryOwner } from "./detail-ai-hash";
import { pointsFromText } from "./points-from";
import type { Note } from "./repository-note-types";

/**
 * A card with the points of 淺摘要 (core/quick-points.ts): the AI wrote them from what it knows, and nobody looked anything up. Not any more
 * once the card is researched, or once the user wrote in it; a research that failed looked nothing up.
 */
export const hasUncheckedPoints = (note: Note | undefined): boolean =>
  !!note &&
  note.status !== "completed" &&
  !note.detail?.trim() &&
  !note.researchRetrievedAt &&
  // Read from a preview that is on the card, not from what the AI knows.
  !pointsFromText(note) &&
  summaryOwner(note) === "ai" &&
  !!deepSummaryOf(note.summary);
