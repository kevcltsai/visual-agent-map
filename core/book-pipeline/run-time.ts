/** How long a book run takes and how long the current stretch of it still has: one time model for the start card and the progress bar. Pure. */
import { bookKindOf, bookKindProfile, type BookKind } from "./book-kind";
import { BOOK_IMAGE_SEARCHES, LOOKS_PER_CHAPTER, bookLengthFactor, bookOptionalShare } from "./estimate";
import { PLAN_EDIT_MIN_CARDS } from "./machine";
import { MAX_AI_FIX_ROUNDS, MAX_AUTO_FIXES } from "./model";

/** The model id of each step. */
export type BookStepModels = Record<"plan" | "write" | "images" | "proof", string>;

/**
 * One AI call of each step, measured in a live full run (2026-11-20, 15 chapters; the 75th percentile of each step's call time) with the
 * model it was measured on. Another model scales the time by {@link bookModelSpeed}.
 */
export const BOOK_STEP_SECONDS: Record<"global" | keyof BookStepModels, { seconds: number; model: string }> = {
  global: { seconds: 20, model: "opus" },
  plan: { seconds: 20, model: "opus" },
  write: { seconds: 63, model: "sonnet" },
  images: { seconds: 55, model: "haiku" },
  proof: { seconds: 19, model: "sonnet" }
};
/**
 * The measured runs (BOOK_TIME_RUNS in estimate.ts) took about half of what the model above gives (0.64 and 0.34 of it; the P75 call times,
 * the Opus speed and the length scaling are all on the slow side). 0.5 rounds their geometric mean (0.46) up, so the card leans to a
 * little more time rather than less: the two runs then read 0.8x and 1.5x of what they took. Two runs only: an estimate, not a promise.
 */
export const BOOK_TIME_CALIBRATION = 0.5;
/**
 * The planning on the progress bar takes this many times its calls' measured time, uncalibrated. An assumption on the wide side: no
 * planning was ever timed by itself, and the trial notes of 2026-12-21 only say "a few minutes".
 */
export const PLAN_TIME_MARGIN = 3;
/** Time relative to a Sonnet-class model (an assumption, not a measurement): Haiku is about twice as fast, Opus slower. Calls do not change with the model. */
export function bookModelSpeed(model: string): number {
  const id = model.toLowerCase();
  return id.includes("haiku") ? 0.5 : id.includes("opus") ? 1.8 : 1;
}

/** The expected seconds of each part of a run (calibrated). `plan`, `write` and `check` are one card's. */
export interface BookPartSeconds {
  /** The whole-book plan. */
  global: number;
  plan: number;
  /** The chief editor's pass over the plans (0 below {@link PLAN_EDIT_MIN_CARDS} cards). */
  planEdit: number;
  /** The author's write with the picture search beside it, the author's check, the redo and the looks at the share a run makes. */
  write: number;
  /** The card's AI proofread with its expected fix rounds. */
  check: number;
  /** The whole-book AI proofread with its expected fix rounds (0 for one card). */
  bookProof: number;
}
/** The EXPECTED time, on the same measured share as the cost (not the upper bound, which stays the token limit and the call cap). */
export function bookPartSeconds(
  cards: number,
  models?: BookStepModels,
  minutes?: number,
  kind?: BookKind
): BookPartSeconds {
  const n = Math.max(0, Math.floor(cards));
  const lengthFactor = bookLengthFactor(n, minutes);
  const time = (step: keyof typeof BOOK_STEP_SECONDS): number => {
    const measured = BOOK_STEP_SECONDS[step];
    const model = step === "global" ? models?.plan : models?.[step];
    // The author's time follows the words per card (an assumption: the write step is measured at one length only).
    return (
      measured.seconds *
      (model ? bookModelSpeed(model) / bookModelSpeed(measured.model) : 1) *
      (step === "write" ? lengthFactor : 1) *
      BOOK_TIME_CALIBRATION
    );
  };
  const share = bookOptionalShare(kind);
  const fixRound = time("write") + time("proof");
  const check = time("proof") + share * MAX_AI_FIX_ROUNDS * fixRound;
  return {
    global: time("global"),
    plan: time("plan"),
    planEdit: n >= PLAN_EDIT_MIN_CARDS ? time("plan") : 0,
    write:
      Math.max(time("write"), BOOK_IMAGE_SEARCHES * time("images")) +
      time("proof") +
      share *
        (MAX_AUTO_FIXES * fixRound +
          LOOKS_PER_CHAPTER * time("images") +
          // The kind's extra calls, timed like the step they resemble (an assumption): the atlas looks at pictures, the figures write.
          bookKindProfile(bookKindOf(kind)).extraCalls * time(bookKindOf(kind) === "atlas" ? "images" : "write")),
    check,
    bookProof: n >= 2 ? check : 0
  };
}

/** From this many finished cards on, the run's own speed is the estimate; before it, the expected time fills in for the cards not measured yet. */
export const ETA_MEASURED_CARDS = 5;
/** A job near or past its expected time still has at least this share of it to go. */
export const LATE_SHARE = 0.25;

/** The seconds one card takes: the expected time, giving way card by card to the run's own (`measured`, in ms). */
export function blendedSeconds(expected: number, measured: readonly number[]): number {
  const sum = measured.reduce((total, ms) => total + ms / 1000, 0);
  const missing = Math.max(0, ETA_MEASURED_CARDS - measured.length);
  return (sum + missing * expected) / (measured.length + missing);
}
/**
 * What a job of `expected` seconds still needs, `elapsed` seconds into it (undefined = not begun). A late job may need as long again as
 * it is late: the number goes up instead of staying at "almost done" while the owner waits beside it.
 */
export const leftOf = (expected: number, elapsed?: number): number =>
  elapsed === undefined
    ? expected
    : Math.max(expected - Math.max(0, elapsed), expected * LATE_SHARE, elapsed - expected);
/** Jobs side by side, `atOnce` at a time: never less than the longest of them. */
export const sideBySide = (left: readonly number[], atOnce: number): number =>
  left.length
    ? Math.max(
        left.reduce((longest, one) => Math.max(longest, one), 0),
        left.reduce((sum, one) => sum + one, 0) / atOnce
      )
    : 0;
