/**
 * The kind of a book: 插圖書 (illustrated, today's book and the default), 圖解書 (figures: a figure explains each point, the text is short)
 * and 圖集 (atlas: pictures are found, looked at together, culled and put in order before the author writes). Pure: no vault, no UI.
 *
 * Stored as root `book-kind: figures | atlas` (absent = illustrated; any other value reads as illustrated and never breaks a run) and
 * kept with a run as `bookPipeline.kind` (absent = illustrated). Every number below is a starting value with no evidence behind it.
 */

export type BookKind = "illustrated" | "figures" | "atlas";
/** The kinds the root and a run store (illustrated is the absence of the key). */
export type StoredBookKind = Exclude<BookKind, "illustrated">;

/** What the planner and the author are told about a card: its kind, or `atlas-guide` for the preface and the chapter pages of a 圖集 (a short opening beside the cover). */
export type CardKindRule = StoredBookKind | "atlas-guide";

export const BOOK_KINDS: readonly BookKind[] = ["illustrated", "figures", "atlas"];

export function isStoredBookKind(value: unknown): value is StoredBookKind {
  return value === "figures" || value === "atlas";
}

/** The kind of a stored value (a root's `book-kind` or a run's `kind`): anything but a known non-default kind is illustrated. */
export function bookKindOf(value: unknown): BookKind {
  return isStoredBookKind(value) ? value : "illustrated";
}

/**
 * What a stored value says, without hiding a bad one: `unreadable` is true when the key is there but is not a kind this version knows
 * (a typo, a hand edit, a kind from a newer version). The kind still reads as illustrated so a run never breaks, but the caller can say so.
 * Absent, null or "illustrated" is a plain illustrated book, not an unreadable one.
 */
export function checkBookKind(value: unknown): { kind: BookKind; unreadable: boolean } {
  if (isStoredBookKind(value)) return { kind: value, unreadable: false };
  const plain = value === undefined || value === null || value === "illustrated";
  return { kind: "illustrated", unreadable: !plain };
}

/** The note fields a root's `book-kind` gives: `bookKind` for figures/atlas, `bookKindUnreadable` for a value that is not a known kind. */
export function bookKindFields(fm: Record<string, unknown>): {
  bookKind?: StoredBookKind;
  bookKindUnreadable?: true;
} {
  const { kind, unreadable } = checkBookKind(fm["book-kind"]);
  return isStoredBookKind(kind) ? { bookKind: kind } : unreadable ? { bookKindUnreadable: true } : {};
}

/** The fields a book card carries for the chat and the runner (the same two keys, from a read note). */
export function bookKindFieldsOfNote(note: { bookKind?: StoredBookKind; bookKindUnreadable?: true }): {
  bookKind?: StoredBookKind;
  bookKindUnreadable?: true;
} {
  return {
    ...(note.bookKind ? { bookKind: note.bookKind } : {}),
    ...(note.bookKindUnreadable ? { bookKindUnreadable: true as const } : {})
  };
}

/** The root's kind. */
export function readBookKind(fm: Record<string, unknown>): BookKind {
  return bookKindOf(fm["book-kind"]);
}

/** Illustrated removes the key. */
export function bookKindFrontmatter(kind: BookKind): Record<string, string | null> {
  return { "book-kind": isStoredBookKind(kind) ? kind : null };
}

export interface BookKindProfile {
  /** The share of a card's text ceiling its author text may use (the rest of the reading time is for looking). Starting value, no evidence. */
  textShare: number;
  /** Pictures per card when the owner set no picture count: "role" = today's rule per card role; "point" = one per planned point; a range = plan `plan`, keep `keep`. */
  pictures: "role" | "point" | { plan: number; keepMin: number; keepMax: number };
  /** Fewest usable pictures (figures: drawn figures) a chapter needs to be made in its own kind; below it the chapter is made the illustrated way. */
  fewestUsable: number;
  /** AI calls one chapter adds on top of the illustrated chapter (atlas: the contact sheet and the cover's own search; figures: the compose call, its re-ask and the proof model's check after each). */
  extraCalls: number;
}

export const BOOK_KIND_PROFILE: Readonly<Record<BookKind, BookKindProfile>> = {
  illustrated: { textShare: 1, pictures: "role", fewestUsable: 0, extraCalls: 0 },
  // figures: the compose call, its one re-ask, the proof model's check after each of them and its check of the charts drawn for slots no block took are 5 extra; that draw call is the one the estimate already holds.
  figures: { textShare: 0.5, pictures: "point", fewestUsable: 1, extraCalls: 5 },
  atlas: { textShare: 0.3, pictures: { plan: 6, keepMin: 1, keepMax: 1 }, fewestUsable: 1, extraCalls: 3 }
};

export const bookKindProfile = (kind: BookKind): BookKindProfile => BOOK_KIND_PROFILE[kind];

/** A card's text ceiling in this kind. Illustrated returns it unchanged (no rounding), the others round down to a whole unit. */
export function kindTextCeiling(kind: BookKind, ceiling: number): number {
  const share = BOOK_KIND_PROFILE[kind].textShare;
  return share === 1 ? ceiling : Math.floor(ceiling * share);
}
