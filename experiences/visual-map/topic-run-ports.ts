import { type ProofPorts } from "./research-proof";
import { type ImagePorts } from "./research-image";
import { type ChartProgress, type ChartTasks } from "./research-charts";
import type { ResearchStep, ResearchSteps } from "./research-progress";
import { type ContentLanguage, type NoteLanguage, type UiLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import type { DetailTemplate } from "../../ai/detail-templates";
import {
  type ResearchObserver,
  type ResearchPreviewFields,
  type ResearchSource,
  type ResearchStageName
} from "../../ai/research-observer";
import type { LookupResult } from "../../core/research-stages";
import type { ResearchFiguresRequest, SettledFigure } from "../../core/steps/research-figures/step";
import type { ResearchLookupRequest } from "../../core/steps/research-lookup/step";
import { type Note, type NotePatch } from "../../repository";
import type { UpdateMode } from "../../ai/note-style-recipe";
import type { RunStyle } from "../../ai/note-style-store";
import { type WritebackInput, type WritebackResult } from "../../ai/note-writeback";
import type { MapDocument } from "../../map-model";
import type { ModelChoice } from "../../ai/model-resolution";
import type { RunOnceModel } from "./modals";
import type { ExpansionBatchState } from "./expansion-batch";

/** The part of the research progress store a research run uses. */
export interface RunProgress extends ChartProgress {
  begin(
    path: string,
    attemptId: string,
    now: number,
    model?: string,
    label?: string,
    steps?: ResearchSteps | ResearchStep
  ): void;
  newAttempt(path: string, attemptId: string, now: number): void;
  setModel?(path: string, model: string): void;
  stage(
    path: string,
    attemptId: string,
    stage: ResearchStageName | "charts" | "proof" | "image",
    now: number,
    query?: string
  ): void;
  preview(path: string, attemptId: string, fields: ResearchPreviewFields): void;
  source?(path: string, attemptId: string, source: ResearchSource): void;
  markSlow(path: string, attemptId: string, slow: boolean, resend?: () => void): void;
}

/** The part of the repository a research run uses. */
export interface RunRepository {
  isDisposed?(): boolean;
  /** Whether the note file is still at this path (a card taken off the map while the AI ran is not). */
  hasNote?(path: string): boolean;
  /** A card above this one is AI locked. */
  lockedAbove?(path: string): Promise<boolean>;
  readNote(path: string, map?: MapDocument): Promise<Note>;
  /** Whether a link target written in the note at `fromPath` is a file of the vault; without it no local picture can be confirmed. */
  linkedFileExists?(target: string, fromPath: string): boolean;
  /** The exact file text used to parse the note, for an atomic result commit. */
  readNoteSnapshot?(path: string, map?: MapDocument): Promise<{ note: Note; content: string }>;
  settleRunningNote?(path: string, patch: Pick<NotePatch, "status" | "lastError">): Promise<void>;
  updateNote(
    path: string,
    patch: NotePatch,
    options?: {
      detailTemplate?: DetailTemplate;
      newVisualReferences?: boolean;
      rejectAiCard?: boolean;
      structure?: NoteLanguage;
      keepUpdated?: boolean;
    }
  ): Promise<void>;
  /** The guarded write (Repository.updateNoteGuarded); the real repository checks at the vault write boundary. */
  updateNoteGuarded(
    path: string,
    patch: NotePatch,
    options?: {
      detailTemplate?: DetailTemplate;
      newVisualReferences?: boolean;
      rejectAiCard?: boolean;
      structure?: NoteLanguage;
      expectedContent?: string;
      authorize?: (current?: string) => boolean;
      finalize?: (content: string) => string | null;
    }
  ): Promise<"written" | "discarded">;
}

export interface RunExchanges {
  failed(id: string, reason: string): void;
  completed(id: string): void;
  getEntries(): readonly { id: string; status?: string }[];
}

/** The two calls of the fast multi-card research: a card's look-up and a group's figures. Each is one call; the retries are the caller's. */
export interface StagePorts {
  lookUp(
    request: ResearchLookupRequest,
    model: string,
    reasoning: ReasoningLevel | undefined,
    signal: AbortSignal,
    onRequestAccepted: () => void,
    observer: ResearchObserver
  ): Promise<LookupResult>;
  settle(request: ResearchFiguresRequest, signal: AbortSignal): Promise<SettledFigure[]>;
}

/**
 * A researched card of the fast flow or of 淺研究 (research-flow.ts): where it looks up, waits and may save. Every wait ends with `signal`
 * by throwing. Absent: one writing call that does its own web research.
 */
export interface StagedResearch {
  /** Looks up and waits for the figures; the parts of the writing request, or null when the card goes the present way. */
  look(
    lookUp: (about: { scope: string; known: string }, signal: AbortSignal) => Promise<LookupResult>,
    signal: AbortSignal
  ): Promise<Partial<TaskContext> | null>;
  /** Asked with the draft in hand: false when a card it builds on was not saved as settled (the draft is dropped). */
  maySave(signal: AbortSignal): Promise<boolean>;
  /** Waits until the cards it builds on have ended; the parts of the present request. */
  present(signal: AbortSignal): Promise<Partial<TaskContext>>;
  /** The note was written; its proofread has not started yet. Returns the names of its settled figures that it does not hold. */
  saved(note: Note): string[];
}

export interface TopicRunPorts {
  /** Read on every use, never captured at construction. */
  aiTasks(): ChartTasks;
  mutate(): (work: () => Promise<void>) => Promise<void>;
  progress(): RunProgress;
  repository(): RunRepository | undefined;
  /** The plugin's own Map of controllers the Stop buttons and the AI service look up by topic path. */
  activeTasks(): Map<string, AbortController>;
  /** Topics an expansion holds, and the batches by their key; absent: the host has neither. */
  expanding?(): ReadonlySet<string> | undefined;
  batches?(): ReadonlyMap<string, ExpansionBatchState> | undefined;
  askModel(
    context: TaskContext,
    model: string,
    reasoning?: ReasoningLevel,
    signal?: AbortSignal,
    onExchange?: (id: string) => void,
    onRequestAccepted?: () => void,
    onWebSearchEvent?: undefined,
    observer?: ResearchObserver
  ): Promise<AiResult>;
  settings(): {
    language: UiLanguage;
    webResearch?: boolean;
    aiExchangeLoggingEnabled?: boolean;
  };
  exchanges(): RunExchanges | null | undefined;
  recordFailure(context: string, error: unknown): string;
  /** One line for the activity log (ids and counts only). */
  log?(line: string): void;
  /** The note style of a topic when the caller gave none (the entry that has the map and notices passes its own). */
  runStyle(input: { note: Note; outputLanguage: ContentLanguage; rewrite?: boolean; handwritten?: boolean }): RunStyle;
  /** The model and reasoning a run-once choice resolves to. */
  resolveModel(runOnce: RunOnceModel): ModelChoice;
  /** Every open view except `origin` forgets its undo history (`note` was changed by an AI run), and so do the maps not open that show `note`. */
  clearOtherHistory(origin: unknown, note: string): void;
  /** Every open view reloads and redraws after a run settles. */
  refreshViews(): void;
  /** Test seam: replaces the pure write-back composer (a test uses it to prove a failed top invariant writes nothing). */
  composeWriteback?: (input: WritebackInput) => WritebackResult;
  /** What the proofread of a researched card needs; absent: no proofread (a host without it runs exactly the writing call). */
  proof?(): ProofPorts;
  /** What the picture search of a researched card needs; absent: no picture search (a host without it runs exactly the writing call). */
  image?(): ImagePorts;
  /** What the fast multi-card research needs; absent: every batch runs in the present order. */
  stages?(): StagePorts | undefined;
  /** The plugin's own Set and Map, read on every use: tests and onload replace them. */
  running(): Set<string>;
}

export type TopicRunKind = "research" | "expand" | "integrateChildren" | "synthesizeSelection";

export interface TopicRunHandle {
  readonly path: string;
  readonly kind: TopicRunKind;
  readonly signal: AbortSignal;
  /** Frees the topic. A release from a run that was already replaced does nothing. */
  release(): void;
}

/** What a run gets from the progress entry it started: the observer for the model call, and the call that ends the entry. */
export interface RunProgressHandle {
  observer?: ResearchObserver;
  /** The model of the call that comes next, for the progress line. */
  setModel?: (model: string) => void;
  end: () => void;
}

/** 全部研究深摘要's write of one card (TopicRuns.writeOutline). */
export type OutlineWrite = {
  path: string;
  saved: Note;
  /** Written from the text of its own note. */
  researched: boolean;
  /** Absent: the summary is the user's and stays; only the preview is written. */
  summary: string | undefined;
  /** The points in it were read from the note or from the web. */
  points?: boolean;
  /** The sentence in it is the user's. */
  own?: boolean;
  preview: string;
  /** The language the summary was written in. */
  language: ContentLanguage;
  map: MapDocument;
  origin: unknown;
  signal: AbortSignal;
  /** Asked for when the summary that is replaced may not be the AI's: backs the note up first. */
  backup?: () => Promise<boolean>;
  onWritten: (change: { before: Note; after: Note }) => void;
};

/** The view-side checks an integrate-children run makes again before it writes. */
export interface IntegratePrepared {
  detailTemplate: DetailTemplate;
  /** How the result is written back; absent means merge. */
  updateMode?: UpdateMode;
  /** True when the map, its open view or the topic's children are no longer what the run started with. */
  viewChanged: () => boolean;
  /** True when the child sources read now differ from the ones the run started with. */
  sourcesChanged: () => Promise<boolean>;
}

/** Writes the result (or lets a review step hold it): `save` re-checks everything and throws without writing when the topic changed. */
export type IntegrateWrite = (
  result: AiResult,
  save: (summary: string, detail: string) => Promise<void>,
  summary: string,
  detail: string,
  note: Note
) => void | Promise<void>;
