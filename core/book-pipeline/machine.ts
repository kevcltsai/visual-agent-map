/**
 * Picture-book pipeline state machine. Pure: `nextActions` says what may happen next from the persisted state and the cards'
 * stages; the reducers are the only functions that change a state, each returns a new one and leaves its input alone.
 * The AI only fills content; every gate (retries, needs-review, budget pause, stale results) is decided here.
 *
 * Contract (plan revisions 1-3): a step is dispatched by `beginStep` (counts one attempt, saved before the call), and its
 * result is committed with a token that carries the run and the card revision it started under. A result whose run, stop state
 * or revision no longer matches is dropped. The promise is at least once, never lost: a card's stage in its note is the truth
 * of what is done, so after any crash `nextActions` re-derives the next step from the stages and the saved counters.
 */
import {
  BOOK_FINISH_CALLS,
  BOOK_NEW_CHAPTER_CALLS,
  BOOK_TOKENS_PER_CALL,
  DEFAULT_BUDGET_LIMIT,
  budgetSpent,
  FAILURE_CODE,
  BOOK_EXPAND_PASSES,
  MAX_AI_FIX_ROUNDS,
  MAX_AUTO_FIXES,
  MAX_STEP_ATTEMPTS,
  attemptsOf,
  effectiveOrder,
  emptyAttempts,
  mapDifference,
  type AiProofOpen,
  type AiProofPending,
  type AiProofState,
  type BookLengthPlan,
  type BookPipelineData,
  type PipelineStage,
  type PipelineStep
} from "./model";
import { aiProofKey } from "./ai-proof";

export type PipelineStepKind = "global" | PipelineStep;

export type PipelineAction =
  | { type: "reset_stage"; nodeId: string }
  | { type: "global_plan" }
  | { type: "card_plan" | "card_write" | "card_proof"; nodeId: string }
  /** Every card is planned: the chief editor reads all the plans together once (one call), before gate 1. */
  | { type: "plan_edit" }
  /** The step's attempts are used up: write `needs-review` on the card, then keep going. */
  | { type: "mark_needs_review"; nodeId: string; step: PipelineStep }
  /** A written and checked chapter: the independent AI proofread (`ai_proof`) or the in-place fix it asked for (`ai_fix`). */
  | { type: "ai_proof"; nodeId: string }
  | { type: "ai_fix"; nodeId: string }
  /** Every chapter is done: the whole-book AI proofread, or the fix across chapters it asked for. */
  | { type: "book_ai_proof" }
  | { type: "book_ai_fix" }
  /** Every chapter is done: the author reads one chapter page with its sections once (cut-only), before the whole-book proofread. */
  | { type: "book_read_through"; nodeId: string }
  | { type: "advance_phase" };

/** The busy key of the whole-book AI proofread and its fix (never a card id). */
export const BOOK_PROOF_BUSY = "#book-proof";
/** The busy key of the chief editor's pass over the plans. */
export const PLAN_EDIT_BUSY = "#plan-edit";
/** The pass needs this many cards to have anything to compare. */
export const PLAN_EDIT_MIN_CARDS = 3;

/** Why nothing (more) runs. `gate1`/`gate2` wait for the owner; `done` is final. */
export type PipelineHold = "stopped" | "budget" | "global_failed" | "gate1" | "gate2" | "done" | "empty";

export interface PipelinePlan {
  actions: PipelineAction[];
  /** Set when no action may be started because of a gate, a stop or a failed whole-book plan. */
  hold?: PipelineHold;
}

/** What `nextActions` needs of a card: its stored stage (undefined = not planned yet). */
export type CardStages = Readonly<Record<string, PipelineStage | undefined>>;

/** A dispatched step's identity; a result commits only while it is still current. */
export interface StepToken {
  runId: string;
  kind: PipelineStepKind;
  nodeId?: string;
  /** The card's revision when the step started (0 for the whole-book plan). */
  revision: number;
  /** The run's stop generation when the step started; a stop raises it, so a result from before a stop can never commit after a resume. */
  stopEpoch: number;
  /** The length round (`lengthPlan.round`) the step started in; absent for a run without a length plan. A change of length makes an older result stale. */
  lengthRound?: number;
}

/** The trial of a book without a known structure: the preface and chapter 1. */
const FLAT_TRIAL = 2;
const clone = (data: BookPipelineData): BookPipelineData => JSON.parse(JSON.stringify(data)) as BookPipelineData;
const ranked = (stage: PipelineStage | undefined): number =>
  stage === undefined ? 0 : stage === "planned" ? 1 : stage === "written" ? 2 : 3;

export function newBookPipeline(input: {
  runId: string;
  order: readonly string[];
  now: string;
  budgetLimit?: number;
  /** The most tokens the run may spend (input + output of every call); absent = no token limit. */
  tokenLimit?: number;
  /** Cards that carry a stage from before this run: it is stale (never trusted across runs) and gets cleared first. */
  staleStages?: readonly string[];
  /** Cards whose role the pipeline wrote itself (see `BookPipelineData.autoRoles`). */
  autoRoles?: readonly string[];
  /** The id -> title and note path of every chapter now (see `BookPipelineData.chapters`). */
  chapters?: Readonly<Record<string, { title: string; path: string }>>;
  /** The trial cards (`bookStructure().trialOf()`). Absent: the first two cards (a book of chapters only: the preface and chapter 1). */
  trial?: readonly string[];
  /** The book's length plan (reading time first); absent = a run with the per-chapter range. */
  lengthPlan?: BookLengthPlan;
}): BookPipelineData {
  if (!input.order.length) throw new Error("empty order");
  if (input.order.includes("global")) throw new Error("reserved node id");
  return {
    v: 1,
    runId: input.runId,
    phase: "planning",
    status: "running",
    order: [...input.order],
    accepted: [...input.order],
    ...(input.lengthPlan ? { lengthPlan: { ...input.lengthPlan, weights: { ...input.lengthPlan.weights } } } : {}),
    ...(input.chapters && Object.keys(input.chapters).length ? { chapters: { ...input.chapters } } : {}),
    globalPlanned: false,
    attempts: { global: 0 },
    revisions: {},
    ...(input.staleStages?.length ? { pendingReset: [...input.staleStages] } : {}),
    ...(input.autoRoles?.length ? { autoRoles: [...input.autoRoles] } : {}),
    trial: input.trial ? input.trial.slice() : input.order.slice(0, FLAT_TRIAL),
    planReview: true,
    budget: {
      used: 0,
      limit: input.budgetLimit ?? DEFAULT_BUDGET_LIMIT,
      ...(input.tokenLimit !== undefined ? { tokensUsed: 0, tokenLimit: input.tokenLimit } : {})
    },
    revision: 0,
    startedAt: input.now,
    phaseStartedAt: input.now
  };
}

export function cardRevision(data: BookPipelineData, nodeId: string): number {
  return data.revisions[nodeId] ?? 0;
}

/** The three gates of a run: the plan review, the trial's result, and the one before the book counts as done. */
export type PipelineGate = "plan" | "trial" | "final";
/**
 * Whether the run stops at a gate until the owner confirms. The one place that decides it: the plan review waits (the direction is
 * the owner's), and so does the trial's result (written and proofread, the owner reads it before the rest is written: OK writes the
 * rest, or the run goes back to the plan). The final gate passes by itself, the AI proofread being the check that follows. A gate 1
 * with neither a plan review nor a trial (an older saved run) has nothing to show the owner: it passes on into the writing.
 */
export function gateWaitsForPerson(data: BookPipelineData, gate: PipelineGate): boolean {
  return gate === "plan" || (gate === "trial" && !!data.trial?.length);
}

/** The calls the budget still allows: the call cap's rest, and (with a token limit) the tokens' rest in calls, whichever is less. */
export function budgetRoomCalls(budget: BookPipelineData["budget"]): number {
  const calls = budget.limit - budget.used;
  if (budget.tokenLimit === undefined) return calls;
  return Math.min(calls, Math.floor((budget.tokenLimit - (budget.tokensUsed ?? 0)) / BOOK_TOKENS_PER_CALL));
}

/**
 * The calls the wrap-up gate wants in the room: every started chapter's finish, every chapter still to write (`remaining`), and the
 * whole-book proofread when it is still to run. The machine's gates and the budget bar's "add" both read this one sum.
 */
export function wrapUpCalls(started: number, remaining: number, wholeBook = false): number {
  return (
    Math.max(0, started) * BOOK_FINISH_CALLS +
    Math.max(0, remaining) * BOOK_NEW_CHAPTER_CALLS +
    (wholeBook ? 1 + 2 * MAX_AI_FIX_ROUNDS : 0)
  );
}

/** The tokens to add (whole 10-thousands, rounded up) so that {@link addTokenBudget} leaves room for `needCalls`: one press is always enough. */
export function addTokensToPass(budget: BookPipelineData["budget"], needCalls: number): number {
  const STEP = 10_000;
  const roomTokens = budget.tokenLimit === undefined ? 0 : budget.tokenLimit - (budget.tokensUsed ?? 0);
  const shortTokens = needCalls * BOOK_TOKENS_PER_CALL - roomTokens;
  let add = Math.max(1, Math.ceil(shortTokens / STEP)) * STEP;
  for (let i = 0; i < 1000; i++) {
    const room = budgetRoomCalls({
      ...budget,
      limit: budget.limit + Math.max(100, Math.ceil((1.5 * add) / BOOK_TOKENS_PER_CALL)),
      ...(budget.tokenLimit === undefined ? {} : { tokenLimit: budget.tokenLimit + add })
    });
    if (room >= needCalls) break;
    add += STEP;
  }
  return add;
}

