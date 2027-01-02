import { movedPaths } from "../../../core/moved-paths";
import { clone, type MapDocument } from "../../../map-model";
import { History, type OnBookSave } from "../../../map-history";
import type { Note, Repository } from "../../../repository";
import type { HistoryShelf } from "./history-shelf";
import type { PendingCard, StagedEdit } from "./staged-edit";

/** One undo step of the map view: both directions run inside a map write (with the write's scoped repository, if any). */
export interface Action {
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
  label?: string;
  /** See {@link OnBookSave}. */
  readonly onBookSave?: OnBookSave;
}

/**
 * The open map: which file, its document, its notes and its undo history (docs/architecture/map-session.md, step 1a).
 * The view reads these through accessors and never assigns them itself (tests/suites/architecture.cjs); a change of
 * file goes through open, moveTo or close here. Later steps move the write path in and add events.
 */
export class MapSession {
  constructor(private readonly shelf?: () => HistoryShelf) {}
  private readonly own = {
    map: null as MapDocument | null,
    path: "",
    notes: new Map<string, Note>(),
    history: new History<Action>(),
    staging: null as StagedEdit | null,
    followedFrom: null as string | null
  };
  /** The session of the tab that took this one's undo steps after its own tab closed: the steps read and write what that tab has open. */
  private successor: MapSession | null = null;
  private ended = false;
  private get newest(): MapSession {
    return this.successor?.newest ?? this;
  }
  get map(): MapDocument | null {
    return this.newest.own.map;
  }
  set map(map: MapDocument | null) {
    this.newest.own.map = map;
  }
  get path(): string {
    return this.newest.own.path;
  }
  set path(path: string) {
    this.newest.own.path = path;
  }
  get notes(): Map<string, Note> {
    return this.newest.own.notes;
  }
  set notes(notes: Map<string, Note>) {
    this.newest.own.notes = notes;
  }
  get history(): History<Action> {
    return this.newest.own.history;
  }
  set history(history: History<Action>) {
    this.newest.own.history = history;
  }
  /** An edit staged in memory (a long chat reply), written to Map.md as one transaction when it ends; null when none. */
  get staging(): StagedEdit | null {
    return this.newest.own.staging;
  }
  set staging(staging: StagedEdit | null) {
    this.newest.own.staging = staging;
  }
  /** The path the open map had before a rename during a write moved it (followPath); null once a VAM move claimed it. */
  get followedFrom(): string | null {
    return this.newest.own.followedFrom;
  }
  set followedFrom(path: string | null) {
    this.newest.own.followedFrom = path;
  }
  private readonly writeGuards = new Set<(path: string) => void>();
  /**
   * Adds a check that every note or Map.md write of this map runs first (noteChange and each map transaction step); it throws
   * to refuse the write. Returns the function that removes it. A feature adds one for as long as its rule applies.
   */
  addWriteGuard(guard: (path: string) => void): () => void {
    this.writeGuards.add(guard);
    return () => this.writeGuards.delete(guard);
  }
  /** Runs every write guard on `path`; throws what the first refusing guard throws. */
  assertWritable(path: string): void {
    for (const guard of this.newest.writeGuards) guard(path);
  }
  /** True while some write guard is in place. */
  get guarded(): boolean {
    return this.newest.writeGuards.size > 0;
  }
  /**
   * While a staged edit is on, applies `change` to the open map in memory only and records what it made; false when no staged
   * edit takes it (the caller writes through a map transaction). The first staged change remembers the map, its file and the
   * history position the edit goes back to. A change after another map was opened throws "changed-target" (the closing write
   * then fails the edit); a change that throws puts the map back as it was before it.
   */
  stage(
    change: (map: MapDocument) => void,
    made: { created: string[]; cards: PendingCard[] },
    hooks: StageHooks
  ): boolean {
    const staging = this.staging,
      map = this.map;
    if (!staging?.on || !map) return false;
    if (staging.base && (!movedPaths.same(this.path, staging.path) || map.id !== staging.mapId))
      throw new Error("changed-target");
    const snapshot = clone(map);
    if (!staging.base) {
      staging.base = snapshot;
      staging.path = this.path;
      staging.mapId = snapshot.id;
      staging.historyAt = this.history.groupSize;
    }
    try {
      change(map);
      hooks.tidy(map);
    } catch (error) {
      hooks.restore(snapshot);
      throw error;
    }
    staging.created.push(...made.created);
    staging.cards.push(...made.cards);
    hooks.changed();
    return true;
  }
  /** `map` is now open at `path` (its notes load separately, through hydrate). */
  open(path: string, map: MapDocument): void {
    if (path !== this.path) this.shelf?.().put(this);
    this.path = path;
    this.map = map;
  }
  /** The undo steps of the map just opened: those it had when it was left, else none. False when there are none. */
  resumeHistory(): boolean {
    this.history.clear();
    return this.shelf?.().takeBack(this) ?? false;
  }
  /** The tab closed: its undo steps wait for the map to be opened in another one. */
  end(): void {
    this.shelf?.().put(this);
    this.ended = true;
  }
  /** Whether the steps made in `other` can run here: made here, or in a tab that is closed and nobody took over yet. */
  takesOver(other: MapSession): boolean {
    const made = other.newest;
    if (made === this) return true;
    if (!made.ended) return false;
    made.successor = this;
    return true;
  }
  /** The open file's document is replaced: a read-back after an outside change, a conflict choice, a saved copy adopted. */
  adopt(map: MapDocument): void {
    this.map = map;
  }
  /** The open map's notes, as hydrate loaded them. */
  useNotes(notes: Map<string, Note>): void {
    this.notes = notes;
  }
  /** The same map now lives at `path` (rename, workspace reorganisation, a rename event during a write). */
  moveTo(path: string): void {
    this.path = path;
  }
  /** No map is open (deleted, moved to the trash). The history is left to the caller: an undo may bring the map back. */
  close(): void {
    this.map = null;
    this.path = "";
  }
}

/** What a staged change asks of the features that own derived state (the view supplies them). */
export interface StageHooks {
  /** Removes what the change left dangling (summary brackets of removed cards). */
  tidy(map: MapDocument): void;
  /** The change threw: the map goes back to `snapshot` (in place) and is repainted. */
  restore(snapshot: MapDocument): void;
  /** The map changed in memory: repaint. */
  changed(): void;
}
