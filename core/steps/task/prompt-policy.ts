import { deepSummaryOf } from "../../deep-summary";
import { conclusionBase, type ConclusionBase } from "../../conclusion-base";
import { conclusionExamples } from "../../summary-examples";
import { writesForCheck, type TaskContext } from "../../../ai/types";
import { SUMMARY_LIMIT, summaryWidth } from "../../../ai/result-utils";
import { researchDepthText, writesWhileSearching } from "../../../ai/task-policy";
import type { ContentLanguage } from "../../../i18n";
import { quickKnowledge } from "../_shared/fragments";

/** Whether the request's detail is written for the reader, so it gets the Obsidian syntax rules and heading levels. */
export function readerFacingDetail(context: TaskContext): boolean {
  return !context.intermediateDetail;
}

/** Whether this request asks for the `preview` field: the opt-in flag, a reader-facing detail, no count repair. */
export function wantsNotePreview(context: TaskContext): boolean {
  return context.notePreview === true && readerFacingDetail(context) && !context.countRepair;
}

/** Whether the reply writes the points on the right of the card (core/card-points-reply.ts). */
export const cardPointsWanted = (context: TaskContext): boolean =>
  context.cardPoints === true && wantsNotePreview(context);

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
  const depth = researchDepthText(context, language);
  return `${depth} ${quickKnowledge(language)}`;
}

/** A card research that carries the map tree (never a helper request, a count repair or an intermediate extraction). */
export function mapTreeWanted(context: TaskContext): boolean {
  return (
    !!context.mapTree && (context.mode ?? "task") === "task" && !context.countRepair && !context.intermediateDetail
  );
}

/** What the cards next to this one say, for a research that opens pages. A 淺研究 promises one quick round, not two sides. */
export const nearCardsWanted = (context: TaskContext): boolean =>
  !!context.nearCards && mapTreeWanted(context) && context.researchMode !== "local" && context.researchDepth !== "fast";

/**
 * A 淺研究 that looks up and writes in one call cannot choose from the pictures of its pages: nobody has read them yet. It says where
 * a picture belongs, and the program looks for it on the pages the note cites.
 */
const foundPageSlots = (context: TaskContext): boolean =>
  writesWhileSearching(context) && context.switches?.briefPictures === true;

/**
 * A research whose note may get a picture search afterwards asks where its pictures belong. Never with the user's documents
 * in the request: the slot's words go into a web search.
 */
export function pictureSlotsWanted(context: TaskContext): boolean {
  return (
    (context.visualMode === "on" || foundPageSlots(context)) &&
    context.researchMode !== "local" &&
    (context.mode ?? "task") === "task" &&
    !context.searchOnly &&
    !context.sourceContext?.trim() &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}

/** The look-up brought pictures of its source pages: the writer may choose from them. */
export function pagePicturesWanted(context: TaskContext): boolean {
  return (
    !!context.lookup?.pagePictures?.length &&
    (context.mode ?? "task") === "task" &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}

/**
 * The summary a card's own research or integration starts from. A planned run gets it too: that its planner has read every summary
 * does not tell the writer, who gets only the questions and points, what to keep or correct.
 */
export function summaryBase(context: TaskContext): ConclusionBase | undefined {
  return ["task", "synthesize"].includes(context.mode ?? "task") && wantsNotePreview(context)
    ? conclusionBase(context.summary ?? "", (context.updateMode ?? "merge") === "merge" ? context.detail : "")
    : undefined;
}
/** A card's own research or integration that carries a request of the user's: the request may be to check the cards. */
export const checkAnswerWanted = (context: TaskContext): boolean =>
  context.extraRequest === true && ["task", "synthesize"].includes(context.mode ?? "task") && wantsNotePreview(context);
/** Only a run with web material can say that it found nothing about a sentence. */
export const unfoundWanted = (context: TaskContext): boolean => !!context.lookup || context.researchMode !== "local";

/**
 * The 詳細摘要 a research or integration of its card keeps up to date instead of replacing it with one sentence: "points" (the
 * older form, a sentence and a list) or "paragraph" (today's form: longer than any one-sentence summary may be, its examples aside). The paragraph
 * only for a card's own run, which asks for the preview: a picture book's chapter may have a long summary that is none.
 */
export function deepSummaryForm(context: TaskContext): "points" | "paragraph" | undefined {
  if (!["task", "synthesize"].includes(context.mode ?? "task") || context.countRepair || context.intermediateDetail)
    return undefined;
  const summary = context.summary ?? "";
  if (deepSummaryOf(summary)) return "points";
  return wantsNotePreview(context) && summaryWidth(summary) > SUMMARY_LIMIT && !conclusionExamples(summary).length
    ? "paragraph"
    : undefined;
}
/** A research or integration of a card that has a 詳細摘要: the reply keeps its form. */
export const deepSummaryWanted = (context: TaskContext): boolean => deepSummaryForm(context) !== undefined;

/** The outline-first step of a card research: standard and deep depth, with the map tree. Not when the look-up already drafted the outline: two would compete. */
export function outlineWanted(context: TaskContext): boolean {
  return mapTreeWanted(context) && context.researchDepth !== "fast" && !context.lookup?.outlined;
}

/**
 * A standard or deep web research of a card asks for the page sentence each cited page rests on (`sourceQuotes`), written down when
 * it cites. The proofread checks every one word for word against the page the program fetched itself. A quick research counts when the user had it proofread, else it opens no page,
 * a look-up-based writer has no web and no page text (the look-up call asks instead: `research-lookup`, which opens the pages and hands the sentences on to `AiResult.sourceQuotes`), a search-only run has no page text, and local research cites no web page: none of them asks.
 */
export function sourceQuotesWanted(context: TaskContext): boolean {
  return (
    context.researchMode === "research" &&
    writesForCheck(context) &&
    (context.mode ?? "task") === "task" &&
    !context.searchOnly &&
    !context.lookup &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}

/** A web research that is proofread (standard, deep, or quick with 「寫完自動核對」; a look-up-based writer too) asks for `claims`: each checkable statement tagged as quoted from a page or worked out of page numbers; the program checks them against the pages it fetched. */
export function claimsWanted(context: TaskContext): boolean {
  return (
    context.researchMode === "research" &&
    writesForCheck(context) &&
    (context.mode ?? "task") === "task" &&
    !context.searchOnly &&
    !context.countRepair &&
    !context.intermediateDetail
  );
}
