/**
 * Picture-book pipeline data contract. Pure: no vault, no UI. Two stores:
 *  - a card's frontmatter (`pipeline-stage`, `book-role`, `pipeline-issue`, `pipeline-seam`) and the root topic's six `book-*`
 *    settings, read here from a parsed frontmatter object and written by Repository through `setFrontmatterKeys`;
 *  - the map file's top-level `bookPipeline` (`readBookPipeline`). parseMap and serializeMap carry it through untouched, so a
 *    version this code cannot read is saved back exactly as it was; the flow refuses it.
 * A note or map without any of these keys reads and writes exactly as before.
 */

import { isContentLanguage, type ContentLanguage } from "../../i18n";
import { bookRunModels, type BookRunModels } from "./run-models";
import type { MapNode } from "../../map-graph";
import { bookScopeNodes } from "../book-tree";
import type { AppliedOp, StructureNode } from "./structure-edit";

export const PIPELINE_STAGES = ["planned", "written", "checked", "needs-review"] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export const BOOK_ROLES = ["intro", "body", "gallery", "closing"] as const;
export type BookRole = (typeof BOOK_ROLES)[number];
export const PIPELINE_ISSUE_MAX = 200;
export const PIPELINE_PHASES = ["planning", "gate1", "writing", "gate2", "done"] as const;
export type PipelinePhase = (typeof PIPELINE_PHASES)[number];
export const PIPELINE_STATUSES = ["running", "stopped"] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];
export const DEFAULT_BUDGET_LIMIT = 300;
/**
 * The tokens one AI call of a book costs on average, every model counted (input + output). 30-40 thousand were measured over six books
 * with the main model only; 35,000 x `ALL_MODELS_FACTOR`, rounded up. The automatic token limit rests on it, so a run may do as
 * much work as it could before the search model was counted. To be recalibrated on a book counted with every model.
 */
export const BOOK_TOKENS_PER_CALL = 65_000;
export const MAX_STEP_ATTEMPTS = 3;
/** The automatic redo one card may get (the program's own retry of the author step after a proofread named unmet points). */
export const MAX_AUTO_FIXES = 1;
/** The most fix rounds (one fix call, then one re-check) the AI proofread may spend on one chapter, and on the whole book. */
export const MAX_AI_FIX_ROUNDS = 2;
/**
 * The calls it takes to finish a chapter that is already started: its proofreads (the author's check on the first write and the automatic redo,
 * then the AI proofread's check and fix rounds). The scheduler keeps this much for every started chapter before it opens a new one.
 */
export const BOOK_FINISH_CALLS = 1 + MAX_AUTO_FIXES + (1 + 2 * MAX_AI_FIX_ROUNDS);
/** The calls a new chapter may take at most after its plan (writes, pictures, looks, one diagram, then {@link BOOK_FINISH_CALLS}); the same sum as the estimate's chapter calls minus the plan. */
export const BOOK_NEW_CHAPTER_CALLS = 1 + MAX_AUTO_FIXES + 2 + 3 + 1 + BOOK_FINISH_CALLS;
/** The calls one chapter that failed its check takes to be done again at most: one plan, each write with its check, then {@link BOOK_FINISH_CALLS}' AI proofread. (Pictures are not counted.) */
export const BOOK_RETRY_CHAPTER_CALLS = 1 + 2 * (1 + MAX_AUTO_FIXES) + (1 + 2 * MAX_AI_FIX_ROUNDS);
export const STEPS = ["plan", "write", "proof"] as const;
export type PipelineStep = (typeof STEPS)[number];

export function readPipelineStage(value: unknown): PipelineStage | undefined {
  return PIPELINE_STAGES.find(stage => stage === value);
}
export function readBookRole(value: unknown): BookRole | undefined {
  return BOOK_ROLES.find(role => role === value);
}
/** One line of plain text, at most {@link PIPELINE_ISSUE_MAX} characters; empty or non-string reads as absent. */
export function plainPipelineLine(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const line = value.replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  return Array.from(line).slice(0, PIPELINE_ISSUE_MAX).join("");
}

export interface PipelineFields {
  pipelineStage?: PipelineStage;
  bookRole?: BookRole;
  /** The role the pipeline itself wrote; a `book-role` that differs from it was changed by hand. Absent = older data. */
  pipelineRole?: BookRole;
  /** Frontmatter `book-role-by`: who decided `book-role` (`owner` is kept across runs; `ai` the plan may change). Absent = unrecorded. */
  bookRoleBy?: BookRoleBy;
  pipelineIssue?: string;
  pipelineSeam?: string;
}
export type BookRoleBy = "owner" | "ai";
export function readBookRoleBy(value: unknown): BookRoleBy | undefined {
  return value === "owner" || value === "ai" ? value : undefined;
}
/** Only the keys the note has: a note without any of them gets `{}`. */
export function readPipelineFields(fm: Record<string, unknown>): PipelineFields {
  const stage = readPipelineStage(fm["pipeline-stage"]);
  const role = readBookRole(fm["book-role"]);
  const pipelineRole = readBookRole(fm["pipeline-role"]);
  const roleBy = readBookRoleBy(fm["book-role-by"]);
  const issue = plainPipelineLine(fm["pipeline-issue"]);
  const seam = plainPipelineLine(fm["pipeline-seam"]);
  return {
    ...(stage ? { pipelineStage: stage } : {}),
    ...(role ? { bookRole: role } : {}),
    ...(pipelineRole ? { pipelineRole } : {}),
    ...(roleBy ? { bookRoleBy: roleBy } : {}),
    ...(issue ? { pipelineIssue: issue } : {}),
    ...(seam ? { pipelineSeam: seam } : {})
  };
}
/** `undefined` leaves a key alone; `null` removes it. */
export type PipelineFieldsPatch = { [K in keyof PipelineFields]?: PipelineFields[K] | null };
const FIELD_KEYS = {
  pipelineStage: "pipeline-stage",
  bookRole: "book-role",
  pipelineRole: "pipeline-role",
  bookRoleBy: "book-role-by",
  pipelineIssue: "pipeline-issue",
  pipelineSeam: "pipeline-seam"
} as const satisfies Record<keyof PipelineFields, string>;
/** The `setFrontmatterKeys` values for a patch; an invalid value removes the key (nothing unreadable is written). */
export function pipelineFrontmatter(patch: PipelineFieldsPatch): Record<string, string | null> {
  const values: Record<string, string | null> = {};
  for (const field of Object.keys(FIELD_KEYS) as (keyof typeof FIELD_KEYS)[]) {
    const value = patch[field];
    if (value === undefined) continue;
    const clean =
      value === null
        ? null
        : field === "pipelineStage"
          ? (readPipelineStage(value) ?? null)
          : field === "bookRole" || field === "pipelineRole"
            ? (readBookRole(value) ?? null)
            : field === "bookRoleBy"
              ? (readBookRoleBy(value) ?? null)
              : (plainPipelineLine(value) ?? null);
    values[FIELD_KEYS[field]] = clean;
  }
  return values;
}

