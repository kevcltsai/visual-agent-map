import type { AdmissionContext } from "../../core/admission";
import { type CardKindRule, type StoredBookKind } from "../../core/book-pipeline/book-kind";
import { type PipelineStore } from "../../core/book-pipeline/machine";
import {
  type BookPipelineData,
  type PipelineBudget,
  type BookRole,
  type BookSettings,
  type BookSourceCheck,
  type PipelineFields,
  type PipelineStage,
  type PipelineStep
} from "../../core/book-pipeline/model";
import { type AuthorGroup } from "../../core/book-pipeline/settings";
import type { ReasoningLevel } from "../../ai/types";
import type { ContentLanguage } from "../../i18n";
import { type ImageSlot } from "../../core/book-pipeline/image-slots";
import { type CardPlanResult } from "../../core/steps/book-pipeline/card-plan";
import { type AppliedOp, type StructureNode } from "../../core/book-pipeline/structure-edit";
import { isProofFailure } from "../../core/book-pipeline/proof";
import { isBookStepError } from "../../core/steps/book-pipeline/base";
import { isBadRequest } from "../../ai/bad-request";
import { ChapterPictures } from "./book-chapter-pictures";

/** How a new run starts. */
export interface BookStartOptions {
  /** Replaces a run that is stopped in any phase before done. */
  restart?: boolean;
  /** The root of the book tree to write, when the map holds several. */
  tree?: string;
  /** The start card's choice of language. */
  language?: ContentLanguage;
  /** Stops for the owner once, when chapter 1 is written (see `BookPipelineData.oneStop`). */
  oneStop?: boolean;
}

/** What one structure edit produced, for the caller to build the new run state from. */
export interface StructureParts {
  order: string[];
  chapters: Record<string, { title: string; path: string }>;
  trial: BookPipelineData["trial"];
  /** The cards after the edit (the simulated tree, real ids), with their new titles. */
  nodes: StructureNode[];
  /** The ops that were applied, with the real ids of any new cards. */
  applied: AppliedOp[];
  archived: Record<string, string>;
  /** Every card of the map after the edit (the run's accepted set: left-out cards are still on it). */
  accepted: string[];
  /** The cards this edit left out (a removed or merged card and everything below it). */
  leftOut: Record<string, { into?: string }>;
}

