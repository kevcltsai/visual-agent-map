import type { ResearchDepth } from "../ai/types";

/** What decides the AI calls of one researched card: the depth, whether the run looks for a picture, whether diagrams are added. */
export interface ResearchCallBasis {
  /** Absent counts as a depth that proofreads (the worst case). */
  depth?: ResearchDepth;
  /** The research-time picture search applies to this run (the setting, or this chat request's words). Absent counts as on. */
  images?: boolean;
  /** The "Add diagrams after research" setting; the chart call only follows a depth that adds charts. Absent counts as on. */
  diagrams?: boolean;
}

/**
 * The most AI calls one researched card makes, and the one place that says so (estimates, call caps and confirmation texts all
 * read it). Brief (`fast`): the writing call; no proofread, fix or charts. Standard and In-depth: writing, proofread and fix,
 * plus one chart call when diagrams are on. Either depth: plus one picture search when `images` is on.
 * Book, integration, argument evidence and living cards are not researched cards and do not use it.
 */
export function researchCardCalls(basis: ResearchCallBasis = {}): number {
  const brief = basis.depth === "fast";
  return 1 + (brief ? 0 : 2 + (basis.diagrams === false ? 0 : 1)) + (basis.images === false ? 0 : 1);
}