/** The root topic's six whole-book settings, all optional. */
export const BOOK_SETTING_FIELDS = ["reader", "goal", "angle", "tone", "length", "style"] as const;
export type BookSettingField = (typeof BOOK_SETTING_FIELDS)[number];
export type BookSettings = Partial<Record<BookSettingField, string>>;
export type BookSettingsPatch = Partial<Record<BookSettingField, string | null>>;
export function readBookSettings(fm: Record<string, unknown>): BookSettings {
  const settings: BookSettings = {};
  for (const field of BOOK_SETTING_FIELDS) {
    const value = fm[`book-${field}`];
    if (typeof value === "string" && value.trim()) settings[field] = value.replace(/\s+/g, " ").trim();
    else if (typeof value === "number" && Number.isFinite(value)) settings[field] = String(value);
  }
  return settings;
}
export function bookSettingsFrontmatter(patch: BookSettingsPatch): Record<string, string | null> {
  const values: Record<string, string | null> = {};
  for (const field of BOOK_SETTING_FIELDS) {
    const value = patch[field];
    if (value === undefined) continue;
    const line = value === null ? null : value.replace(/\s+/g, " ").trim() || null;
    values[`book-${field}`] = line;
  }
  return values;
}

/** How the book's sources are checked: "summary" (default, the key is absent) vouches the urls a web search returned; "open" requires the page be opened first. Stored as root `book-source-check: open`. */
export type BookSourceCheck = "summary" | "open";
export function readBookSourceCheck(fm: Record<string, unknown>): BookSourceCheck {
  return fm["book-source-check"] === "open" ? "open" : "summary";
}
export function bookSourceCheckFrontmatter(mode: BookSourceCheck): Record<string, string | null> {
  return { "book-source-check": mode === "open" ? "open" : null };
}

/** The per-book token limit the owner may set (root `book-token-limit`, a whole number of tokens); absent = automatic (follows the estimate). */
export const BOOK_TOKEN_LIMIT_MIN = 1_000_000;
export const BOOK_TOKEN_LIMIT_MAX = 500_000_000;
/** A typed or told value, rounded and held to {@link BOOK_TOKEN_LIMIT_MIN}..{@link BOOK_TOKEN_LIMIT_MAX}. */
export function clampBookTokenLimit(value: number): number {
  return Math.min(BOOK_TOKEN_LIMIT_MAX, Math.max(BOOK_TOKEN_LIMIT_MIN, Math.round(value)));
}
/** The stored limit (a number or a numeric string, clamped), or undefined for automatic (no key, or anything unreadable). */
export function readBookTokenLimit(fm: Record<string, unknown>): number | undefined {
  const raw = fm["book-token-limit"];
  const value = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*\d+\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isFinite(value) ? clampBookTokenLimit(value) : undefined;
}
/** Automatic (undefined) removes the key. */
export function bookTokenLimitFrontmatter(limit: number | undefined): Record<string, number | null> {
  return { "book-token-limit": limit === undefined ? null : clampBookTokenLimit(limit) };
}

export const READING_MINUTES_MIN = 10;
export const READING_MINUTES_MAX = 600;

/** A typed or told number of minutes, rounded and held to the range. */
export function clampReadingMinutes(value: number): number {
  return Math.min(READING_MINUTES_MAX, Math.max(READING_MINUTES_MIN, Math.round(value)));
}

/** The reading time the owner chose for the book (root `book-reading-minutes`, whole minutes, 10-600); absent = a run with the per-chapter length range (older books). */
export const BOOK_READING_MINUTES_MIN = READING_MINUTES_MIN;
export const BOOK_READING_MINUTES_MAX = READING_MINUTES_MAX;
/** The stored minutes (a number or a numeric string, clamped), or undefined (no key, or anything unreadable). */
export function readBookReadingMinutes(fm: Record<string, unknown>): number | undefined {
  const raw = fm["book-reading-minutes"];
  const value = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*\d+\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isFinite(value) ? clampReadingMinutes(value) : undefined;
}
/** Undefined removes the key. */
export function bookReadingMinutesFrontmatter(minutes: number | undefined): Record<string, number | null> {
  return { "book-reading-minutes": minutes === undefined ? null : clampReadingMinutes(minutes) };
}

export type { BookKind } from "./book-kind";
export {
  readBookKind,
  bookKindFrontmatter,
  bookKindOf,
  checkBookKind,
  bookKindFields,
  bookKindFieldsOfNote
} from "./book-kind";

export type StepAttempts = Record<PipelineStep, number>;
export interface PipelineBudget {
  /** AI calls started (an internal safety cap, never shown while a token limit exists). */
  used: number;
  limit: number;
  /** Tokens spent (input + output of the calls) and the most the run may spend; both absent in a run saved before the token limit (then only the call cap applies). */
  tokensUsed?: number;
  tokenLimit?: number;
  /** The program computed `tokenLimit` and may raise it when the book grows. Absent = the owner's number (or an older run): never raised on its own. */
  tokenAuto?: true;
}
/** What the editor changed in the book's structure: the ops that were applied, the ones refused (codes only), and the tree before, so the gate can name "chapter A, section B" and an undo can restore it. */
export interface StructureEditState {
  runId: string;
  applied: AppliedOp[];
  rejected: { id: string; code: string }[];
  /** More ops than the cap: none applied. */
  overCap?: true;
  /** The length round (`lengthPlan.round`) the editor's and the program's ops were made in; absent = 0. A later round makes its own. */
  round?: number;
  /** Op ids the owner undid (with the ops that depend on them). */
  undone?: string[];
  /** Ids of added chapters the owner struck out at the one stop: taken out when the writing goes on, and until then only marked. */
  struck?: string[];
  /** Where each removed or merged card's note was parked (card id -> Archive path), so an undo can put it back. */
  archived?: Record<string, string>;
  /** The structure before any op: `nodes` in reading order, root included. */
  before: { rootId: string; nodes: StructureNode[] };
}

