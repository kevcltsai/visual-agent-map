import { matchesAiHash, saysNothingNew, summaryOwner } from "../detail-ai-hash";
import { isAutoPreview } from "../repository-note-body";
import type { Note } from "../repository-note-types";
import { shownChecked, shownCompared } from "../research-checked";
import { shownUnsourced } from "../research-unsourced";
import { webBasisNow } from "../web-basis";

/** Who wrote the text of a card. "unknown": the records don't say, which is never turned into a guess. */
export type NoteAuthor = "ai" | "edited" | "user" | "unknown";
/** How far the text was checked against the pages it cites. */
export type NoteProof = "unsourced" | "matched" | "part" | "cards" | "unproofed" | "none";

/**
 * Who wrote a card's text. The one place that decides it for an export: the sentence record of 「AI 改寫時保住我的觀點和數字」 replaces
 * what is in here. Until then only a text whose Detail and Summary both match what the AI last wrote is the AI's.
 * `more`: words of the user from elsewhere in the note go with it.
 */
export function authorOf(note: Note, more: boolean): NoteAuthor {
  if (more) return "unknown";
  const preview = note.previewSection ?? "";
  // A quick research writes the preview only.
  const detail = hasText(note.detail)
    ? matchesAiHash(note)
    : !hasText(preview) || isAutoPreview(preview, note.previewAutoHash);
  return detail && summaryOwner(note) === "ai" ? "ai" : "unknown";
}

/** A text the user changed since, or added to, was not checked: the record is about the words before that. */
export function proofOf(note: Note, author: NoteAuthor, more: boolean): NoteProof | undefined {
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
