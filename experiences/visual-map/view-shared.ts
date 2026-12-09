import { type Repository } from "../../repository";
import type VisualAgentMapPlugin from "../../main";
import { type ContentLanguage } from "../../i18n";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { TaskOptions } from "./modals";
import { t } from "../../i18n";
import { type MapChatLine } from "./map-chat";
import { type PromptOutcome } from "./prompt-run";
import { researchImageLine, researchProofLine } from "./research-proof-lines";
import type { ResearchImageOutcome } from "../../core/steps/research-image/outcome";
import type { ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import { type MapNode } from "../../map-model";
import { type ModelSource, type NewNoteInitial } from "../../repository";
import type { AiResult } from "../../ai/types";
import { Notice } from "obsidian";
import { ArgumentRunError } from "./argument-run";
import { type RelationBox } from "./relation-geometry";
import { type CoverPosition } from "./card-cover";

export interface Action {
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
  label?: string;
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
}): TaskOptions {
  return {
    synthesisContent: "full",
    referenceGroups: input.referenceGroups ?? [],
    outputLanguage: input.outputLanguage,
    requirements: "",
    researchMode: "local",
    researchDepth: "normal",
    visualMode: "off",
    ...(input.synthesisTitle !== undefined ? { synthesisTitle: input.synthesisTitle } : {})
  };
}
/** A chat write action reached a note that is one of the map's data sources (read-only). */
export class MapSourceWriteError extends Error {
  constructor() {
    super("map source is read-only");
  }
}
export let mapChatTaskSequence = 0;
/** Next number for a chat task key; one sequence for map and topic chat. */
export function nextMapChatTaskSequence(): number {
  return ++mapChatTaskSequence;
}
/** The hidden switch: false (the default) shows no way to start or resume hypothesis research; existing argument maps still display. */
export function argumentEnabled(plugin: VisualAgentMapPlugin): boolean {
  return plugin.settings?.experimentalArgumentMap === true;
}

/** The last count of a Run All / Run Card round: only the classes that happened; "done" is changed + no-change only. */
export function livingRunSummary(outcome: PromptOutcome): string {
  const parts = [
    outcome.done &&
      (outcome.noChange
        ? t("ui.ai_run_summary_done_0_1", outcome.done, outcome.noChange)
        : t("ui.ai_run_summary_done_0", outcome.done)),
    outcome.failed && t("ui.ai_run_summary_failed_0", outcome.failed),
    outcome.blocked && t("ui.ai_run_summary_blocked_0", outcome.blocked),
    outcome.cancelled && t("ui.ai_run_summary_cancelled_0", outcome.cancelled),
    outcome.skipped && t("ui.ai_run_summary_skipped_0", outcome.skipped),
    outcome.reused && t("ui.ai_run_summary_reused_0", outcome.reused)
  ].filter((part): part is string => !!part);
  if (!parts.length) return "";
  const list = parts.join(t("ui.ai_run_summary_separator"));
  return t(outcome.stopped ? "ui.ai_run_summary_stopped_0" : "ui.ai_run_summary_finished_0", list);
}
/** Web activity of the topics a research batch finished: the searches made. */
export interface ResearchWebTally {
  searches: number;
  /** The one line that says whether the run looked for images and videos, and why (settings or this chat request). */
  media?: string;
  /** What the proofread of each Standard or In-depth card came to; nothing for a card that was never proofread. */
  proof?: ResearchProofOutcome[];
  /** What the picture search of each researched card without a picture came to; nothing for a card that was not searched or allowed a search. */
  image?: ResearchImageOutcome[];
}
/** The line that says how many web searches a research batch made (none when the AI made no search). */
export function researchWebLines(web: ResearchWebTally): MapChatLine[] {
  const proof = researchProofLine(web.proof ?? []);
  const image = researchImageLine(web.image ?? []);
  return [
    ...(web.searches ? [{ status: "done" as const, text: t("ui.multi_research_searches_0", web.searches) }] : []),
    ...(web.media ? [{ status: "done" as const, text: web.media }] : []),
    ...(proof ? [{ status: "done" as const, text: proof }] : []),
    ...(image ? [{ status: "done" as const, text: image }] : [])
  ];
}

