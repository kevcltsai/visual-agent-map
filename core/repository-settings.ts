import type { ClaudePayer } from "./claude-payer";
import type { UiLanguage } from "../i18n";
import type { ReasoningLevel } from "../ai/types";
import type { ModelSettingsBackup } from "./model-settings-migration";
import { FALLBACK_MODEL } from "../ai/model-resolution";
import type { PromptPreset } from "../ai/prompt-presets";
import type { StyleKind } from "../ai/note-style-recipe";
import type { DetailTemplate } from "../ai/detail-templates";
import { clampMapChatWidth, MAP_CHAT_WIDTH_DEFAULT } from "./map-chat-layout";
import type { PageReading } from "./page-lookup";
import type { FeedbackState } from "./feedback/invitation";
import { builtinPlainTemplates, type PlainTemplate } from "./plain-language/templates";
import type { FirstTasks } from "./feature-guide";
import { normalizeBeginnerGuide, type BeginnerGuideState } from "./beginner-guide";

/** Minutes offered for the AI task time limit; 3 is the default. */
export const AI_TASK_TIMEOUT_CHOICES = [3, 5, 10, 20, 30] as const;
/** Choices of the "most AI calls in one automatic run" setting (map chat auto-apply, picture-book floor). */
export const MAX_AUTO_CALLS_CHOICES = [100, 300, 600, 1000] as const;

/** Reading sizes of a VAM note (the "Aa" view action): a factor on the note text size; 1 is the default. */
export const READING_SCALES = [0.9, 1, 1.15, 1.3] as const;

