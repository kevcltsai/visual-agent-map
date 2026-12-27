import { bookTreeRoots, openBookRoot, treeOfRecord, type BookMap } from "../book-tree";

/**
 * One map, several books: each book keeps its own progress record. Pure: the map document in, the map document changed in place.
 *
 * Storage (all carried through parseMap and serializeMap untouched, like `bookPipeline` itself):
 *  - `bookPipeline` stays the record of the ACTIVE book, so every reader and the runner work as before.
 *  - `bookPipelines` holds the records of the OTHER books, by book id, exactly as saved (an unreadable one is kept as it was).
 *  - `activeBookId` names the active book. A map without any of the two new keys is a one-book map: its book is {@link FIRST_BOOK_ID}.
 * With several book trees a book started from one of them has its tree's root card id as its book id, so `activeBookId` also says which tree
 * is open ({@link openBook}); the first book (made while it was the only one) is found by the cards its record lists.
 * A map that never has a second book never gets either new key, so an older map reads and saves byte for byte as before.
 */

export const FIRST_BOOK_ID = "book-1";

export interface BooksHolder {
  bookPipeline?: unknown;
  bookPipelines?: Record<string, unknown>;
  activeBookId?: string;
}

const BOOK_KEYS = ["bookPipeline", "bookPipelines", "activeBookId"] as const;

/** Puts the book records of `from` on `map` itself. */
export function takeBooksOf(map: BooksHolder, from: BooksHolder): void {
  for (const key of BOOK_KEYS) {
    if (from[key] === undefined) delete map[key];
    else Object.assign(map, { [key]: from[key] });
  }
}

/** Whether two states of a map hold the same book records. */
export const sameBooks = (a: BooksHolder, b: BooksHolder): boolean =>
  JSON.stringify(BOOK_KEYS.map(key => a[key] ?? null)) === JSON.stringify(BOOK_KEYS.map(key => b[key] ?? null));

/** `map` with the book records of `from`: a run saves its own all the time, so putting an older map back must not rewind them. */
export function withBooksOf<T extends BooksHolder>(map: T, from: BooksHolder): T {
  const next = { ...map };
  takeBooksOf(next, from);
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

/** The run ids of every book of the map that has a record. */
export const bookRunIds = (map: BooksHolder): string[] =>
  bookIds(map).flatMap(id => {
    const run = bookRecord(map, id);
    return isRecord(run) && typeof run.runId === "string" ? [run.runId] : [];
  });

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

/** The id of the book made from the book tree under `rootId`; undefined while that tree has no record. */
export function bookIdOfTree(map: BooksHolder & Pick<BookMap, "nodes">, rootId: string): string | undefined {
  return bookIds(map).find(id => {
    const record = bookRecord(map, id);
    return record !== undefined && (id === rootId || treeOfRecord(map.nodes, record) === rootId);
  });
}

/**
 * Opens the book of the tree under `rootId`: its own record comes back, or it starts with none; the book that was open keeps its
 * record. Nothing changes on a map with one book tree. The caller refuses while a run is going.
 */
export function openBook(map: BooksHolder & Pick<BookMap, "nodes">, rootId: string): void {
  const trees = bookTreeRoots(map.nodes);
  if (trees.length < 2 || !trees.some(root => root.id === rootId) || map.activeBookId === rootId) return;
  const own = bookIdOfTree(map, rootId);
  if (own) activateBook(map, own);
  else addBook(map, rootId);
}

/** The first book put aside whose tree is on the map; without any book tree, the first one with cards on it. */
function bookToOpen(map: BooksHolder & Pick<BookMap, "nodes">): string | undefined {
  const parked = bookIds(map).filter(id => id !== activeBookId(map) && bookRecord(map, id) !== undefined);
  const trees = bookTreeRoots(map.nodes);
  if (!trees.length) return parked.find(id => !hasNoCard(map.nodes, bookRecord(map, id)));
  return parked.find(id => trees.some(root => bookIdOfTree(map, root.id) === id));
}

/** Gives up the open book: its record goes, and a book that was put aside is open again. */
export function closeBook(map: BooksHolder & Pick<BookMap, "nodes">): void {
  delete map.bookPipeline;
  const next = bookToOpen(map);
  if (next) activateBook(map, next);
  else if (!isRecord(map.bookPipelines)) delete map.activeBookId;
}

/**
 * Saves the record of the run `runId` where that run's record is, whichever book is open by now (its tree may have been deleted while it
 * was written); a run whose record is gone saves nothing. `make` gets the record the map has.
 */
export function saveRunRecord(map: BooksHolder, runId: string, make: (saved: unknown) => unknown): void {
  const holdsRun = (id: string): boolean => {
    const record = bookRecord(map, id);
    return isRecord(record) && record.runId === runId;
  };
  const id = bookIds(map).find(holdsRun) ?? (map.bookPipeline === undefined ? activeBookId(map) : undefined);
  if (id !== undefined) setBookRecord(map, id, make(bookRecord(map, id)));
}

/** Whether nothing writes this record by itself: the run is over, waits for the owner, was stopped or paused. */
const atRest = (record: unknown): boolean =>
  !isRecord(record) || record.status !== "running" || record.phase === "done" || record.phase === "gate1";

/** Whether the record lists cards and none of them is on the map. */
const hasNoCard = (nodes: BookMap["nodes"], record: unknown): boolean => {
  const order = isRecord(record) && Array.isArray(record.order) ? record.order : [];
  return order.length > 0 && !nodes.some(node => order.includes(node.id));
};

/**
 * Keeps the records with their trees after an edit of the map, whatever way the edit came: when the open book's tree has left the map its
 * record is put aside (a tree that comes back finds it), so it is never read as the record of another tree; and with no book open, a book
 * whose tree is on the map is opened. A run at work keeps its record open until it has paused by itself (it sees the missing cards).
 * `before` is the map the edit started from. Changes `map` in place.
 */
export function settleBooks(map: BooksHolder & Pick<BookMap, "nodes">, before: BookMap): void {
  const trees = bookTreeRoots(map.nodes);
  if (map.bookPipeline === undefined) {
    if (!isRecord(map.bookPipelines) || before.nodes.length >= map.nodes.length) return;
    const back = trees.find(root => !before.nodes.some(node => node.id === root.id) && bookIdOfTree(map, root.id));
    const id = back && bookIdOfTree(map, back.id);
    if (id) activateBook(map, id);
    return;
  }
  if (!atRest(map.bookPipeline)) return;
  const open = before.bookPipeline === undefined ? undefined : openBookRoot(before);
  const left = open !== undefined && !map.nodes.some(node => node.id === open.id);
  // The tree left while the run was at work: now that it rests, another book tree must not be taken for its own.
  if (!left && !(trees.length && hasNoCard(map.nodes, map.bookPipeline))) return;
  const next = bookToOpen(map);
  if (next && trees.length) activateBook(map, next);
  else addBook(map);
}

/** Runs an edit of `map` in place and keeps its book records with their trees ({@link settleBooks}). */
export function editKeepingBooks<M extends BooksHolder & Pick<BookMap, "nodes">>(map: M, edit: (map: M) => void): void {
  const nodes = map.nodes.map(({ id, parentId, treeKind }) => ({ id, parentId, treeKind }));
  const { bookPipeline, activeBookId: named } = map;
  edit(map);
  settleBooks(map, { nodes, bookPipeline, ...(named === undefined ? {} : { activeBookId: named }) });
}
