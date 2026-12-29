import type { ResearchDepth } from "../ai/types";
import { MAX_LOOKUP_GROUPS } from "./steps/research-lookup/groups";
import { MAX_PROOF_GROUPS } from "./steps/research-proof/groups";

/** What decides the AI calls of one researched card: the depth, whether the run looks for a picture, whether diagrams are added. */
export interface ResearchCallBasis {
  /** The web research switch: on, each card is looked up in a call of its own before it is written; off, nothing is looked up and no picture is searched for. Absent counts as on. */
  web?: boolean;
  /** 「先做企劃再查」: a card researched alone is planned too, and a batch may take the fast flow. It needs the web. Absent counts as on. */
  plan?: boolean;
  /** Absent counts as a full research (the worst case). */
  depth?: ResearchDepth;
  /** The research-time picture search applies to this run (the setting, or this chat request's words). Absent counts as on. */
  images?: boolean;
  /** What a quick research does besides (`quickOptions`): a picture search, the proofread. Absent counts as off. */
  quickImages?: boolean;
  quickProof?: boolean;
  /** The user asked for this run to be compared with its pages (`ResearchSwitches.check`). Absent counts as off. */
  check?: boolean;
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

/** The steps of one researched card that call the AI, in the order they start; the picture search runs beside the proofread. */
export type ResearchCallStep =
  "sections" | "lookUp" | "write" | "countRepair" | "picture" | "proof" | "fix" | "recheck" | "charts";
/**
 * The most calls each step of one researched card makes, and the one place that says so. A step that splits its work names the limit
 * the step itself keeps to, so this cannot fall behind it. The web: without it nothing is looked up, no picture is searched for and there
 * are no pages to compare a note with. Brief (`fast`) does not draw. The comparison with the pages counts with `check` only. Sections
 * the AI settles first are shared out among the look-ups, but not in a deep research, which decides by itself how far it goes.
 * Not counted: calls sent again after a failure, and the trial in which the program reads the pages (`pageReading`).
 */
export function researchCardSteps(basis: ResearchCallBasis = {}): Record<ResearchCallStep, number> {
  const full = basis.depth !== "fast";
  const web = basis.web !== false;
  const check = web && basis.check === true;
  const sections = full && web && basis.sectionDraft === true;
  return {
    sections: sections ? 1 : 0,
    lookUp: !web ? 0 : sections && basis.depth !== "deep" ? MAX_LOOKUP_GROUPS : 1,
    write: 1,
    countRepair: basis.countRepair ? 1 : 0,
    picture: full && web && basis.images !== false ? 1 : 0,
    proof: check ? MAX_PROOF_GROUPS : 0,
    fix: check ? 1 : 0,
    recheck: check ? 1 : 0,
    charts: full && basis.diagrams !== false ? 1 : 0
  };
}

/**
 * The most AI calls one researched card makes (`researchCardSteps`): estimates, call caps and confirmation texts all read it.
 * Book, integration, argument evidence and living cards are not researched cards and do not use it.
 */
export const researchCardCalls = (basis: ResearchCallBasis = {}): number =>
  Object.values(researchCardSteps(basis)).reduce((sum, calls) => sum + calls, 0);

/** The most cards of one planned batch that take the fast flow (look up, settle, write at the same time). */
const FAST_FLOW_MAX_CARDS = 12;

/**
 * The most AI calls cards researched as one batch make; `trees` is how many of them each tree of the map has. On top of what each card
 * makes on its own (`researchCardCalls`): the plan of each tree of two or more cards, with 「先做企劃再查」 on also of a tree with one.
 * With it on, a batch of 2 to 12 may take the fast flow, which adds per tree of two or more cards: its settled figures (one call per
 * group of linked cards) and a second writing of the cards that wait for another (together never more than the cards of the tree). With `check` also
 * the cross proofread, asked again when a settled figure is gone since. Calls sent again after a failure are not counted; the texts say so.
 */
export function researchBatchCalls(trees: readonly number[], basis: ResearchCallBasis = {}): number {
  const cards = trees.reduce((sum, size) => sum + size, 0);
  const planned = plansFirst(basis);
  const fast = planned && cards >= 2 && cards <= FAST_FLOW_MAX_CARDS;
  const perTree = (size: number): number =>
    size < 2 ? (planned ? size : 0) : 1 + (fast ? size + (basis.check ? 2 : 0) : 0);
  return trees.reduce((sum, size) => sum + perTree(size), cards * researchCardCalls(basis));
}

/** 快速研究 of `cards` cards: no plan; its charts are always drawn, a picture search and the proofread with its fix only when turned on (`quickOptions`). */
export function quickResearchCalls(cards: number, basis: ResearchCallBasis = {}): number {
  // What it can add is the same step of a full research, so it costs the same.
  const { picture, proof, fix, recheck } = researchCardSteps({ web: basis.web, check: true });
  const added =
    basis.web === false ? 0 : (basis.quickImages ? picture : 0) + (basis.quickProof ? proof + fix + recheck : 0);
  return cards * (researchCardCalls({ ...basis, depth: "fast" }) + 1 + added);
}

/** The plan switch needs the web. */
const plansFirst = (basis: ResearchCallBasis): boolean => basis.web !== false && basis.plan !== false;

/** The trees that cost `cards` cards the most calls, for a batch whose cards are not known yet. */
export function costliestTrees(cards: number, basis: ResearchCallBasis = {}): number[] {
  if (plansFirst(basis) && cards > FAST_FLOW_MAX_CARDS) return Array<number>(cards).fill(1);
  return [...Array<number>(Math.floor(cards / 2)).fill(2), ...(cards % 2 ? [1] : [])];
}

/**
 * The most calls each step of one 核對 makes (experiences/visual-map/note-check-run.ts keeps to it): the sentences against the pages the card cites, one round
 * of search for what those do not have, the same comparison with what it found, better sentences, and those held against the pages once
 * more. Not a researched card's: `researchCardSteps` stays as it is.
 */
export const NOTE_CHECK_STEPS = {
  compare: MAX_PROOF_GROUPS,
  search: 1,
  compareFound: MAX_PROOF_GROUPS,
  fix: 1,
  recheck: 1
} as const;
export const noteCheckCalls = (): number =>
  Object.values(NOTE_CHECK_STEPS).reduce((sum: number, calls) => sum + calls, 0);
