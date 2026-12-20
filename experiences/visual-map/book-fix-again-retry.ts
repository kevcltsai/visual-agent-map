import { needsReviewMustReasonOf } from "../../core/book-pipeline/open-issues";
import { parseCardPoints, parseCardPrompt, parseChecklist } from "../../core/book-pipeline/plan-text";
import {
  BOOK_RETRY_CHAPTER_CALLS,
  MAX_STEP_ATTEMPTS,
  effectiveOrder,
  type BookPipelineData,
  type PipelineStep
} from "../../core/book-pipeline/model";
import type { Drive, PipelineCard } from "./book-run-types";

/** The chapters of a finished book that failed their check (needs-review with a must cause): a "fix again" round does them again. */
export async function failedChapterIds(
  data: BookPipelineData,
  drive: Pick<Drive, "cards" | "stages">,
  readCard: (path: string) => Promise<PipelineCard>
): Promise<string[]> {
  const ids: string[] = [];
  for (const id of effectiveOrder(data)) {
    const info = drive.cards.get(id);
    if (drive.stages.get(id) !== "needs-review" || !info) continue;
    const card = await readCard(info.path).catch(() => undefined);
    if (card && needsReviewMustReasonOf(String(card.fields.pipelineIssue ?? "")) !== undefined) ids.push(id);
  }
  return ids;
}

/**
 * The steps "fix again" runs for one chapter. Its plan stays (it may be the owner's, applied through the chief editor): only the text is
 * written and checked again. A chapter whose planning failed, or whose Prompt holds no chapter plan at all (no "covers" line, headings or
 * checklist), is planned first. Every planned card (preface, chapter, section) has the same plan lines.
 */
export function fixAgainSteps(card: Pick<PipelineCard, "prompt" | "fields"> | undefined): PipelineStep[] {
  return card && !fixAgainReplans(String(card.fields.pipelineIssue ?? "")) && hasCardPlan(card.prompt)
    ? ["write", "proof"]
    : ["plan", "write", "proof"];
}
/**
 * The steps "fix again" runs for the chapter `id`, from its card as it is now (a card that cannot be read is planned first). A kept plan
 * stands for the planning it skips: the card is set back to "planned" as that planning did, or its old needs-review stage would end the
 * writing after its first failed attempt (the run reads that stage as its own last failure).
 */
export async function fixAgainStepsOf(
  drive: Drive,
  id: string,
  ports: { readCard(path: string): Promise<PipelineCard> },
  writes: { setStage(drive: Drive, nodeId: string, stage: "planned", issue: null): Promise<void> }
): Promise<PipelineStep[]> {
  const path = drive.cards.get(id)?.path;
  const steps = fixAgainSteps(path ? await ports.readCard(path).catch(() => undefined) : undefined);
  if (steps[0] === "write" && drive.stages.get(id) === "needs-review")
    await writes.setStage(drive, id, "planned", null);
  return steps;
}
/** A chapter whose last planning failed is planned again by "fix again" (the confirmation card counts these from the issue alone). */
export const fixAgainReplans = (issue: string): boolean => /^plan failed/.test(issue.trim());
/** The Prompt holds a chapter plan: what it covers, its content headings or its checklist. */
const hasCardPlan = (prompt: string): boolean =>
  parseCardPrompt(prompt).covers !== undefined ||
  !!parseCardPoints(prompt)?.length ||
  parseChecklist(prompt).length > 0;

/** Those chapters go through the card rerun's own steps (plan, write, check, then the AI proofread), one after the other. */
export async function redoFailedChapters(
  ids: readonly string[],
  drive: Pick<Drive, "busy" | "rerun">,
  startedAt: () => number,
  live: () => boolean,
  steps: { run: (id: string) => Promise<void>; proof: (id: string) => Promise<void>; finished: () => void }
): Promise<void> {
  for (const id of ids) {
    if (!live()) break;
    drive.busy.add(id);
    try {
      drive.rerun = { nodeId: id, startedAt: startedAt() };
      try {
        await steps.run(id);
      } finally {
        drive.rerun = undefined;
      }
      if (live()) await steps.proof(id);
    } finally {
      drive.busy.delete(id);
      steps.finished();
    }
  }
}

/**
 * The call limit a "fix again" round needs. The card says about 2 calls per unit; a step may be tried up to MAX_STEP_ATTEMPTS
 * times, so the limit leaves room for those retries (it is a cap, not a spend) and one failed call does not pause the round.
 */
export function fixAgainCalls(chapters: number, withBook: boolean, retries: number): number {
  return (2 * chapters + (withBook ? 2 : 0) + BOOK_RETRY_CHAPTER_CALLS * retries) * MAX_STEP_ATTEMPTS;
}

/** The book's round sends only its targets outside locked chapters: true when none is left, so it is refused as locked, not run as a bare re-check. */
export function bookRoundAllLocked(
  pending: readonly { chapter?: number }[],
  input: { chapters: readonly { locked?: boolean }[] } | undefined
): boolean {
  return pending.every(target => input?.chapters[(target.chapter ?? 1) - 1]?.locked);
}
