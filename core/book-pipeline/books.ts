/**
 * One map, several books: each book keeps its own progress record. Pure: the map document in, the map document changed in place.
 *
 * Storage (all carried through parseMap and serializeMap untouched, like `bookPipeline` itself):
 *  - `bookPipeline` stays the record of the ACTIVE book, so every reader and the runner work as before.
 *  - `bookPipelines` holds the records of the OTHER books, by book id, exactly as saved (an unreadable one is kept as it was).
 *  - `activeBookId` names the active book. A map without any of the two new keys is a one-book map: its book is {@link FIRST_BOOK_ID}.
 * A map that never has a second book never gets either new key, so an older map reads and saves byte for byte as before.
 */

export const FIRST_BOOK_ID = "book-1";

export interface BooksHolder {
  bookPipeline?: unknown;
  bookPipelines?: Record<string, unknown>;
  activeBookId?: string;
}

const BOOK_KEYS = ["bookPipeline", "bookPipelines", "activeBookId"] as const;

/** Whether two states of a map hold the same book records. */
export const sameBooks = (a: BooksHolder, b: BooksHolder): boolean =>
  JSON.stringify(BOOK_KEYS.map(key => a[key] ?? null)) === JSON.stringify(BOOK_KEYS.map(key => b[key] ?? null));

/** `map` with the book records of `from`: a run saves its own all the time, so putting an older map back must not rewind them. */
export function withBooksOf<T extends BooksHolder>(map: T, from: BooksHolder): T {
  const next = { ...map };
  for (const key of BOOK_KEYS) {
    if (from[key] === undefined) delete next[key];
    else Object.assign(next, { [key]: from[key] });
  }
  return next;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id);

/** The id of the book `bookPipeline` holds now. */
export function activeBookId(map: BooksHolder): string {
  return validId(map.activeBookId) ? map.activeBookId : FIRST_BOOK_ID;
}

/** Every book of the map: the active one (when it has a record) first, then the others in the order they were added. */
export function bookIds(map: BooksHolder): string[] {
  const parked = isRecord(map.bookPipelines) ? Object.keys(map.bookPipelines) : [];
  const active = activeBookId(map);
  const ids = map.bookPipeline !== undefined || parked.length === 0 ? [active] : [];
  for (const id of parked) if (id !== active) ids.push(id);
  return ids;
}

/** A book's record as saved (whatever it is: `readBookPipeline` decides if it is usable), or undefined when the book has none. */
export function bookRecord(map: BooksHolder, id: string): unknown {
  if (id === activeBookId(map)) return map.bookPipeline;
  return isRecord(map.bookPipelines) ? map.bookPipelines[id] : undefined;
}

/** A map shaped for `readBookPipeline` / `bookProgress`: this book's record as its `bookPipeline`. */
export function bookView(map: BooksHolder, id: string): { bookPipeline?: unknown } {
  const record = bookRecord(map, id);
  return record === undefined ? {} : { bookPipeline: record };
}

/** Puts a record on `id`'s slot (the active book's goes to `bookPipeline`, any other's to `bookPipelines`). */
export function setBookRecord(map: BooksHolder, id: string, record: unknown): void {
  if (id === activeBookId(map)) {
    if (record === undefined) delete map.bookPipeline;
    else map.bookPipeline = record;
    return;
  }
  const parked: Record<string, unknown> = isRecord(map.bookPipelines) ? { ...map.bookPipelines } : {};
  if (record === undefined) delete parked[id];
  else parked[id] = record;
  if (Object.keys(parked).length) map.bookPipelines = parked;
  else delete map.bookPipelines;
}

function tidy(map: BooksHolder): void {
  if (map.activeBookId === FIRST_BOOK_ID) delete map.activeBookId;
  if (isRecord(map.bookPipelines) && !Object.keys(map.bookPipelines).length) delete map.bookPipelines;
}

/**
 * Makes `id` the active book: the current record is parked under its own id, the target's record becomes `bookPipeline`.
 * The caller refuses while a run is going. Returns false (map untouched) for an unknown id.
 */
export function activateBook(map: BooksHolder, id: string): boolean {
  if (id === activeBookId(map)) return true;
  const parked = isRecord(map.bookPipelines) ? map.bookPipelines : {};
  if (!(id in parked)) return false;
  const current = activeBookId(map);
  const next: Record<string, unknown> = { ...parked };
  const target = next[id];
  delete next[id];
  if (map.bookPipeline !== undefined) next[current] = map.bookPipeline;
  map.bookPipelines = next;
  map.bookPipeline = target;
  map.activeBookId = id;
  tidy(map);
  return true;
}

/** A fresh book id not used yet: `book-2`, `book-3`, … */
export function newBookId(map: BooksHolder): string {
  const used = new Set([...bookIds(map), activeBookId(map)]);
  for (let n = 2; ; n++) if (!used.has(`book-${n}`)) return `book-${n}`;
}

/**
 * Starts a second (or later) book: the current book is parked and the new one is active with no record yet (the start flow writes it).
 * Returns the new id.
 */
export function addBook(map: BooksHolder, id: string = newBookId(map)): string {
  const current = activeBookId(map);
  if (!validId(id) || id === current || (isRecord(map.bookPipelines) && id in map.bookPipelines)) return current;
  if (map.bookPipeline !== undefined) {
    map.bookPipelines = { ...(isRecord(map.bookPipelines) ? map.bookPipelines : {}), [current]: map.bookPipeline };
    delete map.bookPipeline;
  }
  map.activeBookId = id;
  tidy(map);
  return id;
}

/** Removes a book and its record. The active book is dropped as "give up this book" does (its `bookPipeline` goes). */
export function removeBook(map: BooksHolder, id: string): void {
  setBookRecord(map, id, undefined);
}
