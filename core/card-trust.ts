import { matchesAiHash, summaryOwner } from "./detail-ai-hash";
import { shownChecked } from "./research-checked";
import { shownUnsourced } from "./research-unsourced";
import type { ResearchProofOutcome } from "./steps/research-proof/outcome";
import type { Note } from "./repository-note-types";

/**
 * 可信度 of a card (3 highest), worked out by the program from what the stored records say, never rated by the AI:
 *  1  not checked on the web: the AI's own knowledge, a card the user wrote, a research without the web, or text changed since a
 *     research (the level is about the words on the card, so an edit of one word drops a 2 or 3 to 1; an undo brings it back).
 *     Also a researched card that shows the 查不到來源 mark (`research-unsourced`: its tagged claims were looked for and no source
 *     confirms them): it states things nothing holds, the same as the AI's own knowledge. The mark is only counted while it shows,
 *     i.e. while the prose is the one the proofread judged; after an edit the card is judged by the other rules.
 *  2  a quick research (search summaries only), or a full research that still has numbers nothing holds (`uncovered` above 0: a
 *     sentence with a number that no tag, page or sum holds; not the same as the 查不到來源 mark, which is about tagged claims and
 *     gives 1). A card researched before this level existed has no record of its proofread and reads as 2.
 *  3  a full research whose proofread found every number held by a page it read (`research-checked`), text unchanged since.
 */
export type TrustLevel = 1 | 2 | 3;

type TrustNote = Pick<
  Note,
  | "status"
  | "researchMode"
  | "researchOverview"
  | "researchOutline"
  | "summary"
  | "detail"
  | "title"
  | "detailAiHash"
  | "summaryAiHash"
  | "summaryTextHash"
  | "summaryNeverWritten"
  | "researchChecked"
  | "researchUnsourced"
>;

/** The text is no longer what the AI last wrote: the user changed the detail or the summary after the research. */
export function editedSinceAi(note: TrustNote): boolean {
  if (note.detailAiHash && !matchesAiHash({ detail: note.detail, detailAiHash: note.detailAiHash })) return true;
  return summaryOwner(note) === "user";
}

/** The level to show: every card has one; undefined only when there is no note. */
export function trustLevel(note: TrustNote | undefined): TrustLevel | undefined {
  if (!note) return undefined;
  const researched = note.status === "completed" && note.researchMode === "research" && !note.researchOutline;
  if (!researched) return 1; // includes a card the user wrote and never researched: no web check was ever done
  if (editedSinceAi(note)) return 1;
  if (shownUnsourced(note) !== undefined) return 1; // a mark that still shows: claims on the card with no source behind them
  if (note.researchOverview) return 2;
  return shownChecked(note) ? 3 : 2;
}

/** What a proofread's outcome adds for `allMatched`: the number-coverage count of a full research (PR 681's `uncovered`, with `claimsChecked`). */
export type ProofResult = Pick<
  ResearchProofOutcome,
  | "unverified"
  | "unreadable"
  | "unchanged"
  | "noSources"
  | "skipped"
  | "claimsChecked"
  | "uncovered"
  | "settled"
  | "open"
>;

/**
 * Whether a full research's proofread found everything matched: it ran and was not skipped, every cited page was read and held what
 * was claimed, nothing was left unfixed, and the number check counted none left unheld. A result with no number check
 * (`uncovered` unset) proves nothing about untagged numbers, and one that checked no tagged claim (`claimsChecked` 0 or unset)
 * has nothing a page was held against, so neither is 3.
 */
export function allMatched(outcome: ProofResult): boolean {
  return (
    !outcome.skipped &&
    !outcome.noSources &&
    outcome.unverified === 0 &&
    (outcome.settled || outcome.unreadable === 0) &&
    outcome.unchanged === 0 &&
    !outcome.open?.length &&
    (outcome.claimsChecked ?? 0) > 0 &&
    outcome.uncovered === 0
  );
}