/**
 * What may start now, from the saved state and the cards' stages (a card that is already in flight is the caller's business:
 * pass its node id in `busy` and it is skipped). Idempotent: running it twice without a reducer in between gives the same plan.
 */
export function nextActions(
  data: BookPipelineData,
  stages: CardStages,
  busy: ReadonlySet<string> = new Set(),
  options: {
    /** The runner can run the AI proofread (chapter and book). */ aiProof?: boolean;
    /** Chapters whose author side is not settled: an automatic redo (and its expansion) is queued, so their text will still change. */
    authorPending?: ReadonlySet<string>;
    /** The runner can run the chapter read-through: the chapter pages that have sections, each with its cards (page first). */
    readThrough?: readonly ReadThroughChapter[];
  } = {}
): PipelinePlan {
  if (data.status === "stopped") return { actions: [], hold: data.pauseReason === "budget" ? "budget" : "stopped" };
  if (data.phase === "done") return { actions: [], hold: "done" };
  const order = effectiveOrder(data);
  if (!order.length) return { actions: [], hold: "empty" };
  const resets = (data.pendingReset ?? []).filter(id => order.includes(id) && stages[id] !== undefined);
  if (data.pendingReset?.length) {
    // Stale stages go first; a stage that is already clear needs no action, only the (idempotent) bookkeeping.
    return resets.length
      ? { actions: resets.map(nodeId => ({ type: "reset_stage", nodeId })) }
      : { actions: [{ type: "advance_phase" }] };
  }
  if (data.phase === "gate1") {
    if (gateWaitsForPerson(data, data.planReview ? "plan" : "trial")) return { actions: [], hold: "gate1" };
    return { actions: [{ type: "advance_phase" }] };
  }
  if (data.phase === "gate2") {
    if (gateWaitsForPerson(data, "final")) return { actions: [], hold: "gate2" };
    // An older run parked at gate 2: the whole-book AI proofread still runs, then the run is done.
    if (options.aiProof && bookProofDue(data)) {
      if (busy.size) return { actions: [] };
      const reads = readThroughActions(data, options.readThrough);
      return { actions: reads.length ? reads : [bookProofAction(data)] };
    }
    return busy.size ? { actions: [] } : { actions: [{ type: "advance_phase" }] };
  }
  const actions: PipelineAction[] = [];
  if (data.phase === "planning") {
    if (!data.globalPlanned) {
      if (data.attempts.global >= MAX_STEP_ATTEMPTS) return { actions: [], hold: "global_failed" };
      return { actions: busy.has("global") ? [] : [{ type: "global_plan" }] };
    }
  }
  // Every chapter is planned before any chapter is written (a trial too): a brief written later cannot change a chapter already written.
  const allPlanned = order.every(id => ranked(stages[id]) >= 1);
  // The chief editor's pass: once, when every card is planned and none is written yet, before the plan review. A trial run with no plan review
  // pending (an older run, or a trial replanned after the owner passed the plan gate) is left alone.
  if (
    data.phase === "planning" &&
    allPlanned &&
    !data.planEdited &&
    order.length >= PLAN_EDIT_MIN_CARDS &&
    (data.planReview === true || !data.trial?.length) &&
    (data.planEditAttempts ?? 0) < MAX_STEP_ATTEMPTS &&
    order.every(id => ranked(stages[id]) === 1)
  )
    return { actions: busy.size ? [] : [{ type: "plan_edit" }] };
  // Wrap-up before the limit: a chapter already started (written, or being written, with its proofs still to run) must be able to finish. While the
  // room left cannot cover those proofs and one more chapter, no new chapter and no new fix round starts; what runs finishes, then the run pauses
  // for the budget (`hold: "budget"`), never in the middle of a chapter.
  const room = budgetRoomCalls(data.budget);
  let startedChapters = order.filter(id => {
    const stage = stages[id];
    return (
      stage === "written" ||
      (stage === "planned" && busy.has(id)) ||
      ((stage === "checked" || stage === "needs-review") && !!options.aiProof && aiChapterDue(data, id))
    );
  }).length;
  let wrapUp = false;
  for (const nodeId of order) {
    if (busy.has(nodeId)) continue;
    const stage = stages[nodeId];
    // A chapter that needs a person's look needs the AI's check most: it is proofread too (a chapter with no text is closed without a call).
    if (
      (stage === "checked" || stage === "needs-review") &&
      options.aiProof &&
      !options.authorPending?.has(nodeId) &&
      aiChapterDue(data, nodeId)
    ) {
      const fix = data.aiProof?.[nodeId]?.step === "fix";
      if (fix && room < wrapUpCalls(startedChapters, 0)) {
        wrapUp = true;
        continue;
      }
      actions.push({ type: fix ? "ai_fix" : "ai_proof", nodeId });
      continue;
    }
    if (stage === "needs-review" || stage === "checked") continue;
    const attempts = attemptsOf(data, nodeId);
    // The stage a card needs a step for: every card is planned first; then the planning phase writes and proofs its trial cards only
    // (a run without a trial: none), and the writing phase writes and proofs the rest.
    const trialCard = !!data.trial?.includes(nodeId);
    const step: PipelineStep | null =
      stage === undefined
        ? "plan"
        : !allPlanned || (data.phase === "planning" && (!trialCard || data.planReview))
          ? null
          : stage === "planned"
            ? "write"
            : "proof";
    if (!step) continue;
    if (attempts[step] >= MAX_STEP_ATTEMPTS) actions.push({ type: "mark_needs_review", nodeId, step });
    else if (step === "write" && room < wrapUpCalls(startedChapters, 1)) wrapUp = true;
    else {
      if (step === "write") startedChapters++;
      actions.push({ type: step === "plan" ? "card_plan" : step === "write" ? "card_write" : "card_proof", nodeId });
    }
  }
  if (actions.length) return { actions };
  if (wrapUp) return busy.size ? { actions: [] } : { actions: [], hold: "budget" };
  // Nothing left to start. Busy cards are still working; otherwise the phase is complete.
  if (busy.size) return { actions: [] };
  if (data.phase === "writing" && options.aiProof && bookProofDue(data)) {
    const reads = readThroughActions(data, options.readThrough);
    return { actions: reads.length ? reads : [bookProofAction(data)] };
  }
  return { actions: [{ type: "advance_phase" }] };
}

/* ---- The chapter read-through: one call per chapter page with sections, before the whole-book proofread ---- */

/** A chapter page with sections and its cards (the page first, then each section). */
export interface ReadThroughChapter {
  id: string;
  group: readonly string[];
}
/** The read-through's mark of a chapter: its page and the revisions of its cards. A rewrite of any of them changes it, so the chapter is read again. */
export const readThroughEntry = (data: BookPipelineData, chapter: ReadThroughChapter): string =>
  `${chapter.id}:${chapter.group.map(id => cardRevision(data, id)).join(".")}`;
/** The chapters still to read. None once the whole-book proofread has begun (an older run), or for the chapters already marked. */
function readThroughActions(data: BookPipelineData, chapters: readonly ReadThroughChapter[] = []): PipelineAction[] {
  if (data.bookProof) return [];
  const read = new Set(data.readThrough?.chapters ?? []);
  return chapters
    .filter(chapter => !read.has(readThroughEntry(data, chapter)))
    .map(chapter => ({ type: "book_read_through", nodeId: chapter.id }));
}

/* ---- The independent AI proofread (a chapter's, then the book's) and its in-place fixes ---- */

/** Whether a chapter still needs its AI proofread: not done, and the whole-book one has not begun (that begin is the fence against a loop). */
export function aiChapterDue(data: BookPipelineData, nodeId: string): boolean {
  if (data.bookProof || data.aiProof?.[nodeId]?.done) return false;
  return data.phase === "writing" || (data.phase === "planning" && !!data.trial?.includes(nodeId) && !data.planReview);
}
/**
 * A chapter's AI proofread was made for a text that a later (non-AI) write changed, and the whole-book proofread has not begun: the stale
 * slot is dropped so the chapter is proofread again on its final text (an AI fix keeps its slot current by rising the key with the revision).
 */
export function invalidateStaleAiChapters(data: BookPipelineData): Committed {
  if (data.bookProof || data.status !== "running" || (data.phase !== "writing" && data.phase !== "planning"))
    return { state: data, accepted: false };
  const stale = effectiveOrder(data).filter(id => {
    const slot = data.aiProof?.[id];
    const seen = slot?.done ? /^(\d+):/.exec(slot.key) : null;
    return !!seen && Number(seen[1]) !== cardRevision(data, id);
  });
  if (!stale.length) return { state: data, accepted: false };
  const next = clone(data);
  for (const id of stale) delete next.aiProof?.[id];
  next.revision++;
  return { state: next, accepted: true };
}
/** Whether the whole-book AI proofread still has to run (it is the last step before the book counts as done). */
export function bookProofDue(data: BookPipelineData): boolean {
  return !data.bookProof?.done;
}
const bookProofAction = (data: BookPipelineData): PipelineAction => ({
  type: data.bookProof?.step === "fix" ? "book_ai_fix" : "book_ai_proof"
});

