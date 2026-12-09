import type { MapDocument, MapNode } from "../../../map-model";
import type { ModelSource, NewNoteInitial } from "../../../repository";

/** A card shown on the map before its note exists: the transaction that lists it makes the note (see `Transaction.createNote`). */
export interface PendingCard {
  /** The card as shown; its path is only the one the note is expected to get. */
  node: MapNode;
  title: string;
  model: string;
  modelSource: ModelSource;
  initial: NewNoteInitial;
}

/**
 * An edit staged in memory: while it is `on`, card writes change the open map only, and one map transaction writes the lot to
 * Map.md at the end. `base` is the map as it was before the first staged change. A long map chat reply opens one; the core
 * write path only sees "a staged edit is running" (docs/architecture/map-session.md: `edits.stage`).
 */
export interface StagedEdit {
  on: boolean;
  base: MapDocument | null;
  created: string[];
  /** Cards shown but not yet made: their notes are written by the closing transaction (see {@link PendingCard}). */
  cards: PendingCard[];
  /** Where the edit began: the map it belongs to, and the place in the history group its one entry goes back to. */
  path: string;
  mapId: string;
  historyAt: number;
  /** The owner stopped waiting for the write: a commit that is still running refuses to write on. */
  abandoned: boolean;
  /** The model each parent note settled for a card of this edit (the parent is read once per edit). */
  models: Map<string, string>;
}

/** A staged edit that has not changed anything yet (`on` is set by its owner when staging starts). */
export function newStagedEdit(): StagedEdit {
  return {
    on: false,
    base: null,
    created: [],
    cards: [],
    path: "",
    mapId: "",
    historyAt: 0,
    abandoned: false,
    models: new Map()
  };
}
