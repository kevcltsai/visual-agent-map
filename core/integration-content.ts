import type { ReferenceGroup } from "../ai/reference-materials";
import type { RunStyle } from "../ai/note-style-store";
import type { UpdateMode } from "../ai/note-style-recipe";
import type { ContentLanguage } from "../i18n";
import { isPlaceholder } from "./note-placeholder";

/** What one direct card gives a planned parent's integration: the one rule that every use of "does it have content" shares. */
export type ChildContribution = "full" | "summary" | "detail" | "none";

/**
 * Written in this run: its full text. Otherwise its summary; with no summary its full text (an older note with nothing else
 * to give); with neither, nothing. Whether the parent has anything to integrate, what is sent, the count of notes read as
 * summaries only and the change check of the sources all read this.
 */
export function childContribution(
  note: { summary: string; detail: string },
  writtenInThisRun: boolean
): ChildContribution {
  const detail = note.detail.trim();
  if (writtenInThisRun && detail) return "full";
  const summary = note.summary.trim();
  if (summary && !isPlaceholder(summary)) return "summary";
  return detail ? "detail" : "none";
}

/**
 * The options a chat integration runs with: what the integration dialog hands over when its fields are left as they come up
 * (no web search or images, the full content of the subtopics, no template or tone chosen, no extra requirements). An
 * integration is always Quick (no web search; D-2026-10-229). The user picks no sources in the chat; the map's own data
 * sources (`referenceGroups`, read by the caller) go in as they do for a research (the owner overturned the old rule that
 * an integration reads none). `synthesisTitle` is the new topic's name and only a multi-select integration has one. Pure,
 * so a test can hold it against the real dialog.
 */
export function chatSynthesisOptions(input: {
  outputLanguage: ContentLanguage;
  synthesisTitle?: string;
  referenceGroups?: ReferenceGroup[];
}) {
  return {
    synthesisContent: "full" as const,
    referenceGroups: input.referenceGroups ?? [],
    outputLanguage: input.outputLanguage,
    requirements: "",
    researchMode: "local" as const,
    researchDepth: "normal" as const,
    visualMode: "off" as const,
    ...(input.synthesisTitle !== undefined ? { synthesisTitle: input.synthesisTitle } : {})
  };
}
/**
 * The update mode of an integration: a note style that does not set one (the kind's built-in default, or an old topic's implicit
 * style) integrates as a whole rewrite, so the old Detail is not carried forward; a style the user chose runs as it says.
 */
export function integrationUpdateMode(run: Pick<RunStyle, "updateMode" | "recipe">): UpdateMode {
  const unset = run.recipe.implicit === true || (run.recipe.source === "kind" && run.recipe.ref.startsWith("builtin:"));
  return run.updateMode === "merge" && unset ? "fresh" : run.updateMode;
}