/** A dispatched AI step: the run, stop generation, text (card revision and `key`), fix round and step it started under. `nodeId` absent = the whole book. */
export interface AiToken {
  runId: string;
  stopEpoch: number;
  nodeId?: string;
  revision: number;
  key: string;
  round: number;
  step: "proof" | "fix";
}
/** The shortest replacement that counts as "still there" when a later check quotes a longer stretch that contains it. */
export const STILL_PRESENT_MIN_CHARS = 8;
const aiSlot = (data: BookPipelineData, nodeId?: string): AiProofState | undefined =>
  nodeId === undefined ? data.bookProof : data.aiProof?.[nodeId];
function setAiSlot(next: BookPipelineData, nodeId: string | undefined, state: AiProofState): void {
  if (nodeId === undefined) next.bookProof = state;
  else next.aiProof = { ...(next.aiProof ?? {}), [nodeId]: state };
}
const aiCurrent = (data: BookPipelineData, token: AiToken): AiProofState | undefined => {
  if (data.runId !== token.runId || data.status !== "running" || (data.stopEpoch ?? 0) !== token.stopEpoch)
    return undefined;
  if (
    token.nodeId !== undefined &&
    (!effectiveOrder(data).includes(token.nodeId) || cardRevision(data, token.nodeId) !== token.revision)
  )
    return undefined;
  const slot = aiSlot(data, token.nodeId);
  return slot && !slot.done && slot.key === token.key && slot.round === token.round && slot.step === token.step
    ? slot
    : undefined;
};
/** Whether `token` still names the live step (the run, stop generation, text and round are unchanged): the write fence for a fix. */
export function isAiCurrent(data: BookPipelineData, token: AiToken): boolean {
  return aiCurrent(data, token) !== undefined;
}
/**
 * Gives up a stuck AI step (it can never begin again): the slot is done and `incomplete`, never shown as all solved. With `locked` (the
 * whole book, every chapter AI-locked) the slot names those chapters and keeps their known problems (`keptForLocked`) instead of its own.
 */
export function abandonAi(
  data: BookPipelineData,
  nodeId?: string,
  locked?: { ids: readonly string[]; open: readonly AiProofOpen[] }
): BookPipelineData {
  const next = clone(data);
  const slot = aiSlot(next, nodeId);
  const base: AiProofState = slot ?? { key: "", attempts: 0, round: 0, step: "proof", checked: 0, fixed: 0, open: [] };
  const done: AiProofState = { ...base, done: true, incomplete: true };
  delete done.pending;
  delete done.again;
  if (locked) {
    done.open = locked.open.map(item => ({ ...item }));
    done.locked = [...locked.ids];
  } else delete done.locked;
  setAiSlot(next, nodeId, done);
  next.revision++;
  return next;
}
/**
 * Starts an AI step: counts one attempt (saved before the call). A first begin, or one for a text that changed meanwhile (a hand edit),
 * starts the proofread over from the check. Null when it may not start: stopped, finished, the step used up its attempts, a card that is
 * gone, or a `step` that is not the next one.
 */
export function beginAiStep(
  data: BookPipelineData,
  scope: {
    nodeId?: string;
    /** One chapter written again after the book was proofread, or one more fix round over a finished book (`reopenAiRound`): the step may start in any phase. */ rerun?: boolean;
  },
  key: string,
  step: "proof" | "fix"
): { state: BookPipelineData; token: AiToken } | null {
  const nodeId = scope.nodeId;
  if (data.status !== "running") return null;
  if (!scope.rerun) {
    if (data.phase === "done") return null;
    if (nodeId === undefined ? data.phase !== "writing" && data.phase !== "gate2" : !aiChapterDue(data, nodeId))
      return null;
  }
  if (nodeId !== undefined && !effectiveOrder(data).includes(nodeId)) return null;
  const found = aiSlot(data, nodeId);
  if (found?.done) return null;
  const fresh = !found || found.key !== key;
  if (fresh && step !== "proof") return null;
  const slot: AiProofState = fresh
    ? { key, attempts: 0, round: 0, step: "proof", checked: 0, fixed: 0, open: [] }
    : { ...found };
  if (slot.step !== step || slot.attempts >= MAX_STEP_ATTEMPTS) return null;
  slot.attempts++;
  const next = clone(data);
  setAiSlot(next, nodeId, slot);
  markInflight(next, `ai:${nodeId ?? "book"}`);
  next.revision++;
  return {
    state: next,
    token: {
      runId: next.runId,
      stopEpoch: next.stopEpoch ?? 0,
      ...(nodeId !== undefined ? { nodeId } : {}),
      revision: nodeId !== undefined ? cardRevision(next, nodeId) : 0,
      key,
      round: slot.round,
      step
    }
  };
}
const withOpen = (
  open: readonly AiProofOpen[],
  pending: readonly AiProofPending[],
  reasonOf: (id: string) => string
): AiProofOpen[] => [
  ...open,
  ...pending.map(item => ({
    id: item.id,
    ...(item.chapter ? { chapter: item.chapter } : {}),
    quote: item.quote,
    problem: item.problem,
    reason: reasonOf(item.id)
  }))
];
/**
 * The known problems (open, or waiting for a fix) of a slot that sit in a chapter the next check leaves out (AI-locked): `keep` says
 * which, by the item's chapter and quote. They stay open instead of vanishing with the check that did not see them: a problem no edit can
 * fix keeps its reason, any other one is `ai_locked` (one more round sends it once the chapter is unlocked). Ids get a `locked-` prefix
 * so they never meet a new check's ids; one problem listed twice (open and pending in a round of "fix again") is kept once.
 */
export function keptForLocked(
  slot: AiProofState | undefined,
  keep: (item: { chapter?: number; quote: string }) => boolean
): AiProofOpen[] {
  const squash = (text: string): string => text.replace(/\s+/g, "");
  const kept: AiProofOpen[] = [];
  const items = [...(slot?.open ?? []), ...(slot?.pending ?? []).map(item => ({ ...item, reason: "ai_locked" }))];
  for (const item of items) {
    if (!keep(item)) continue;
    if (kept.some(old => squash(old.quote) === squash(item.quote) && (old.chapter ?? 1) === (item.chapter ?? 1)))
      continue;
    kept.push({
      id: item.id.startsWith("locked-") ? item.id : `locked-${item.id}`,
      ...(item.chapter ? { chapter: item.chapter } : {}),
      quote: item.quote,
      problem: item.problem,
      reason: AI_AGAIN_EXCLUDED.includes(item.reason) ? item.reason : "ai_locked"
    });
  }
  return kept;
}
/**
 * A proofread call finished. `pending` are the fixable problems found, `open` the ones no edit can fix (the proofreader's own verdict).
 * Fixable problems and rounds left: the next step is a fix. Otherwise the proofread is done, and the fixable ones left are open
 * (`still_present`, or the reason a fix was blocked). A result under an old token is dropped.
 */
export function applyAiProof(
  data: BookPipelineData,
  token: AiToken,
  result: {
    checked: number;
    pending: readonly AiProofPending[];
    open: readonly AiProofOpen[];
    /** The whole book: the chapters (card ids) this check left out because they were AI-locked; any makes the proofread `incomplete`. */
    locked?: readonly string[];
  }
): Committed {
  const found = token.step === "proof" ? aiCurrent(data, token) : undefined;
  if (!found) return { state: data, accepted: false };
  const next = clone(data);
  const slot: AiProofState = { ...found, checked: Math.max(found.checked, result.checked), attempts: 0 };
  delete slot.pending;
  if (result.pending.length && slot.round < MAX_AI_FIX_ROUNDS) {
    slot.step = "fix";
    // Ids are renumbered by every check: an earlier refusal follows its quote to the new id, and is dropped when no new problem has it.
    const same = (a: AiProofPending, b: AiProofPending): boolean =>
      a.quote.replace(/\s+/g, "") === b.quote.replace(/\s+/g, "") && (a.chapter ?? 1) === (b.chapter ?? 1);
    const carried: Record<string, string> = {};
    for (const [oldId, reason] of Object.entries(found.refused ?? {})) {
      const old = (found.pending ?? []).find(target => target.id === oldId);
      const now = old ? result.pending.find(item => same(item, old)) : undefined;
      if (now) carried[now.id] = reason;
    }
    if (Object.keys(carried).length) slot.refused = carried;
    else delete slot.refused;
    slot.pending = result.pending.map(item => ({ ...item }));
    slot.open = result.open.map(item => ({ ...item }));
  } else {
    slot.done = true;
    // Ids are renumbered by every check, so an item is matched to the last fix round's targets by its quote: a match keeps that
    // target's blocked reason (or is still present); one the earlier rounds never saw (first found in this last check) was not fixed in time.
    const squash = (text: string): string => text.replace(/\s+/g, "");
    const prior = found.pending ?? [];
    const fresh = withOpen(result.open, result.pending, id => {
      const item = result.pending.find(entry => entry.id === id);
      const before = item
        ? prior.find(
            target => squash(target.quote) === squash(item.quote) && (target.chapter ?? 1) === (item.chapter ?? 1)
          )
        : undefined;
      // A quote that is (part of) text a fix round wrote: the fix was applied and the problem is still there.
      const quote = item ? squash(item.quote) : "";
      // A short replacement (a year, a name) inside a longer quote of something else proves nothing: that direction needs a sentence.
      const written =
        quote &&
        (found.applied ?? []).some(text => {
          const wrote = squash(text);
          return wrote.includes(quote) || (wrote.length >= STILL_PRESENT_MIN_CHARS && quote.includes(wrote));
        });
      // The reason of the quote's last fix event (D6): blocked, or written and still there; a target no round wrote or blocked was not fixed.
      if (before) return slot.refused?.[before.id] ?? (written ? "still_present" : "not_fixed");
      return written ? "still_present" : "not_fixed_in_time";
    });
    if (found.again) {
      // One more round over a finished proofread: the problems no edit can fix were never sent, so they stay (in front); the new check's duplicates of them are dropped.
      const squash = (text: string): string => text.replace(/\s+/g, "");
      const kept = found.open.filter(item => AI_AGAIN_EXCLUDED.includes(item.reason));
      const seen = (item: AiProofOpen): boolean =>
        kept.some(old => squash(old.quote) === squash(item.quote) && (old.chapter ?? 1) === (item.chapter ?? 1));
      slot.open = [...kept, ...fresh.filter(item => !seen(item))];
      delete slot.again;
    } else slot.open = fresh;
  }
  // A chapter the check did not see was not proofread: never shown as all solved. A check that saw every chapter again lifts it.
  if (result.locked?.length) {
    slot.incomplete = true;
    slot.locked = [...result.locked];
  } else if (found.locked) {
    delete slot.locked;
    delete slot.incomplete;
  }
  setAiSlot(next, token.nodeId, slot);
  next.revision++;
  return { state: next, accepted: true };
}
/**
 * A fix call finished. `applied` places were changed (in `changed`, the cards whose text changed: their revision rises, and `key` is the
 * new text's key), `refused` maps the ids whose edit was blocked to the reason. The fix round is spent; the next step is the re-check.
 */
