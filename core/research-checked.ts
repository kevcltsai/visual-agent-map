import { unsourcedHash, withoutUnsourced } from "./research-unsourced";
import type { Note, NotePatch } from "./repository-note-types";

/**
 * Frontmatter `research-checked`: a list of `"v1:<hex>"`, one per full research whose proofread found every number matched to a page
 * (see `allMatched` in core/card-trust.ts). The hash is that of the note's prose as the proofread left it (the same hash as the
 * 查不到來源 mark: pictures, charts and sources are not part of it). It counts while the card's prose matches one entry, so an edit
 * hides it and an undo that brings the text back finds it again. An entry
 * that ends in "part" is a text that was compared with its pages and keeps numbers that were not found: 2, not 3. A program step on
 * the text (a fix between cards) keeps a record as "part": the new words were not compared. The record is never shared, exported or sent to an AI; a shared map
 * carries what the card shows of it (share-card-look.ts).
 *
 * `own` before it: a 核對 (core/note-check.ts) compared every sentence, also the ones the user wrote, so the record holds whoever wrote the
 * card and however it was made. An older version reads such an entry as none.
 */
export const CHECKED_KEY = "research-checked";
const KEPT = 5;
const HASH = /^v1:[0-9a-f]{14}(?: own)?(?: part)?$/;
const PART = " part";
const OWN = " own";

const CHECKED_AS = { all: "", part: PART, own: OWN, "own-part": `${OWN}${PART}` } as const;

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

/** Whether the card's prose is exactly what a full research's proofread compared with its pages, all found or not. */
export function shownCompared(note: Pick<Note, "summary" | "detail" | "researchChecked"> | undefined): boolean {
  return shownChecked(note) || !!note?.researchChecked?.includes(`${unsourcedHash(note)}${PART}`);
}

/** What a 核對 of exactly this prose found: all of it, or a part; undefined: none was made of it. */
export function shownOwnCheck(
  note: Pick<Note, "summary" | "detail" | "researchChecked"> | undefined
): "all" | "part" | undefined {
  if (!note?.researchChecked?.some(isOwnCheck)) return undefined;
  const hash = unsourcedHash(note);
  if (note.researchChecked.includes(`${hash}${OWN}`)) return "all";
  return note.researchChecked.includes(`${hash}${OWN}${PART}`) ? "part" : undefined;
}
/** Whether an entry was left by a 核對, not by the proofread of a full research. */
export const isOwnCheck = (entry: string): boolean => entry.includes(OWN);

/**
 * Writes the record of a patch into `fm`; `before` is the note as it was, `after` the note as it is saved. `true` adds the saved prose's hash (the newest few are
 * kept); `null` removes them all. Any other patch leaves the key as it is: a user's edit simply stops matching.
 */
export function patchChecked(
  fm: Record<string, unknown>,
  patch: NotePatch,
  before: () => Pick<Note, "summary" | "detail">,
  after: () => Pick<Note, "summary" | "detail">
): void {
  if (patch.researchChecked === null) {
    delete fm[CHECKED_KEY];
    return;
  }
  const stored = hashesIn(fm[CHECKED_KEY]);
  const add = (entry: string, keepsOldest = isOwnCheck(entry)): void => {
    const hash = entry.split(" ")[0];
    // Beside the record of a full research, which also says how deep the text is (core/card-depth.ts).
    const kept = stored.filter(item => item.split(" ")[0] !== hash || (isOwnCheck(entry) && !isOwnCheck(item)));
    // Each button of a 核對 leaves one: the oldest, of the text an undo of them all comes back to, is not pushed out.
    fm[CHECKED_KEY] =
      keepsOldest && kept.length >= KEPT ? [kept[0], ...kept.slice(2 - KEPT), entry] : [...kept, entry].slice(-KEPT);
  };
  if (patch.researchChecked === "same") {
    // A 核對 put the words of the page there, of a text it did not compare whole: that text keeps what was said of it.
    const [was, now] = [unsourcedHash(before()), unsourcedHash(after())];
    for (const entry of stored) if (entry.split(" ")[0] === was) add(entry.replace(was, now), true);
    return;
  }
  if (patch.researchChecked) {
    add(`${unsourcedHash(after())}${CHECKED_AS[patch.researchChecked === true ? "all" : patch.researchChecked]}`);
    return;
  }
  if (patch.aiDetail !== "follow-up" || !stored.length) return;
  const now = unsourcedHash(after());
  const was = unsourcedHash(before());
  if (
    now !== was &&
    stored.some(item => item.split(" ")[0] === was) &&
    !stored.some(item => item.split(" ")[0] === now)
  )
    add(`${now}${stored.some(item => item.split(" ")[0] === was && isOwnCheck(item)) ? OWN : ""}${PART}`);
}

/** The records of a card after a 核對 of exactly the text it has: nothing else of its file changes. */
export function ownCheckMarks(
  stored: Record<string, unknown>,
  note: Pick<Note, "summary" | "detail">,
  as: "own" | "own-part",
  /** Every sentence was found: the 查不到來源 of an earlier proofread of this text no longer holds. */
  clean: boolean
): Record<string, string[] | null> {
  const fm = { [CHECKED_KEY]: stored[CHECKED_KEY] };
  patchChecked(
    fm,
    { researchChecked: as },
    () => note,
    () => note
  );
  return { [CHECKED_KEY]: fm[CHECKED_KEY] as string[], ...(clean ? withoutUnsourced(stored, note) : {}) };
}
