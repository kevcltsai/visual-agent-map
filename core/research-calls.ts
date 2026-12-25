import type { ResearchDepth } from "../ai/types";

/** What decides the AI calls of one researched card: the depth, whether the run looks for a picture, whether diagrams are added. */
export interface ResearchCallBasis {
  /** The web research switch: on, each card is looked up in a call of its own before it is written; off, nothing is looked up and no picture is searched for. Absent counts as on. */
  web?: boolean;
  /** 「先做企劃再查」: a card researched alone is planned too, and a batch may take the fast flow. It needs the web. Absent counts as on. */
  plan?: boolean;
  /** Absent counts as a depth that proofreads (the worst case). */
  depth?: ResearchDepth;
  /** The research-time picture search applies to this run (the setting, or this chat request's words). Absent counts as on. */
  images?: boolean;
  /** What a quick research does besides (`quickOptions`): a picture search, the proofread. Absent counts as off. */
  quickImages?: boolean;
  quickProof?: boolean;
  /** The "Add diagrams after research" setting; the chart call only follows a depth that adds charts. Absent counts as on. */
  diagrams?: boolean;
  /** A note style in use has section counts, so a writing call may be followed by one repair call (see `styleMayRepairCounts`). Absent counts as off. */
  countRepair?: boolean;
  /** A note style in use leaves the sections to the AI: a depth that opens pages settles them in one call before the look-up. Absent counts as off. */
  sectionDraft?: boolean;
}

/** Whether a first research on this style lets the AI decide the sections. */
export const styleDraftsSections = (style: { contextFields: { aiSections?: string } }): boolean =>
  style.contextFields.aiSections === "decide";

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
 * plus one chart call when diagrams are on, plus one picture search when `images` is on and the web is. Either depth: with web
 * research on, plus the look-up, and Standard and In-depth plus the call that settles the sections when `sectionDraft` is on; plus one count repair when `countRepair` is on.
 * Book, integration, argument evidence and living cards are not researched cards and do not use it.
 */
export function researchCardCalls(basis: ResearchCallBasis = {}): number {
  const brief = basis.depth === "fast";
  const web = basis.web !== false;
  return (
    1 +
    (web ? 1 : 0) +
    (brief ? 0 : 2 + (basis.diagrams === false ? 0 : 1)) +
    (web && !brief && basis.images !== false ? 1 : 0) +
    (web && !brief && basis.sectionDraft ? 1 : 0) +
    (basis.countRepair ? 1 : 0)
  );
}

/** The most cards of one planned batch that take the fast flow (look up, settle, write at the same time). */
const FAST_FLOW_MAX_CARDS = 12;

/**
 * The most AI calls cards researched as one batch make; `trees` is how many of them each tree of the map has. On top of what each card
 * makes on its own (`researchCardCalls`): the plan of each tree of two or more cards, with 「先做企劃再查」 on also of a tree with one.
 * With it on, a batch of 2 to 12 may take the fast flow, which adds per tree of two or more cards: its settled figures (one call per
 * group of linked cards) and a second writing of the cards that wait for another (together never more than the cards of the tree), and
 * the cross proofread, asked again when a settled figure is gone since. Calls sent again after a failure are not counted; the texts say so.
 */
export function researchBatchCalls(trees: readonly number[], basis: ResearchCallBasis = {}): number {
  const cards = trees.reduce((sum, size) => sum + size, 0);
  const planned = plansFirst(basis);
  const fast = planned && cards >= 2 && cards <= FAST_FLOW_MAX_CARDS;
  const perTree = (size: number): number => (size < 2 ? (planned ? size : 0) : 1 + (fast ? size + 2 : 0));
  return trees.reduce((sum, size) => sum + perTree(size), cards * researchCardCalls(basis));
}

/** 快速研究 of `cards` cards: no plan; its charts are always drawn, a picture search and the proofread with its fix only when turned on (`quickOptions`). */
export const quickResearchCalls = (cards: number, basis: ResearchCallBasis = {}): number =>
  cards *
  (researchCardCalls({ ...basis, depth: "fast" }) +
    1 +
    (basis.web !== false && basis.quickImages ? 1 : 0) +
    (basis.web !== false && basis.quickProof ? 2 : 0));

/** The plan switch needs the web. */
const plansFirst = (basis: ResearchCallBasis): boolean => basis.web !== false && basis.plan !== false;

/** The trees that cost `cards` cards the most calls, for a batch whose cards are not known yet. */
export function costliestTrees(cards: number, basis: ResearchCallBasis = {}): number[] {
  if (plansFirst(basis) && cards > FAST_FLOW_MAX_CARDS) return Array<number>(cards).fill(1);
  return [...Array<number>(Math.floor(cards / 2)).fill(2), ...(cards % 2 ? [1] : [])];
}
