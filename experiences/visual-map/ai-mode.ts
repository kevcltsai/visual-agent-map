import type { MapAiMode, ResearchDepth, ResearchMode, VideoMode, VisualMode } from "../../ai/types";

export type { MapAiMode };

/** Kept only to sanitize a stored map file: the map's old `aiMode` value is no longer read or written (2026-12-06). */
export function isMapAiMode(value: unknown): value is MapAiMode {
  return value === "quick" || value === "standard";
}

export interface AiModeOptions {
  researchMode: ResearchMode;
  researchDepth: ResearchDepth;
  visualMode: VisualMode;
  videoMode: VideoMode;
  mapAiMode: MapAiMode;
  /** The web is available, never required: the AI decides whether to search. */
  searchOptional: true;
}

/**
 * Everything the task context needs for a research, expansion or brief research. The user has no web or mode choice any
 * (D-2026-12-02): the web is always available and the AI decides. Every research entry, the follow-up research of a new
 * subtopic included, uses the "research depth" setting (`depth`, "normal" when none is given), and looks for images
 * (`findImages`) and videos (`findVideos`) as the "find images/videos when researching" settings say: "on" or "off", never the AI's own call.
 */
export function aiModeOptions(findImages = true, findVideos = true, depth: ResearchDepth = "normal"): AiModeOptions {
  return {
    researchMode: "research",
    researchDepth: depth,
    visualMode: findImages ? "on" : "off",
    videoMode: findVideos ? "on" : "off",
    mapAiMode: "standard",
    searchOptional: true
  };
}