export function applyAiFix(
  data: BookPipelineData,
  token: AiToken,
  result: {
    applied: number;
    refused?: Readonly<Record<string, string>>;
    /** The replacement texts that were written this round (kept so a later check can tell "fixed, still there" from "found too late"). */
    replacements?: readonly string[];
    /** The sentence written for each fixed id; recorded on the fix so the chapter's box can say what is now in the text. */
    replacementOf?: Readonly<Record<string, string>>;
    /** Whole-book fix: target id to the card it was written into (recorded on each fix, so that chapter's box can tell it). */
    cardOf?: Readonly<Record<string, string>>;
    /** The ids whose edit was written; when given, only these become fixes (a target the model skipped is neither). */
    appliedIds?: readonly string[];
    key?: string;
    changed?: readonly string[];
    /** Whole-book fix: the new text (as the chapter proofread reads it) of each changed chapter, so its own finished slot follows the program's write instead of looking hand-edited. */
    bodies?: Readonly<Record<string, string>>;
  }
): Committed {
  const found = token.step === "fix" ? aiCurrent(data, token) : undefined;
  if (!found) return { state: data, accepted: false };
  const next = clone(data);
  const slot: AiProofState = {
    ...found,
    key: result.key ?? found.key,
    attempts: 0,
    round: found.round + 1,
    step: "proof",
    fixed: found.fixed + result.applied,
    // `found.refused` already names this round's targets (see applyAiProof); this round's refusals are added.
    refused: { ...(found.refused ?? {}), ...(result.refused ?? {}) }
  };
  if (result.replacements?.length) slot.applied = [...(found.applied ?? []), ...result.replacements];
  for (const id of result.appliedIds ?? []) delete slot.refused?.[id];
  // `pending` stays: the next check reads it as the earlier findings (`priorOf`); the next `applyAiProof` replaces it.
  if (!Object.keys(slot.refused ?? {}).length) delete slot.refused;
  // What this call changed, as described: every target of the call that was not blocked (each is applied or refused).
  const blocked = result.refused ?? {};
  const written = result.appliedIds ? new Set(result.appliedIds) : undefined;
  const done =
    result.applied > 0
      ? (found.pending ?? []).filter(item => (written ? written.has(item.id) : !(item.id in blocked)))
      : [];
  if (done.length)
    slot.fixes = [
      ...(found.fixes ?? []),
      ...done.map(item => ({
        ...item,
        ...(result.cardOf?.[item.id] ? { chapterId: result.cardOf[item.id] } : {}),
        ...(result.replacementOf?.[item.id] ? { replacement: result.replacementOf[item.id] } : {})
      }))
    ];
  for (const id of result.changed ?? []) {
    if (effectiveOrder(next).includes(id)) {
      next.revisions[id] = cardRevision(next, id) + 1;
      const body = result.bodies?.[id];
      const own = id === token.nodeId ? undefined : next.aiProof?.[id];
      if (own && body !== undefined)
        next.aiProof = { ...next.aiProof, [id]: { ...own, key: aiProofKey(cardRevision(next, id), body) } };
    }
  }
  setAiSlot(next, token.nodeId, slot);
  next.revision++;
  return { state: next, accepted: true };
}
/**
 * An AI call failed (the attempt was counted at its start). Its third failure ends the proofread for good: a failed check is
 * `incomplete` (never shown as all solved), a failed fix leaves its problems open as `fix_failed` and opens no further round.
 */
export function applyAiFailure(data: BookPipelineData, token: AiToken): Committed & { finished?: boolean } {
  const found = aiCurrent(data, token);
  if (!found) return { state: data, accepted: false };
  const next = clone(data);
  const slot: AiProofState = { ...found };
  if (slot.attempts >= MAX_STEP_ATTEMPTS) {
    slot.done = true;
    if (slot.step === "proof") {
      // A failed check read nothing: an earlier check's locked chapters (kept by "fix again") are not why it is incomplete.
      slot.incomplete = true;
      delete slot.locked;
    } else if (slot.again) {
      // The problems are already listed (one more round over a finished proofread): the ones this round tried are marked, not listed twice.
      const squash = (text: string): string => text.replace(/\s+/g, "");
      const tried = slot.pending ?? [];
      slot.open = slot.open.map(item =>
        tried.some(
          target => squash(target.quote) === squash(item.quote) && (target.chapter ?? 1) === (item.chapter ?? 1)
        )
          ? { ...item, reason: "fix_failed" }
          : item
      );
    } else slot.open = withOpen(slot.open, slot.pending ?? [], () => "fix_failed");
    delete slot.pending;
    delete slot.again;
  }
  setAiSlot(next, token.nodeId, slot);
  next.revision++;
  return { state: next, accepted: true, ...(slot.done ? { finished: true } : {}) };
}
/**
 * A chapter read-through finished (its cards' text as written is in `changed`: card id -> its proofread text after the cut): the cards
 * that changed take a new revision and keep their chapter proofread (`aiProof` key follows); with `complete` the chapter is marked read.
 * Not accepted (nothing changes) when the run was stopped or replaced since the call began, or the chapter's cards changed meanwhile
 * (`expected` is the mark the chapter had when the call began). A begun book proofread refuses it too, except for a page-only rewrite of a
 * finished book (`pageOnly`): the cuts are already in the page file, so they are committed whatever the book proofread says.
 */
export function markReadThrough(
  data: BookPipelineData,
  fence: { runId: string; stopEpoch: number },
  chapters: readonly ReadThroughChapter[],
  chapter: ReadThroughChapter,
  expected: string,
  changed: Readonly<Record<string, string>>,
  complete: boolean,
  pageOnly = false
): Committed {
  if (data.runId !== fence.runId || data.status !== "running" || (data.stopEpoch ?? 0) !== fence.stopEpoch)
    return { state: data, accepted: false };
  if ((data.bookProof && !pageOnly) || readThroughEntry(data, chapter) !== expected)
    return { state: data, accepted: false };
  const next = clone(data);
  for (const [id, body] of Object.entries(changed)) {
    if (!effectiveOrder(next).includes(id)) continue;
    next.revisions[id] = cardRevision(next, id) + 1;
    const own = next.aiProof?.[id];
    if (own) next.aiProof = { ...next.aiProof, [id]: { ...own, key: aiProofKey(cardRevision(next, id), body) } };
  }
  const read = (next.readThrough?.chapters ?? []).filter(entry => !entry.startsWith(`${chapter.id}:`));
  if (complete) read.push(readThroughEntry(next, chapter));
  next.readThrough = { done: chapters.every(each => read.includes(readThroughEntry(next, each))), chapters: read };
  next.revision++;
  return { state: next, accepted: true };
}
/** The budget ran out during a read-through call: the run pauses for it; nothing was written, the chapter stays unread. */
export function pauseReadThroughBudget(data: BookPipelineData, fence: { runId: string; stopEpoch: number }): Committed {
  if (data.runId !== fence.runId || data.status !== "running" || (data.stopEpoch ?? 0) !== fence.stopEpoch)
    return { state: data, accepted: false };
  const next = clone(data);
  next.status = "stopped";
  next.pauseReason = "budget";
  delete next.failureCode;
  next.revision++;
  return { state: next, accepted: true };
}