export interface Settings {
  /** Models of the picture-book pipeline's three roles (model ids as in `cliModel`). */
  bookPlanModel: string;
  bookWriteModel: string;
  bookImageModel: string;
  bookProofModel: string;
  /** Each card's note links to the card above it, so Obsidian's graph shows the tree; each map says for itself (core/map-page.ts). */
  parentLinks: boolean;
  /** Save every map AI conversation as a record file in the map folder (on by default since 2026-12-23). */
  mapChatRecords: boolean;
  /** The user turned {@link mapChatRecords} on or off. Older versions saved their default, off, without this. */
  mapChatRecordsChosen?: boolean;
  /** Layout menu switch: folding or unfolding a card re-arranges the whole map and centres on that card (off by default). */
  autoTidyOnFold: boolean;
  detailTemplates: DetailTemplate[];
  defaultDetailTemplateId?: string;
  /** Workspace default note style: `style:<file name>`, an old template id, or a built-in style id. Absent = defaultDetailTemplateId. */
  defaultNoteStyleId?: string;
  /** The style each kind uses (a style ref); a kind with no entry uses its built-in style. Read only until the settings page writes it. */
  noteStyleByKind?: Partial<Record<StyleKind, string>>;
  /** The global voice and format (part refs); a missing key is the built-in default (academic, standard). */
  noteStyleDefaults?: { voice?: string; format?: string };
  /** The marker of the conversion to the recipe model, and the old id -> new ref table that implicit styles read. */
  noteStyleRecipe?: {
    migrated: 1;
    mapsNotified?: true;
    legacy?: { templates: Record<string, string>; tones: Record<string, string> };
  };
  /** Unsent AI card prompts saved by the removed editor; carried through saves so they stay retrievable. */
  livingEditorDrafts?: unknown;
  /** The note style folder; written when the user first creates it. Absent = `<workspace>/<localized name>`. */
  noteStylesFolder?: string;
  /** Old custom template id -> the style file it was exported to (with ".md"). */
  noteStyleFiles?: Record<string, string>;
  /** Custom tone/outline presets; built-ins live in ai/prompt-presets.ts. Absent = none. */
  promptPresets?: PromptPreset[];
  /** The 語氣範本 the tab dialog offers, in order; edited on the settings page. Not saved = the built-ins in the interface language. */
  plainTemplates: PlainTemplate[];
  language: UiLanguage;
  workspaceFolder: string;
  /** Legacy container (pre-0.19): maps here stay openable; new maps go to mindMapsFolder / aimFolder. */
  topicsFolder: string;
  mindMapsFolder: string;
  aimFolder: string;
  notesFolder: string;
  mapsFolder: string;
  mapId: string;
  codexPath: string;
  claudePath: string;
  claudePayer: ClaudePayer;
  /** The API key's name in Obsidian's secret storage, never the key. */
  claudeApiKeySecret: string;
  /** The one AI model: chat, tree, outlines, notes and everything else. Chosen in the chat box only. The key keeps its first name so a saved choice carries over. */
  cliModel: string;
  /** Set once the owner picks a model in the chat box; without it, a Claude-only install may switch the default model to Claude Sonnet. */
  cliModelChosen?: boolean;
  /** Width in pixels of the map AI chat's side window (280 to 560); remembered between sessions. */
  mapChatWidth: number;
  /** Whether the side window was open when the map was last used; remembered between sessions. */
  mapChatOpen: boolean;
  /** The chat's switch "AI changes to a picture": show a preview first, or apply at once. Remembered between sessions. */
  mapChatImageMode: "preview" | "direct";
  /** The research switch "web research" (on the map): on, every research searches the web; off, no AI action uses the web. On by default. */
  webResearch: boolean;
  /** The research switch "find images" (on the map; it began as the chat's switch, so the key stays): every Standard research looks for pictures. On by default. */
  mapChatFindImages: boolean;
  /** The research switch "find videos" (on the map): a Standard research asks for 1–2 YouTube videos it opened; off drops new video embeds. On by default. */
  findVideos: boolean;
  /** What a quick research does besides text and charts, each chosen by the user in the map chat's ⚙ and remembered. Off by default: exploring stays fast. */
  quickFindImages: boolean;
  quickFindVideos: boolean;
  quickProof: boolean;
  /**
   * How a full research reads web pages. Absent: the AI opens them. No control on the screen: `half` compares the two ways on real
   * cards before one of them stays, and the owner's word starts that.
   */
  pageReading?: PageReading;
  /**
   * Whether a researched note is written by the writing rules all products share (core/steps/_shared/writing-core). Not on the settings
   * page and not on by itself: it waits for its comparison with real AI (vam-ai-team research/2026-12-26-writing-core-notes).
   */
  writingCore?: true;
  /**
   * Whether 淺研究 and 深度研究 each answer their own question (`ResearchSwitches.depthQuestions`). Not on the settings page and off:
   * it waits for its comparison with real AI on cards nobody has seen (vam-ai-team research/2026-12-28-depth-questions).
   */
  depthQuestions?: true;
  /**
   * Whether 淺研究, 深度研究 and 展開 start from the card's summary: explained first, then what was found (core/steps/card-question). On,
   * after the owner read two notes a real AI wrote with it (vam-ai-team decisions/2026-12-29-readable-cards.md); not on the settings page.
   */
  followSummary: boolean;
  /** 「先做企劃再查」: every research lists each card's points first and looks them up one by one. Off by default. */
  planThenSearch: boolean;
  /** The most 字 a 深摘要 takes: a ceiling the AI may stay well under. One value for every map. */
  deepSummaryMax: number;
  /** The one reasoning level that goes with `cliModel` (the key keeps its first name). */
  cliReasoning: ReasoningLevel;
  /** The model settings as they were before they became one model and one level; written once, never read by the app. */
  modelSettingsBackup?: ModelSettingsBackup;
  /** Wall-clock limit for one AI task that sets no limit of its own (map chat, topic chat, …): one of AI_TASK_TIMEOUT_CHOICES minutes. */
  aiTaskTimeoutMinutes: number;
  /** Default of the short-research box in the outline-import window (an import can still change it). Off by default. */
  autoShortResearch: boolean;
  /**
   * After the AI chat built a map, one more AI call writes what the cards below show on the cards above them. Not on the settings page and
   * not on by itself: it waits for its test with real AI (vam-ai-team decisions/2026-12-24-conclusion-says-point.md).
   */
  parentConclusions?: true;
  /** After the AI chat made cards, points are written beside the sentence of each (experiences/visual-map/quick-points.ts). */
  quickPoints: boolean;
  /** The most AI calls one automatic run may use: one of MAX_AUTO_CALLS_CHOICES (map chat auto-apply segment, floor of a picture book's call cap). */
  maxAutoCalls: number;
  /** One of READING_SCALES: the factor the "Aa" view action puts on VAM note text. */
  readingScale: number;
  previewSize?: "small" | "medium" | "large";
  previewScale: number;
  models: string;
  migrated: boolean;
  structureVersion: number;
  /** The `#` that older versions wrote into cards as tags nobody asked for were gone through once. */
  noteTagsRepaired: boolean;
  codexUsageNoticeSeen: boolean;
  claudeUsageNoticeSeen: boolean;
  aiExchangeLoggingEnabled: boolean;
  /** Illustrated books whose share file opens on the mind map; a book not listed opens on the reading page. */
  shareOpenMapIds?: string[];
  markdownSelectionAiAutoOpen: boolean;
  /** Add diagrams after research (default on): the chart step after a note or an AIM conclusion is written. */
  addDiagramsAfterResearch: boolean;
  workspaceInitialized: boolean;
  canvasHintSeen: boolean;
  /** The reference hints the user closed (core/closed-hints.ts): they do not come back. */
  closedHints: string[];
  /** The features whose explanation was opened or cleared, by their fixed names (core/feature-guide.ts). Never shortened. */
  guideSeen: string[];
  /** The first tasks: only somebody who installs VAM for the first time has them ("on"), until all are done or they are closed. */
  firstTasks: FirstTasks;
  /** Folders of the mind maps the user deleted and whose notes stayed: no map is missing there. */
  deletedMaps: string[];
  /** The marks the user has closed the map legend on (LEGEND_MARKS); 0: never closed, so it still opens by itself. */
  legendSeen: number;
  /** The details under the line of an AI run are open (the user's last choice, for every map). */
  runDetailsOpen: boolean;
  /** How maps are looked at: one level at a time, or every card with its summary. The way used last counts for every map. */
  mapView: "levels" | "all";
  /** How an open card and the whole map look while reading: one page from top to bottom, or the look before 2026-12-24. */
  readingLook: "page" | "tabs";
  /** The opening screen: the example line was closed; a question kept until an AI is connected. */
  beginnerGuide: BeginnerGuideState;
  /** Fingerprint of the recovery files the startup notice already reported; absent when none were left. */
  reportedRecoveryFiles?: string;
  /** What this device remembers about inviting to the feedback survey; never sent. */
  feedback?: FeedbackState;
}
const BOOK_PLAN_MODEL = "claude:sonnet";
const BOOK_WRITE_MODEL = "claude:opus";
const BOOK_IMAGE_MODEL = "claude:haiku";
/** The AI proofread model when none is set: not the author's own model and not weaker (opus: sonnet, sonnet: opus, haiku or unknown: sonnet). */
export function defaultProofModel(authorModel: string): string {
  return authorModel.includes("sonnet") ? "claude:opus" : "claude:sonnet";
}
const BOOK_PROOF_MODEL = defaultProofModel(BOOK_WRITE_MODEL);
/** The range the user may set {@link Settings.deepSummaryMax} to. */
export const DEEP_SUMMARY_MAX_RANGE = { min: 50, max: 250 } as const;

