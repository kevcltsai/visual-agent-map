/**
 * A folder rename makes Obsidian report one rename event per file inside it (perf ticket 10). The plugin collects the
 * moves that arrive before its queued handler starts and handles them as one batch: these helpers apply such a list of
 * moves to paths, in event order; a map is moved with `rebaseMapNotePaths(map, chainRebase(pairs))`. Nothing here
 * depends on the view or on Obsidian.
 */

/** One rename event: the path before and the path after. */
export type RenamePair = readonly [oldPath: string, newPath: string];

/**
 * The path `path` ends at after the moves `pairs`, applied one after the other in event order: `A→B, B→C` takes A to C,
 * and a move rolled back (`A→B, B→A`) leaves A where it was. Pairs are never merged or sorted.
 */
export function rebasePath(pairs: readonly RenamePair[], path: string): string {
  for (const [from, to] of pairs) if (path === from) path = to;
  return path;
}

/**
 * The rebase function for one immutable event batch, in event order as {@link rebasePath}. A move that is `done` (by its place in
 * `pairs`) was already written where this function is used, so it is not applied a second time: it only carries on a path that an
 * earlier move of the batch, one not written yet, brought there.
 */
export function chainRebase(
  pairs: readonly RenamePair[],
  done: (index: number) => boolean = () => false
): (path: string) => string {
  const leaving = new Map<string, number[]>();
  pairs.forEach(([from], index) => {
    const list = leaving.get(from);
    if (list) list.push(index);
    else leaving.set(from, [index]);
  });
  return path => {
    for (let at = -1; ;) {
      const next = leaving.get(path)?.find(index => index > at && (at >= 0 || !done(index)));
      if (next === undefined) return path;
      path = pairs[next][1];
      at = next;
    }
  };
}

/** Which note is at a path: path to `node-id`. */
export type NoteHolders = ReadonlyMap<string, string>;

/**
 * {@link chainRebase} for cards: a card whose own note is the one now at the path, and is not (also) where the moves lead, stays
 * there. A merge that keeps a source's name parks `Budget.md` and gives the merged note that name.
 */
export function cardRebase(
  pairs: readonly RenamePair[],
  holders: NoteHolders,
  done?: (index: number) => boolean
): (path: string, nodeId?: string) => string {
  const rebase = chainRebase(pairs, done);
  return (path, nodeId) => {
    const next = rebase(path);
    return nodeId && holders.get(path) === nodeId && holders.get(next) !== nodeId ? path : next;
  };
}

/** A rename event that waits for its batch, and where its move is already written. */
export interface QueuedMove {
  pair: RenamePair;
  /** The maps (by id) a step wrote together with this move. */
  inMaps?: Set<string>;
  /** Whether the source lists of the notes already follow it. */
  inLists?: boolean;
}

/** Told what VAM wrote of its own moves, so that the batch of their rename events does not write it a second time. */
export interface OwnMoves {
  /** A step wrote `map` with its `moves` in it. */
  inMap(map: { id: string; nodes: readonly { path: string }[] }, moves: readonly RenamePair[]): void;
  /** Every source list follows the move. */
  inLists(move: RenamePair): void;
}

/**
 * A step wrote `map` with its own `moves` in it: replaying them would take a card off its note wherever the step gave a name to
 * another note (a merge, or its undo), and a card's id does not always tell (a note added from Unassigned keeps its old `node-id`).
 * A map that still names a path the moves emptied is not marked.
 */
export function movesWritten(
  queue: readonly QueuedMove[],
  map: { id: string; nodes: readonly { path: string }[] },
  moves: readonly RenamePair[],
  exists: (path: string) => boolean
): void {
  const left = new Set(moves.map(([from]) => from));
  if (map.nodes.some(node => left.has(node.path) && !exists(node.path))) return;
  for (const item of queue)
    if (moves.some(([from, to]) => from === item.pair[0] && to === item.pair[1]))
      (item.inMaps ??= new Set()).add(map.id);
}

/**
 * A path list (a note's `source-notes` or `reference-materials`) after the moves, or null when none of them names a
 * path in it. A list that names none of the old paths cannot change, so this also decides which notes are read.
 */
export function rebasePathList(
  list: readonly string[],
  pairs: readonly RenamePair[],
  done?: (index: number) => boolean
): string[] | null {
  if (!mentionsOldPath(list, pairs)) return null;
  const rebase = chainRebase(pairs, done);
  const next = list.map(path => rebase(path));
  return next.some((path, index) => path !== list[index]) ? next : null;
}

/** Whether a list from a note's frontmatter (any value) names the old path of one of the moves. */
export function mentionsOldPath(list: unknown, pairs: readonly RenamePair[]): boolean {
  if (!Array.isArray(list)) return false;
  return pairs.some(([from, to]) => from !== to && list.includes(from));
}

/**
 * Only the owner's own renames (not VAM's collision numbering), each as final path -> original path: a batch is collapsed first, so
 * a chain (A -> B -> C) or a swap through a temporary name reads each file against the name it started with.
 */
export function outsideRenames(
  renames: readonly { pair: RenamePair; external: boolean }[]
): ReadonlyMap<string, string> {
  const origins = new Map<string, string>();
  for (const {
    pair: [from, to],
    external
  } of renames) {
    const origin = origins.get(from) ?? from;
    origins.delete(from);
    if (external) origins.set(to, origin);
  }
  return origins;
}

/** Every path a list of moves touches (old and new), for the views' scoped read-back. */
export function touchedPaths(pairs: readonly RenamePair[]): string[] {
  return [...new Set(pairs.flat())];
}

/**
 * A move that counts for VAM whatever the metadata cache says (P31): a file that is not a note (a picture a card embeds
 * or a map places; its cache entry is `null` or `{}` depending on whether the plugin loaded with Obsidian or later, and a
 * picture left out of the batch is missing from the moves the stale-link repair recognises), or one in a map folder.
 */
export function alwaysFollowedMove(
  extension: string,
  paths: readonly string[],
  mapFolders: readonly string[]
): boolean {
  return extension !== "md" || paths.some(path => mapFolders.some(folder => path.startsWith(`${folder}/`)));
}
