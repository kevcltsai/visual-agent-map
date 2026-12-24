import type { MapAiMode, ResearchDepth, ResearchMode, ResearchSwitches, VideoMode, VisualMode } from "../../ai/types";
import type { Settings } from "../../core/repository-settings";
import { t } from "../../i18n";
import type { TaskOptions } from "./modals";

export type { MapAiMode };

/** Kept only to sanitize a stored map file: the map's old `aiMode` value is no longer read or written (2026-12-06). */
export function isMapAiMode(value: unknown): value is MapAiMode {
  return value === "quick" || value === "standard";
}

/**
 * The run-time spec of a research, built once per run by `aiModeOptions`. Whether it is online is `switches.web`; the other
 * web-dependent fields are derived from it there.
 */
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
  // 淺研究 (fast) looks for neither pictures nor videos, whatever the switches say.
  const media = web && depth !== "fast";
  return {
    researchMode: web ? "research" : "local",
    researchDepth: depth,
    visualMode: media && findImages ? "on" : "off",
    videoMode: media && findVideos ? "on" : "off",
    mapAiMode: web ? "standard" : "quick",
    searchOptional: true,
    switches: { web, charts, ...(web && plan ? { plan: true } : {}) }
  };
}

/** 快速研究 pressed by the user: its brief notes get the chart step too and, with `findImages`, pictures of the pages its search found. */
export function briefOptions(options: AiModeOptions, findImages: boolean): AiModeOptions {
  return {
    ...options,
    switches: { ...options.switches, briefCharts: true, ...(findImages ? { briefPictures: true } : {}) }
  };
}

/** The settings the research switches are stored in. */
export type ResearchSettings = Pick<
  Settings,
  "webResearch" | "mapChatFindImages" | "findVideos" | "addDiagramsAfterResearch" | "planThenSearch"
>;
/** `aiModeOptions`' arguments as the settings are now. */
export function researchArgs(settings: ResearchSettings): Parameters<typeof aiModeOptions> {
  return [
    settings.mapChatFindImages,
    settings.findVideos,
    "normal",
    settings.webResearch !== false,
    settings.addDiagramsAfterResearch !== false,
    settings.planThenSearch === true
  ];
}
/** The task context fields of one card's research, from its run's options. */
export function researchContext(
  run: Pick<
    TaskOptions,
    "researchMode" | "researchDepth" | "visualMode" | "videoMode" | "mapAiMode" | "searchOptional" | "switches"
  >,
  charts: boolean
) {
  return {
    researchMode: run.researchMode,
    researchDepth: run.researchDepth,
    visualMode: run.visualMode,
    ...(run.videoMode ? { videoMode: run.videoMode } : {}),
    mapAiMode: run.mapAiMode,
    ...(run.searchOptional ? { searchOptional: true } : {}),
    ...(run.switches ? { switches: run.switches } : {}),
    // "normal" and "deep" follow the diagrams setting (chartEligible); depth "fast" adds charts only for 快速研究 itself (briefCharts),
    // never for the overview of a newly expanded card.
    addCharts: charts && (run.researchDepth !== "fast" || run.switches?.briefCharts === true)
  };
}

/** What each depth of a research gives, as every place that offers both says it; `webResearch`: 上網研究, `mapChatFindImages`: 研究時找圖. */
export const researchDepthHints = ({
  webResearch: web = true,
  mapChatFindImages: images
}: Partial<Pick<ResearchSettings, "webResearch" | "mapChatFindImages">>): { quick: string; full: string } => ({
  quick: t(
    web ? (images ? "ui.research_hint_quick_pictures" : "ui.research_hint_quick") : "ui.research_hint_quick_offline"
  ),
  full: t(web ? "ui.research_hint_full" : "ui.research_hint_full_offline")
});
