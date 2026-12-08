import { BOOK_TOKENS_PER_CALL, DEFAULT_BUDGET_LIMIT, MAX_AI_FIX_ROUNDS, MAX_AUTO_FIXES } from "./model";

export { BOOK_TOKENS_PER_CALL };
import { PLAN_EDIT_MIN_CARDS } from "./machine";
import { bookKindOf, bookKindProfile, type BookKind } from "./book-kind";

/** Pictures of at most this many non-Wikimedia candidates are looked at per chapter (one AI call each). */
export const LOOKS_PER_CHAPTER = 3;
/** The first write of a chapter is followed by up to two picture searches (the second only when the first finds too little). */
export const BOOK_IMAGE_SEARCHES = 2;
/** Each picture search may be asked once more when its captions come back in another language. */
export const BOOK_IMAGE_CALLS_PER_SEARCH = 2;

/*
 * The cover adds nothing to the estimate: a chapter's or section's cover rides in the first picture search the card already makes, and the
 * book's own cover (a root with no picture slots) is one search plus its caption-language retry, 2 calls, inside the 4 picture calls
 * bookChapterCalls() already reserves for every card. So the estimate stays the real maximum, 7 + 18 n (6 + 18 n below three cards, where there is no plan edit);
 * the 18 is the 14 plus the {@link LOOKS_PER_CHAPTER} picture looks plus the one diagram call.
 */

/**
 * The AI calls of one chapter at most, step by step: one plan, then each write (the first and the {@link MAX_AUTO_FIXES} automatic
 * redo) runs the author and the author's own check; Only the first
 * write searches for pictures (the redo edits the chapter in place and keeps its pictures): the searches, each
 * with its caption-language retry. Then the AI proofread: one check and up to {@link MAX_AI_FIX_ROUNDS}
 * rounds of one fix and one more check. The picture looks ({@link LOOKS_PER_CHAPTER} a chapter at most, over both searches) are one call each, and a chapter
 * whose diagram-kind slots stay empty asks for diagrams once (counted even with diagrams off: still an upper bound). Failed-step retries are not in it (see {@link bookEstimatedCalls}).
 */
export function bookChapterCalls(kind?: BookKind): {
  plan: number;
  write: number;
  images: number;
  look: number;
  diagram: number;
  proof: number;
  aiProof: number;
  /** The calls the kind adds (atlas: the contact sheet and the cover's own search; figures: the compose call, its re-ask and the check after each); present only when the kind adds some. */
  kind?: number;
} {
  const writes = 1 + MAX_AUTO_FIXES;
  // bookKindOf: anything but a known kind (a `.map(bookEstimatedCalls)` index, an old value) is the illustrated book.
  const extra = bookKindProfile(bookKindOf(kind)).extraCalls;
  return {
    plan: 1,
    write: writes,
    images: BOOK_IMAGE_SEARCHES * BOOK_IMAGE_CALLS_PER_SEARCH,
    look: LOOKS_PER_CHAPTER,
    diagram: 1,
    proof: writes,
    aiProof: 1 + 2 * MAX_AI_FIX_ROUNDS,
    ...(extra ? { kind: extra } : {})
  };
}

/**
 * The whole-book layer at most: the whole-book plan, the chief editor's one pass over the plans (with {@link PLAN_EDIT_MIN_CARDS} cards or
 * more), and (with two chapters to compare) the whole-book AI proofread with its fix rounds.
 */
export function bookWholeCalls(cards: number): number {
  // + the chapter read-through: one call per chapter page, at most ⌊(cards − 1) / 2⌋ pages (each has at least one section).
  return (
    1 +
    (cards >= PLAN_EDIT_MIN_CARDS ? 1 : 0) +
    (cards >= 2 ? 1 + 2 * MAX_AI_FIX_ROUNDS : 0) +
    Math.floor(Math.max(0, cards - 1) / 2)
  );
}

/** An upper bound of a run with no failed step: the whole-book layer, then every card's own calls. Retries are added by {@link bookEstimatedCalls}. */
export function bookBaseCalls(cards: number, kind?: BookKind): number {
  const n = Math.max(0, Math.floor(cards));
  const per = bookChapterCalls(kind);
  return (
    bookWholeCalls(n) +
    n * (per.plan + per.write + per.images + per.look + per.diagram + per.proof + per.aiProof + (per.kind ?? 0))
  );
}

/** The share of the no-failure calls kept for failed-step retries: the one estimate (and the one token limit) already includes them. */
export const BOOK_RETRY_ALLOWANCE = 1.2;
/** The call cap is this many times the estimate (it only stops a runaway loop; the token limit is what the owner meets). */
export const BOOK_CALL_CAP_FACTOR = 1.5;

/** The estimate of a run in calls, failed-step retries included. */
export function bookEstimatedCalls(cards: number, kind?: BookKind): number {
  return Math.ceil(bookBaseCalls(cards, kind) * BOOK_RETRY_ALLOWANCE);
}

/** The estimate in tokens: the estimated calls (retries included) at {@link BOOK_TOKENS_PER_CALL} each. */
export function bookEstimatedTokens(cards: number, kind?: BookKind): number {
  return bookEstimatedCalls(cards, kind) * BOOK_TOKENS_PER_CALL;
}

/** The automatic token limit: the estimate itself (it already has the retries), but never below 10 million (a small book is not stopped early). */
export function bookAutoTokenLimit(cards: number, kind?: BookKind): number {
  return Math.max(10_000_000, bookEstimatedTokens(cards, kind));
}

/** The call cap of a run, internal only (the owner never sees or sets it): {@link BOOK_CALL_CAP_FACTOR} times the estimate, at least `minimum` (the "most AI calls in one automatic run" setting; {@link DEFAULT_BUDGET_LIMIT} without it). */
export function bookCallCap(cards: number, minimum = DEFAULT_BUDGET_LIMIT, kind?: BookKind): number {
  return Math.max(minimum, Math.ceil(BOOK_CALL_CAP_FACTOR * bookEstimatedCalls(cards, kind)));
}

/**
 * The tokens it takes to write `chapters` more chapters (retries included) and, with `wholeBook`, the whole-book proofread after them: what the
 * budget bar offers to add. A chapter's own plan is already spent (every chapter is planned first), so it is left out.
 */
export function bookFinishTokens(chapters: number, wholeBook: boolean, kind?: BookKind): number {
  const n = Math.max(0, Math.floor(chapters));
  const per = bookChapterCalls(kind);
  const calls =
    n * (per.write + per.images + per.look + per.diagram + per.proof + per.aiProof + (per.kind ?? 0)) +
    (wholeBook ? 1 + 2 * MAX_AI_FIX_ROUNDS : 0);
  return Math.ceil(calls * BOOK_RETRY_ALLOWANCE) * BOOK_TOKENS_PER_CALL;
}
