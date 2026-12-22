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
 * The rebase function for one immutable event batch, in event order as {@link rebasePath}; `after` leaves out the moves up to that
 * place in `pairs`. A move that is `done` was already written where this function is used, so it is not applied a second time: it
 * only carries on a path that an earlier move of the batch, one not written yet, brought there.
 */
export function chainRebase(
  pairs: readonly RenamePair[],
  done: (index: number) => boolean = () => false
): (path: string, nodeId?: string, after?: number) => string {
  const leaving = new Map<string, number[]>();
  pairs.forEach(([from], index) => {
    const list = leaving.get(from);
    if (list) list.push(index);
    else leaving.set(from, [index]);
  });
  return (path, _nodeId, after = -1) => {
    let moved = false;
    for (let at = after; ; moved = true) {
      const next = leaving.get(path)?.find(index => index > at && (moved || !done(index)));
      if (next === undefined) return path;
      path = pairs[next][1];
      at = next;
    }
  };
}

/** Which note is at a path: path to `node-id`. */
export type NoteHolders = ReadonlyMap<string, string>;

/** The last place in the batch that the card at this path already follows, or -1. */
export type WrittenUpTo = (path: string, nodeId: string) => number;

/**
 * {@link chainRebase} for cards: a card a step placed itself follows only the moves after that step (`upTo`), and a card whose own
 * note is the one now at the path, and is not (also) where the moves lead, stays there. A merge that keeps a source's name parks
 * `Budget.md` and gives the merged note that name.
 */
export function cardRebase(
  pairs: readonly RenamePair[],
  holders: NoteHolders,
  upTo: WrittenUpTo = () => -1
): (path: string, nodeId?: string) => string {
  const rebase = chainRebase(pairs);
  return (path, nodeId) => {
    const next = rebase(path, nodeId, nodeId ? upTo(path, nodeId) : -1);
    return nodeId && holders.get(path) === nodeId && holders.get(next) !== nodeId ? path : next;
  };
}

/** One card at one path of one map. */
export const placedKey = (mapId: string, nodeId: string, path: string): string => `${mapId}\n${nodeId}\n${path}`;

/** A rename event that waits for its batch, and where its move is already written. */
export interface QueuedMove {
  pair: RenamePair;
  /** The cards (see {@link placedKey}) that the step of this move placed. */
  placed?: Set<string>;
  /** Whether the source lists of the notes already follow it. */
  inLists?: boolean;
}

/** The last place in `queue` whose step placed this card, or -1. */
export function lastPlaced(queue: readonly QueuedMove[], key: string): number {
  let at = queue.length - 1;
  while (at >= 0 && !queue[at].placed?.has(key)) at--;
  return at;
}

/** A map as far as its cards' notes go. */
interface Cards {
  id: string;
  nodes: readonly { id: string; path: string }[];
}

/** Told what VAM wrote of its own moves, so that the batch of their rename events does not write it a second time. */
export interface OwnMoves {
  /** A step with these `moves` wrote a map: `before` it, and `after`. */
  inMap(before: Cards, after: Cards, moves: readonly RenamePair[]): void;
  /** Every source list follows the move. */
  inLists(move: RenamePair): void;
}

/**
 * Marks on the step's own events in `queue` the cards the step added to the map or gave another path. Replaying the events for them
 * would take a card off its note wherever the step gave a name to another note (a merge, or its undo), and a card's id does not
 * always tell (a note added from Unassigned keeps its old `node-id`). A card the step left as it was still follows the moves.
 */
export function cardsPlaced(
  queue: readonly QueuedMove[],
  before: Cards,
  after: Cards,
  moves: readonly RenamePair[]
): void {
  const was = new Map(before.nodes.map(node => [node.id, node.path]));
  // An earlier step of the batch may have made the same move (undo, then redo): the latest one is this step's.
  const latest = new Map(queue.map((item, index) => [item.pair.join("\n"), index]));
  const own = queue.filter(({ pair }, index) => {
    const key = pair.join("\n");
    return latest.get(key) === index && moves.some(move => move.join("\n") === key);
  });
  // The step's last move at a path, to it or from it: what happened to the note there after that is still to be followed.
  // A path none of them touches holds a note that was there, or was made, before the step began to move: its first move.
  const last = new Map(own.flatMap(item => item.pair.map(path => [path, item] as const)));
  for (const { id, path } of after.nodes) {
    const item = was.get(id) === path ? undefined : (last.get(path) ?? own[0]);
    if (item) (item.placed ??= new Set()).add(placedKey(after.id, id, path));
  }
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
