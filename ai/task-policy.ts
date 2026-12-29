import type { ReasoningLevel } from "./types";
import { writesForCheck, type TaskContext } from "./types";
import { translate, type ContentLanguage } from "../i18n";
import { wantsFullText } from "../core/full-text";
import { inLanguage } from "../core/steps/_shared/fragments";
import { renderTemplate } from "../core/step-runner";
import { explainGuidance } from "../core/steps/card-question";
import { DEEP_VIEWS, LOOKUP_RULES, SHALLOW_RESEARCH, SHALLOW_SEARCH } from "../core/steps/task/fragments";

export function normalizeReasoningLevel(value: unknown): ReasoningLevel {
  return value === "medium" || value === "high" ? value : "low";
}

/** The searches a 淺研究 may make for its text. */
export const QUICK_SEARCHES = 5;

/** A brief of a card is the 淺研究 (a short note); a pass over reference documents has no length limit. */
export const isLightResearch = (context: Pick<TaskContext, "researchDepth" | "intermediateDetail">): boolean =>
  context.researchDepth === "fast" && !context.intermediateDetail;
/** A card's own research whose depth answers its own question (`ResearchSwitches.depthQuestions`). */
export const answersDepthQuestion = (context: TaskContext): boolean =>
  context.switches?.depthQuestions === true &&
  (context.mode ?? "task") === "task" &&
  context.notePreview === true &&
  !context.intermediateDetail &&
  !context.countRepair;
/**
 * A card's own research that explains the card's summary first (`TaskContext.followSummary`). Not a run in which the model answers
 * from its own knowledge (the web is off): that one may already explain.
 */
export const explainsCard = (context: TaskContext): boolean =>
  context.followSummary === true &&
  (context.mode ?? "task") === "task" &&
  context.notePreview === true &&
  !(context.mapAiMode === "quick" && context.researchMode === "local") &&
  !answersDepthQuestion(context) &&
  !context.intermediateDetail &&
  !context.countRepair;
/**
 * A 淺研究 that looks up and writes in one call. Not with a picture search, videos or the proofread turned on: those need what the
 * look-up hands over, and take the two calls as before.
 */
export const writesWhileSearching = (context: TaskContext): boolean =>
  answersDepthQuestion(context) &&
  isLightResearch(context) &&
  context.researchMode === "research" &&
  context.visualMode !== "on" &&
  context.videoMode !== "on" &&
  !context.lookup &&
  !writesForCheck(context);
/** The sentence that says how deep to go. */
export function researchDepthText(context: TaskContext, language: ContentLanguage): string {
  if (answersDepthQuestion(context))
    return inLanguage(isLightResearch(context) ? SHALLOW_RESEARCH : DEEP_VIEWS, language);
  if (explainsCard(context)) return explainGuidance(language, isLightResearch(context) ? "shallow" : "deep");
  if (isLightResearch(context)) return translate(language, "research.light");
  return translate(
    language,
    context.researchDepth === "fast"
      ? "research.fast"
      : context.researchDepth === "deep"
        ? "research.deep"
        : "research.normal"
  );
}

export function researchGuidance(context: TaskContext, language: ContentLanguage = "zh-TW"): string {
  const depth = researchDepthText(context, language);
  if (context.researchMode === "local") return `${depth} ${translate(language, "research.local")}`;
  // A writing call after a look-up has no web tool: it works from the supplied material and says what was not found.
  if (context.lookup) return `${depth} ${inLanguage(LOOKUP_RULES, language)}`;
  if (writesWhileSearching(context))
    return `${depth}\n${renderTemplate(inLanguage(SHALLOW_SEARCH, language), { searches: String(QUICK_SEARCHES) })}`;
  const web = `${depth} ${translate(language, "research.web")}`;
  // A standard research or expansion decides by itself whether to search (the judgement rule). A run that must search (picture-book author) keeps the required text; helper requests keep the text above.
  const standard = (context.mode ?? "task") === "task";
  if (!standard) return web;
  const rule = !context.searchOptional
    ? "research.web_required"
    : context.switches?.web
      ? "research.web_forced"
      : "research.web_judgement";
  const judged = `${web} ${translate(language, rule)}`;
  // Asked for the original text: the service fetches the raw file the provider opens, so the model is told to open it, not copy it (a search-only run cannot open it).
  return wantsFullText(context) && !context.searchOnly
    ? `${judged} ${translate(language, "research.full_text")}`
    : judged;
}