/** One card as the runner reads it: the parsed note, its pipeline fields and the whole file text (the guard's expected text). */
export interface PipelineCard {
  path: string;
  title: string;
  summary: string;
  prompt: string;
  detail: string;
  raw: string;
  /** `ai-locked: true` in `raw`, read the way the write fence reads it: no AI call is made for this note. */
  aiLocked?: boolean;
  /** Says which passages are, or reach into, what the reader wrote: no AI edit changes those. */
  theirs?: (passage: string) => boolean;
  fields: PipelineFields;
  /** The six `book-*` values the note holds (the root's are the owner's current values). */
  settings: BookSettings;
  /** The root's source-check mode (absent in older fakes = summary). */
  sourceCheck?: BookSourceCheck;
  /** The root's own `book-token-limit`, in tokens (absent = automatic: the estimate with a fifth to spare, at least 20 million). */
  tokenLimit?: number;
  /** The root's own `book-reading-minutes` (absent = a book with the per-chapter length range). */
  readingMinutes?: number;
  /** The root's `book-kind` (figures or atlas); absent = an illustrated book. Read once at start and copied into the run. */
  bookKind?: StoredBookKind;
  /** The root's `book-kind` is there but not a kind this version knows (it reads as illustrated; the screen says so). */
  bookKindUnreadable?: true;
}
export interface BookRunConfig {
  planModel: string;
  authorModel: string;
  /** The picture search (and the start card's suggestions) run on this model. */
  imageModel: string;
  proofModel: string;
  reasoning: ReasoningLevel;
  language: ContentLanguage;
  /** The "most AI calls in one automatic run" setting: the floor of the run's call cap; absent: 300. */
  maxAutoCalls?: number;
  /** May a model stored in the map file be used? Not when it belongs to a provider the user neither chose nor was told about. */
  trusts?(model: string): boolean;
}
export interface AuthorInput {
  /** The map the run belongs to (the plugin finds the open view by it). */
  mapPath: string;
  nodeId: string;
  path: string;
  /** The effective whole-book settings; the port turns them into the research requirements. */
  settings: BookSettings;
  /** The root's source-check mode: "open" asks the author to open pages first; absent = summary. */
  sourceCheck?: BookSourceCheck;
  /** The card's planned picture slots (from its `## Prompt`); empty when the plan has none or the Prompt has no image plan: the author then leaves no marker. */
  slots: readonly ImageSlot[];
  /** The book's kind for a card that carries text (a leaf); absent = an illustrated book or a guide card: the requirements are exactly as they were. */
  kind?: CardKindRule;
  /** The whole book's chapters with each brief's covers line (`current` marks this one); absent for an expansion. */
  chapters?: readonly { title: string; covers: string; current?: boolean }[];
  /** The card's chapter group (a chapter page or one of its sections, whose plans have scope lines); absent for every other card and for an expansion. */
  group?: AuthorGroup;
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  signal: AbortSignal;
  /** The call budget gate: the author's own `AiCalls` must carry it. */
  admission: AdmissionContext;
  /** The program's one-line request to use other sources (a source swap); absent for a normal write. Never carries untrusted text. */
  instruction?: string;
  /** The whole requirements instead of the ones built from `settings`, `slots` and `instruction` (the expansion of a too-short chapter). */
  requirements?: string;
  /** The write keeps the card's Summary (an expansion's answer only describes what it added). */
  keepSummary?: boolean;
  /** An in-place fix or expansion of a chapter that has its text: a call with no web search is not failed, and a failed call leaves the card's status as it was. */
  inPlace?: boolean;
  /** Checked synchronously inside the write: false (a stop, a replaced run, a removed card) means nothing is written. */
  authorize: (current?: string) => boolean;
  /** Runs inside the author's write on the text about to be saved: the cleaned text, or null (nothing is written). Pass it to the guarded write. */
  finalize: (content: string) => string | null;
  /** The rule that made `finalize` refuse the write, for the AI exchange log (empty when none is known). */
  refusal?: () => string;
}
export type AuthorOutcome =
  | { outcome: "written" }
  | { outcome: "budget-exhausted" }
  | { outcome: "failed"; reason: string }
  | { outcome: "cancelled" }
  | { outcome: "discarded" };
export type GuardOptions = {
  expectedContent?: string;
  authorize?: (current?: string) => boolean;
  /** Runs inside the same write on the text the patch produced; null refuses the write. */
  finalize?: (content: string) => string | null;
  /** The write is refused for an AI-locked card (main.ts adds it to every book write; a moved writer says so in its own call). */
  rejectAiCard?: boolean;
  /** A text that stood in the note before the book and comes back with this write: it stays word for word. */
  stood?: string;
};

/** What the runner asks of the callouts in the notes: align them with the run now (never throws), or take them all off before the run is replaced. */
export interface BookCalloutPort {
  reconcile(mapPath: string): void | Promise<void>;
  /** True when every chapter note is clean; a false is logged by the port and does not stop the caller. */
  clear(mapPath: string): Promise<boolean>;
  /** Takes the program callouts off notes that are no longer on the map (a removed chapter), by path. */
  clearNotes?(mapPath: string, runId: string, cards: readonly { id: string; path: string }[]): Promise<boolean>;
}

export interface BookPipelineProgress {
  runId: string;
  phase: BookPipelineData["phase"];
  status: BookPipelineData["status"];
  pauseReason?: "budget" | "failed" | "map";
  /** With pauseReason "map": how many chapters the map gained and lost (counts only). */
  mapChange?: { added: number; missing: number };
  failureCode?: string;
  /** True while a drive is executing steps. */
  active: boolean;
  total: number;
  /** Exact counts by stage; `pending` has none yet. */
  counts: Record<PipelineStage | "pending", number>;
  budget: PipelineBudget;
  startedAt: string;
  phaseStartedAt: string;
  /** Cards a step (or a single-card rerun) is working on right now. */
  busyCards: string[];
  /** About how many seconds until planning stops for the owner or writing ends the book; only while a drive runs (see `RunProgress.etaOf`). */
  etaSeconds?: number;
  /**
   * Memory only (never saved to the map file): the sub-step each busy card is in right now (`global` is the whole-book plan), with
   * when it began (ms). Finding pictures is part of the write step, so it only shows here.
   */
  current?: { nodeId: string; step: BookSubStep; startedAt: number }[];
  /** Memory only: how many cards finished each of the steps the bar lists. */
  steps?: BookStepCounts;
  /** Memory only: the single-card rerun running now and when it began (ms); gone when it ends, whatever way it ended. */
  rerun?: { nodeId: string; startedAt: number };
  /** Memory only: a "fix again" round is running: slots finished of the slots it works on (the bar's "7 / 20"). */
  again?: { done: number; total: number };
  /** Memory only: a gate button press is waiting for the drive that reached the gate to finish ending. */
  gateWaiting?: true;
}
/** What a single-card rerun tells its caller: a card that needed a person before and still does with the same result. */
export interface BookRerunResult {
  unchanged: boolean;
}
export type BookSubStep = "plan" | "write" | "images" | "proof";
export type BookStepCounts = Record<BookSubStep, number>;
/**
 * The cards done per step from the stage counts: planned or beyond has its plan, written or checked has its text (and pictures:
 * they are found inside the write step), checked has its proofread. `imagesDone` adds cards whose pictures are in but whose write has not ended.
 */
