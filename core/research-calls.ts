import type { ResearchDepth } from "../ai/types";

/** What decides the AI calls of one researched card: the depth, whether the run looks for a picture, whether diagrams are added. */
export interface ResearchCallBasis {
  /** Absent counts as a depth that proofreads (the worst case). */
  depth?: ResearchDepth;
  /** The research-time picture search applies to this run (the setting, or this chat request's words). Absent counts as on. */
  images?: boolean;
  /** The "Add diagrams after research" setting; the chart call only follows a depth that adds charts. Absent counts as on. */
  diagrams?: boolean;
  /** A note style in use has section counts, so a writing call may be followed by one repair call (see `styleMayRepairCounts`). Absent counts as off. */
  countRepair?: boolean;
}

/** Whether a run on this style can make the count repair call: counted sections, sections not left to the AI, no "top" write-back. */
export function styleMayRepairCounts(style: {
  template: { sections: ReadonlyArray<{ count?: unknown }> };
  contextFields: { aiSections?: string };
  updateMode: string;
}): boolean {
  return (
    style.contextFields.aiSections !== "decide" &&
    style.updateMode !== "top" &&
    style.template.sections.some(section => section.count)
  );
}

/**
 * The most AI calls one researched card makes, and the one place that says so (estimates, call caps and confirmation texts all
 * read it). Brief (`fast`): the writing call; no proofread, fix or charts. Standard and In-depth: writing, proofread and fix,
 * plus one chart call when diagrams are on. Either depth: plus one picture search when `images` is on, plus one count repair when `countRepair` is on.
 * Book, integration, argument evidence and living cards are not researched cards and do not use it.
 */
export function researchCardCalls(basis: ResearchCallBasis = {}): number {
  const brief = basis.depth === "fast";
  return (
    1 +
    (brief ? 0 : 2 + (basis.diagrams === false ? 0 : 1)) +
    (basis.images === false ? 0 : 1) +
    (basis.countRepair ? 1 : 0)
  );
}

/** The most cards of one planned batch that take the fast flow (look up, settle, write at the same time). */
const FAST_FLOW_MAX_CARDS = 12;

/**
 * The most AI calls `cards` cards researched as one batch make; `own` is what they make each on their own (`researchCardCalls` times
 * the cards). A batch of 2 to 12 may take the fast flow: per card its look-up and a second writing in the present order, per batch the
 * settled figures and the cross proofread. Retries are not counted, as for a single card.
 */
export function researchBatchCalls(cards: number, own: number): number {
  return own + (cards >= 2 && cards <= FAST_FLOW_MAX_CARDS ? 2 * cards + 2 : 0);
}
