import type { ContentLanguage } from "../i18n";
import { inLanguage } from "../core/steps/_shared/fragments";
import {
  VIDEO_OFF,
  VIDEO_ON,
  VISUAL_AUTO,
  VISUAL_EMBED,
  VISUAL_NONE,
  VIDEO_LOOKUP,
  VISUAL_LOOKUP,
  VISUAL_ON,
  VISUAL_PRESERVE
} from "../core/steps/task/fragments";
import type { TaskContext } from "./types";

/** Whether a reply of this task may carry `visualReferences`: a merge never does, a search-free task does only to pass sources' pictures on (synthesis). */
export function mayReturnVisualReferences(context: TaskContext): boolean {
  if (context.mode === "merge") return false;
  const maySearch = context.researchMode !== "local" && context.mode !== "decompose" && context.visualMode !== "off";
  return maySearch || context.mode === "synthesize";
}

export function visualGuidance(context: TaskContext, language: ContentLanguage): string[] {
  const synthesis = context.mode === "synthesize";
  const maySearch = context.researchMode !== "local" && context.mode !== "decompose" && context.visualMode !== "off";
  const mayReuse = synthesis;
  const instructions: string[] = [];
  // A merge keeps the sources' own images by its step text; the reuse and embed sentences below would say it again, differently.
  if (context.mode === "merge") return [inLanguage(VISUAL_NONE, language)];
  if (!maySearch) {
    instructions.push(inLanguage(VISUAL_NONE, language));
    if (mayReuse) instructions.push(inLanguage(VISUAL_PRESERVE, language));
  } else if (context.lookup) instructions.push(inLanguage(VISUAL_LOOKUP, language));
  else if (context.visualMode === "on") instructions.push(inLanguage(VISUAL_ON, language));
  else instructions.push(inLanguage(VISUAL_AUTO, language));
  if (maySearch || mayReuse) instructions.push(inLanguage(VISUAL_EMBED, language));
  // Videos need the web as images do; they are asked for (or refused) only in a research task, never in a synthesis or merge.
  if (context.researchMode !== "local" && (context.mode ?? "task") === "task" && context.videoMode)
    instructions.push(
      inLanguage(context.videoMode !== "on" ? VIDEO_OFF : context.lookup ? VIDEO_LOOKUP : VIDEO_ON, language)
    );
  return instructions;
}