export function stepCounts(
  counts: BookPipelineProgress["counts"],
  imagesDone = 0,
  review: { settled?: boolean; proofFailed?: number } = {}
): BookStepCounts {
  const written = counts.written + counts.checked;
  // From gate 2 on, a needs-review card is a finished card the owner must look at: every step counts. While writing, a card whose
  // proofread was the failing step has its text and pictures; any other needs-review card only has what came before the failure.
  const reviewed = counts["needs-review"];
  const textual = written + (review.settled ? reviewed : (review.proofFailed ?? 0));
  return {
    plan: counts.planned + written + reviewed,
    write: textual,
    images: textual + imagesDone,
    proof: counts.checked + (review.settled ? reviewed : 0)
  };
}
export type StepResult = "ok" | "failed" | "cancelled" | "budget" | "dropped" | "none";

export type Outcome =
  | { kind: "ok"; after?: () => Promise<void> }
  | {
      kind: "failed";
      reason: string;
      forceReview?: boolean;
      /** The same request fails the same way: no attempt is left. */ final?: boolean;
    }
  | { kind: "cancelled" }
  | { kind: "budget" };

export interface CardInfo {
  path: string;
  title: string;
  summary: string;
  role: BookRole;
}
export interface Drive {
  mapPath: string;
  /** `phase:status` as last written; a change of it asks the notes to follow. */
  syncKey?: string;
  controller: AbortController;
  store: PipelineStore;
  admission: AdmissionContext;
  config: BookRunConfig;
  rootId: string;
  cards: Map<string, CardInfo>;
  /** The map's card ids as the last map-modify event saw them; undefined until the first event (then the card is taken as present). A write checks it synchronously. */
  members?: Set<string>;
  /** Each card's parent on the map (as loaded): a chapter's child cards are the cards of the order whose parent it is. */
  parents: Map<string, string | null>;
  /** Cards that already had a `book-role` when loaded (the owner's choice; the global plan does not overwrite it), and the missing ones with their default. */
  ownerRoles: Set<string>;
  missingRoles: Map<string, BookRole>;
  stages: Map<string, PipelineStage | undefined>;
  backedUp: Set<string>;
  reasons: Map<string, string>;
  /** The issue a chapter had when its automatic fix began (its field is cleared meanwhile): a failed fix carries it (W). */
  fixIssues: Map<string, string>;
  busy: Set<string>;
  stopRequested: boolean;
  disposed: boolean;
  /** Set by a single-card rerun: runs instead of the loop, and a stop or error does not pause the run's phase. */
  job?: () => Promise<void>;
  /** The program's extra request line for a card (source swap or automatic redo). */
  extra: Map<string, string>;
  /** Cards whose `extra` line is a source swap: the author gets it too. */
  avoid: Set<string>;
  /** Cards whose proofread named unmet points, waiting for the one automatic redo once that card's own first round is over: the program-built request line. */
  fixable: Map<string, string>;
  /** Cards whose automatic redo edits the chapter in place (the program puts the author's change blocks in), never writing it anew. */
  expand: Set<string>;
  /** The reader's one-time permission to rewrite a hand-edited chapter: bound to the run, the card, the operation and the text it was given for. */
  overwrite: Map<string, { runId: string; operation: string; fingerprint: string }>;
  /** In memory only: the single-card rerun in progress. */
  rerun?: { nodeId: string; startedAt: number };
  /** In memory only: a chapter-pages-only rewrite: no other card is written (no neighbour line, no seam mark, no section edit). */
  pageOnly?: true;
  /** In memory only: the "fix again" round in progress (slots finished / slots to work on). */
  again?: { done: number; total: number };
  /** Nothing is worked on (the reader only skips one thing): the bar does not say the book is at work. */
  quiet?: boolean;
  /** The plan a card's plan step wrote in this drive. */
  plans: Map<string, CardPlanResult>;
  /** Chapters this drive's plan step left alone (hand-edited, unknown or kept): their previous/next lines are refreshed by the program. */
  planSkipped: Set<string>;
  /**
   * Chapters whose Summary is the reader's own (a kept chapter, or text the pipeline never wrote): decided at the first plan step of this
   * drive, before anything of the program is in the note. Their plan and write leave the Summary as it is.
   */
  ownSummary: Set<string>;
  /** The skipped chapters' neighbour lines were refreshed once for this order (cleared when the map changes). */
  skippedRefreshed?: boolean;
  /** The model id each card's author step was dispatched with in this drive (the proof result section shows it). */
  authorModels: Map<string, string>;
  /** When each card's first step started in this drive, and the durations (ms) of the cards that finished their phase. */
  started: Map<string, number>;
  durations: { plan: number[]; write: number[] };
  /** In memory only: the sub-step each running card (or `global`) is in, and the cards whose pictures are in but whose write step has not ended. */
  sub: Map<string, { step: BookSubStep; startedAt: number }>;
  imagesDone: Set<string>;
  /** In memory only: the cards in their post-write work (counted against {@link BOOK_POST_POOL}, not {@link BOOK_POOL}); waiters for a free place. */
  post: Set<string>;
  postWaiters: Array<() => void>;
  /** Wakes the loop (a write has moved on to its pictures, so a new write may start). */
  wake?: () => void;
  /** In memory only: the step that marked each card needs-review in this drive. */
  reviewStep: Map<string, PipelineStep>;
  fatal?: unknown;
  /** A neutral code of why the run ended by itself (see failRun). */
  failure?: string;
  /** The pictures of this drive's chapters, with their claims (one picture is used once in a book). */
  pictures: ChapterPictures;
  /** True while the editor's structure change is being written: the map differs from the accepted set on purpose, so no pause for a map change. */
  structureBusy?: boolean;
  done: Promise<void>;
}