/** An AI call was stopped (or the budget ran out): the attempt is given back, nothing is written; with `budget` the run pauses for it. */
export function applyAiStopped(data: BookPipelineData, token: AiToken, budget: boolean): Committed {
  if (data.runId !== token.runId) return { state: data, accepted: false };
  const next = clone(data);
  const slot = aiSlot(next, token.nodeId);
  if (slot && !slot.done && slot.key === token.key && slot.round === token.round && slot.step === token.step)
    slot.attempts = Math.max(0, slot.attempts - 1);
  if (budget) {
    next.status = "stopped";
    next.pauseReason = "budget";
    delete next.failureCode;
  }
  next.revision++;
  return { state: next, accepted: true };
}

/** The open problems no edit can fix: one more fix round never sends them (the AI judged so, the sources decide, or the text is the reader's). */
export const AI_AGAIN_EXCLUDED: readonly string[] = [
  "unfixable",
  "sources_conflict",
  "source_unreachable",
  "hand_edited"
];
/** A finished proofread one more round may take: complete, or incomplete only because the book left AI-locked chapters out. */
const settled = (slot: AiProofState | undefined): slot is AiProofState =>
  !!slot?.done && (!slot.incomplete || !!slot.locked?.length);
const againTargets = (slot: AiProofState | undefined, key: string): AiProofOpen[] =>
  settled(slot) && slot.key === key ? slot.open.filter(item => !AI_AGAIN_EXCLUDED.includes(item.reason)) : [];
/**
 * One more fix-and-check round over a finished AI proofread (the book's `nodeId` is undefined): the slot goes back to the last round's
 * fix with the fixable open problems as its targets (no suggestion: the fix reads the problem and the quote). `open` stays as it is, so
 * the counts do not move while it works; the next `applyAiFix` and `applyAiProof` finish it. Not accepted (nothing changes) when the slot is
 * not finished, was `incomplete`, was made for another text (`key`: a hand edit), or has no fixable problem.
 */
export function reopenAiRound(data: BookPipelineData, nodeId: string | undefined, key: string): Committed {
  if (nodeId !== undefined && !effectiveOrder(data).includes(nodeId)) return { state: data, accepted: false };
  const found = aiSlot(data, nodeId);
  const targets = againTargets(found, key);
  if (!found || !targets.length) return { state: data, accepted: false };
  const next = clone(data);
  const slot: AiProofState = {
    ...found,
    step: "fix",
    round: MAX_AI_FIX_ROUNDS - 1,
    attempts: 0,
    again: true,
    pending: targets.map(item => ({
      id: item.id,
      ...(item.chapter ? { chapter: item.chapter } : {}),
      quote: item.quote,
      problem: item.problem,
      suggestion: ""
    }))
  };
  delete slot.done;
  delete slot.refused;
  setAiSlot(next, nodeId, slot);
  next.revision++;
  return { state: next, accepted: true };
}
/** A round of {@link reopenAiRound} that did not finish (stopped, out of budget, closed with the map): the slot is closed again with the problems it had before. */
export function closeAiRound(data: BookPipelineData, nodeId?: string): BookPipelineData {
  const found = aiSlot(data, nodeId);
  if (!found?.again || found.done) return data;
  const next = clone(data);
  const slot: AiProofState = { ...found, done: true, attempts: 0 };
  delete slot.pending;
  delete slot.again;
  delete slot.refused;
  setAiSlot(next, nodeId, slot);
  next.revision++;
  return next;
}
/** The finished whole-book proofread follows the text the program's own chapter fixes left (a round of "fix again" wrote chapters): a hand edit is never told apart here, so the caller passes the key it knew was current before. */
export function rekeyBookProof(data: BookPipelineData, from: string, to: string): Committed {
  if (!data.bookProof?.done || data.bookProof.key !== from || from === to) return { state: data, accepted: false };
  const next = clone(data);
  next.bookProof = { ...data.bookProof, key: to };
  next.revision++;
  return { state: next, accepted: true };
}
/**
 * What one more round would do to a finished book (pure; the button and its confirm card read it). `needsReview` is the number of chapters
 * whose own status is needs-review (not an AI proofread item: a round never touches them). `calls` is one fix and one check per chapter (and for the book).
 */
export function fixAgainPlan(
  data: BookPipelineData,
  needsReview: number
): { chapters: number; items: number; calls: number; stubborn: number; statusItems: number; book: boolean } {
  let chapters = 0;
  let items = 0;
  let stubborn = 0;
  const count = (slot: AiProofState | undefined): number => {
    const fixable = settled(slot) ? slot.open.filter(item => !AI_AGAIN_EXCLUDED.includes(item.reason)) : [];
    stubborn += fixable.filter(item => item.reason === "still_present").length;
    return fixable.length;
  };
  for (const id of effectiveOrder(data)) {
    const found = count(data.aiProof?.[id]);
    if (!found) continue;
    chapters++;
    items += found;
  }
  const inBook = count(data.bookProof);
  items += inBook;
  return {
    chapters,
    items,
    calls: 2 * chapters + (inBook ? 2 : 0),
    stubborn,
    statusItems: Math.max(0, Math.trunc(needsReview) || 0),
    book: inBook > 0
  };
}

/* ---- The chief editor's pass over every card's plan (one call per book, never blocks the run) ---- */

/** A dispatched pass: the run, stop generation and the sum of the cards' revisions it read the plans under (a replanned card makes its result stale). */
export interface PlanEditToken {
  runId: string;
  stopEpoch: number;
  revision: number;
}
const planRevision = (data: BookPipelineData): number =>
  effectiveOrder(data).reduce((sum, id) => sum + cardRevision(data, id), 0);
/** The pass is forgotten (a replan: the plans it read are no longer the plans there are), so it runs again. */
const clearPlanEdit = (next: BookPipelineData): void => {
  delete next.planEdited;
  delete next.planEditAttempts;
  delete next.planOpening;
};
/** True while the pass's result may still be committed. */
export function isPlanEditCurrent(data: BookPipelineData, token: PlanEditToken): boolean {
  return (
    data.runId === token.runId &&
    data.status === "running" &&
    data.phase === "planning" &&
    !data.planEdited &&
    (data.stopEpoch ?? 0) === token.stopEpoch &&
    planRevision(data) === token.revision
  );
}
/** Starts the pass: counts one attempt (saved before the call). Null when it may not start. */
export function beginPlanEdit(data: BookPipelineData): { state: BookPipelineData; token: PlanEditToken } | null {
  if (data.status !== "running" || data.phase !== "planning" || data.planEdited) return null;
  if ((data.planEditAttempts ?? 0) >= MAX_STEP_ATTEMPTS) return null;
  const next = clone(data);
  next.planEditAttempts = (data.planEditAttempts ?? 0) + 1;
  next.revision++;
  return {
    state: next,
    token: { runId: next.runId, stopEpoch: next.stopEpoch ?? 0, revision: planRevision(next) }
  };
}
/** The pass finished (changes applied or none): it is done for this plan. */
export function applyPlanEditSuccess(data: BookPipelineData, token: PlanEditToken, opening?: string): Committed {
  if (!isPlanEditCurrent(data, token)) return { state: data, accepted: false };
  const next = clone(data);
  next.planEdited = true;
  if (opening) next.planOpening = opening;
  next.revision++;
  return { state: next, accepted: true };
}
/** The pass failed (the attempt was counted at its start); its last failure lets the book go on without it. */
export function applyPlanEditFailure(data: BookPipelineData, token: PlanEditToken): Committed & { gaveUp?: boolean } {
  if (!isPlanEditCurrent(data, token)) return { state: data, accepted: false };
  const next = clone(data);
  const gaveUp = (next.planEditAttempts ?? 0) >= MAX_STEP_ATTEMPTS;
  if (gaveUp) next.planEdited = true;
  next.revision++;
  return { state: next, accepted: true, ...(gaveUp ? { gaveUp } : {}) };
}
/** The pass was stopped (or the budget ran out): the attempt is given back, nothing is set; with `budget` the run pauses for it. */
export function applyPlanEditStopped(data: BookPipelineData, token: PlanEditToken, budget: boolean): Committed {
  if (data.runId !== token.runId) return { state: data, accepted: false };
  const next = clone(data);
  next.planEditAttempts = Math.max(0, (next.planEditAttempts ?? 0) - 1);
  if (!next.planEditAttempts) delete next.planEditAttempts;
  if (budget) {
    next.status = "stopped";
    next.pauseReason = "budget";
    delete next.failureCode;
  }
  next.revision++;
  return { state: next, accepted: true };
}

/** Moves the phase on when it is complete (planning to gate1, writing to gate2); a no-op elsewhere. */
export function advancePhase(data: BookPipelineData, stages: CardStages, now: string): BookPipelineData {
  if (data.status !== "running") return data;
  const next = clone(data);
  if (next.pendingReset?.length) {
    next.pendingReset = next.pendingReset.filter(id => stages[id] !== undefined);
    if (!next.pendingReset.length) delete next.pendingReset;
    next.revision++;
    return next;
  }
  const order = effectiveOrder(next);
  const all = (min: number): boolean => order.every(id => ranked(stages[id]) >= min);
  // A plan review (the owner has not chosen yet whether to run the trial) is reached once every chapter is planned.
  const trialDone =
    next.trial && !next.planReview ? next.trial.every(id => !order.includes(id) || ranked(stages[id]) >= 3) : all(1);
  if (next.phase === "planning" && next.globalPlanned && trialDone) next.phase = "gate1";
  else if (next.phase === "writing" && all(3)) next.phase = "gate2";
  else if (next.phase === "gate1" && !gateWaitsForPerson(next, next.planReview ? "plan" : "trial"))
    next.phase = "writing";
  else if (next.phase === "gate2" && !gateWaitsForPerson(next, "final")) next.phase = "done";
  else return data;
  next.phaseStartedAt = now;
  next.revision++;
  return next;
}

