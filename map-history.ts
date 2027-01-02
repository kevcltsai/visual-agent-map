import { movedPaths } from "./core/moved-paths";
import type { Repository } from "./repository";
import { t } from "./i18n";
import { mapPool } from "./core/map-pool";

/**
 * What becomes of an undo step when a running picture book saves its progress in Map.md. "keep": it neither changed that
 * progress nor puts an old one back. "drop": the book wrote it itself. Absent: it, and the steps before it, no longer fit the map.
 */
export type OnBookSave = "keep" | "drop";
export interface HistoryMark {
  epoch: number;
  dropped: number;
  length: number;
}
/** The undo of one card of a run. It throws, writing nothing, when the card changed since. */
export interface CardUndoItem {
  name: string;
  /**
   * Bookkeeping that goes back and forth with the cards of the step (what a run still owes), not a card: it never fails, is not
   * named, and does not count as something that went back. It runs only when a card did.
   */
  quiet?: boolean;
  /** "drop" for what a running book wrote (see {@link OnBookSave}); a card's own text never holds the book's progress. */
  onBookSave?: OnBookSave;
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
}
/**
 * Undoes the cards newest first (`redo`: oldest first), `atOnce` of them at a time. A card that changed since is left as it is and named;
 * the others still go.
 */
export async function runCardUndo(
  items: readonly CardUndoItem[],
  redo = false,
  scope?: Repository,
  atOnce = 1
): Promise<{ done: CardUndoItem[]; skipped: string[] }> {
  const order = redo ? items : [...items].reverse();
  const went = await mapPool(order, atOnce, item =>
    (redo ? item.redo(scope) : item.undo(scope)).then(
      () => true,
      () => false
    )
  );
  return {
    done: order.filter((_, at) => went[at]),
    skipped: order.filter((_, at) => !went[at]).map(item => item.name)
  };
}
/** The item that does the opposite: the undo of the step that undid `item`. */
export const reverseCardUndo = (item: CardUndoItem): CardUndoItem => ({
  name: item.name,
  undo: item.redo,
  redo: item.undo
});
/**
 * The per-card undo items of one run as one history step. Its undo and redo skip the cards that changed since (`skipped` names
 * them after each run) and throw only when no card could go back, writing nothing: the step stays where it was, not lost for nothing.
 */
export function joinCardUndo(
  items: readonly CardUndoItem[],
  label: string,
  /** More than one only where each item is a file of its own, whatever the order. */
  atOnce = 1
): {
  label: string;
  skipped: string[];
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
  readonly onBookSave: OnBookSave;
} {
  // Only what one direction did is taken the other way: a change the user took back and undo left alone is not redone.
  let going = items;
  const step =
    (redo: boolean) =>
    async (scope?: Repository): Promise<void> => {
      const cards = going.filter(item => !item.quiet);
      const { done, skipped } = await runCardUndo(cards, redo, scope, atOnce);
      entry.skipped = skipped;
      if (cards.length && !done.length)
        throw new Error(t("ui.history_kept_all_cards_0", [...new Set(skipped)].join(t("ui.proof_join"))));
      await runCardUndo(
        going.filter(item => item.quiet),
        redo,
        scope
      );
      going = going.filter(item => item.quiet || done.includes(item));
    };
  const entry = {
    label,
    skipped: [] as string[],
    undo: step(false),
    redo: step(true),
    // Asked when a book saves: a card can still join the step.
    get onBookSave(): OnBookSave {
      return items.some(item => item.onBookSave === "drop") ? "drop" : "keep";
    }
  };
  return entry;
}
/** What a history step is made of; {@link joinSteps} makes one of several. */
interface Step {
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
  readonly onBookSave?: OnBookSave;
}
/**
 * Undoes the steps newest first (`redo`: oldest first): all of them, or none. When one fails, those that went are put back and its
 * error is thrown. One that cannot be put back does not keep the others from it: `notPutBack` hears of it.
 */
export async function runTogether(
  steps: readonly Step[],
  redo: boolean,
  scope?: Repository,
  notPutBack?: (error: unknown) => void
): Promise<void> {
  const went: Step[] = [];
  try {
    for (const step of redo ? steps : [...steps].reverse()) {
      await (redo ? step.redo(scope) : step.undo(scope));
      went.push(step);
    }
  } catch (error) {
    for (const step of went.reverse()) {
      try {
        await (redo ? step.undo(scope) : step.redo(scope));
      } catch (failure) {
        notPutBack?.(failure);
      }
    }
    throw error;
  }
}
/** A step made of others fits the map after a book saved only when each of them does. */
export const joinedOnBookSave = (steps: readonly Step[]): OnBookSave | undefined =>
  steps.every(step => step.onBookSave === "keep") ? "keep" : undefined;
