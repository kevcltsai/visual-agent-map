import type { ReasoningLevel } from "./types";
import type { TaskContext } from "./types";
import { translate, type ContentLanguage } from "../i18n";
import { wantsFullText } from "../core/full-text";

export function normalizeReasoningLevel(value: unknown): ReasoningLevel {
  return value === "auto" || value === "medium" || value === "high" ? value : "low";
}
export function effectiveReasoningLevel(
  context: TaskContext,
  selected: ReasoningLevel
): Exclude<ReasoningLevel, "auto"> {
  if (selected !== "auto") return selected;
  if (context.mode === "synthesize" || context.mode === "merge") return "medium";
  return context.sourceContext && context.sourceContext.length > 6_000 ? "medium" : "low";
}

export function researchGuidance(context: TaskContext, language: ContentLanguage = "zh-TW"): string {
  const depth = translate(
    language,
    context.researchDepth === "fast"
      ? "research.fast"
      : context.researchDepth === "deep"
        ? "research.deep"
        : "research.normal"
  );
  if (context.researchMode === "local") return `${depth} ${translate(language, "research.local")}`;
  const web = `${depth} ${translate(language, "research.web")}`;
  // A standard research or expansion decides by itself whether to search (the judgement rule). A run that must search (argument-map evidence, picture-book author) keeps the required text; helper requests keep the text above.
  const standard = (context.mode ?? "task") === "task";
  if (!standard) return web;
  const judged = `${web} ${translate(language, context.searchOptional ? "research.web_judgement" : "research.web_required")}`;
  // Asked for the original text: the service fetches the raw file the provider opens, so the model is told to open it, not copy it (a search-only run cannot open it).
  return wantsFullText(context) && !context.searchOnly
    ? `${judged} ${translate(language, "research.full_text")}`
    : judged;
}
