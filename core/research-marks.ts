import type { Note, NotePatch } from "./repository-note-types";
import { DEPTH_KEY, readDepthMark } from "./card-depth";
import { patchChecked, readChecked } from "./research-checked";
import { patchUnsourced, readUnsourced } from "./research-unsourced";
import { patchWebBasis, readWebBasis } from "./web-basis";
import { sentenceWithList } from "./deep-summary";
import { POINTS_FROM_KEY, pointsFromMark, pointsFromText, readPointsFrom } from "./points-from";
import { detailWithOpenItems, section } from "./repository-note-body";

const OVERVIEW_KEY = "research-overview";
const OUTLINE_KEY = "research-outline";
const RETRIEVED_KEY = "research-retrieved-at";

/** How far a card's research went, from its frontmatter: `researchOverview` (a brief), `researchOutline` (one sentence), `webBasis` (no look-up of its own) and when it last used the web. */
export function readResearchMarks(
  fm: Record<string, unknown>
): Pick<
  Note,
  | "researchOverview"
  | "researchDepthMark"
  | "researchOutline"
  | "researchUnsourced"
  | "researchChecked"
  | "webBasis"
  | "researchRetrievedAt"
  | "pointsFrom"
> {
  const retrieved = fm[RETRIEVED_KEY];
  const pointsFrom = readPointsFrom(fm[POINTS_FROM_KEY]);
  return {
    ...readWebBasis(fm),
    ...(retrieved instanceof Date
      ? { researchRetrievedAt: retrieved.toISOString() }
      : typeof retrieved === "string" && retrieved
        ? { researchRetrievedAt: retrieved }
        : {}),
    ...readUnsourced(fm),
    ...readChecked(fm),
    ...readDepthMark(fm),
    ...(pointsFrom ? { pointsFrom } : {}),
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
  /** A step of the program on the text (a chart, a source, a number taken out) makes it no other text: points of it go on being its points. */
  const followsPoints = (): boolean =>
    patch.aiDetail === "follow-up" &&
    (patch.detail !== undefined || patch.summary !== undefined) &&
    pointsFromText({ ...prose(before), pointsFrom: readPointsFrom(fm[POINTS_FROM_KEY]) }) === "now";
  patchUnsourced(
    fm,
    patch,
    () => prose(before),
    () => prose(after())
  );
  patchChecked(
    fm,
    patch,
    () => prose(before),
    () => prose(after())
  );
  if (patch.researchOverview) fm[OVERVIEW_KEY] = true;
  else if (patch.researchOverview === false) delete fm[OVERVIEW_KEY];
  if (patch.researchDepthMark) fm[DEPTH_KEY] = patch.researchDepthMark;
  else if (patch.researchDepthMark === null) delete fm[DEPTH_KEY];
  if (patch.researchRetrievedAt) fm[RETRIEVED_KEY] = patch.researchRetrievedAt;
  else if (patch.researchRetrievedAt === null) delete fm[RETRIEVED_KEY];
  patchWebBasis(
    fm,
    patch,
    () => prose(before),
    () => prose(after())
  );
  if (patch.pointsFrom) fm[POINTS_FROM_KEY] = patch.pointsFrom;
  // An undo names it without a value: the mark goes with the points, or a later run would take the card for one that had them.
  else if ("pointsFrom" in patch) delete fm[POINTS_FROM_KEY];
  else if (patch.pointsRead || followsPoints()) {
    const now = prose(after());
    if (sentenceWithList(now.summary)) fm[POINTS_FROM_KEY] = pointsFromMark(now.summary, now.detail);
    else delete fm[POINTS_FROM_KEY];
  }
  if (patch.researchOutline) fm[OUTLINE_KEY] = true;
  else if (patch.researchOutline === false || patch.summary !== undefined) delete fm[OUTLINE_KEY];
}