/**
 * The book's length plan, snapshotted at start from the root's `book-reading-minutes`: the reading time, what the plan decided
 * (`planned`, at most `minutes`: a thin map may hold less), the ceiling in the book's unit (`total`), the weight of each card (1-3),
 * how many times the owner changed the length at the gate (`round`) and, when the book is done, how long it really is (`actual`, minutes).
 */
export interface BookLengthPlan {
  minutes: number;
  planned?: number;
  unit: "字" | "words";
  total: number;
  weights: Record<string, number>;
  round: number;
  actual?: number;
}
/** A card left out of the book (it stays on the map; `into`: merged into that card). */
export type BookLeftOut = Record<string, { into?: string }>;
/**
 * A chapter's write step that was cut off (a stop, a map change, the budget) after the author's draft was saved: where it got to, so the
 * next start of the same step goes on from there instead of asking the author again. Valid only while the card's revision, the length round
 * and the fingerprint of its Prompt and Detail are still the ones written here (a hand edit or any other change means a fresh write).
 */
export interface BookDraft {
  /** The card's revision the step started under ({@link BookPipelineData.revisions}). */
  revision: number;
  /** The length round the step started in; absent for a run without a length plan. */
  lengthRound?: number;
  /** `hashText` of the card's Prompt and Detail as the program last wrote them in this step. */
  fingerprint: string;
  /** authored: the author's draft is saved; composed: a figure book's blocks are saved too; filled: the pictures are in as well. */
  stage: "authored" | "composed" | "filled";
  /** With `composed`: the figures the compose step drew, by slot (the picture fill needs them). */
  figures?: { slot: number; title: string; mermaid: string; fence?: "vam-figure" }[];
}

/** Map.md `bookPipeline`. `attempts.global` is the whole-book plan's count; every other key is a node id. */
export interface BookPipelineData {
  v: 1;
  runId: string;
  phase: PipelinePhase;
  status: PipelineStatus;
  /** Why a stopped run stopped when it was not the owner: the call budget ran out (not a failure of any card). */
  pauseReason?: "budget" | "failed" | "map";
  /** With pauseReason "map": what differed when the run paused (card ids; the bar shows counts, never ids). */
  changed?: { added: string[]; missing: string[] };
  /** With pauseReason "failed": a neutral code (letters, digits, `_.:-`) of what stopped the run. Never owner text. */
  failureCode?: string;
  /**
   * The runner's last closing-page decision: true when the page's only items were chapters the whole-book check skipped as locked (no new
   * page, a notice instead), false when the page was written. The bar reads it; absent on saves from before it existed.
   */
  closingSkipped?: boolean;
  order: string[];
  globalPlanned: boolean;
  attempts: Record<"global", number> & Record<string, StepAttempts | number>;
  /** Per card, raised by every successful plan or write; a result carries the one it started under. */
  revisions: Record<string, number>;
  /** Cards whose stage is stale from an earlier run and must be cleared before anything else (idempotent). */
  pendingReset?: string[];
  /** Cards whose `book-role` the pipeline itself wrote (its default or the global plan's choice), never the owner's; the plan may overwrite these. Absent = none (older data). */
  autoRoles?: string[];
  /** Per card, how many automatic redos it has used (at most {@link MAX_AUTO_FIXES}). Absent = none (older data); an owner stop or reopen never resets it. */
  autoFixes?: Record<string, number>;
  /** Cards whose one automatic redo was queued for length alone (a shortening): a failed or refused redo keeps their text as checked with the length hint. Cleared with their redo count. Absent = none. */
  lengthOnlyFixes?: string[];
  /** Steps begun and not yet ended (`write:<card>`, `global:global`, `ai:<card>`, `ai:book`): saved with the attempt that was counted for them, cleared when they end. One still here when a run is opened was cut off by an unload, so its attempt is given back (not a failure). Absent = none. */
  inflight?: string[];
  /** Saved by earlier versions (the expand passes of a short chapter, removed: the word count is a ceiling). Still read and kept so an old save opens; nothing writes it now. */
  expandPasses?: Record<string, number>;
  /** The trial cards (chapter 1 and its sections, see `bookStructure().trialOf`): only they run before gate 1, which shows their finished result. Absent = an older run: every card is planned before gate 1 as before. */
  trial?: string[];
  /** True while the run waits (or will wait) at the plan review: every chapter is planned, then gate 1 shows the plan before the trial. Absent = the trial runs (or an older run). */
  planReview?: boolean;
  /** The run stops for the owner once, when the trial is written: a finished plan goes straight on to it. Absent = an older run, or one whose owner went back to the plan: it waits at the plan review too. */
  oneStop?: true;
  /** True once the chief editor's pass over every card's plan is done (or given up after {@link MAX_STEP_ATTEMPTS} failures). Absent = not yet; a replan clears it. */
  planEdited?: true;
  /** How many times that pass was started (counted before the call, given back by a stop); cleared with {@link BookPipelineData.planEdited}. Absent = none. */
  planEditAttempts?: number;
  /** The chief editor's opening words to the author, written by that pass; shown once in the chat at the plan review. Cleared with {@link BookPipelineData.planEdited}. Absent = none. */
  planOpening?: string;
  /** Per chapter, where a cut-off write step got to (see {@link BookDraft}). Absent = none; an unreadable one is dropped on read (the chapter is written again). */
  drafted?: Record<string, BookDraft>;
  /** The length plan (reading time first). Absent = an older run: the per-chapter length range and 3-6 points. */
  lengthPlan?: BookLengthPlan;
  /** The kind of book, copied from the root's `book-kind` at start (never changed during a run). Absent = illustrated (today's order); any unknown value reads as illustrated (see `bookKindOf`). */
  kind?: "figures" | "atlas";
  /** Cards that left `order` but stay on the map (and in `accepted`): left out by the editor, the program or the owner, or merged into another card. Absent = none. */
  leftOut?: BookLeftOut;
  /** The role the whole-book plan gave to each card it left out (their notes stay untouched while they are out); a card put back at the gate takes it, else `body`. */
  leftOutRoles?: Record<string, BookRole>;
  /**
   * Per card the plan wrote a card plan into (runs with a length plan only): `before` is the Summary the note had before the first plan, `wrote` the
   * Summary the latest plan put there (both absent for a card whose own Summary the plan kept). When the card leaves the book unwritten, or the book is
   * abandoned or started over, the Summary goes back if it is still the program's, the plan's Prompt comes off and `prompt` (the one the card had
   * before the first plan, if any) goes back. Absent = nothing to give back.
   */
  planWrote?: Record<string, { before?: string; wrote?: string; prompt?: string }>;
  /** The map's card set (ids) the run accepted: the cards of the map when it started, or when the owner chose "carry on as before". Absent = older data: `order`. */
  accepted?: string[];
  /** New cards (not in `order`) the owner chose to leave out with "carry on as before". Absent = none. */
  ignored?: string[];
  /** Cards of `order` that are no longer on the map: a terminal state (never retried, no budget, left out of every count and neighbour). Absent = none. */
  removed?: string[];
  /** The chapters at start or replan: card id -> its title and note path then. Lets a later run name and clean a card that is already gone from the map. Absent = older data (nothing known). */
  chapters?: Record<string, { title: string; path: string }>;
  /** The editor's structure changes of this run, applied once at the plan review (`runId` fences a second reply). Absent = none (or older data, or unreadable and dropped on read). */
  structureEdit?: StructureEditState;
  budget: PipelineBudget;
  /** Per chapter, the independent AI proofread and its in-place fixes. Absent = none yet (or an older run). */
  aiProof?: Record<string, AiProofState>;
  /** The whole-book AI proofread (replaces the consistency check). Absent = not started (or an older run). */
  bookProof?: AiProofState;
  /**
   * The chapter read-through (before the whole-book proofread): the chapters (`<page id>:<revisions of its cards>`) already read. A
   * rewrite of a card changes the revisions, so that chapter is read again. Absent = not started (or an older run).
   */
  readThrough?: { done: boolean; chapters: string[] };
  /** The whole-book consistency check of the writing phase (one call). Absent: not asked yet (or older data). */
  consistency?: BookConsistency;
  /** The models and reasoning level the run started with: a stopped run goes on with them, whatever the settings say now. Absent = an older run (it takes today's and keeps those). */
  models?: BookRunModels;
  /** The language the book is written in, taken at start and kept, also by the reruns of a finished book. Absent = an older run (the interface language). */
  language?: ContentLanguage;
  /** The chapter statuses the reader decided to leave (card id -> the issue as it was): another issue on the chapter is a new one. */
  skippedStatus?: Record<string, string>;
  /** Failed chapters a "fix again" round is doing again: what they said before it, given back when the round is cut short. */
  redoing?: Record<string, { issue: string; proof?: AiProofState; held?: true }>;
  /** Raised by every owner stop; a step result carries the one it started under (absent = 0). */
  stopEpoch?: number;
  /** The last gate presses and what became of them, newest last (`<time> <action> <outcome> [wait=<ms>]`; codes and times only, never owner text). Written beside the state, kept by every state write. Absent = none. */
  gateTrace?: string[];
  /** Raised on every committed transition of the whole state. */
  revision: number;
  startedAt: string;
  phaseStartedAt: string;
}

