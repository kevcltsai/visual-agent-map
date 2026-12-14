import type { MapAiMode, ResearchDepth, ResearchMode, ResearchSwitches, VideoMode, VisualMode } from "../../ai/types";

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
  /** A research that finds nothing on the web is kept, never failed or retried. */
  searchOptional: true;
  /** The web and chart switches as this run started with them. */
  switches: ResearchSwitches;
}
/**
 * Everything the task context needs for a research, expansion or brief research. The user has no mode choice; the four
 * research switches decide. Web on (`web`): the research searches. Web off: a local "quick" run from the model's own
 * knowledge, with no images or videos. Every research entry is standard depth (`depth`, "normal" when none is given; only the
 * overview of a newly expanded card passes "fast"), and looks for images (`findImages`) and videos (`findVideos`) as the
 * switches say: "on" or "off", never the AI's own call.
 */
export function aiModeOptions(
  findImages = true,
  findVideos = true,
  depth: ResearchDepth = "normal",
  web = true,
  charts = true,
  plan = false
): AiModeOptions {
  return {
    researchMode: web ? "research" : "local",
    researchDepth: depth,
    visualMode: web && findImages ? "on" : "off",
    videoMode: web && findVideos ? "on" : "off",
    mapAiMode: web ? "standard" : "quick",
    searchOptional: true,
    switches: { web, charts, ...(web && plan ? { plan: true } : {}) }
  };
}