/**
 * The writes of one run as one history step that goes back whole or not at all (see {@link runTogether}; {@link joinCardUndo} instead
 * leaves out the cards that changed since). `steps` is read at each use: a later call of the run can still add to it.
 */
export function joinSteps(steps: readonly Step[], label?: string): Step & { label?: string } {
  return {
    undo: scope => runTogether(steps, false, scope),
    redo: scope => runTogether(steps, true, scope),
    ...(label ? { label } : {}),
    get onBookSave() {
      return joinedOnBookSave(steps);
    }
  };
}
/**
 * A move the plugin made because cards (`ids`) grew. It is no step of its own: it goes back and forth with the step whose text
 * made them grow. `waits`: that step is still being written, so it is not in the history yet (see {@link History.pushSolo}).
 */
export interface FollowingMove {
  ids: ReadonlySet<string>;
  waits: boolean;
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
}
/** The steps of a history whose map is not on the screen now. */
export interface KeptSteps<T> {
  past: T[];
  future: T[];
}
// What is known of a step goes with the step, whichever history holds it.
/** Entries that stay a step of their own when collapseSince folds the ones around them (a closed group's step). */
const solo = new WeakSet<object>();
/** The moves that go back and forth with an entry, oldest first. */
const following = new WeakMap<object, FollowingMove[]>();
/** Entries that are only a move: there was no step yet when it was made. */
const alone = new WeakSet<object>();
const folded = new WeakMap<object, object[]>();
const back = new WeakSet<object>();
/** The notes a step wrote, and the note a step only added diagrams to. */
const wrote = new WeakMap<object, ReadonlySet<string>>();
const diagrams = new WeakMap<object, string>();
export class History<
  T extends {
    undo: (scope?: Repository) => Promise<void>;
    redo: (scope?: Repository) => Promise<void>;
    label?: string;
    readonly onBookSave?: OnBookSave;
  }