export const DEFAULT_SETTINGS: Settings = {
  detailTemplates: [],
  promptPresets: [],
  plainTemplates: builtinPlainTemplates("en"),
  language: "en",
  workspaceFolder: "Agent Workspace",
  topicsFolder: "Agent Workspace/Topics",
  mindMapsFolder: "Agent Workspace/Mind Maps",
  aimFolder: "Agent Workspace/AIM",
  notesFolder: "Agent Workspace/Nodes",
  mapsFolder: "Agent Workspace/Maps",
  mapId: "default",
  codexPath: "codex",
  claudePath: "claude",
  claudePayer: "account",
  claudeApiKeySecret: "",
  cliModel: FALLBACK_MODEL,
  mapChatWidth: MAP_CHAT_WIDTH_DEFAULT,
  mapChatOpen: true,
  mapChatImageMode: "preview",
  webResearch: true,
  mapChatFindImages: true,
  findVideos: true,
  quickFindImages: false,
  quickFindVideos: false,
  quickProof: false,
  quickPoints: true,
  followSummary: true,
  planThenSearch: false,
  deepSummaryMax: 200,
  parentLinks: false,
  mapChatRecords: true,
  autoTidyOnFold: false,
  bookPlanModel: BOOK_PLAN_MODEL,
  bookWriteModel: BOOK_WRITE_MODEL,
  bookImageModel: BOOK_IMAGE_MODEL,
  bookProofModel: BOOK_PROOF_MODEL,
  cliReasoning: "low",
  aiTaskTimeoutMinutes: 3,
  autoShortResearch: false,
  maxAutoCalls: 300,
  readingScale: 1,
  previewScale: 120,
  models: "",
  migrated: false,
  structureVersion: 2,
  noteTagsRepaired: true,
  codexUsageNoticeSeen: false,
  claudeUsageNoticeSeen: false,
  aiExchangeLoggingEnabled: false,
  markdownSelectionAiAutoOpen: true,
  addDiagramsAfterResearch: true,
  workspaceInitialized: false,
  canvasHintSeen: false,
  closedHints: [],
  guideSeen: [],
  firstTasks: "off",
  deletedMaps: [],
  legendSeen: 0,
  runDetailsOpen: false,
  mapView: "levels",
  readingLook: "page",
  beginnerGuide: normalizeBeginnerGuide(undefined)
};

