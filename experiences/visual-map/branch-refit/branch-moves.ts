import type { MapDocument, MapNode } from "../../../map-model";

interface Left {
  parentId: string | null;
  /** The cards that were above it, from the top down. */
  above: string[];
}

/** The branches moved under another card since this Obsidian window opened, and where each hung before its first move. */
export class BranchMoves {
  private readonly left = new Map<string, Left>();
  private readonly key = (mapId: string, id: string): string => `${mapId}\n${id}`;
  /** These cards are about to be moved. */
  leaving(map: MapDocument, ids: readonly string[]): void {
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId ?? null]));
    for (const id of ids) {
      const key = this.key(map.id, id);
      const parentId = parents.get(id) ?? null;
      const now = this.left.get(key);
      // A move that was taken back starts again from here.
      if (now && now.parentId !== parentId) continue;
      const above: string[] = [];
      for (let at = parentId; at && !above.includes(at); at = parents.get(at) ?? null) above.unshift(at);
      this.left.set(key, { parentId, above });
    }
  }
  /** Where the card hung before; undefined: it was not moved, is back there, or is now a tree of its own. */
  from(map: MapDocument, node: MapNode): Left | undefined {
    const left = this.left.get(this.key(map.id, node.id));
    return left && node.parentId && node.parentId !== left.parentId ? left : undefined;
  }
  /** The texts speak for the new place now. Returns what brings the old state back (the rewrite is undone). */
  settled(map: MapDocument, ids: readonly string[]): () => void {
    const was = ids.flatMap(id => {
      const key = this.key(map.id, id);
      const left = this.left.get(key);
      this.left.delete(key);
      return left ? [[key, left] as const] : [];
    });
    return () => {
      for (const [key, left] of was) this.left.set(key, left);
    };
  }
}

const MOVES = new WeakMap<object, BranchMoves>();
/** One for the plugin: every tab of a map knows the same moves. */
export function branchMovesOf(plugin: object): BranchMoves {
  let moves = MOVES.get(plugin);
  if (!moves) MOVES.set(plugin, (moves = new BranchMoves()));
  return moves;
}
