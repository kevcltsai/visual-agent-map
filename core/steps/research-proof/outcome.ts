/** What the proofread of one researched card came to; the completion lines are made from this (the consumers own the sentences). */

/** Why the proofread or the fix did not take effect. The note stays as the research wrote it. */
export type ProofSkipReason =
  "failed" | "timeout" | "stopped" | "bad_reply" | "budget" | "edited" | "locked" | "gone" | "refused";

export interface ResearchProofOutcome {
  /** Sentences the fix changed. */
  fixed: number;
  /** Unverifiable sentences the program marked. */
  marked: number;
  /** Cited sources not read completely (could not be read, or too long to send). */
  unreadable: number;
  /** Problems the proofreader reported that were left alone for lack of evidence. */
  dropped: number;
  /** No cited source was read completely: only contradictions and fluency could be checked. */
  noSources: boolean;
  /** Set when something did not happen: "proof" = never proofread; "fix" = problems were found but nothing was written. */
  skipped?: { phase: "proof" | "fix"; reason: ProofSkipReason };
}
