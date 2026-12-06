/** What the one picture search of a researched card came to; the completion lines are made from this (the consumers own the sentences). */

/** Why no picture was added. The note stays as it was. "none": the search ran and nothing suitable was found. "no_title": there was nothing to search for. */
export type ImageSkipReason =
  "none" | "no_title" | "failed" | "timeout" | "stopped" | "budget" | "edited" | "locked" | "gone";

export interface ResearchImageOutcome {
  /** One picture was put at the end of the Detail. */
  added: boolean;
  /** Set when no picture was added. */
  skipped?: ImageSkipReason;
}
