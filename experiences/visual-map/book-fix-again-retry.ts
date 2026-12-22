import { parseCardPoints, parseCardPrompt, parseChecklist } from "../../core/book-pipeline/plan-text";
import { keepRaw, mayRewriteRaw } from "../../core/book-pipeline/body-integrity";
import type { PipelineStep } from "../../core/book-pipeline/model";
import type { Drive, PipelineCard } from "./book-run-types";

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
  ports: {
    readCard(path: string): Promise<PipelineCard>;
    updateNoteRawGuarded(path: string, transform: (content: string) => string, options: object): Promise<unknown>;
  },
  writes: { setStage(drive: Drive, nodeId: string, stage: "planned" | "written", issue: null): Promise<void> },
  /** The chapter may not be written again: it is checked as it is. */
  held = false
): Promise<PipelineStep[]> {
  const path = drive.cards.get(id)?.path;
  if (held) {
    // The reader's text is recorded as kept first: a "written" stage alone would make text from before the book read as the program's.
    if (path) await ports.updateNoteRawGuarded(path, raw => (mayRewriteRaw(raw) ? raw : keepRaw(raw)), {});
    await writes.setStage(drive, id, "written", null);
    return ["proof"];
  }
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
