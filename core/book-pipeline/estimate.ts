import { BOOK_TOKENS_PER_CALL, DEFAULT_BUDGET_LIMIT, MAX_AI_FIX_ROUNDS, MAX_AUTO_FIXES } from "./model";

export { BOOK_TOKENS_PER_CALL };
import { PLAN_EDIT_MIN_CARDS } from "./machine";
import { bookKindOf, bookKindProfile, type BookKind } from "./book-kind";

/** Pictures of at most this many non-Wikimedia candidates are looked at per chapter (one AI call each). */
export const LOOKS_PER_CHAPTER = 3;
/** The first write of a chapter makes one picture search (started beside the author). */
export const BOOK_IMAGE_SEARCHES = 1;
/** Each picture search may be asked once more when its captions come back in another language. */
export const BOOK_IMAGE_CALLS_PER_SEARCH = 2;

/*
 * The cover adds nothing to the estimate: a chapter's or section's cover rides in the first picture search the card already makes, and the
 * book's own cover (a root with no picture slots) is one search plus its caption-language retry, 2 calls, inside the 2 picture calls
 * bookChapterCalls() already reserves for every card. So the estimate stays the real maximum, 7 + 16 n (6 + 16 n below three cards, where there is no plan edit);
 * the 16 is the 12 plus the {@link LOOKS_PER_CHAPTER} picture looks plus the one diagram call.
 */

/**
 * The AI calls of one chapter at most, step by step: one plan, then each write (the first and the {@link MAX_AUTO_FIXES} automatic
 * redo) runs the author and the author's own check; Only the first
 * write searches for pictures (the redo edits the chapter in place and keeps its pictures): the one search,
 * with its caption-language retry. Then the AI proofread: one check and up to {@link MAX_AI_FIX_ROUNDS}
 * rounds of one fix and one more check. The picture looks ({@link LOOKS_PER_CHAPTER} a chapter at most) are one call each, and a chapter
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

/*
 * What the start card shows is the EXPECTED run, not the upper bound above (the bound stays the token limit and the call cap).
 * Calibrated on the coffee benchmark book (30 minutes, illustrated, 5 chapters, 14 cards, all Sonnet), measured 2026-12-18:
 * 116 calls, 3,059,232 input + 169,387 output tokens, about US$7.81. The bound for 14 cards is 285 calls, so a run really
 * makes about 41% of it; a call really costs about 27.8k tokens (not 35k) and about US$0.067.
 */
/** The benchmark book's measured run (see above). */
export const BOOK_BENCHMARK = {
  cards: 14,
  minutes: 30,
  calls: 116,
  inputTokens: 3_059_232,
  outputTokens: 169_387,
  usd: 7.81
} as const;
/** The share of the upper-bound calls a run really makes: 116 measured / 285 bound (14 cards). */
export const BOOK_EXPECTED_CALL_SHARE = 0.41;
/** Tokens (input + output) of one call, measured: 3,228,619 / 116. */
export const BOOK_EXPECTED_TOKENS_PER_CALL = 27_800;
/** US dollars of one all-Sonnet call, measured: 7.81 / 116 (prompt caching included). */
export const BOOK_EXPECTED_USD_PER_CALL = 0.0673;
/**
 * Measured runs with their time, the calibration points of the start card's time (Sophia's trials, 2026-12-20, version 0.38.0,
 * reading time 30 minutes). `shownMinutes` is what the old worst-case time showed; `seconds` is from Start to the first finish:
 * the first run includes the owner's own clicks at the gates, the second a stop with "continue" and a map change that rewrote
 * chapters (so a clean run of it is shorter still). 59 calls were recorded in the second run, plus 8 stopped ones it did not record.
 */
