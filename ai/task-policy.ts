import type { ReasoningLevel } from "./types";
import type { TaskContext } from "./types";
import { translate, type ContentLanguage } from "../i18n";
import { wantsFullText } from "../core/full-text";
import { inLanguage } from "../core/steps/_shared/fragments";
import { LOOKUP_RULES, LOOKUP_RULES_SEARCHED } from "../core/steps/task/fragments";

export function normalizeReasoningLevel(value: unknown): ReasoningLevel {
  return value === "medium" || value === "high" ? value : "low";
}

/** A brief of a card is the 淺研究 (a short note); a pass over reference documents has no length limit. */
export const isLightResearch = (context: Pick<TaskContext, "researchDepth" | "intermediateDetail">): boolean =>
  context.researchDepth === "fast" && !context.intermediateDetail;
/** The sentence that says how deep to go. */
export function researchDepthText(context: TaskContext, language: ContentLanguage): string {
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
  if (context.lookup)
    return `${depth} ${inLanguage(context.lookup.searchedPages ? LOOKUP_RULES_SEARCHED : LOOKUP_RULES, language)}`;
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
