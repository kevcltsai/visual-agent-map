import type { Note, NotePatch } from "./repository-note-types";

const OVERVIEW_KEY = "research-overview";
const OUTLINE_KEY = "research-outline";

/** How far a card's research went, from its frontmatter: `researchOverview` (a brief) and `researchOutline` (one sentence). */
export function readResearchMarks(fm: Record<string, unknown>): Pick<Note, "researchOverview" | "researchOutline"> {
  return {
    ...(fm[OVERVIEW_KEY] === true ? { researchOverview: true } : {}),
    ...(fm[OUTLINE_KEY] === true ? { researchOutline: true } : {})
  };
}

/** Writes the marks of a patch. A summary written by anything but the outline is no longer the outline's. */
export function patchResearchMarks(fm: Record<string, unknown>, patch: NotePatch): void {
  if (patch.researchOverview) fm[OVERVIEW_KEY] = true;
  else if (patch.researchOverview === false) delete fm[OVERVIEW_KEY];
  if (patch.researchOutline) fm[OUTLINE_KEY] = true;
  else if (patch.researchOutline === false || patch.summary !== undefined) delete fm[OUTLINE_KEY];
}
