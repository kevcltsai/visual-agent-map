import type { TaskContext } from "../../../ai/types";
import { translate, type ContentLanguage } from "../../../i18n";
import { quickKnowledge } from "../_shared/fragments";

/** Whether the request's detail is written for the reader, so it gets the Obsidian syntax rules and heading levels. */
export function readerFacingDetail(context: TaskContext): boolean {
  return context.mode !== "decompose" && !context.intermediateDetail;
}

/** Whether this request asks for the `preview` field: the opt-in flag, a reader-facing detail, no count repair, no argument-evidence contract. */
export function wantsNotePreview(context: TaskContext): boolean {
  return (
    context.notePreview === true &&
    readerFacingDetail(context) &&
    !context.countRepair &&
    context.responseContract !== "argument-evidence"
  );
}

/** Whether Detail returns only new findings (update mode `top`; a merge has no such mode) and there is an existing note, so the preview is also written from that note. */
export function previewCoversExistingNote(context: TaskContext): boolean {
  return context.updateMode === "top" && context.mode !== "merge" && Boolean(context.detail.trim());
}

/**
 * A Quick map research or expansion (not a helper request, not a count repair, not an intermediate extraction):
 * the model may answer from its own knowledge, so the source-safety and local-research texts are swapped for the Quick ones.
 */
export function isQuickTask(context: TaskContext): boolean {
  return (
    context.mapAiMode === "quick" &&
    context.researchMode === "local" &&
    (context.mode ?? "task") === "task" &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}

/** `researchGuidance` for a Quick task: the depth sentence as usual, then the Quick knowledge rule instead of `research.local`. */
export function quickGuidance(context: TaskContext, language: ContentLanguage): string {
  const depth = translate(
    language,
    context.researchDepth === "fast"
      ? "research.fast"
      : context.researchDepth === "deep"
        ? "research.deep"
        : "research.normal"
  );
  return `${depth} ${quickKnowledge(language)}`;
}

/** A card research that carries the map tree (never a helper request, a count repair or an intermediate extraction). */
export function mapTreeWanted(context: TaskContext): boolean {
  return (
    !!context.mapTree &&
    (context.mode ?? "task") === "task" &&
    !context.responseContract &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}

/**
 * A research whose note may get a picture search afterwards asks where its pictures belong. Never with the user's documents
 * in the request: the slot's words go into a web search.
 */
export function pictureSlotsWanted(context: TaskContext): boolean {
  return (
    context.visualMode === "on" &&
    context.researchMode !== "local" &&
    (context.mode ?? "task") === "task" &&
    !context.searchOnly &&
    !context.sourceContext?.trim() &&
    !context.responseContract &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}

/** The outline-first step of a card research: standard and deep depth, with the map tree. */
export function outlineWanted(context: TaskContext): boolean {
  return mapTreeWanted(context) && context.researchDepth !== "fast";
}
