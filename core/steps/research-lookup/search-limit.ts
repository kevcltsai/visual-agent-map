import { isLightResearch, QUICK_SEARCHES } from "../../../ai/task-policy";
import { writesForCheck, type TaskContext } from "../../../ai/types";
import type { ResearchLookupRequest } from "./step";

/** The searches a 快速研究 may make for its text; one more when it also looks for videos. */
export const quickSearches = (videos: boolean): number => QUICK_SEARCHES + (videos ? 1 : 0);

/** Claude is held to `maxSearches`; Codex is told to stop once it made `searchBudget` (0: no limit). */
const controls = (limit: number | undefined): { searchBudget: number; maxSearches?: number } =>
  limit ? { maxSearches: limit, searchBudget: limit } : { searchBudget: 0 };

/** The most searches the program lets this look-up make; undefined: no limit (a full one in which the AI opens the pages itself). */
export const searchLimit = (
  request: Pick<ResearchLookupRequest, "searchOnly" | "researchDepth" | "videos" | "searches">
): number | undefined =>
  request.searchOnly && request.researchDepth === "fast" ? quickSearches(!!request.videos) : request.searches;

export const lookupSearches = (request: Parameters<typeof searchLimit>[0], web: boolean): ReturnType<typeof controls> =>
  controls(web ? searchLimit(request) : undefined);

/** A writing call: it goes online itself when nothing was looked up before it, and a 快速研究 keeps its limit there too. */
export const ownSearches = (context: TaskContext, withLookup: boolean): ReturnType<typeof controls> =>
  controls(
    !withLookup && context.searchOptional && context.researchMode !== "local" && isLightResearch(context)
      ? quickSearches(context.videoMode === "on")
      : undefined
  );

/** Whether the pages a search named are listed at the end of the note. The proofread compares each sentence with the link beside it, so there they stay with their sentences. */
export const listsPages = (context: TaskContext): boolean => !isLightResearch(context) || !writesForCheck(context);
