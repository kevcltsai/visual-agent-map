import { needsReviewMustReasonOf } from "../../core/book-pipeline/open-issues";
import {
  BOOK_RETRY_CHAPTER_CALLS,
  MAX_STEP_ATTEMPTS,
  effectiveOrder,
  type BookPipelineData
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