export const BOOK_TIME_RUNS = [
  {
    date: "2026-12-20",
    models: { plan: "claude:sonnet", write: "claude:sonnet", images: "claude:sonnet", proof: "claude:sonnet" },
    kind: "illustrated",
    cards: 6,
    readingMinutes: 30,
    seconds: 8 * 60 + 24,
    shownMinutes: 37
  },
  {
    date: "2026-12-20",
    models: { plan: "claude:sonnet", write: "claude:opus", images: "claude:haiku", proof: "claude:sonnet" },
    kind: "figures",
    cards: 5,
    readingMinutes: 30,
    seconds: 11 * 60 + 25,
    calls: 59,
    shownMinutes: 84
  }
] as const satisfies readonly {
  date: string;
  models: Record<"plan" | "write" | "images" | "proof", string>;
  kind: BookKind;
  cards: number;
  readingMinutes: number;
  seconds: number;
  calls?: number;
  shownMinutes: number;
}[];
/** The calls every card makes once in any run: its plan, the author's write, the picture search, the author's check and the AI check. */
export const BOOK_REQUIRED_CALLS_PER_CARD = 5;
/**
 * The share of a card's other calls (the redo, the AI fix rounds, the language retry, the picture looks, the diagram call, the kind's
 * extra calls) a run really makes, derived from {@link BOOK_EXPECTED_CALL_SHARE}: the expected calls of a card minus its required ones,
 * over the optional ones. The time and the cost so rest on the same measured share.
 */
export function bookOptionalShare(kind?: BookKind): number {
  const per = bookChapterCalls(kind);
  const bound = per.plan + per.write + per.images + per.look + per.diagram + per.proof + per.aiProof + (per.kind ?? 0);
  const expected = bound * BOOK_RETRY_ALLOWANCE * BOOK_EXPECTED_CALL_SHARE;
  return Math.min(1, Math.max(0, (expected - BOOK_REQUIRED_CALLS_PER_CARD) / (bound - BOOK_REQUIRED_CALLS_PER_CARD)));
}
/** Price relative to Sonnet by model family (an assumption from public list prices, not measured). */
export function bookModelPrice(model: string): number {
  const id = model.toLowerCase();
  return id.includes("haiku") ? 0.33 : id.includes("opus") ? 1.67 : 1;
}
/**
 * How a reading time changes a call: half of a call's tokens are the chapter text, so they follow the words per card
 * (minutes / cards against the benchmark's 30 / 14); the other half (plan, settings, instructions) does not (an assumption:
 * the benchmark ran one length only). 1 at the benchmark's length, and when no reading time is given.
 */
export function bookLengthFactor(cards: number, minutes?: number): number {
  const n = Math.max(1, Math.floor(cards));
  if (minutes === undefined || !(minutes > 0)) return 1;
  const ratio = minutes / n / (BOOK_BENCHMARK.minutes / BOOK_BENCHMARK.cards);
  return 0.5 + 0.5 * Math.min(4, Math.max(0.25, ratio));
}
/** The expected calls of a run: the bound times the measured share (the retries are in the bound, and in the share). */
export function bookExpectedCalls(cards: number, kind?: BookKind): number {
  const n = Math.max(0, Math.floor(cards));
  return n === 0
    ? bookEstimatedCalls(0, kind)
    : Math.max(1, Math.round(bookEstimatedCalls(n, kind) * BOOK_EXPECTED_CALL_SHARE));
}
/** The expected tokens of a run (input + output), following the reading time. */
export function bookExpectedTokens(cards: number, kind?: BookKind, minutes?: number): number {
  return Math.round(bookExpectedCalls(cards, kind) * BOOK_EXPECTED_TOKENS_PER_CALL * bookLengthFactor(cards, minutes));
}
/** The expected cost in US dollars; `price` is the models' price relative to Sonnet (1 = all Sonnet). */
export function bookExpectedUsd(cards: number, kind?: BookKind, minutes?: number, price = 1): number {
  return bookExpectedCalls(cards, kind) * BOOK_EXPECTED_USD_PER_CALL * bookLengthFactor(cards, minutes) * price;
}

/** The call cap of a run, internal only (the owner never sees or sets it): {@link BOOK_CALL_CAP_FACTOR} times the estimate, at least `minimum` (the "most AI calls in one automatic run" setting; {@link DEFAULT_BUDGET_LIMIT} without it). */
export function bookCallCap(cards: number, minimum = DEFAULT_BUDGET_LIMIT, kind?: BookKind): number {
  return Math.max(minimum, Math.ceil(BOOK_CALL_CAP_FACTOR * bookEstimatedCalls(cards, kind)));
}
