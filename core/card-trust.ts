import { matchesAiHash, summaryOwner } from "./detail-ai-hash";
import { shownChecked } from "./research-checked";
import { shownUnsourced } from "./research-unsourced";
import type { ResearchProofOutcome } from "./steps/research-proof/outcome";
import type { Note } from "./repository-note-types";

/**
 * 可信度 of a card (3 highest), worked out by the program from what the stored records say, never rated by the AI:
 *  1  the AI's own knowledge: the map was built, or the card was researched without the web, or its text was changed since.
 *  2  a quick research (search summaries only), or a full research that still has numbers nothing holds. A card researched before
 *     this level existed has no record of its proofread and reads as 2.
 *  3  a full research whose proofread found every number held by a page it read (`research-checked`), text unchanged since.
 */
export type TrustLevel = 1 | 2 | 3;

/**
 * Whether a card the user wrote themselves (never researched) carries a number. Off until the design says otherwise: the number is
 * about what the AI did, and a card of the user's own has none. Flip it here and nowhere else.
 */
export const SHOW_TRUST_ON_USER_CARDS = false;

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

/** The level to show, or undefined when the card shows none (a card the user wrote, still unresearched). */
export function trustLevel(note: TrustNote | undefined): TrustLevel | undefined {
  if (!note) return undefined;
  const researched = note.status === "completed" && note.researchMode === "research" && !note.researchOutline;
  if (!researched)
    return !SHOW_TRUST_ON_USER_CARDS && note.status === "idea" && summaryOwner(note) === "user" ? undefined : 1;
  if (editedSinceAi(note)) return 1;
  if (note.researchOverview) return 2;
  return shownChecked(note) && shownUnsourced(note) === undefined ? 3 : 2;
}

/** What a proofread's outcome adds for `allMatched`: the number-coverage count of a full research (PR 681's `uncovered`). */
export type ProofResult = Pick<
  ResearchProofOutcome,
  "unverified" | "unreadable" | "unchanged" | "noSources" | "skipped"
> & { uncovered?: number };

/**
 * Whether a full research's proofread found everything matched: it ran and was not skipped, every cited page was read and held what
 * was claimed, nothing was left unfixed, and the number check counted none left unheld. A result with no number check
 * (`uncovered` unset) proves nothing about untagged numbers, so it is not 3.
 */
export function allMatched(outcome: ProofResult): boolean {
  return (
    !outcome.skipped &&
    !outcome.noSources &&
    outcome.unverified === 0 &&
    outcome.unreadable === 0 &&
    outcome.unchanged === 0 &&
    outcome.uncovered === 0
  );
}
