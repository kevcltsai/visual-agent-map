import { aiProofBody } from "../../core/book-pipeline/ai-proof";
import { bodyState, isKept, mayRewriteRaw } from "../../core/book-pipeline/body-integrity";
import { findNotes } from "../../core/book-pipeline/book-notes";
import { chapterBody } from "../../core/book-pipeline/note-sections";
import type { PipelineStage } from "../../core/book-pipeline/model";
import type { RoundCard } from "../../core/book-pipeline/round-plan";
import type { PipelineCard } from "./book-run-types";

/** A chapter as one more round finds it, from its file (the runner). */
export function roundCardOfFile(card: PipelineCard, stage: PipelineStage | undefined): RoundCard {
  return {
    body: aiProofBody(chapterBody(card.detail)),
    locked: !!card.aiLocked,
    own: !mayRewriteRaw(card.raw),
    held: !mayRewriteRaw(card.raw, { rerun: true, holdNotes: true }),
    ...(stage === "needs-review" ? { issue: String(card.fields.pipelineIssue ?? "") } : {})
  };
}

/** The note a map view holds, as far as a round needs it. */
export interface RoundNote {
  detail: string;
  aiLocked?: boolean;
  pipelineIssue?: string;
}
type OwnText = Pick<RoundCard, "body" | "own" | "held">;
/** The texts read last (the bar asks on every paint; hashing a book's chapters each time is wasted work). */
const seen = new WeakMap<RoundNote, { detail: string; wrote: boolean; text: OwnText }>();
/** The same from the note in memory (the bar), so its button and confirmation say what the runner will do. */
export function roundCardOfNote(note: RoundNote, stage: PipelineStage | undefined): RoundCard {
  const { detail } = note;
  const wrote = stage === "written" || stage === "checked";
  let known = seen.get(note);
  if (!known || known.detail !== detail || known.wrote !== wrote) {
    const state = bodyState(detail, detail, wrote || undefined);
    const program = state === "clean" || state === "empty";
    const text = {
      body: aiProofBody(chapterBody(detail)),
      own: !program || isKept(detail),
      held: !program || findNotes(detail).length > 0
    };
    known = { detail, wrote, text };
    seen.set(note, known);
  }
  return {
    ...known.text,
    locked: !!note.aiLocked,
    ...(stage === "needs-review" ? { issue: note.pipelineIssue ?? "" } : {})
  };
}