/** What a cross-map cut adds to writeNewBranches: its own transaction, the source map's part of it, and the success step. */
/** A card shown on the map before its note exists: the transaction that lists it makes the note (see `Transaction.createNote`). */
export interface PendingCard {
  /** The card as shown; its path is only the one the note is expected to get. */
  node: MapNode;
  title: string;
  model: string;
  modelSource: ModelSource;
  initial: NewNoteInitial;
}

/** Whether a research looked for images and videos and why: the settings decided unless the chat's one-time words did. The research depth never changes it (it only turns charts off). */
export function researchMediaLine(
  choices: Pick<TaskOptions, "visualMode" | "videoMode">,
  byChat: { images: boolean; videos: boolean }
): string {
  const part = (mode: string | undefined, chat: boolean): string[] => [
    t(mode === "on" ? "ui.research_media_on" : "ui.research_media_off"),
    t(chat ? "ui.research_media_chat" : "ui.research_media_settings")
  ];
  return t(
    "ui.research_media_line_0_1_2_3",
    ...part(choices.visualMode, byChat.images),
    ...part(choices.videoMode, byChat.videos)
  );
}
/** How the steps below the root of a subtree integration ended: `halt` set means the root is not integrated. */
export interface SubtreeChainOutcome {
  halt: "stopped" | "failed" | null;
  /** Why the chain stopped when an AI lock stopped it. */
  reason?: string;
  /** Steps that succeeded (research or integration) and the steps planned, the root's included. */
  done: number;
  total: number;
  /** Notes below the root that were rewritten. */
  rewritten: number;
  /** Topics below the root the root's integration reads. */
  read: number;
  /** What the proofread and picture search of the cards its research steps wrote came to. */
  web: ResearchWebTally;
}
/** Adds what the proofread and the picture search of one researched card came to (nothing for a card that was not written). */
export function tallyResearch(web: ResearchWebTally, result: Pick<AiResult, "proof" | "image"> | undefined): void {
  if (result?.proof) (web.proof ??= []).push(result.proof);
  if (result?.image) (web.image ??= []).push(result.image);
}

export const TASK_PROGRESS_PREFIX = "vam-task:";

/** How long the "merged, can undo" Notice stays, so its Undo button can be used. */
export const MERGE_DONE_NOTICE_MS = 15000;

/** The one resume action, shared by the progress bar's button and the paused card's button. */
export function requestArgumentResume(
  plugin: VisualAgentMapPlugin,
  path: string,
  button: HTMLElement,
  onFailed: () => void
): void {
  (button as HTMLButtonElement).disabled = true;
  plugin.argumentRuns.resume(path).catch((error: unknown) => {
    onFailed();
    (button as HTMLButtonElement).disabled = false;
    if (!(error instanceof ArgumentRunError) || error.code === "busy") return;
    new Notice(
      t(
        error.code === "finished"
          ? "ui.argument_resume_refused_finished"
          : error.code === "legacy"
            ? "ui.argument_resume_refused_legacy"
            : "ui.argument_resume_refused"
      )
    );
  });
}

/** The model tag drawn in a card header, so a redraw replaces exactly it. */
/** The cover frame and image drawn on each card, so a redraw can remove them without searching the card. */
export const cardCovers = new WeakMap<
  HTMLElement,
  { frame: HTMLElement; img: HTMLImageElement; position: CoverPosition }
>();
export type CardBox = RelationBox;
export const BOUNDARY_PAD = 16;
export const boxOf = (card: HTMLElement): CardBox => ({
  x: card.offsetLeft,
  y: card.offsetTop,
  width: card.offsetWidth,
  height: card.offsetHeight
});
