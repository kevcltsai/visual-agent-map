import { contentHash } from "./content-hash";
import { proofBody } from "./steps/research-proof/step";
import type { ResearchProofOutcome } from "./steps/research-proof/outcome";
import type { Note, NotePatch } from "./repository-note-types";

/**
 * Frontmatter `research-unsourced`: `"<count> v1:<hex>"`, written by the proofread of a researched card that found claims no source
 * confirms. `count` is how many claims (0: none of the cited sources could be opened); the hash is that of the note's prose as the
 * proofread left it, so any other change to the prose (the user's edit, a new research) hides the mark, and an undo that puts the text
 * back shows it again. Never shared, exported or sent to an AI.
 */
export const UNSOURCED_KEY = "research-unsourced";

/** The prose the mark is about: what the proofreader reads (no pictures, charts, sources or research notes). */
export const unsourcedHash = (note: Pick<Note, "summary" | "detail">): string =>
  `v1:${contentHash(`${proofBody(note.summary)}\n${proofBody(note.detail)}`)}`;

export function readUnsourced(fm: Record<string, unknown>): Pick<Note, "researchUnsourced"> {
  const match = typeof fm[UNSOURCED_KEY] === "string" ? /^(\d{1,4}) (v1:[0-9a-f]{14})$/.exec(fm[UNSOURCED_KEY]) : null;
  return match ? { researchUnsourced: { count: Number(match[1]), hash: match[2] } } : {};
}

/** What the proofread's outcome marks: undefined = no mark (a clean result, or nothing was proofread at all). */
export function unsourcedCount(outcome: ResearchProofOutcome): number | undefined {
  if (outcome.skipped?.phase === "proof") return undefined;
  if (outcome.unverified > 0) return outcome.unverified;
  // Sources were cited and none could be opened. A run with no sources at all (web off, no documents) is not marked.
  if (outcome.noSources && outcome.unreadable > 0) return 0;
  return undefined;
}

/** The prose hash of a note read once per note object: the cards are painted often. */
const hashes = new WeakMap<object, { summary: string; detail: string; hash: string }>();

/** The mark to show for a card now: only while its prose is exactly what the proofread judged. */
export function shownUnsourced(
  note: Pick<Note, "summary" | "detail" | "researchUnsourced"> | undefined
): number | undefined {
  const mark = note?.researchUnsourced;
  if (!mark) return undefined;
  let known = hashes.get(note);
  if (!known || known.summary !== note.summary || known.detail !== note.detail) {
    known = { summary: note.summary, detail: note.detail, hash: unsourcedHash(note) };
    hashes.set(note, known);
  }
  return mark.hash === known.hash ? mark.count : undefined;
}

/**
 * Writes the mark of a patch into `fm`; `before` and `after` are the note as it was and as it is saved. A patch that sets the mark stamps
 * the saved prose; `null` removes it. A program step on AI text (a picture, a chart, a proofread fix) keeps a mark that was shown before.
 */
export function patchUnsourced(
  fm: Record<string, unknown>,
  patch: NotePatch,
  before: () => Pick<Note, "summary" | "detail">,
  after: () => Pick<Note, "summary" | "detail">
): void {
  if (patch.researchUnsourced === null) {
    delete fm[UNSOURCED_KEY];
    return;
  }
  if (patch.researchUnsourced) {
    fm[UNSOURCED_KEY] =
      `${Math.min(Math.max(Math.floor(patch.researchUnsourced.count), 0), 9999)} ${unsourcedHash(after())}`;
    return;
  }
  if (patch.aiDetail !== "follow-up") return;
  const { researchUnsourced: mark } = readUnsourced(fm);
  if (mark && mark.hash === unsourcedHash(before())) fm[UNSOURCED_KEY] = `${mark.count} ${unsourcedHash(after())}`;
}
