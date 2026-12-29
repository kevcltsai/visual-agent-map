import type { ReasoningLevel, ResearchDepth, ResearchMode } from "../../ai/types";
import type { AiModeOptions } from "./ai-mode";

export interface MultiResearchRequest {
  /**
   * Overrides for every started topic. Only the map AI chat sets them (its reply carries the user's "this time" words); the
   * dialog, 全部研究 and "retry with another provider" leave them out, so every topic runs on the quality settings
   * (depth, images, videos, charts) with the web available.
   */
  /** 全部研究 only: the switches as the whole run started with them, so a change while it runs waits for the next one. */
  settled?: AiModeOptions;
  researchMode?: ResearchMode;
  researchDepth?: ResearchDepth;
  /** Search for image references (an override; only meaningful with web search). */
  imageSearch?: boolean;
  /** Map chat only: the user asked for images in words, so every topic must search and place them (visual mode "on", not "auto"). */
  imagesRequired?: boolean;
  /** Map chat only: the user said "not this time" for images, so this batch finds none whatever the setting says (never saved). */
  imagesOff?: boolean;
  /** Map chat only: the user asked for videos in words, so every Standard topic asks for them whatever the setting says (never saved). */
  videosRequired?: boolean;
  /** Map chat only: the user said "not this time" for videos: this batch adds none whatever the setting says (never saved). */
  videosOff?: boolean;
  /** Map chat only: the user's words asked for the text to be compared with its pages once it is written. */
  check?: true;
  /** Map chat only: sentences of the notes the user had looked up again; a rewrite that drops them does not put them back. */
  superseded?: readonly string[];
  /** Map chat only: `requirements` holds nothing but the program's own words (look these sentences up again), so there is no check to answer. */
  noOwnRequest?: true;
  requirements: string;
  /** Model for every started topic, for this batch only (never saved on a topic); undefined keeps each topic's model. */
  model?: string;
  /**
   * The model for every topic without its own, as it was when a chat batch first started: a rerun keeps it. Undefined
   * takes the current model when the batch starts.
   */
  batchModel?: string;
  /** The reasoning level that goes with `batchModel`, kept the same way. */
  batchReasoning?: ReasoningLevel;
  /**
   * A note style (`builtin:<id>` or `file:<name>`) for every started topic, for this batch only (never written to a
   * topic); undefined keeps each topic's own style.
   */
  noteStyle?: string;
  /** Map chat only: the user asked for a whole rewrite, so every started topic is written back "fresh" (backup, then replace) this batch only. */
  rewrite?: boolean;
}