/** A fixable problem the proofreader found, waiting for a fix call (`chapter`: whole-book only, 1-based). */
export interface AiProofPending {
  id: string;
  quote: string;
  problem: string;
  suggestion: string;
  chapter?: number;
  /** Two sources disagree: the fix writes both versions (`otherChapter`: where the second one stands). */
  both?: true;
  otherChapter?: number;
  /** No page states the claim: the fix takes it out. */
  absent?: true;
  /** A whole-book fix: the card whose text it changed (`chapter` is only the position in the book's text). */
  chapterId?: string;
  /** A fix that was written: the sentence the fix put in the text (absent in an older save; the box then shows the problem). */
  replacement?: string;
}
/** A problem still open once the proofread is over, with a neutral reason code (the screen turns it into a plain sentence). */
export interface AiProofOpen {
  id: string;
  chapter?: number;
  quote: string;
  problem: string;
  reason: string;
  /** As {@link AiProofPending}: one more round has to write both versions too. */
  both?: true;
  otherChapter?: number;
  /** As {@link AiProofPending}: one more round has to take it out too. */
  absent?: true;
  /** The reader decided to leave it: not counted as left, listed with the notices worth a look before sharing. */
  skipped?: true;
}
/** One AI proofread (a chapter's or the book's): which step is next, the calls used for it, and what it found. */
export interface AiProofState {
  /** The text it was asked about (revision and body hash); a result for another key is dropped. */
  key: string;
  /** Calls started for the current `step` of the current `round` (counted before the call, given back on a stop or budget pause). */
  attempts: number;
  /** Fix rounds finished so far (0..{@link MAX_AI_FIX_ROUNDS}). */
  round: number;
  step: "proof" | "fix";
  done?: boolean;
  /** The proofread could not finish (every attempt failed): never shown as all solved. */
  incomplete?: boolean;
  /** Items the proofreader checked whose quote stood in the text (N). */
  checked: number;
  /** Places the fix calls changed. */
  fixed: number;
  open: AiProofOpen[];
  /** With step "fix": what the fix call must repair. */
  pending?: AiProofPending[];
  /** The places a fix call changed, as the proofreader described them (the chapter's box tells each in one sentence). */
  fixes?: AiProofPending[];
  /** Reason codes of fixes that were blocked in the last fix round, by item id. */
  refused?: Record<string, string>;
  /** The replacement texts the fix rounds wrote: a later check that still quotes one of them found the problem still present. */
  applied?: string[];
  /** One more fix-and-check round over a finished proofread is in progress (`reopenAiRound`); an older save has none. */
  again?: true;
  /**
   * The whole book only: the chapters (card ids) the last check left out because they were AI-locked. With it the proofread is
   * `incomplete` (never shown as all solved) yet may still take one more round ("fix again") once a chapter is unlocked.
   */
  locked?: string[];
  /** The whole book only: the AI wrote a chapter again after the book was done, so this proofread read an older text. */
  stale?: true;
  /** The reader decided to leave the proofread unfinished (`incomplete` or `stale`); the book then never reads as finished. */
  skipped?: true;
  /** One more whole check is in progress (`reopenAiCheck`): what the slot said before it, given back when the round is cut short. */
  before?: Pick<AiProofState, "key" | "open" | "incomplete" | "stale" | "skipped" | "locked">;
}

