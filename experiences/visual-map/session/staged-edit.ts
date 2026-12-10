import { clone, type MapDocument, type MapNode } from "../../../map-model";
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

/**
 * Puts what a reply's staged card changes did (`base` to `final`) on `target`, a map that others have changed since `base`:
 * new cards are added (a missing parent fails it), and a field a staged change moved is set where the card still has the
 * value it had in `base`. What the others changed stays; a card this reply did not touch that another tab removed stays removed.
 */
export function applyStagedDelta(target: MapDocument, base: MapDocument, final: MapDocument): void {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const baseNodes = new Map(base.nodes.map(node => [node.id, node]));
  const nodes = new Map(target.nodes.map(node => [node.id, node]));
  for (const node of final.nodes) {
    const was = baseNodes.get(node.id);
    const now = nodes.get(node.id);
    if (!was) {
      if (now) continue;
      if (node.parentId && !nodes.has(node.parentId)) throw new Error("changed-target");
      const added = clone(node);
      target.nodes.push(added);
      nodes.set(added.id, added);
      continue;
    }
    if (!now) {
      // A card the layout only pushed (x/y) was not touched by the reply.
      if (same({ ...was, x: 0, y: 0 }, { ...node, x: 0, y: 0 })) continue;
      throw new Error("changed-target");
    }
    const fields = now as unknown as Record<string, unknown>;
    const from = was as unknown as Record<string, unknown>;
    const to = node as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (same(from[key], to[key])) continue;
      if (!same(fields[key], from[key])) {
        // Layout is not content: a position another tab changed stays, the reply's push does not overwrite it.
        if (key === "x" || key === "y") continue;
        throw new Error("changed-target");
      }
      if (key in to) fields[key] = clone(to[key]);
      else delete fields[key];
    }
  }
  const fields = target as unknown as Record<string, unknown>;
  const from = base as unknown as Record<string, unknown>;
  const to = final as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key === "nodes" || key === "viewport" || same(from[key], to[key])) continue;
    if (!same(fields[key], from[key])) throw new Error("changed-target");
    if (key in to) fields[key] = clone(to[key]);
    else delete fields[key];
  }
}
