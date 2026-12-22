import { unsourcedHash } from "./research-unsourced";
import type { Note, NotePatch } from "./repository-note-types";

/**
 * Frontmatter `research-checked`: a list of `"v1:<hex>"`, one per full research whose proofread found every number matched to a page
 * (see `allMatched` in core/card-trust.ts). The hash is that of the note's prose as the proofread left it (the same hash as the
 * 查不到來源 mark: pictures, charts and sources are not part of it). It counts while the card's prose matches one entry, so an edit
 * hides it and an undo that brings the text back finds it again. Never shared, exported or sent to an AI.
 */
export const CHECKED_KEY = "research-checked";
const KEPT = 5;
const HASH = /^v1:[0-9a-f]{14}$/;

const hashesIn = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string" && HASH.test(item)
  );

export function readChecked(fm: Record<string, unknown>): Pick<Note, "researchChecked"> {
  const hashes = hashesIn(fm[CHECKED_KEY]).slice(-KEPT);
  return hashes.length ? { researchChecked: hashes } : {};
}

/** Whether the card's prose is exactly what a full research's proofread found all matched. */
export function shownChecked(note: Pick<Note, "summary" | "detail" | "researchChecked"> | undefined): boolean {
  return !!note?.researchChecked?.length && note.researchChecked.includes(unsourcedHash(note));
}

/**
 * Writes the record of a patch into `fm`; `after` is the note as it is saved. `true` adds the saved prose's hash (the newest few are
 * kept); `null` removes them all. Any other patch leaves the key as it is: a user's edit simply stops matching.
 */
export function patchChecked(
  fm: Record<string, unknown>,
  patch: NotePatch,
  after: () => Pick<Note, "summary" | "detail">
): void {
  if (patch.researchChecked === null) {
    delete fm[CHECKED_KEY];
    return;
  }
  if (!patch.researchChecked) return;
  const hash = unsourcedHash(after());
  fm[CHECKED_KEY] = [...hashesIn(fm[CHECKED_KEY]).filter(item => item !== hash), hash].slice(-KEPT);
}