/**
 * Two chapters (card ids) that state the same fact differently: what each says (model text, one line) and a suggested fix. With
 * `kind: "reference"` (found without a model): chapter `a` names chapter `b` by a wrong number or "next/previous"; `claimA` is the
 * sentence, `claimB` the words used, `suggestion` the right ones. It concerns `a` only.
 */
export interface ConsistencyFinding {
  /**
   * Absent: two chapters disagree (the model's finding, or the program's number check; `a` and `b` may be one chapter). `removed`:
   * chapter `a` still names the removed chapter `b` (title in `claimB`, found by the program). `direction`: chapter `a` says
   * chapter `b`'s subject comes later or came earlier (pointer words in `claimB`) and it is the other way (`suggestion`).
   */
  kind?: "reference" | "removed" | "direction";
  a: string;
  b: string;
  claimA: string;
  claimB: string;
  suggestion: string;
  /** The claim is the model's paraphrase (no sentence of the chapter matched it): shown without quotes. */
  looseA?: true;
  looseB?: true;
}
export interface BookConsistency {
  /** The chapters and revisions it was asked for (`consistencyKey`). */
  key: string;
  /** Calls started for `key` (counted before the call, given back on a stop or budget pause). */
  attempts: number;
  /** The check for `key` finished (with or without findings); a failed check that used every attempt is never `done`. */
  done?: boolean;
  /** Each chapter's revision when the finished check read it: a finding counts for a chapter only while its revision is the same. */
  revisions?: Record<string, number>;
  findings?: ConsistencyFinding[];
}

export type BookPipelineRead =
  | { kind: "absent" }
  /** `structureUnreadable`: `structureEdit` was malformed and is left out of `data` (the saved map is untouched); the caller logs `structure_unreadable`. */
  | { kind: "usable"; data: BookPipelineData; structureUnreadable?: true }
  | { kind: "unusable"; reason: string; raw: unknown };

/** A neutral failure code: short, no spaces, no owner text. */
export const FAILURE_CODE = /^[A-Za-z0-9_.:-]{1,60}$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

const isText = (value: unknown): value is string => typeof value === "string";
function consistencyShape(value: unknown): boolean {
  if (!isObject(value) || !isText(value.key) || !isCount(value.attempts)) return false;
  if (value.done !== undefined && typeof value.done !== "boolean") return false;
  if (value.revisions !== undefined && (!isObject(value.revisions) || !Object.values(value.revisions).every(isCount)))
    return false;
  return (
    value.findings === undefined ||
    (Array.isArray(value.findings) &&
      value.findings.every(
        item =>
          isObject(item) &&
          (item.kind === undefined ||
            item.kind === "reference" ||
            item.kind === "removed" ||
            item.kind === "direction") &&
          (item.looseA === undefined || item.looseA === true) &&
          (item.looseB === undefined || item.looseB === true) &&
          isText(item.a) &&
          isText(item.b) &&
          isText(item.claimA) &&
          isText(item.claimB) &&
          isText(item.suggestion)
      ))
  );
}

const asObject = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});
function aiProofShape(value: unknown): boolean {
  if (!isObject(value) || !isText(value.key) || !isCount(value.attempts) || !isCount(value.round)) return false;
  if (value.round > MAX_AI_FIX_ROUNDS || (value.step !== "proof" && value.step !== "fix")) return false;
  if (value.done !== undefined && typeof value.done !== "boolean") return false;
  if (value.incomplete !== undefined && typeof value.incomplete !== "boolean") return false;
  if (value.again !== undefined && value.again !== true) return false;
  if (value.locked !== undefined && !isTextList(value.locked)) return false;
  if (
    value.before !== undefined &&
    !aiProofShape({ attempts: 0, round: 0, step: "proof", checked: 0, fixed: 0, ...asObject(value.before) })
  )
    return false;
  if (!isCount(value.checked) || !isCount(value.fixed)) return false;
  const items = (list: unknown, extra: readonly string[]): boolean =>
    Array.isArray(list) &&
    list.every(
      item =>
        isObject(item) &&
        isText(item.id) &&
        isText(item.quote) &&
        isText(item.problem) &&
        extra.every(key => isText(item[key])) &&
        (item.chapter === undefined || isCount(item.chapter)) &&
        (item.both === undefined || item.both === true) &&
        (item.absent === undefined || item.absent === true) &&
        (item.otherChapter === undefined || isCount(item.otherChapter)) &&
        (item.chapterId === undefined || isText(item.chapterId))
    );
  if (!items(value.open, ["reason"])) return false;
  if (value.pending !== undefined && !items(value.pending, ["suggestion"])) return false;
  if (value.fixes !== undefined && !items(value.fixes, ["suggestion"])) return false;
  if (value.applied !== undefined && !(Array.isArray(value.applied) && value.applied.every(isText))) return false;
  return value.refused === undefined || (isObject(value.refused) && Object.values(value.refused).every(isText));
}