/**
 * The owner wants the trial cards again with the settings and models as they are now (gate 1 of a run with a trial): the run goes back
 * to planning, the trial cards' counters (attempts, automatic redo) start over and their stages are cleared first. The whole-book plan
 * stays. A no-op (same state) outside gate 1 or for a run without a trial.
 */
export function retryTrial(data: BookPipelineData, now: string): BookPipelineData {
  if (data.phase !== "gate1" || data.status !== "running" || !data.trial?.length) return data;
  const next = clone(data);
  const live = effectiveOrder(data);
  const trial = data.trial.filter(id => live.includes(id));
  next.phase = "planning";
  next.phaseStartedAt = now;
  clearPlanEdit(next);
  next.pendingReset = [...new Set([...(next.pendingReset ?? []), ...trial])];
  for (const id of trial) {
    next.attempts[id] = emptyAttempts();
    next.revisions[id] = cardRevision(next, id) + 1;
    if (next.autoFixes) delete next.autoFixes[id];
    if (next.expandPasses) delete next.expandPasses[id];
    if (next.aiProof) delete next.aiProof[id];
  }
  next.revision++;
  return next;
}

/**
 * At the plan review: the owner undid structure changes (`ids`, already closed over their dependants). The run goes back to planning
 * with the plan review kept; the cards the undo touched (`affected`) start over and are planned again, and the editor's pass reruns.
 * A no-op (same state) outside a running gate 1 or without a structure edit. The caller restores the map and notes.
 */
export function undoStructure(
  data: BookPipelineData,
  ids: readonly string[],
  now: string,
  affected: readonly string[]
): BookPipelineData {
  if (data.phase !== "gate1" || data.status !== "running" || !data.structureEdit) return data;
  const next = clone(data);
  const edit = next.structureEdit!;
  edit.undone = [...new Set([...(edit.undone ?? []), ...ids])];
  next.phase = "planning";
  next.phaseStartedAt = now;
  clearPlanEdit(next);
  resetAffected(next, affected);
  return next;
}

/** The cards a structure change touched start over (attempts, revision, pendingReset); ones not on the run are ignored. */
function resetAffected(next: BookPipelineData, affected: readonly string[]): void {
  const live = effectiveOrder(next);
  const cards = [...new Set(affected)].filter(id => live.includes(id));
  next.pendingReset = [...new Set([...(next.pendingReset ?? []), ...cards])];
  for (const id of cards) {
    next.attempts[id] = emptyAttempts();
    next.revisions[id] = cardRevision(next, id) + 1;
    if (next.autoFixes) delete next.autoFixes[id];
    if (next.expandPasses) delete next.expandPasses[id];
    if (next.aiProof) delete next.aiProof[id];
  }
  next.revision++;
}

/** The run waits for the author at the plan review: gate 1, running, plan review. */
export const atPlanReview = (data: BookPipelineData): boolean =>
  data.phase === "gate1" && data.status === "running" && !!data.planReview;

/**
 * Still the plan review a proposal was made on: at the plan review, the same run and the same phase start (a re-plan or a new run is a
 * new review). The chat's apply paths and the runner's structure entry ask this one question.
 */
export const samePlanReview = (
  data: BookPipelineData | undefined,
  base: { runId: string; phaseStartedAt?: string } | undefined
): boolean =>
  !!data && !!base && atPlanReview(data) && data.runId === base.runId && data.phaseStartedAt === base.phaseStartedAt;

/**
 * At the plan review: the owner changed the structure through chat (the runner applied it). The run goes back to planning with the plan
 * review kept; only the cards it touched (`affected`) start over. The editor's pass is NOT rerun (`planEdited` stays, so it cannot
 * overwrite briefs the owner changed) and `opening` is the line shown on return. A no-op outside a running gate 1 plan review.
 */
export function restructureAtReview(
  data: BookPipelineData,
  now: string,
  affected: readonly string[],
  opening: string
): BookPipelineData {
  if (data.phase !== "gate1" || data.status !== "running" || !data.planReview) return data;
  const next = clone(data);
  next.phase = "planning";
  next.phaseStartedAt = now;
  if (opening) next.planOpening = opening;
  resetAffected(next, affected);
  return next;
}

/**
 * At the plan review: the owner picked another reading time. `plan` carries the new minutes, unit and total (and the weights to start
 * from); `planned` and `actual` of the old plan are forgotten and the round rises, so a result of the old round can no longer commit.
 * `order` and `trial` are what the caller's undo of the editor's and the program's cuts left (`undone` = the op ids it undid). The run
 * goes back to planning with the plan review kept: the whole-book plan and every card plan are made again (so are the editor's pass
 * and its fit; the owner's chat changes stay). A no-op (same state) outside a running plan review or for a run without a length plan. The caller restores the map and notes.
 */
export function relengthAtReview(
  data: BookPipelineData,
  now: string,
  plan: Pick<BookLengthPlan, "minutes" | "unit" | "total" | "weights">,
  order: readonly string[],
  trial: readonly string[] | undefined,
  undone: readonly string[] = []
): BookPipelineData {
  if (!atPlanReview(data) || !data.lengthPlan) return data;
  const next = clone(data);
  next.lengthPlan = {
    minutes: plan.minutes,
    unit: plan.unit,
    total: plan.total,
    weights: { ...plan.weights },
    round: data.lengthPlan.round + 1
  };
  next.order = [...order];
  if (next.trial) next.trial = trial ? [...trial] : next.trial.filter(id => order.includes(id));
  if (next.structureEdit && undone.length)
    next.structureEdit.undone = [...new Set([...(next.structureEdit.undone ?? []), ...undone])];
  next.phase = "planning";
  next.phaseStartedAt = now;
  next.globalPlanned = false;
  next.attempts.global = 0;
  clearPlanEdit(next);
  resetAffected(next, order);
  return next;
}

/** At the plan review (gate 1 before the trial ran): the owner chose to run the trial. A no-op elsewhere. */
export function startTrial(data: BookPipelineData, now: string): BookPipelineData {
  if (data.phase !== "gate1" || data.status !== "running" || !data.planReview || !data.trial?.length) return data;
  const next = clone(data);
  delete next.planReview;
  next.phase = "planning";
  next.phaseStartedAt = now;
  next.revision++;
  return next;
}

/**
 * At the trial's gate 1: the owner wants to change the plan first. The run goes back to the plan review; the trial chapters keep their
 * plans (the owner edits them in the notes) and go back to planned, so the next trial writes them again from the edited plans. Their
 * counters start over. A no-op elsewhere. The caller writes the planned stage onto the trial cards.
 */
export function backToPlan(data: BookPipelineData, now: string): BookPipelineData {
  if (data.phase !== "gate1" || data.status !== "running" || data.planReview || !data.trial?.length) return data;
  const next = clone(data);
  next.planReview = true;
  next.phaseStartedAt = now;
  clearPlanEdit(next);
  for (const id of data.trial) {
    next.attempts[id] = emptyAttempts();
    next.revisions[id] = cardRevision(next, id) + 1;
    if (next.autoFixes) delete next.autoFixes[id];
    if (next.expandPasses) delete next.expandPasses[id];
    if (next.aiProof) delete next.aiProof[id];
  }
  next.revision++;
  return next;
}

/** The owner confirmed gate 1: writing may start. At the plan review this skips the trial (every chapter is written like the rest). A no-op outside gate 1. */
export function confirmGate1(data: BookPipelineData, now: string): BookPipelineData {
  if (data.phase !== "gate1" || data.status !== "running") return data;
  const next = clone(data);
  if (next.planReview) {
    delete next.planReview;
    delete next.trial;
  }
  next.phase = "writing";
  next.phaseStartedAt = now;
  next.revision++;
  return next;
}

/** The owner confirmed gate 2: the run is finished. A no-op outside gate 2. */
export function finishRun(data: BookPipelineData, now: string): BookPipelineData {
  if (data.phase !== "gate2" || data.status !== "running") return data;
  const next = clone(data);
  next.phase = "done";
  next.phaseStartedAt = now;
  next.revision++;
  return next;
}

/** True while a result under `token` may still be committed. */
export function isCurrent(data: BookPipelineData, token: StepToken): boolean {
  if (data.runId !== token.runId || data.status !== "running") return false;
  if ((data.stopEpoch ?? 0) !== token.stopEpoch) return false;
  if ((data.lengthPlan?.round ?? 0) !== (token.lengthRound ?? 0)) return false;
  if (token.kind === "global") return !data.globalPlanned;
  if (!token.nodeId || !effectiveOrder(data).includes(token.nodeId)) return false;
  return cardRevision(data, token.nodeId) === token.revision;
}

