import type { Note, NotePatch } from "./repository-note-types";
import { patchChecked, readChecked } from "./research-checked";
import { patchUnsourced, readUnsourced } from "./research-unsourced";
import { detailWithOpenItems, section } from "./repository-note-body";

const OVERVIEW_KEY = "research-overview";
const OUTLINE_KEY = "research-outline";
const BASIS_KEY = "web-basis";
const RETRIEVED_KEY = "research-retrieved-at";

/** How far a card's research went, from its frontmatter: `researchOverview` (a brief), `researchOutline` (one sentence), `webBasis` (no look-up of its own) and when it last used the web. */
export function readResearchMarks(
  fm: Record<string, unknown>
): Pick<
  Note,
  "researchOverview" | "researchOutline" | "researchUnsourced" | "researchChecked" | "webBasis" | "researchRetrievedAt"
> {
  const basis = fm[BASIS_KEY];
  const retrieved = fm[RETRIEVED_KEY];
  return {
    ...(basis === "cards" || basis === "none" ? { webBasis: basis } : {}),
    ...(retrieved instanceof Date
      ? { researchRetrievedAt: retrieved.toISOString() }
      : typeof retrieved === "string" && retrieved
        ? { researchRetrievedAt: retrieved }
        : {}),
    ...readUnsourced(fm),
    ...readChecked(fm),
    ...(fm[OVERVIEW_KEY] === true ? { researchOverview: true } : {}),
    ...(fm[OUTLINE_KEY] === true ? { researchOutline: true } : {})
  };
}

/**
 * Writes the marks of a patch. A summary written by anything but the outline is no longer the outline's. For 查不到來源, `readable`
 * gives the note text of a file; `before` is the file as it was and `after()` as it is saved.
 */
export function patchResearchMarks(
  fm: Record<string, unknown>,
  patch: NotePatch,
  readable: (raw: string) => string,
  before: string,
  after: () => string
): void {
  const prose = (raw: string): Pick<Note, "summary" | "detail"> => {
    const text = readable(raw);
    return { summary: section(text, "Current Summary"), detail: detailWithOpenItems(text) };
  };
  patchUnsourced(
    fm,
    patch,
    () => prose(before),
    () => prose(after())
  );
  patchChecked(fm, patch, () => prose(after()));
  if (patch.researchOverview) fm[OVERVIEW_KEY] = true;
  else if (patch.researchOverview === false) delete fm[OVERVIEW_KEY];
  if (patch.researchRetrievedAt) fm[RETRIEVED_KEY] = patch.researchRetrievedAt;
  else if (patch.researchRetrievedAt === null) delete fm[RETRIEVED_KEY];
  if (patch.webBasis) fm[BASIS_KEY] = patch.webBasis;
  else if (patch.webBasis === null) delete fm[BASIS_KEY];
  if (patch.researchOutline) fm[OUTLINE_KEY] = true;
  else if (patch.researchOutline === false || patch.summary !== undefined) delete fm[OUTLINE_KEY];
}
