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
  plan = false,
  questions = false
): AiModeOptions {
  // A brief one (fast) looks for neither pictures nor videos here; 快速研究 adds what the user turned on (`quickOptions`).
  const media = web && depth !== "fast";
  return {
    researchMode: web ? "research" : "local",
    researchDepth: depth,
    visualMode: media && findImages ? "on" : "off",
    videoMode: media && findVideos ? "on" : "off",
    mapAiMode: web ? "standard" : "quick",
    searchOptional: true,
    switches: { web, charts, ...(web && plan ? { plan: true } : {}), ...(questions ? { depthQuestions: true } : {}) }
  };
}

/** The settings 快速研究 follows. */
export type QuickSettings = Pick<
  Settings,
  "webResearch" | "quickFindImages" | "quickFindVideos" | "quickProof" | "depthQuestions"
>;
/**
 * 快速研究 started by the user, from anywhere: text, charts and the pictures of the pages its search found, plus what they turned on
 * in the chat's ⚙ (a picture search, videos, the proofread). `noPictures`: they asked for none this time.
 */
export function quickOptions(settings: QuickSettings, noPictures = false): AiModeOptions {
  const web = settings.webResearch !== false;
  const options = aiModeOptions(false, false, "fast", web, true, false, settings.depthQuestions === true);
  return {
    ...options,
    visualMode: web && settings.quickFindImages && !noPictures ? "on" : "off",
    videoMode: web && settings.quickFindVideos ? "on" : "off",
    switches: {
      ...options.switches,
      briefCharts: true,
      ...(noPictures ? {} : { briefPictures: true }),
      ...(web && settings.quickProof ? { briefProof: true } : {})
    }
  };
}

/** The settings the research switches are stored in. */
export type ResearchSettings = Pick<
  Settings,
  "webResearch" | "mapChatFindImages" | "findVideos" | "addDiagramsAfterResearch" | "planThenSearch" | "depthQuestions"
>;
/** `aiModeOptions`' arguments as the settings are now. */
export function researchArgs(settings: ResearchSettings): Parameters<typeof aiModeOptions> {
  return [
    settings.mapChatFindImages,
    settings.findVideos,
    "normal",
    settings.webResearch !== false,
    settings.addDiagramsAfterResearch !== false,
    settings.planThenSearch === true,
    settings.depthQuestions === true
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

/** What each depth of a research gives, as every place that offers both says it. The quick one names what the user turned on. */
export function researchDepthHints(settings: Partial<QuickSettings>): { quick: string; full: string } {
  if (settings.webResearch === false)
    return { quick: t("ui.research_hint_quick_offline"), full: t("ui.research_hint_full_offline") };
  const added = [
    ...(settings.quickFindImages ? [t("ui.research_hint_quick_find_images")] : []),
    ...(settings.quickFindVideos ? [t("ui.research_hint_quick_find_videos")] : []),
    ...(settings.quickProof ? [t("ui.research_hint_quick_proof")] : [])
  ];
  return { quick: [t("ui.research_hint_quick_pictures"), ...added].join(""), full: t("ui.research_hint_full") };
}
