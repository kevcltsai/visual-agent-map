import type { Note } from "./repository-note-types";
import { isOwnCheck } from "./research-checked";

/**
 * How much there is to read inside a card: 0 its title and summary only, 1 a quick research or a text of any other kind, 2 a full
 * research. It says nothing about how far the text can be trusted (that is core/card-trust.ts).
 */
export type CardDepth = 0 | 1 | 2;
/** Frontmatter `researched-as`: what wrote the text, for every card written since the key exists. (`research-depth` is an old, unused key.) */
export type ResearchDepthMark = "quick" | "full";
export const DEPTH_KEY = "researched-as";

export const readDepthMark = (fm: Record<string, unknown>): Pick<Note, "researchDepthMark"> => {
  const value = fm[DEPTH_KEY];
  return value === "quick" || value === "full" ? { researchDepthMark: value } : {};
};

/**
 * A quick research marks its note (`research-overview`) since 0.38.0. A text looked up from that day on without the mark, and not put
 * together from other cards, is taken for a full one: a guess, as an older version may still have been in use.
 */
const QUICK_MARKED_SINCE = Date.parse("2026-12-15T00:00:00Z");

type DepthNote = Pick<
  Note,
  | "detail"
  | "researchDepthMark"
  | "researchOverview"
  | "researchChecked"
  | "researchUnsourced"
  | "researchRetrievedAt"
  | "webBasis"
>;

export function cardDepth(note: DepthNote | undefined): CardDepth {
  // Headings alone (a template nobody filled in) are nothing to read.
  if (!note?.detail?.replace(/^(?<!(?<!#)[\n\r\u2028\u2029]\s*[\n\r\u2028\u2029])\s*#{1,6}\s.*$/gm, "").trim())
    return 0;
  if (note.researchDepthMark) return note.researchDepthMark === "full" ? 2 : 1;
  if (note.researchOverview) return 1;
  // Only the proofread of a full research leaves these.
  if (note.researchChecked?.some(entry => !isOwnCheck(entry)) || note.researchUnsourced?.length) return 2;
  const looked = note.researchRetrievedAt ? Date.parse(note.researchRetrievedAt) : NaN;
  return looked >= QUICK_MARKED_SINCE && !note.webBasis ? 2 : 1;
}

/** A full research keeps its text: the short note of a quick one never replaces it. An older note without a mark counts as one. */
export const keepsFullResearch = (
  note: (Pick<Note, "researchOverview" | "researchDepthMark"> & { status?: string }) | undefined
): boolean => note?.status === "completed" && !note.researchOverview && note.researchDepthMark !== "quick";

/** The same for the chat, which can name any card: one with nothing written in it has nothing to keep. */
export const hasFullResearch = (note: (DepthNote & { status?: string }) | undefined): boolean =>
  keepsFullResearch(note) && cardDepth(note) > 0;

/** The mark of a card put together from the cards below it: full as a part of a full research, else as deep as it was. */
export const integratedDepth = (note: DepthNote, inFullResearch: boolean): ResearchDepthMark =>
  inFullResearch || cardDepth(note) === 2 ? "full" : "quick";
