import { detailWithoutKept } from "../ai/detail-ledger";
import { isPlaceholder } from "./note-placeholder";

/** What one direct card gives a planned parent's integration: the one rule that every use of "does it have content" shares. */
export type ChildContribution = "full" | "summary" | "detail" | "none";

/**
 * Written in this run: its full text. Otherwise its summary; with no summary its full text (an older note with nothing else
 * to give); with neither, nothing. The kept part of a Detail does not count: the AI does not read it. Whether the parent has anything to integrate, what is sent, the count of notes read as
 * summaries only and the change check of the sources all read this.
 */
export function childContribution(
  note: { summary: string; detail: string },
  writtenInThisRun: boolean
): ChildContribution {
  const detail = detailWithoutKept(note.detail).trim();
  if (writtenInThisRun && detail) return "full";
  const summary = note.summary.trim();
  if (summary && !isPlaceholder(summary)) return "summary";
  return detail ? "detail" : "none";
}