/** At most this many cards are in a step at once (the whole-book plan runs alone before them). */
export const BOOK_POOL = 8;
/**
 * At most this many cards are in their post-write work at once: finding and placing pictures (cover download included) after the
 * author's call, and the proofreads (card_proof, AI proof, AI fix). A card in this phase does not hold a {@link BOOK_POOL} slot, so
 * the next write starts when a write ends. 10, not 5: a card's picture search and checks take about three times as long as its
 * write (about 75 s and 30 s against 45 s on a real 22-card book), so a cap near {@link BOOK_POOL} would hold the writers back again. With
 * 8 writes that keeps the run at about 18 model calls at once, inside the 10 to 26 the old run already reached.
 */
export const BOOK_POST_POOL = 10;

export const reasonOf = (error: unknown): string =>
  isProofFailure(error)
    ? error.code
    : isBookStepError(error)
      ? "invalid_reply"
      : isBadRequest(error)
        ? "bad_request"
        : "failed";

export const code = (value: string): string => value.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 60) || "failed";

/** The replacement texts of the edits whose ids were written. */
export const replacementsOf = (
  edits: readonly { id: string; replacement: string }[],
  ids: readonly string[]
): string[] => edits.filter(edit => ids.includes(edit.id)).map(edit => edit.replacement);
/** Id to the replacement that was written for it. */
export const replacementMapOf = (
  edits: readonly { id: string; replacement: string }[],
  ids: readonly string[]
): Record<string, string> =>
  Object.fromEntries(edits.filter(edit => ids.includes(edit.id)).map(edit => [edit.id, edit.replacement]));
export const appliedIdsOf = (outcomes: readonly { id: string; applied: boolean }[]): string[] =>
  outcomes.filter(outcome => outcome.applied).map(outcome => outcome.id);