function lengthPlanShape(value: unknown): boolean {
  if (!isObject(value)) return false;
  const minutes = (v: unknown): boolean => isCount(v) && v >= 1;
  return (
    minutes(value.minutes) &&
    (value.planned === undefined || minutes(value.planned)) &&
    (value.actual === undefined || isCount(value.actual)) &&
    (value.unit === "字" || value.unit === "words") &&
    isCount(value.total) &&
    isCount(value.round) &&
    isObject(value.weights) &&
    Object.values(value.weights).every(w => typeof w === "number" && Number.isFinite(w))
  );
}
const isTextList = (value: unknown): boolean => Array.isArray(value) && value.every(isText);
const OP_TEXT_FIELDS: Record<string, readonly string[]> = {
  add: ["title", "summary", "parent", "ref"],
  remove: ["card"],
  merge: ["card", "into"],
  move: ["card", "parent"],
  rename: ["card", "title"]
};
function structureOpShape(op: unknown): boolean {
  if (!isObject(op) || !isText(op.id) || !isText(op.reason) || !isText(op.kind)) return false;
  const fields = Object.hasOwn(OP_TEXT_FIELDS, op.kind) ? OP_TEXT_FIELDS[op.kind] : undefined;
  if (!fields || !fields.every(key => isText(op[key]))) return false;
  if ((op.role !== undefined && op.role !== "closing") || (op.from !== undefined && !isTextList(op.from))) return false;
  return op.after === undefined || isText(op.after);
}
const structureNodeShape = (node: unknown): boolean =>
  isObject(node) && isText(node.id) && (node.parentId === null || isText(node.parentId)) && isText(node.title);
/** True when `value` is a well-formed {@link StructureEditState}. */
function structureEditShape(value: unknown): boolean {
  if (!isObject(value) || !isText(value.runId) || !value.runId) return false;
  if (!Array.isArray(value.applied)) return false;
  for (const item of value.applied) {
    if (!isObject(item) || !isText(item.id) || !structureOpShape(item.op) || !isObject(item.before)) return false;
    const before = item.before;
    if (!(before.parent === null || isText(before.parent)) || !isText(before.title)) return false;
    if (before.after !== undefined && !isText(before.after)) return false;
    if (before.summary !== undefined && !isText(before.summary)) return false;
    if (before.homes !== undefined && !isTextList(before.homes)) return false;
    if (before.subtree !== undefined && !(Array.isArray(before.subtree) && before.subtree.every(structureNodeShape)))
      return false;
  }
  if (!Array.isArray(value.rejected) || !value.rejected.every(r => isObject(r) && isText(r.id) && isText(r.code)))
    return false;
  if (value.overCap !== undefined && value.overCap !== true) return false;
  if (value.undone !== undefined && !isTextList(value.undone)) return false;
  if (value.struck !== undefined && !isTextList(value.struck)) return false;
  if (value.round !== undefined && !isCount(value.round)) return false;
  if (value.archived !== undefined && !(isObject(value.archived) && Object.values(value.archived).every(isText)))
    return false;
  const before = value.before;
  return (
    isObject(before) && isText(before.rootId) && Array.isArray(before.nodes) && before.nodes.every(structureNodeShape)
  );
}

function problem(raw: unknown): string | undefined {
  if (!isObject(raw)) return "not an object";
  if (raw.v !== 1) return "unsupported version";
  if (typeof raw.runId !== "string" || !raw.runId) return "runId";
  if (!PIPELINE_PHASES.includes(raw.phase as PipelinePhase)) return "phase";
  if (!PIPELINE_STATUSES.includes(raw.status as PipelineStatus)) return "status";
  if (
    raw.pauseReason !== undefined &&
    raw.pauseReason !== "budget" &&
    raw.pauseReason !== "failed" &&
    raw.pauseReason !== "map"
  )
    return "pauseReason";
  for (const key of ["accepted", "ignored", "removed"] as const) {
    const list = raw[key];
    if (list !== undefined && (!Array.isArray(list) || list.some(id => typeof id !== "string" || !id))) return key;
  }
  if (
    raw.chapters !== undefined &&
    (!isObject(raw.chapters) ||
      Object.values(raw.chapters).some(
        entry => !isObject(entry) || typeof entry.title !== "string" || typeof entry.path !== "string"
      ))
  )
    return "chapters";
  if (raw.changed !== undefined) {
    const changed = raw.changed;
    if (
      !isObject(changed) ||
      !Array.isArray(changed.added) ||
      !Array.isArray(changed.missing) ||
      (changed.added as unknown[]).concat(changed.missing as unknown[]).some(id => typeof id !== "string")
    )
      return "changed";
  }
  if (raw.failureCode !== undefined && (typeof raw.failureCode !== "string" || !FAILURE_CODE.test(raw.failureCode)))
    return "failureCode";
  if (!Array.isArray(raw.order) || raw.order.some(id => typeof id !== "string" || !id)) return "order";
  if (new Set(raw.order).size !== raw.order.length) return "order has duplicates";
  if (typeof raw.globalPlanned !== "boolean") return "globalPlanned";
  if (!isObject(raw.attempts) || !isCount(raw.attempts.global)) return "attempts";
  for (const [key, value] of Object.entries(raw.attempts)) {
    if (key === "global") continue;
    if (!isObject(value) || STEPS.some(step => !isCount(value[step]))) return "attempts entry";
  }
  if (!isObject(raw.revisions) || Object.values(raw.revisions).some(value => !isCount(value))) return "revisions";
  if (
    raw.pendingReset !== undefined &&
    (!Array.isArray(raw.pendingReset) || raw.pendingReset.some(id => typeof id !== "string"))
  )
    return "pendingReset";
  if (
    raw.autoRoles !== undefined &&
    (!Array.isArray(raw.autoRoles) || raw.autoRoles.some(id => typeof id !== "string"))
  )
    return "autoRoles";
  if (raw.inflight !== undefined && (!Array.isArray(raw.inflight) || raw.inflight.some(key => typeof key !== "string")))
    return "inflight";
  if (
    raw.autoFixes !== undefined &&
    (!isObject(raw.autoFixes) || Object.values(raw.autoFixes).some(value => !isCount(value)))
  )
    return "autoFixes";
  if (
    raw.lengthOnlyFixes !== undefined &&
    (!Array.isArray(raw.lengthOnlyFixes) || raw.lengthOnlyFixes.some(id => typeof id !== "string"))
  )
    return "lengthOnlyFixes";
  if (
    raw.expandPasses !== undefined &&
    (!isObject(raw.expandPasses) || Object.values(raw.expandPasses).some(value => !isCount(value)))
  )
    return "expandPasses";
  if (
    raw.trial !== undefined &&
    (!Array.isArray(raw.trial) || raw.trial.some(id => typeof id !== "string" || !(raw.order as string[]).includes(id)))
  )
    return "trial";
  if (raw.lengthPlan !== undefined && !lengthPlanShape(raw.lengthPlan)) return "lengthPlan";
  if (
    raw.leftOut !== undefined &&
    (!isObject(raw.leftOut) ||
      Object.values(raw.leftOut).some(entry => !isObject(entry) || (entry.into !== undefined && !isText(entry.into))))
  )
    return "leftOut";
  if (
    raw.leftOutRoles !== undefined &&
    (!isObject(raw.leftOutRoles) || Object.values(raw.leftOutRoles).some(role => readBookRole(role) === undefined))
  )
    return "leftOutRoles";
  if (
    raw.planWrote !== undefined &&
    (!isObject(raw.planWrote) ||
      Object.values(raw.planWrote).some(
        entry =>
          !isObject(entry) ||
          (entry.before !== undefined && !isText(entry.before)) ||
          (entry.wrote !== undefined && !isText(entry.wrote)) ||
          (entry.prompt !== undefined && !isText(entry.prompt)) ||
          (entry.before === undefined) !== (entry.wrote === undefined)
      ))
  )
    return "planWrote";
  if (raw.planReview !== undefined && raw.planReview !== true) return "planReview";
  if (raw.oneStop !== undefined && raw.oneStop !== true) return "oneStop";
  if (raw.planEdited !== undefined && raw.planEdited !== true) return "planEdited";
  if (raw.planEditAttempts !== undefined && !isCount(raw.planEditAttempts)) return "planEditAttempts";
  if (
    !isObject(raw.budget) ||
    !isCount(raw.budget.used) ||
    !isCount(raw.budget.limit) ||
    raw.budget.limit < 1 ||
    (raw.budget.tokensUsed !== undefined && !isCount(raw.budget.tokensUsed)) ||
    (raw.budget.tokenLimit !== undefined && !isCount(raw.budget.tokenLimit)) ||
    (raw.budget.tokenAuto !== undefined && raw.budget.tokenAuto !== true)
  )
    return "budget";
  if (raw.consistency !== undefined && !consistencyShape(raw.consistency)) return "consistency";
  if (raw.aiProof !== undefined && (!isObject(raw.aiProof) || !Object.values(raw.aiProof).every(aiProofShape)))
    return "aiProof";
  if (raw.bookProof !== undefined && !aiProofShape(raw.bookProof)) return "bookProof";
  if (
    raw.skippedStatus !== undefined &&
    (!isObject(raw.skippedStatus) || !Object.values(raw.skippedStatus).every(isText))
  )
    return "skippedStatus";
  if (
    raw.redoing !== undefined &&
    (!isObject(raw.redoing) ||
      !Object.values(raw.redoing).every(
        entry => isObject(entry) && isText(entry.issue) && (entry.proof === undefined || aiProofShape(entry.proof))
      ))
  )
    return "redoing";
  if (
    raw.readThrough !== undefined &&
    (!isObject(raw.readThrough) ||
      typeof raw.readThrough.done !== "boolean" ||
      !Array.isArray(raw.readThrough.chapters) ||
      raw.readThrough.chapters.some(entry => typeof entry !== "string"))
  )
    return "readThrough";
  if (raw.stopEpoch !== undefined && !isCount(raw.stopEpoch)) return "stopEpoch";
  if (
    raw.gateTrace !== undefined &&
    (!Array.isArray(raw.gateTrace) || raw.gateTrace.some(line => typeof line !== "string"))
  )
    return "gateTrace";
  if (!isCount(raw.revision)) return "revision";
  if (typeof raw.startedAt !== "string" || typeof raw.phaseStartedAt !== "string") return "timestamps";
  return undefined;
}