/** Marks a step as begun (saved with its counted attempt). */
function markInflight(data: BookPipelineData, key: string): void {
  data.inflight = [...(data.inflight ?? []).filter(item => item !== key), key];
}
/** A step ended by itself (done, failed, cancelled): its mark goes. A dispose never gets here, which is how an unload shows. */
export function endInflight(data: BookPipelineData, key: string): BookPipelineData {
  if (!data.inflight?.includes(key)) return data;
  const next = clone(data);
  next.inflight = next.inflight?.filter(item => item !== key);
  if (!next.inflight?.length) delete next.inflight;
  next.revision++;
  return next;
}
/**
 * A run is opened with steps still marked: the plugin unloaded under them. Each one's attempt is given back (it was neither a success nor
 * a failure) so it is dispatched again like a fresh one; finished work is not touched, and a step that failed on its own was already unmarked.
 */
export function recoverInflight(data: BookPipelineData): BookPipelineData {
  if (!data.inflight?.length) return data;
  const next = clone(data);
  for (const key of data.inflight) {
    const [kind, id = ""] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (kind === "ai") {
      const slot = id === "book" ? next.bookProof : next.aiProof?.[id];
      if (slot && !slot.done) slot.attempts = Math.max(0, slot.attempts - 1);
    } else if (kind === "global") next.attempts.global = Math.max(0, next.attempts.global - 1);
    else if (kind === "plan" || kind === "write" || kind === "proof") {
      const attempts = attemptsOf(next, id);
      attempts[kind] = Math.max(0, attempts[kind] - 1);
      next.attempts[id] = attempts;
    }
  }
  delete next.inflight;
  next.revision++;
  return next;
}
/** A card's one automatic redo was cut off by an unload before it finished: the use is given back, so its proof is read again and the redo queued again. */
export function giveBackAutoFix(data: BookPipelineData, nodeId: string): BookPipelineData {
  if (autoFixesOf(data, nodeId) < 1) return data;
  const next = clone(data);
  next.autoFixes = { ...(next.autoFixes ?? {}), [nodeId]: autoFixesOf(data, nodeId) - 1 };
  next.revision++;
  return next;
}

export interface Dispatched {
  state: BookPipelineData;
  token: StepToken;
}
/**
 * Dispatches a step: counts one attempt (saved before the call, so a crash with an unknown result still counts) and returns
 * its token. Null when the step may not start (stopped, wrong card, attempts used up, global already planned).
 */
const roundOf = (data: BookPipelineData): { lengthRound?: number } =>
  data.lengthPlan ? { lengthRound: data.lengthPlan.round } : {};

export function beginStep(data: BookPipelineData, kind: PipelineStepKind, nodeId?: string): Dispatched | null {
  if (data.status !== "running") return null;
  const next = clone(data);
  if (kind === "global") {
    if (next.globalPlanned || next.attempts.global >= MAX_STEP_ATTEMPTS) return null;
    next.attempts.global++;
    markInflight(next, "global:global");
    next.revision++;
    return {
      state: next,
      token: { runId: next.runId, kind, revision: 0, stopEpoch: next.stopEpoch ?? 0, ...roundOf(next) }
    };
  }
  if (!nodeId || !effectiveOrder(next).includes(nodeId)) return null;
  const attempts = attemptsOf(next, nodeId);
  if (attempts[kind] >= MAX_STEP_ATTEMPTS) return null;
  attempts[kind]++;
  next.attempts[nodeId] = attempts;
  markInflight(next, `${kind}:${nodeId}`);
  next.revision++;
  return {
    state: next,
    token: {
      runId: next.runId,
      kind,
      nodeId,
      revision: cardRevision(next, nodeId),
      stopEpoch: next.stopEpoch ?? 0,
      ...roundOf(next)
    }
  };
}

export interface Committed {
  state: BookPipelineData;
  /** False: the result was late or stale and is dropped; `state` is the input, unchanged. */
  accepted: boolean;
}

/** A plan or write succeeded: the card's revision rises (so an old proof can no longer commit); a proof leaves it. */
export function applySuccess(data: BookPipelineData, token: StepToken): Committed {
  if (!isCurrent(data, token)) return { state: data, accepted: false };
  const next = clone(data);
  if (token.kind === "global") next.globalPlanned = true;
  else if (token.nodeId && token.kind !== "proof") next.revisions[token.nodeId] = cardRevision(next, token.nodeId) + 1;
  next.revision++;
  return { state: next, accepted: true };
}

export interface Failed extends Committed {
  /** Set when this failure used up the step: the card gets `needs-review` (the whole-book plan stops the run at planning instead). */
  needsReview?: { nodeId: string; step: PipelineStep };
}
/** A step failed. The counter was taken at dispatch; the third failure marks the card (or stops at planning for the global plan). */
/** `final`: the failure cannot change on a retry (a bad request), so the step's attempts are used up now. */
export function applyFailure(data: BookPipelineData, token: StepToken, final = false): Failed {
  if (!isCurrent(data, token)) return { state: data, accepted: false };
  const next = clone(data);
  next.revision++;
  if (final && token.kind === "global") next.attempts.global = MAX_STEP_ATTEMPTS;
  else if (final && token.nodeId)
    next.attempts[token.nodeId] = { ...attemptsOf(next, token.nodeId), [token.kind]: MAX_STEP_ATTEMPTS };
  if (token.kind !== "global" && token.nodeId && attemptsOf(next, token.nodeId)[token.kind] >= MAX_STEP_ATTEMPTS)
    return { state: next, accepted: true, needsReview: { nodeId: token.nodeId, step: token.kind } };
  return { state: next, accepted: true };
}

/** A call was cancelled (a stop, not a failure): the attempt it took is given back. */
export function applyCancelled(data: BookPipelineData, token: StepToken): Committed {
  if (data.runId !== token.runId) return { state: data, accepted: false };
  const next = clone(data);
  if (token.kind === "global") next.attempts.global = Math.max(0, next.attempts.global - 1);
  else if (token.nodeId && effectiveOrder(next).includes(token.nodeId)) {
    const attempts = attemptsOf(next, token.nodeId);
    attempts[token.kind] = Math.max(0, attempts[token.kind] - 1);
    next.attempts[token.nodeId] = attempts;
  } else return { state: data, accepted: false };
  next.revision++;
  return { state: next, accepted: true };
}

/**
 * The call budget ran out. Not a failure: the attempt is given back, the run pauses with its own reason, and no card is
 * marked. Several in-flight calls may report it; each one gives its attempt back and the pause stays.
 */
export function applyBudgetExhausted(data: BookPipelineData, token: StepToken): Committed {
  if (data.runId !== token.runId) return { state: data, accepted: false };
  const refunded = applyCancelled(data, token);
  const next = clone(refunded.accepted ? refunded.state : data);
  next.status = "stopped";
  next.pauseReason = "budget";
  delete next.failureCode;
  next.revision++;
  return { state: next, accepted: true };
}

/**
 * The wrap-up before the limit is over: every started chapter has finished and the room left cannot start another. The run pauses for the budget
 * (the same pause as a spent budget, so the bar and "add and continue" work the same). Idempotent on a run already paused.
 */
export function pauseForBudget(data: BookPipelineData): BookPipelineData {
  if (data.status === "stopped") return data;
  const next = clone(data);
  next.status = "stopped";
  next.pauseReason = "budget";
  delete next.failureCode;
  next.revision++;
  return next;
}

/** The owner stopped the run. Calls in flight are aborted by the runner and come back as cancelled. */
export function stopRun(data: BookPipelineData): BookPipelineData {
  if (data.status === "stopped" && data.pauseReason === undefined) return data;
  const next = clone(data);
  next.status = "stopped";
  delete next.pauseReason;
  delete next.failureCode;
  delete next.changed;
  next.stopEpoch = (next.stopEpoch ?? 0) + 1;
  next.revision++;
  return next;
}

/**
 * The map's cards differ from what the run accepted (a card added or removed meanwhile): the run pauses with its own reason and
 * remembers what differed. The stop generation rises, so every result still in flight is dropped and its attempt given back.
 * Idempotent while paused for the same reason.
 */
export function pauseForMap(data: BookPipelineData, change: { added: string[]; missing: string[] }): BookPipelineData {
  const next = clone(data);
  next.status = "stopped";
  next.pauseReason = "map";
  next.changed = { added: [...change.added], missing: [...change.missing] };
  delete next.failureCode;
  next.stopEpoch = (next.stopEpoch ?? 0) + 1;
  next.revision++;
  return next;
}

/**
 * "Carry on as before": the new cards are recorded as ignored, the missing ones become removed (terminal), the map's card set becomes
 * the accepted one and the run goes on (or waits for budget). A trial left with no card gets the first chapters that remain.
 */
export function acceptMapChange(
  data: BookPipelineData,
  mapIds: readonly string[],
  now: string,
  /** The trial of the cards that remain (`bookStructure().trialOf()`); absent: the first two. */
  trialOf?: (order: readonly string[]) => string[]
): BookPipelineData {
  const { added, missing } = mapDifference(data, mapIds);
  const next = clone(data);
  next.accepted = [...mapIds];
  if (added.length || missing.length) clearPlanEdit(next);
  if (added.length) next.ignored = [...new Set([...(next.ignored ?? []), ...added])];
  if (missing.length) next.removed = [...new Set([...(next.removed ?? []), ...missing])];
  const order = effectiveOrder(next);
  if (next.pendingReset) {
    next.pendingReset = next.pendingReset.filter(id => order.includes(id));
    if (!next.pendingReset.length) delete next.pendingReset;
  }
  if (next.trial && !next.trial.some(id => order.includes(id))) {
    next.trial = trialOf ? trialOf(order) : order.slice(0, FLAT_TRIAL);
    if (next.phase === "gate1") {
      next.phase = "planning";
      next.phaseStartedAt = now;
    }
  }
  next.status = "running";
  delete next.pauseReason;
  delete next.changed;
  delete next.failureCode;
  if (budgetSpent(next.budget)) {
    next.status = "stopped";
    next.pauseReason = "budget";
  }
  next.revision++;
  return next;
}

