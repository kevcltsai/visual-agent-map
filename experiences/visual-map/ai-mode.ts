import type { MapAiMode, ResearchDepth, ResearchMode, VisualMode } from "../../ai/types";

export type { MapAiMode };

/** Kept only to sanitize a stored map file: the map's old `aiWebMode` value is no longer read or written (2026-12-06). */
export function isMapAiMode(value: unknown): value is MapAiMode {
  return value === "quick" || value === "standard";
}

export interface AiModeOptions {
  researchMode: ResearchMode;
  researchDepth: ResearchDepth;
  visualMode: VisualMode;
  mapAiMode: MapAiMode;
  /** The web is available, never required: the AI decides whether to search. */
  searchOptional: true;
}

/**
 * Everything the task context needs for a research, expansion or brief research. The user has no web choice any more
 * (D-2026-12-02): the web is always available and the AI decides. A research uses the standard answer format ("normal");
 * the follow-up research of a new subtopic uses the short overview ("fast").
 */
export function aiModeOptions(kind: "research" | "subtopic"): AiModeOptions {
  return {
    researchMode: "research",
    researchDepth: kind === "research" ? "normal" : "fast",
    visualMode: "auto",
    mapAiMode: "standard",
    searchOptional: true
  };
}