> {
  private past: T[] = [];
  private future: T[] = [];
  /** Bumped by clear(), so a mark taken before it can tell the entries it covered are gone. */
  private epoch = 0;
  /** Entries pushed out of the front by the 80-entry cap, so a mark's position survives the cap. */
  private dropped = 0;
  /** While a group is open, pushed entries are collected here (no cap) instead of becoming undo steps of their own. */
  private grouped: T[] | null = null;
  /** Depth of {@link ownWrites} calls running: only then do pushes go into the open group. */
  private owning = 0;
  /** True while a group is open (a chat reply is being applied). */
  get grouping(): boolean {
    return this.grouped !== null;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  get undoEntry(): T | undefined {
    return this.past[this.past.length - 1];
  }
  get redoEntry(): T | undefined {
    return this.future[this.future.length - 1];
  }
  push(entry: T): void {
    if (this.grouped && this.owning > 0) {
      this.grouped.push(entry);
      this.future = [];
      return;
    }
    this.past.push(entry);
    if (this.past.length > 80) {
      this.past.shift();
      this.dropped++;
    }
    this.future = [];
  }
  /** How many entries the open group holds now (0 when none is open): a place to put a later entry back to with {@link pushAt}. */
  get groupSize(): number {
    return this.grouped?.length ?? 0;
  }
  /** Like {@link push}, but an entry that joins the open group goes at `index` (so undo, which runs the group backwards, reaches it later). */
  pushAt(entry: T, index: number): void {
    if (this.grouped && this.owning > 0) {
      this.grouped.splice(Math.min(Math.max(index, 0), this.grouped.length), 0, entry);
      this.future = [];
      return;
    }
    this.push(entry);
  }
  /** Forgets the step redo would bring back (one cancelled for good, so redo must not replay it). */
  dropRedo(): void {
    this.future.pop();
  }
  undo(): T | undefined {
    const entry = this.past.pop();
    if (entry) {
      this.future.push(entry);
      back.add(entry);
    }
    return entry;
  }
  redo(): T | undefined {
    const entry = this.future.pop();
    if (entry) {
      this.past.push(entry);
      back.delete(entry);
    }
    return entry;
  }
  clear(): void {
    this.past = [];
    this.future = [];
    this.epoch++;
    // An open group stays open, but what it collected belonged to the history that is gone.
    if (this.grouped) this.grouped = [];
  }
  /** Takes the steps out: this history is as after {@link clear}. */
  leave(): KeptSteps<T> {
    const { past, future } = this;
    this.clear();
    return { past, future };
  }
  /** Puts back what {@link leave} took out. */
  comeBack({ past, future }: KeptSteps<T>): void {
    this.past = past;
    this.future = future;
  }
  /** A picture book saved its progress: only the steps that still fit the map stay (see {@link OnBookSave}). */
  bookSaved(): void {
    const reach = (steps: T[]): T[] =>
      steps.slice(steps.map(step => !step.onBookSave).lastIndexOf(true) + 1).filter(step => step.onBookSave === "keep");
    const kept = reach(this.past);
    this.dropped += this.past.length - kept.length;
    this.past = kept;
    this.future = reach(this.future);
    if (this.grouped) this.grouped = reach(this.grouped);
  }
  /**
   * Starts collecting: every entry pushed until {@link closeGroup} is held back (the 80-entry cap does not apply to it), so the
   * caller can push them as one step. A group already open is kept.
   */
  openGroup(): void {
    this.grouped ??= [];
  }
  /**
   * Runs `work`; entries pushed meanwhile join the open group (when there is one). Pushes outside it, such as another job's
   * between two such calls, stay steps of their own.
   */
  async ownWrites<R>(work: () => Promise<R>): Promise<R> {
    this.owning++;
    try {
      return await work();
    } finally {
      this.owning--;
    }
  }
  /**
   * Pushes `entry` as a step that collapseSince never folds into another one. `ids`: the cards it wrote; the moves that waited
   * for it now go with it.
   */
  pushSolo(entry: T, ids: readonly string[] = []): void {
    solo.add(entry);
    const own = (move: FollowingMove): boolean => move.waits && ids.some(id => move.ids.has(id));
    const moves: FollowingMove[] = [];
    this.past = this.past.filter(step => {
      const held = following.get(step);
      if (!held?.some(own)) return true;
      moves.push(...held.filter(own));
      held.splice(0, held.length, ...held.filter(move => !own(move)));
      // A move with no step to go with had an entry of its own.
      return held.length > 0 || !alone.has(step);
    });
    this.push(entry);
    // The same objects: whoever made a move takes it back out with it (see unfollow).
    for (const move of moves) this.attach(entry, Object.assign(move, { waits: false }));
  }
  /** Adds `move` to the newest step, or as a step of its own when there is none. Redo stays possible: no content changed. */
  follow(move: FollowingMove): void {
    let top = this.undoEntry;
    if (!top) {
      const nothing = async (): Promise<void> => {};
      top = { undo: nothing, redo: nothing, onBookSave: "keep" } as unknown as T;
      alone.add(top);
      this.past.push(top);
    }
    this.attach(top, move);
  }
  /** Takes `move` back out of the step it went with (it was put back itself). */
  unfollow(move: FollowingMove): void {
    this.past = this.past.filter(step => {
      const held = following.get(step);
      if (!held?.includes(move)) return true;
      held.splice(held.indexOf(move), 1);
      return held.length > 0 || !alone.has(step);
    });
    for (const step of this.future) {
      const held = following.get(step);
      if (held?.includes(move)) held.splice(held.indexOf(move), 1);
    }
  }
  /** The cards whose growth moved others in the step `entry`. None when the step is only that move: undoing it is what the user asked for. */
  grownIn(entry: T): Set<string> {
    if (alone.has(entry)) return new Set();
    return new Set((following.get(entry) ?? []).flatMap(move => [...move.ids]));
  }
  private attach(entry: T, move: FollowingMove): void {
    const held = following.get(entry);
    if (held) return void held.push(move);
    const moves = [move];
    following.set(entry, moves);
    const { undo, redo } = entry;
    entry.undo = async scope => {
      await undo.call(entry, scope);
      for (const item of [...moves].reverse()) await item.undo(scope);
    };
    entry.redo = async scope => {
      await redo.call(entry, scope);
      for (const item of moves) await item.redo(scope);
    };
  }
  /** The step and the steps collapseSince folded into it. */
  stepsIn(entry: T): T[] {
    return [entry, ...((folded.get(entry) ?? []) as T[]).flatMap(part => this.stepsIn(part))];
  }
  /** Whether undo can still reach `entry`. */
  holds(entry: T): boolean {
    return this.past.includes(entry);
  }
  /** Whether `entry` was undone and redo can still bring it back. */
  undone(entry: T): boolean {
    return this.future.includes(entry);
  }
  /** Whether `entry` was undone and not redone, also when a later step made redo impossible. */
  takenBack(entry: T): boolean {
    return back.has(entry);
  }
  /** Notes which files `entry` wrote, so diagrams added to them later count as part of it (see {@link stepsBackTo}). */
  noteWrites(entry: T, paths: Iterable<string>): void {
    const files = new Set(paths);
    wrote.set(entry, files);
    for (const { path, wrote } of this.watchers) if (files.has(path) || files.has(movedPaths.now(path))) wrote(entry);
  }
  private readonly watchers = new Set<{ path: string; wrote: (entry: T) => void }>();
  /** Hears each step that writes this file, until the returned function is called. */
  watchWrites(path: string, wrote: (entry: T) => void): () => void {
    const watcher = { path, wrote };
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  }
  /** Pushes the step of diagrams VAM added by itself to the note at `path`, after the step that wrote it. */
  pushDiagrams(entry: T, path: string): void {
    diagrams.set(entry, path);
    this.push(entry);
  }
  /**
   * How many undos take back `entry` and nothing the user did after it: 1 when it is the newest step, more when only diagrams of
   * its own notes came later, 0 when anything else did or it is not in the past.
   */
  stepsBackTo(entry: T): number {
    const own = wrote.get(entry);
    for (let index = this.past.length - 1; index >= 0; index--) {
      const step = this.past[index];
      if (step === entry) return this.past.length - index;
      const path = diagrams.get(step);
      if (path === undefined || !own?.has(path)) return 0;
    }
    return 0;
  }
  /** Removes `entry` when it is the newest undo step (nothing else changes); false when it is not. */
  dropTop(entry: T): boolean {
    if (this.past[this.past.length - 1] !== entry) return false;
    this.past.pop();
    return true;
  }
  /**
   * Takes `entry` out of the undo (or redo) stack wherever it is, so a step that was undone some other way is not left behind
   * (a mark taken before the removal may point one step off; marks live only within one operation). False when it is in neither.
   */
  remove(entry: T): boolean {
    for (const stack of [this.past, this.future]) {
      const index = stack.lastIndexOf(entry);
      if (index >= 0) {
        stack.splice(index, 1);
        return true;
      }
    }
    return false;
  }
  /** Ends the group and returns what it collected, oldest first (empty when nothing was pushed or the history was cleared). */
  closeGroup(): T[] {
    const entries = this.grouped ?? [];
    this.grouped = null;
    return entries;
  }
  /** Marks the present end of the history; collapseSince folds everything pushed after it into one entry. */
  mark(): HistoryMark {
    return { epoch: this.epoch, dropped: this.dropped, length: this.past.length };
  }
  /**
   * Drops the entries pushed since `mark`, so work done in between leaves no undo step; entries from before the mark stay.
   * When the history was cleared since the mark, every entry now in it was pushed after the mark and is dropped.
   */
  discardSince(mark: HistoryMark): void {
    const start = mark.epoch === this.epoch ? Math.max(0, mark.length - (this.dropped - mark.dropped)) : 0;
    if (start < this.past.length) this.past.splice(start);
  }
  /**
   * Folds the entries pushed since `mark` into one undo step: undo runs them newest first, redo oldest first. Does
   * nothing when the history was cleared since the mark, or when fewer than two entries were pushed. Each entry's
   * undo/redo is read when it runs, so later patches to an entry (a wrapper replaced after push) still apply.
   */
  collapseSince(mark: HistoryMark, label?: string): void {
    if (mark.epoch !== this.epoch) return;
    const start = Math.max(0, mark.length - (this.dropped - mark.dropped));
    if (this.past.length - start < 2) return;
    const all = this.past.splice(start);
    const entries = all.filter(entry => !solo.has(entry));
    if (entries.length < 2) {
      this.past.push(...all);
      return;
    }
    // Solo steps keep their place below the folded one, so folding never takes a step that is not the caller's.
    this.past.push(...all.filter(entry => solo.has(entry)));
    const combined = joinSteps(entries, label) as T;
    // The folded entries still run their own moves (wrapped in their undo/redo); the combined one only reports the cards they grew.
    const grown = entries.flatMap(entry => following.get(entry) ?? []);
    if (grown.length) following.set(combined, grown);
    folded.set(combined, entries);
    this.past.push(combined);
    this.future = [];
  }
}
