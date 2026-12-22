/** What the proofread of one researched card came to; the completion lines are made from this (the consumers own the sentences). */

/** Why the proofread or the fix did not take effect. The note stays as the research wrote it. */
export type ProofSkipReason =
  "failed" | "timeout" | "stopped" | "bad_reply" | "budget" | "too_long" | "edited" | "locked" | "gone" | "refused";

export interface ResearchProofOutcome {
  /** Sentences the fix changed. */
  fixed: number;
  /** Checks the proofreader reported as unverifiable, fluency aside (nothing is written to the note for them). */
  unverified: number;
  /** Cited sources not read completely (could not be read, too long to send, or with no address). */
  unreadable: number;
  /** Every reported problem that was not fixed in the note, for any reason (no evidence, a quote that is not in the note, not fixable, a link in the quote, refused, left out of the reply, over the limits). */
  unchanged: number;
  /** Full research: tagged statements the program checked against the pages, and how many it took out of the note. */
  claimsChecked?: number;
  claimsRemoved?: number;
  /** Full research: sentences with a number that no tag, no page read and no sum of the sentence holds (counted; cut only when COVERAGE_REMOVES is on). */
  uncovered?: number;
  /** No cited source was read completely: only contradictions and fluency could be checked. */
  noSources: boolean;
  /** Set when something did not happen: "proof" = never proofread; "fix" = problems were found but nothing was written. */
  skipped?: { phase: "proof" | "fix"; reason: ProofSkipReason };
}