/** Saved width of the map chat's side window: a whole number from 280 to 560; anything else is the default. */
export function normalizeMapChatWidth(value: unknown): number {
  return clampMapChatWidth(value);
}
/** Saved open state of the map chat's side window; open unless it was saved as closed. */
export function normalizeMapChatOpen(value: unknown): boolean {
  return value !== false;
}

/** Saved choice of the map chat for AI changes to a picture: "preview" (show me first) unless saved as "direct". */
export function normalizeMapChatImageMode(value: unknown): "preview" | "direct" {
  return value === "direct" ? "direct" : "preview";
}

/**
 * Map container folders for loaded settings: a saved value wins (never rewritten for upgraded users);
 * otherwise they derive from the saved workspace folder, so a custom workspace gets sibling folders.
 */
export function resolveMapFolders(
  saved: Partial<Pick<Settings, "workspaceFolder" | "mindMapsFolder" | "aimFolder">> | null | undefined
): Pick<Settings, "mindMapsFolder" | "aimFolder"> {
  const workspace = saved?.workspaceFolder || DEFAULT_SETTINGS.workspaceFolder;
  return {
    mindMapsFolder: saved?.mindMapsFolder || `${workspace}/Mind Maps`,
    aimFolder: saved?.aimFolder || `${workspace}/AIM`
  };
}

/** Folders that hold managed topic folders: the two current containers plus the legacy Topics container. */
export function managedMapContainers(
  settings: Pick<Settings, "topicsFolder" | "mindMapsFolder" | "aimFolder">
): string[] {
  return [settings.mindMapsFolder, settings.aimFolder, settings.topicsFolder];
}
/** The container (from managedMapContainers) that holds `path`, or undefined for maps outside all of them. */
export function managedMapContainer(
  settings: Pick<Settings, "topicsFolder" | "mindMapsFolder" | "aimFolder">,
  path: string
): string | undefined {
  return managedMapContainers(settings).find(folder => path.startsWith(`${folder}/`));
}
export function isManagedMapPath(
  settings: Pick<Settings, "topicsFolder" | "mindMapsFolder" | "aimFolder">,
  path: string
): boolean {
  return managedMapContainer(settings, path) !== undefined;
}
