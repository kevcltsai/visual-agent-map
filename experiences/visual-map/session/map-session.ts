import { clone, type MapDocument } from "../../../map-model";
import { History } from "../../../map-history";
import type { Note, Repository } from "../../../repository";
import type { PendingCard, StagedEdit } from "./staged-edit";

/** One undo step of the map view: both directions run inside a map write (with the write's scoped repository, if any). */
export interface Action {
  undo: (scope?: Repository) => Promise<void>;
  redo: (scope?: Repository) => Promise<void>;
  label?: string;
}

/**
 * The open map: which file, its document, its notes and its undo history (docs/architecture/map-session.md, step 1a).
 * The view reads these through accessors and never assigns them itself (tests/suites/architecture.cjs); a change of
 * file goes through open, moveTo or close here. Later steps move the write path in and add events.
 */
export class MapSession {
  map: MapDocument | null = null;
  path = "";
  notes = new Map<string, Note>();
  history = new History<Action>();
  /** An edit staged in memory (a long chat reply), written to Map.md as one transaction when it ends; null when none. */
  staging: StagedEdit | null = null;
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
    for (const guard of this.writeGuards) guard(path);
  }
  /** True while some write guard is in place. */
  get guarded(): boolean {
    return this.writeGuards.size > 0;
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
    if (staging.base && (this.path !== staging.path || map.id !== staging.mapId)) throw new Error("changed-target");
    const snapshot = clone(map);
    if (!staging.base) {
      staging.base = snapshot;
      staging.path = this.path;
      staging.mapId = snapshot.id;
      staging.historyAt = this.history.groupSize;
    }
    const graph = (doc: MapDocument): string =>
      JSON.stringify(doc.nodes.map(node => [node.id, node.path, node.parentId]).sort());
    try {
      change(map);
      hooks.tidy(map);
    } catch (error) {
      hooks.restore(snapshot);
      throw error;
    }
    if (graph(snapshot) !== graph(map)) hooks.structureChanged();
    staging.created.push(...made.created);
    staging.cards.push(...made.cards);
    hooks.changed();
    return true;
  }
  /** `map` is now open at `path` (its notes load separately, through hydrate). */
  open(path: string, map: MapDocument): void {
    this.path = path;
    this.map = map;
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
  /** Cards were added, removed or moved: graph-derived state is stale. */
  structureChanged(): void;
  /** The map changed in memory: repaint. */
  changed(): void;
}
