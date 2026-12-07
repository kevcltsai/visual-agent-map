import { sanitizeModelTitle, titleProblem } from "./title-safety";

/** A reply's corrected claim-title and the one-sentence reason (what the model gave, after cleaning). */
export interface TitleSuggestionReply {
  title: string;
  reason: string;
}

/** What a topic note stores: the suggestion plus the title it was made for (it counts only while that is still the title). */
export interface StoredTitleSuggestion extends TitleSuggestionReply {
  for: string;
}

const TITLE_MAX = 120;
const REASON_MAX = 200;

const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

/**
 * The suggestion of a model reply, or undefined: an object with two non-empty strings, squeezed to one line; a title over 120
 * characters or one the title rules refuse is dropped, a reason is cut at 200. Never throws.
 */
export function readTitleSuggestionReply(value: unknown): TitleSuggestionReply | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { title, reason } = value as Record<string, unknown>;
  if (typeof title !== "string" || typeof reason !== "string") return undefined;
  const cleanTitle = oneLine(title);
  const cleanReason = Array.from(oneLine(reason)).slice(0, REASON_MAX).join("").trim();
  if (!cleanTitle || !cleanReason) return undefined;
  if (Array.from(cleanTitle).length > TITLE_MAX || titleProblem(cleanTitle)) return undefined;
  return { title: sanitizeModelTitle(cleanTitle), reason: cleanReason };
}

/** The suggestion to store for a note whose current title is `currentTitle`; undefined for none, the same title, or a question title. */
export function titleSuggestionToStore(
  reply: TitleSuggestionReply | undefined,
  currentTitle: string
): StoredTitleSuggestion | undefined {
  if (!reply) return undefined;
  const current = currentTitle.trim();
  if (!current || /[?？]$/.test(current) || reply.title === current) return undefined;
  return { ...reply, for: currentTitle };
}

/** The stored suggestion while it still fits the note (`for` equals the title); a renamed note shows none, undoing the rename shows it again. */
export function activeTitleSuggestion(note: {
  title: string;
  titleSuggestion?: StoredTitleSuggestion;
}): StoredTitleSuggestion | undefined {
  return note.titleSuggestion && note.titleSuggestion.for === note.title ? note.titleSuggestion : undefined;
}