/** The run stopped by itself (the whole-book plan failed three times, or an unexpected error): resumable, with a neutral code the bar shows. */
export function failRun(data: BookPipelineData, code: string): BookPipelineData {
  const next = clone(data);
  next.status = "stopped";
  next.pauseReason = "failed";
  next.failureCode = FAILURE_CODE.test(code) ? code : "failed";
  next.stopEpoch = (next.stopEpoch ?? 0) + 1;
  next.revision++;
  return next;
}

/**
 * Continue from where it stopped. Refused (null) while the budget is still used up. Idempotent on a running state; the next
 * steps come from the stages, so nothing finished is redone.
 */
export function resumeRun(data: BookPipelineData): BookPipelineData | null {
  if (data.status === "running") return data;
  if (budgetSpent(data.budget)) return null;
  const next = clone(data);
  next.status = "running";
  delete next.pauseReason;
  delete next.changed;
  delete next.failureCode;
  next.revision++;
  return next;
}

/** The owner raised the call limit; a budget pause ends at once. */
export function addBudget(data: BookPipelineData, extra: number): BookPipelineData {
  if (!Number.isInteger(extra) || extra < 1) return data;
  const next = clone(data);
  next.budget.limit += extra;
  if (next.pauseReason === "budget") {
    next.status = "running";
    delete next.pauseReason;
  }
  next.revision++;
  return next;
}

/**
 * The owner added tokens (the budget bar's one "add and continue"): the token limit grows by them and the call cap by what they pay for at
 * {@link BOOK_TOKENS_PER_CALL} at the call cap's 1.5 times (at least 100), so the safety cap never stops a run the tokens still allow. A run saved
 * before the token limit has none to raise: only the call cap grows. A budget pause ends at once.
 */
export function addTokenBudget(data: BookPipelineData, extraTokens: number): BookPipelineData {
  if (!Number.isInteger(extraTokens) || extraTokens < 1) return data;
  const next = clone(data);
  if (next.budget.tokenLimit !== undefined) next.budget.tokenLimit += extraTokens;
  next.budget.limit += Math.max(100, Math.ceil((1.5 * extraTokens) / BOOK_TOKENS_PER_CALL));
  if (next.pauseReason === "budget") {
    next.status = "running";
    delete next.pauseReason;
  }
  next.revision++;
  return next;
}

/**
 * A one-off round that needs `calls` more calls (the "again" fix): the call cap is raised to hold them, and a token limit that cannot
 * pay for them at {@link BOOK_TOKENS_PER_CALL} each is raised to what it takes. Nothing is lowered; a pause for the budget ends.
 */
export function topUpBudget(data: BookPipelineData, calls: number): BookPipelineData {
  const shortCalls = data.budget.used + calls - data.budget.limit;
  const tokenNeed = (data.budget.tokensUsed ?? 0) + calls * BOOK_TOKENS_PER_CALL;
  const shortTokens = data.budget.tokenLimit !== undefined && tokenNeed > data.budget.tokenLimit;
  if (shortCalls <= 0 && !shortTokens) return data;
  const next = shortCalls > 0 ? addBudget(data, shortCalls) : { ...clone(data), revision: data.revision + 1 };
  if (shortTokens) next.budget.tokenLimit = tokenNeed;
  if (next.pauseReason === "budget") {
    next.status = "running";
    delete next.pauseReason;
  }
  return next;
}

/** The owner's "retry" after the whole-book plan failed three times. */
export function retryGlobalPlan(data: BookPipelineData): BookPipelineData {
  if (data.globalPlanned || data.attempts.global === 0) return data;
  const next = clone(data);
  next.attempts.global = 0;
  next.revision++;
  return next;
}

/** Whether the card has used its one automatic redo (kept in the saved run, so reopening never gives another). */
export function autoFixesOf(data: BookPipelineData, nodeId: string): number {
  return data.autoFixes?.[nodeId] ?? 0;
}
/**
 * The one automatic redo of a card's text (author step only: the plan and the checklist stay): allowed while the run is writing (or the card is in the trial before gate 1) and the
 * card has not used it. The use is counted and the card's revision rises, so a proofread still in flight can no longer commit.
 * Not allowed: `accepted` is false and nothing changes. Attempts are not reset.
 */
export function requestAutoFix(data: BookPipelineData, nodeId: string): Committed {
  const inTrial = data.phase === "planning" && !!data.trial?.includes(nodeId);
  if (!effectiveOrder(data).includes(nodeId) || data.status !== "running" || (data.phase !== "writing" && !inTrial))
    return { state: data, accepted: false };
  if (autoFixesOf(data, nodeId) >= MAX_AUTO_FIXES) return { state: data, accepted: false };
  // A card whose write or proof already used every attempt would only be marked needs-review ("write failed") without running.
  const used = attemptsOf(data, nodeId);
  if (used.write >= MAX_STEP_ATTEMPTS || used.proof >= MAX_STEP_ATTEMPTS) return { state: data, accepted: false };
  const next = clone(data);
  next.autoFixes = { ...(next.autoFixes ?? {}), [nodeId]: autoFixesOf(data, nodeId) + 1 };
  next.revisions[nodeId] = cardRevision(next, nodeId) + 1;
  next.revision++;
  return { state: next, accepted: true };
}

/** The extra expand passes a card has used in this run (all fix rounds together). */
export function expandPassesOf(data: BookPipelineData, nodeId: string): number {
  return data.expandPasses?.[nodeId] ?? 0;
}
/** Counts one extra expand pass before it runs (saved with the run, so a resume keeps it). Not accepted once {@link BOOK_EXPAND_PASSES} are used. */
export function useExpandPass(data: BookPipelineData, nodeId: string): Committed {
  if (expandPassesOf(data, nodeId) >= BOOK_EXPAND_PASSES) return { state: data, accepted: false };
  const next = clone(data);
  next.expandPasses = { ...(next.expandPasses ?? {}), [nodeId]: expandPassesOf(data, nodeId) + 1 };
  next.revision++;
  return { state: next, accepted: true };
}

/** A card was reset by the owner or needs another pass (single-card rerun): its counters and its stage start over. */
export function resetCard(data: BookPipelineData, nodeId: string): BookPipelineData {
  if (!effectiveOrder(data).includes(nodeId)) return data;
  const next = clone(data);
  next.attempts[nodeId] = emptyAttempts();
  clearPlanEdit(next);
  if (next.expandPasses) delete next.expandPasses[nodeId];
  if (next.aiProof) delete next.aiProof[nodeId];
  // The whole-book fixes that rewrote this chapter's old text no longer describe it: its box must not list them.
  // The bar's fixed count drops with them, so the boxes still add up to the bar.
  if (next.bookProof?.fixes) {
    const kept = next.bookProof.fixes.filter(fix => fix.chapterId !== nodeId);
    next.bookProof.fixed = Math.max(0, next.bookProof.fixed - (next.bookProof.fixes.length - kept.length));
    next.bookProof.fixes = kept;
  }
  next.revisions[nodeId] = cardRevision(next, nodeId) + 1;
  next.revision++;
  return next;
}

/** A reset action was carried out (the card's stage is now clear). */
export function applyReset(data: BookPipelineData, nodeId: string): BookPipelineData {
  if (!data.pendingReset?.includes(nodeId)) return data;
  const next = clone(data);
  next.pendingReset = next.pendingReset?.filter(id => id !== nodeId);
  if (!next.pendingReset?.length) delete next.pendingReset;
  next.revision++;
  return next;
}

/**
 * A map file that says "running" with no drive behind it (the app was closed) is a stopped run.
 */
export function recoverInterrupted(data: BookPipelineData): BookPipelineData {
  return data.status === "running" ? stopRun(data) : data;
}

/**
 * Commits state changes one after another and never after `dispose`: a committed reducer result is saved (`persist`) before
 * the next one starts; after dispose nothing more is written (not even the map file) and a late result reports "dropped".
 */
export class PipelineStore {
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  constructor(
    private current: BookPipelineData,
    private readonly persist: (state: BookPipelineData) => Promise<void>
  ) {}

  get state(): BookPipelineData {
    return this.current;
  }
  get isDisposed(): boolean {
    return this.disposed;
  }
  dispose(): void {
    this.disposed = true;
  }
  /** Applies `change` to the latest state. Its result is saved first, then becomes current; returns whether it was kept. */
  commit<T extends { state: BookPipelineData; accepted?: boolean }>(
    change: (data: BookPipelineData) => T
  ): Promise<T | null> {
    const run = this.queue.then(async () => {
      if (this.disposed) return null;
      const result = change(this.current);
      if (result.accepted === false || result.state === this.current) return result;
      await this.persist(result.state);
      this.current = result.state;
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
