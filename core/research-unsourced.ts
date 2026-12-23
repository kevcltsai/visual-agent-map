import { contentHash } from "./content-hash";
import { proofBody } from "./steps/research-proof/step";
import type { ResearchProofOutcome } from "./steps/research-proof/outcome";
import type { Note, NotePatch } from "./repository-note-types";

/**
 * Frontmatter `research-unsourced`: a list of `"<count> v1:<hex>"`, one per proofread of a researched card that found claims no source
 * confirms. `count` is how many claims (0: none of the cited sources could be opened); the hash is that of the note's prose as the
 * proofread left it. The mark shows while the prose matches one entry: the user's edit or a new research hides it, and an undo that
 * puts an earlier text back finds that text's entry again (so nothing is ever taken out for a clean result; the newest few are kept).
 * Never shared, exported or sent to an AI.
 */
export const UNSOURCED_KEY = "research-unsourced";
const KEPT = 5;
type Mark = { count: number; hash: string };

/** The prose the mark is about: what the proofreader reads (no pictures, charts, sources or research notes). */
export const unsourcedHash = (note: Pick<Note, "summary" | "detail">): string =>
  `v1:${contentHash(`${proofBody(note.summary)}\n${proofBody(note.detail)}`)}`;

const parse = (value: unknown): Mark | undefined => {
  const match = typeof value === "string" ? /^(\d{1,4}) (v1:[0-9a-f]{14})$/.exec(value) : null;
  return match ? { count: Number(match[1]), hash: match[2] } : undefined;
};
const marksIn = (value: unknown): Mark[] =>
  (Array.isArray(value) ? value : [value]).flatMap(item => parse(item) ?? []).slice(-KEPT);
const store = (fm: Record<string, unknown>, marks: Mark[]): void => {
  // One entry per text, the newest last.
  const last = new Map<string, Mark>();
  for (const mark of marks) {
    last.delete(mark.hash);
    last.set(mark.hash, mark);
  }
  fm[UNSOURCED_KEY] = [...last.values()].slice(-KEPT).map(mark => `${mark.count} ${mark.hash}`);
};

export function readUnsourced(fm: Record<string, unknown>): Pick<Note, "researchUnsourced"> {
  const marks = marksIn(fm[UNSOURCED_KEY]);
  return marks.length ? { researchUnsourced: marks } : {};
}

/**
 * How many unconfirmed claims make a card worth a mark. Two live 全部研究 runs of one 14-card map marked 9 and 12 cards at one claim,
 * which tells the reader nothing; at three, 6 and 5 (about a third) stand out.
 */
export const UNSOURCED_MIN = 3;

/** What the proofread's outcome marks: undefined = no mark (a clean result, or nothing was proofread at all). */
export function unsourcedCount(outcome: ResearchProofOutcome): number | undefined {
  if (outcome.skipped?.phase === "proof") return undefined;
  // Every sentence was compared with the pages: what is still open after the fix counts, with a source beside it or not. One whose
  // page only gives no year was found.
  if (outcome.compared !== undefined) {
    const open = (outcome.open?.length ?? 0) - (outcome.undated ?? 0);
    return open >= UNSOURCED_MIN ? open : undefined;
  }
  if (outcome.unverified >= UNSOURCED_MIN) return outcome.unverified;
  // Sources were cited and none could be opened. A run with no sources at all (web off, no documents) is not marked.
  if (outcome.noSources && outcome.unreadable > 0) return 0;
  return undefined;
}

/** The prose hash of a note read once per text: the cards are painted often. */
const hashes = new WeakMap<object, { summary: string; detail: string; hash: string }>();

/** The mark to show for a card now: only while its prose is exactly what a proofread judged. */
export function shownUnsourced(
  note: Pick<Note, "summary" | "detail" | "researchUnsourced"> | undefined
): number | undefined {
  if (!note?.researchUnsourced?.length) return undefined;
  let known = hashes.get(note);
  if (!known || known.summary !== note.summary || known.detail !== note.detail) {
    known = { summary: note.summary, detail: note.detail, hash: unsourcedHash(note) };
    hashes.set(note, known);
  }
  const hash = known.hash;
  return note.researchUnsourced.find(mark => mark.hash === hash)?.count;
}

/**
 * Writes the mark of a patch into `fm`; `before` and `after` are the note as it was and as it is saved. A patch that sets the mark adds
 * the saved prose's entry; `null` removes them all. A program step on AI text (a picture, a chart, a proofread fix) carries a mark that
 * was shown before to the new text.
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
  const marks = marksIn(fm[UNSOURCED_KEY]);
  if (patch.researchUnsourced) {
    const count = Math.min(Math.max(Math.floor(patch.researchUnsourced.count), 0), 9999);
    store(fm, [...marks, { count, hash: unsourcedHash(after()) }]);
    return;
  }
  if (patch.aiDetail !== "follow-up" || !marks.length) return;
  const was = unsourcedHash(before());
  const shown = marks.find(mark => mark.hash === was);
  if (shown) store(fm, [...marks, { count: shown.count, hash: unsourcedHash(after()) }]);
}
