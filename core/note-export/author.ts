import { matchesAiHash, saysNothingNew, summaryOwner } from "../detail-ai-hash";
import { isAutoPreview } from "../repository-note-body";
import type { Note } from "../repository-note-types";
import { shownChecked, shownCompared, shownOwnCheck } from "../research-checked";
import { shownUnsourced } from "../research-unsourced";
import { ownedUnits, readWordsRecord, withoutEarlierText, type WordsOwner } from "../user-words";
import { webBasisNow } from "../web-basis";

/** Who wrote the text of a card. "unknown": the records don't say, which is never turned into a guess. */
export type NoteAuthor = "ai" | "edited" | "user" | "unknown";
/** How far the text was checked against the pages it cites. */
export type NoteProof = "unsourced" | "matched" | "part" | "cards" | "unproofed" | "none";

/**
 * Who wrote a card's text: its sentences by the record of who wrote which (user-words.ts), and its conclusion. One sentence nobody knows
 * the writer of makes it "unknown". `more`: words of the user from elsewhere in the note go with it.
 */
export function authorOf(note: Note, more: boolean): NoteAuthor {
  const conclusion = summaryOwner(note);
  const writers = new Set<WordsOwner>(more ? ["user"] : []);
  if (conclusion !== "none") writers.add(conclusion === "unknown" ? "unsure" : conclusion);
  const preview = note.previewSection ?? "";
  if (hasText(note.detail)) {
    const record = readWordsRecord(note.detailWords);
    for (const unit of ownedUnits(withoutEarlierText(note.detail), record, matchesAiHash(note)))
      if (unit.kind !== "heading") writers.add(unit.owner);
  } else if (hasText(preview))
    // A quick research writes the preview only.
    writers.add(isAutoPreview(preview, note.previewAutoHash) ? "ai" : "unsure");
  if (writers.has("unsure") || !writers.size) return "unknown";
  return writers.size > 1 ? "edited" : writers.has("ai") ? "ai" : "user";
}

/** A text the user changed since, or added to, was not checked: the record is about the words before that. */
export function proofOf(note: Note, author: NoteAuthor, more: boolean): NoteProof | undefined {
  // The user had every sentence compared, their own too (核對): the same as the card shows.
  const own = more || note.researchOutline ? undefined : shownOwnCheck(note);
  if (own) return own === "all" ? "matched" : "part";
  if (author === "user") return undefined;
  const edited = (!!note.detailAiHash && !matchesAiHash(note)) || summaryOwner(note) === "user";
  const basis = webBasisNow(note);
  if (more || author === "edited" || edited || basis === "edited" || note.status !== "completed") return "none";
  if (shownUnsourced(note) !== undefined) return "unsourced";
  if (note.researchMode === "research") {
    if (shownChecked(note)) return "matched";
    if (shownCompared(note)) return "part";
  }
  if (basis) return basis === "cards" ? "cards" : "none";
  return note.researchMode === "research" && note.researchRetrievedAt ? "unproofed" : "none";
}

/** A text with something in it, not only what stands in a part nobody has written yet. */
export const hasText = (text: string | undefined): boolean =>
  !!text && !text.split("\n").every(line => saysNothingNew(line.trim()));
