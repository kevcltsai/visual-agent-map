import { autoFixesOf } from "../../core/book-pipeline/machine";
import { programChapterRaw } from "../../core/book-pipeline/body-integrity";
import type { Drive } from "./book-run-types";

/**
 * Why a write that came back without chapter text failed (it left the card as it was). A chapter the program had written keeps that
 * text: an automatic fix round says the fix failed, the owner's rerun or "fix again" says the rewrite got no text. Anything else
 * (research or notes from before the book, an empty card) is still a chapter without text.
 */
export function noBodyReason(
  drive: Pick<Drive, "stages" | "store" | "rerun">,
  nodeId: string,
  raw: string,
  oldBody: string,
  expanding: boolean
): "no_body" | "fix_no_body" | "rewrite_no_body" {
  const stage = drive.stages.get(nodeId);
  const hadChapter = !!oldBody.trim() && (programChapterRaw(raw) || stage === "written" || stage === "checked");
  if (!hadChapter) return "no_body";
  const autoFix = expanding || (autoFixesOf(drive.store.state, nodeId) > 0 && drive.rerun?.nodeId !== nodeId);
  return autoFix ? "fix_no_body" : "rewrite_no_body";
}
