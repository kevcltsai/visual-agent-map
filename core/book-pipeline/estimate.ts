import {
  BOOK_EXPAND_PASSES,
  BOOK_TOKENS_PER_CALL,
  DEFAULT_BUDGET_LIMIT,
  MAX_AI_FIX_ROUNDS,
  MAX_AUTO_FIXES
} from "./model";

export { BOOK_TOKENS_PER_CALL };
import { PLAN_EDIT_MIN_CARDS } from "./machine";

/** Pictures of at most this many non-Wikimedia candidates are looked at per chapter (one AI call each). */
export const LOOKS_PER_CHAPTER = 3;
/** The first write of a chapter is followed by up to two picture searches (the second only when the first finds too little). */
export const BOOK_IMAGE_SEARCHES = 2;
/** Each picture search may be asked once more when its captions come back in another language. */
export const BOOK_IMAGE_CALLS_PER_SEARCH = 2;

/*
 * The cover adds nothing to the estimate: a chapter's or section's cover rides in the first picture search the card already makes, and the
 * book's own cover (a root with no picture slots) is one search plus its caption-language retry, 2 calls, inside the 4 picture calls
 * bookChapterCalls() already reserves for every card. So the estimate stays the real maximum, 7 + 20 n (6 + 20 n below three cards, where there is no plan edit);
 * the 20 is the 16 plus the {@link LOOKS_PER_CHAPTER} picture looks plus the one diagram call.
 */

/**
 * The AI calls of one chapter at most, step by step: one plan, then each write (the first and the {@link MAX_AUTO_FIXES} automatic
 * redo) runs the author and the author's own check; the {@link BOOK_EXPAND_PASSES} expand passes add writing calls. Only the first
 * write searches for pictures (the redo and the expand passes edit the chapter in place and keep its pictures): the searches, each
 * with its caption-language retry. Then the AI proofread: one check and up to {@link MAX_AI_FIX_ROUNDS}
 * rounds of one fix and one more check. The picture looks ({@link LOOKS_PER_CHAPTER} a chapter at most, over both searches) are one call each, and a chapter
 * whose diagram-kind slots stay empty asks for diagrams once (counted even with diagrams off: still an upper bound). Failed-step retries are not in it.
 */
export function bookChapterCalls(): {
  plan: number;
  write: number;
  images: number;
  look: number;
  diagram: number;
  proof: number;
  aiProof: number;
} {
  const writes = 1 + MAX_AUTO_FIXES;
  return {
    plan: 1,
    write: writes + BOOK_EXPAND_PASSES,
    images: BOOK_IMAGE_SEARCHES * BOOK_IMAGE_CALLS_PER_SEARCH,
    look: LOOKS_PER_CHAPTER,
    diagram: 1,
    proof: writes,
    aiProof: 1 + 2 * MAX_AI_FIX_ROUNDS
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

/** An upper bound of a run with no failed step: the whole-book layer, then every card's own calls. */
export function bookEstimatedCalls(cards: number): number {
  const n = Math.max(0, Math.floor(cards));
  const per = bookChapterCalls();
  return bookWholeCalls(n) + n * (per.plan + per.write + per.images + per.look + per.diagram + per.proof + per.aiProof);
}

/** The estimate in tokens: the estimated calls at {@link BOOK_TOKENS_PER_CALL} each. */
export function bookEstimatedTokens(cards: number): number {
  return bookEstimatedCalls(cards) * BOOK_TOKENS_PER_CALL;
}

/** The automatic token limit: the estimate with a fifth to spare, but never below 10 million (a small book is not stopped early). */
export function bookAutoTokenLimit(cards: number): number {
  return Math.max(10_000_000, Math.ceil(bookEstimatedTokens(cards) * 1.2));
}

/** The call cap of a run, internal only (it stops a runaway loop, the owner never sees or sets it): twice the estimate, at least {@link DEFAULT_BUDGET_LIMIT}. */
export function bookCallCap(cards: number): number {
  return Math.max(DEFAULT_BUDGET_LIMIT, 2 * bookEstimatedCalls(cards));
}