function draftedShape(value: unknown): value is Record<string, BookDraft> {
  if (!isObject(value)) return false;
  return Object.values(value).every(
    entry =>
      isObject(entry) &&
      isCount(entry.revision) &&
      (entry.lengthRound === undefined || isCount(entry.lengthRound)) &&
      typeof entry.fingerprint === "string" &&
      /^[0-9a-f]{8,64}$/.test(entry.fingerprint) &&
      (entry.stage === "authored" || entry.stage === "composed" || entry.stage === "filled") &&
      (entry.figures === undefined ||
        (Array.isArray(entry.figures) &&
          entry.figures.every(
            (figure: unknown) =>
              isObject(figure) &&
              isCount(figure.slot) &&
              typeof figure.title === "string" &&
              typeof figure.mermaid === "string" &&
              (figure.fence === undefined || figure.fence === "vam-figure")
          )))
  );
}

/** Reads `map.bookPipeline`. A missing key is `absent`; anything that fails validation is `unusable` (and must be kept as saved). */
export function readBookPipeline(map: { bookPipeline?: unknown }): BookPipelineRead {
  if (map.bookPipeline === undefined) return { kind: "absent" };
  const found = problem(map.bookPipeline);
  if (found) return { kind: "unusable", reason: found, raw: map.bookPipeline };
  let data = map.bookPipeline as BookPipelineData;
  // The opening is only words for the chat: a malformed or over-long one is dropped, never a reason to refuse the run.
  if (data.planOpening !== undefined && (typeof data.planOpening !== "string" || data.planOpening.length > 2000)) {
    const { planOpening: _opening, ...rest } = data;
    data = rest;
  }
  // An unreadable draft record is dropped: the chapter is then written again, as before the record existed.
  if (data.drafted !== undefined && !draftedShape(data.drafted)) {
    const { drafted: _drafted, ...rest } = data;
    data = rest;
  }
  // Unreadable models are dropped too: the run then gets its models as an older run does (`keepRunModels`).
  if (data.models !== undefined) {
    const { models, ...rest } = data;
    const known = bookRunModels(models);
    data = known ? { ...rest, models: known } : rest;
  }
  if (data.language !== undefined && !isContentLanguage(data.language)) {
    const { language: _language, ...rest } = data;
    data = rest;
  }
  if (data.structureEdit !== undefined && !structureEditShape(data.structureEdit)) {
    const { structureEdit: _dropped, ...rest } = data;
    return { kind: "usable", data: rest, structureUnreadable: true };
  }
  return { kind: "usable", data };
}

