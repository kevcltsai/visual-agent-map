/**
 * What one more round over a finished book would do ("fix again"), decided once from the saved run and the chapters' text as it is now:
 * the button, its confirmation and the runner all read this, so what the owner is told is what runs. Pure.
 */
import { aiProofKey } from "./ai-proof";
import { checkUnfinished, fixable, statusSkipped } from "./ai-round";
import { cardRevision } from "./machine";
import {
  BOOK_RETRY_CHAPTER_CALLS,
  MAX_AI_FIX_ROUNDS,
  effectiveOrder,
  type AiProofOpen,
  type AiProofState,
  type BookPipelineData
} from "./model";
import { needsReviewMustReasonOf, severityOf } from "./open-issues";

/** One chapter as the round finds it. */
export interface RoundCard {
  /** The text the proofread reads (`aiProofBody`). */
  body: string;
  /** `ai-locked: true`: no call is made for it. */
  locked: boolean;
  /** The text is the reader's (edited, unknown or kept): it is checked, never changed. */
  own: boolean;
  /** The chapter may not be written again without asking (the reader's text, or it holds their notes). */
  held: boolean;
  /** The status line of a chapter that needs review; absent on any other chapter. */
  issue?: string;
}
export interface FixAgainPlan {
  /** Chapters whose known problems are fixed, then checked. */
  fix: string[];
  /** Chapters checked whole again (their check never finished, or their text changed), then fixed where possible. */
  check: string[];
  /** Chapters that failed their check: written again. */
  retry: string[];
  /** Chapters that failed their check and may not be written again: checked as they are. The reader's text stays; one that only holds their notes may get the usual sentence fixes. */
  recheck: string[];
  /** The whole-book proofread: its known problems (`fix`), or all of it again (`check`, after the chapters). */
  book?: "fix" | "check";
  /** `book: "fix"`: the chapters its problems sit in. */
  bookFix: string[];
  /** The AI calls it takes when nothing fails. */
  calls: number;
  /** Something is left only because its chapter is locked. */
  locked: boolean;
  /** Something is left that only the reader can change. */
  self: boolean;
  /** Only proofreads that did not finish are left to do: the button says "go on", not "fix". */
  only: "checks" | undefined;
}
/** The calls of one check with its fix rounds, each checked again. */
export const ROUND_CHECK_CALLS = 1 + 2 * MAX_AI_FIX_ROUNDS;
export const roundHasWork = (
  plan: Pick<FixAgainPlan, "fix" | "check" | "retry" | "recheck" | "book"> | undefined
): boolean =>
  !!plan && !!(plan.fix.length || plan.check.length || plan.retry.length || plan.recheck.length || plan.book);

/** The key the whole-book proofread is saved under: every chapter with text, in reading order. */
export const bookProofKey = (texts: readonly string[]): string => aiProofKey(0, texts.join("\n\u0000\n"));
const counted = (item: AiProofOpen): boolean =>
  !item.skipped && severityOf({ source: "ai-proof", reason: item.reason }) === "must";

export function fixAgainPlan(data: BookPipelineData, cardOf: (nodeId: string) => RoundCard | undefined): FixAgainPlan {
  const cards = effectiveOrder(data).flatMap(id => {
    const card = cardOf(id);
    return card ? [{ id, card }] : [];
  });
  const plan = planOf(data, cards, false);
  // A check the reader skipped is never done along with other work; with nothing else to do the button offers it again.
  return roundHasWork(plan) ? plan : planOf(data, cards, true);
}

function planOf(
  data: BookPipelineData,
  cards: readonly { id: string; card: RoundCard }[],
  withSkipped: boolean
): FixAgainPlan {
  const plan: FixAgainPlan = {
    fix: [],
    check: [],
    retry: [],
    recheck: [],
    bookFix: [],
    calls: 0,
    locked: false,
    self: false,
    only: undefined
  };
  let checks = 0;
  const unfinishedOf = (slot: AiProofState): boolean => checkUnfinished(slot) && (withSkipped || !slot.skipped);
  for (const { id, card } of cards) {
    const { issue } = card;
    if (issue !== undefined && needsReviewMustReasonOf(issue) !== undefined && !statusSkipped(data, id, issue)) {
      if (card.locked) plan.locked = true;
      else if (card.held && card.body.trim()) {
        plan.recheck.push(id);
        plan.calls += 1 + (card.own ? 1 : ROUND_CHECK_CALLS);
      } else {
        plan.retry.push(id);
        plan.calls += BOOK_RETRY_CHAPTER_CALLS;
      }
      continue;
    }
    const slot = data.aiProof?.[id];
    if (!slot?.done) continue;
    const open = slot.open.filter(counted);
    const unfinished = unfinishedOf(slot);
    if (!open.length && !unfinished) continue;
    if (card.locked) plan.locked = true;
    else if (unfinished || slot.key !== aiProofKey(cardRevision(data, id), card.body)) {
      plan.check.push(id);
      if (unfinished && !open.length) checks++;
      plan.calls += card.own ? 1 : ROUND_CHECK_CALLS;
    } else {
      const targets = card.own ? [] : open.filter(fixable);
      if (targets.length) {
        plan.fix.push(id);
        plan.calls += 2;
      }
      if (targets.length < open.length) plan.self = true;
    }
  }
  const slot = data.bookProof;
  const texts = cards.filter(({ card }) => card.body);
  if (slot?.done && texts.length) {
    const at = (item: AiProofOpen): (typeof texts)[number] | undefined => texts[(item.chapter ?? 1) - 1];
    const open = slot.open.filter(counted);
    const free = open.filter(item => !at(item)?.card.locked);
    const unfinished = unfinishedOf(slot);
    // A chapter written again in this round leaves the proofread behind, so it runs once more at the end of it.
    const rewritten = plan.retry.length > 0 && texts.length > 1;
    const changed = free.length > 0 && slot.key !== bookProofKey(texts.map(({ card }) => card.body));
    if (free.length < open.length) plan.locked = true;
    if (unfinished || rewritten || changed) {
      if (texts.every(({ card }) => card.locked)) plan.locked = true;
      else {
        plan.book = "check";
        if (unfinished && !open.length) checks++;
        plan.calls += ROUND_CHECK_CALLS;
      }
    } else {
      const targets = free.filter(item => fixable(item) && !at(item)?.card.own);
      if (targets.length) {
        plan.book = "fix";
        plan.bookFix = [...new Set(targets.flatMap(item => at(item)?.id ?? []))];
        plan.calls += 2;
      }
      if (targets.length < free.length) plan.self = true;
    }
  }
  const units = plan.fix.length + plan.check.length + plan.retry.length + plan.recheck.length + (plan.book ? 1 : 0);
  if (units && units === checks && !plan.self && !plan.locked) plan.only = "checks";
  return plan;
}