/** The language of the map's book: the one it started with, else (no book, or an older one) the interface's. */
export function bookLanguage(map: { bookPipeline?: unknown } | null | undefined, ui: ContentLanguage): ContentLanguage {
  const read = map ? readBookPipeline(map) : undefined;
  return (read?.kind === "usable" && read.data.language) || ui;
}

/** Where the retired v2 engine kept a book's data: `Notes/book-data.json` in the map's folder. */
export function v2BookSidecarPath(mapPath: string): string {
  const folder = mapPath.split("/").slice(0, -1).join("/");
  return folder ? `${folder}/Notes/book-data.json` : "Notes/book-data.json";
}
/** `bookPipeline` as the retired v2 engine wrote it (`v: 2`). */
export const isV2Pipeline = (raw: unknown): boolean => isObject(raw) && raw.v === 2;
/**
 * A book made by the retired v2 engine: its `bookPipeline` has `v: 2`, or its sidecar (v2BookSidecarPath) exists. This engine
 * never writes to one; the bar offers only to give it up. readBookPipeline is unchanged (a v2 key still reads as unusable).
 */
export function isV2Book(map: { bookPipeline?: unknown }, sidecarExists: boolean): boolean {
  return sidecarExists || isV2Pipeline(map.bookPipeline);
}

/**
 * What a picture-book run takes away from the map's cards while it owns the map (any phase before "done", running or stopped; abandon
 * deletes `bookPipeline`): card AI until the book is done, and structure edits while the program plans, writes or checks. Gate 1 keeps
 * structure edits: the plan review detects hand-made changes and asks to replan or keep.
 */
export function bookCardLock(phase: PipelinePhase | undefined): { ai: boolean; structure: boolean } {
  if (phase === undefined || phase === "done") return { ai: false, structure: false };
  return { ai: true, structure: phase !== "gate1" };
}

/**
 * The cards that belong to the book tree: every card under the root topic(s) the run's chapters hang from. Another tree on the same
 * map (a research tree, a root added later) is not in it, so the book's locks never reach it; that holds too for a run whose saved
 * `accepted` lists the research cards (a structure edit used to write the whole map there). Null when no chapter can be found on the
 * map (the run is unreadable against it): the caller then keeps the whole map locked, as before.
 */
export function bookTreeIds(
  all: readonly Pick<MapNode, "id" | "parentId" | "treeKind">[],
  data: Pick<BookPipelineData, "order" | "accepted">
): Set<string> | null {
  const nodes = bookScopeNodes(all);
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rootOf = (id: string): string | null => {
    const seen = new Set<string>();
    let cur = byId.get(id);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (!cur.parentId) return cur.id;
      cur = byId.get(cur.parentId);
    }
    return null;
  };
  const roots = new Set<string>();
  for (const id of [...data.order, ...(data.accepted ?? [])]) {
    const root = byId.has(id) ? rootOf(id) : null;
    if (root) roots.add(root);
  }
  if (!roots.size) return null;
  const ids = new Set<string>();
  for (const node of nodes) {
    const root = rootOf(node.id);
    if (root && roots.has(root)) ids.add(node.id);
  }
  return ids;
}

/** The cards the run works on: `order` without the cards the map lost. The one list scheduling, completion, counts, neighbours and the chapter list share. */
export function effectiveOrder(data: Pick<BookPipelineData, "order" | "removed">): string[] {
  const gone = data.removed;
  return gone?.length ? data.order.filter(id => !gone.includes(id)) : data.order;
}
/**
 * ai-flows AI lock: whether the book has no closing page (and the bar no button to it). The runner decides it from the page's own items
 * and saves it (`closingSkipped`); a save from before that field falls back to the older rule: every card left out as locked and
 * nothing checked or open.
 */
export function closingPageSkipped(data: BookPipelineData): boolean {
  if (typeof data.closingSkipped === "boolean") return data.closingSkipped;
  const order = effectiveOrder(data);
  const locked = data.bookProof?.locked;
  if (!order.length || !locked || !order.every(id => locked.includes(id))) return false;
  const slots = [data.bookProof, ...order.map(id => data.aiProof?.[id])];
  return slots.every(slot => !slot || (!slot.checked && !slot.open.length));
}
/** How the map's cards (`mapIds`) differ from what the run accepted: new cards, and cards of the run that are gone. */
export function mapDifference(
  data: BookPipelineData,
  mapIds: readonly string[]
): { added: string[]; missing: string[] } {
  const accepted = new Set(data.accepted ?? data.order);
  const onMap = new Set(mapIds);
  return {
    added: mapIds.filter(id => !accepted.has(id)),
    missing: effectiveOrder(data).filter(id => !onMap.has(id))
  };
}

export function emptyAttempts(): StepAttempts {
  return { plan: 0, write: 0, proof: 0 };
}
/** A card's attempt counts; zeros when it has none yet. */
export function attemptsOf(data: BookPipelineData, nodeId: string): StepAttempts {
  const entry = nodeId === "global" ? undefined : data.attempts[nodeId];
  return isObject(entry) ? { ...emptyAttempts(), ...entry } : emptyAttempts();
}

/** True when the call cap is reached or (with a token limit) the tokens are all spent. */
export function budgetSpent(budget: PipelineBudget): boolean {
  return (
    budget.used >= budget.limit || (budget.tokenLimit !== undefined && (budget.tokensUsed ?? 0) >= budget.tokenLimit)
  );
}

/** Takes one call from the budget, or null when none is left (calls or tokens). The token fields are kept as they are. */
export function reserveBudget(budget: PipelineBudget): PipelineBudget | null {
  return budgetSpent(budget) ? null : { ...budget, used: budget.used + 1 };
}

/** The saved budget `latest` with a reservation or spend `next` applied: counts never go down; the limits are the latest ones (an owner's raise is kept). */
export function mergeBudget(latest: PipelineBudget, next: PipelineBudget): PipelineBudget {
  return {
    used: Math.max(latest.used, next.used),
    limit: latest.limit,
    ...(latest.tokenLimit !== undefined
      ? { tokensUsed: Math.max(latest.tokensUsed ?? 0, next.tokensUsed ?? 0), tokenLimit: latest.tokenLimit }
      : {}),
    ...(latest.tokenAuto ? { tokenAuto: true as const } : {})
  };
}
