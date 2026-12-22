import type { MapDocument } from "../../map-model";
import { TFile } from "obsidian";
import { rebaseMapNotePaths, type Repository } from "../../repository";
import { frontmatter } from "../../core/repository-frontmatter";
import type { RebuildScope } from "../../core/rebuild-scope";
import {
  cardRebase,
  chainRebase,
  movesWritten,
  touchedPaths,
  type NoteHolders,
  type OwnMoves,
  type QueuedMove,
  type RenamePair
} from "../../core/rename-batch";

/**
 * The node id of the note now at each path the moves left, and of the note they took from there; a path nothing took since, or that
 * holds no readable card note, is left out.
 */
export async function refilledHolders(repo: Repository, pairs: readonly RenamePair[]): Promise<NoteHolders> {
  const holders = new Map<string, string>();
  const note = (path: string): TFile | null => {
    const file = repo.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile && file.extension === "md" ? file : null;
  };
  const rebase = chainRebase(pairs);
  const refilled = [...new Set(pairs.map(([from]) => from))].filter(path => note(path));
  for (const path of new Set(refilled.flatMap(from => [from, rebase(from)]))) {
    const file = note(path);
    if (!file) continue;
    try {
      const id = frontmatter(await repo.app.vault.read(file))["node-id"];
      if (typeof id === "string" && id) holders.set(path, id);
    } catch {
      // One unreadable note must not keep the other cards from following their moves.
    }
  }
  return holders;
}

/** Marks what VAM already wrote of its own moves on the rename events that wait in `queue`. */
export const ownMoves = (repo: Repository, queue: () => readonly QueuedMove[]): OwnMoves => ({
  inMap: (map, moves) => movesWritten(queue(), map, moves, path => !!repo.app.vault.getAbstractFileByPath(path)),
  inLists: ([from, to]) => {
    const waiting = queue().filter(({ pair, inLists }) => !inLists && pair[0] === from && pair[1] === to);
    if (waiting.length) waiting[waiting.length - 1].inLists = true;
  }
});

/** What {@link rebaseMaps} is given beside the repository. */
export type MapMoves = Parameters<typeof rebaseMaps> extends [Repository, ...infer Moves] ? Moves : never;

/** One card at one path of one map, as {@link rebaseMaps} reports it. */
export const placedKey = (mapId: string, nodeId: string, path: string): string => `${mapId}\n${nodeId}\n${path}`;

/**
 * Rebases every readable map through the moves. A map whose save failed is read and rebased once more after the others
 * (its file was not written, so the moves still apply to it); a second failure is returned, after the other maps.
 */
export async function rebaseMaps(
  repo: Repository,
  pairs: readonly RenamePair[],
  holders: NoteHolders = new Map(),
  /** Whether the map with this id was already written with the move at `index` in it. */
  done: (mapId: string, index: number) => boolean = () => false
): Promise<{ changed: boolean; error?: Error; nodePaths: Set<string>; placed: Set<string>; scope: RebuildScope }> {
  let changed = false;
  const failed: string[] = [];
  const nodePaths = new Set<string>();
  // Where each card is on disk once its map followed the moves (see placedKey); a map that could not be saved is left out.
  const placed = new Set<string>();
  const follow = (map: MapDocument): boolean =>
    rebaseMapNotePaths(
      map,
      cardRebase(pairs, holders, index => done(map.id, index))
    );
  // The maps a move touches: rebased, holding a moved note, or with a moved path in their folder; and the moved notes.
  const moved = touchedPaths(pairs);
  const scope = { roots: new Set<string>(), paths: new Set(pairs.map(([, to]) => to)), mapIds: new Set<string>() };
  const touch = (mapPath: string, map: MapDocument, rebased: boolean): void => {
    const root = repo.topicRoot(mapPath);
    if (!rebased && !moved.some(path => path.startsWith(`${root}/`) || map.nodes.some(node => node.path === path)))
      return;
    scope.roots.add(root);
    scope.mapIds.add(map.id);
  };
  const settled = (map: MapDocument): void => {
    for (const node of map.nodes) {
      nodePaths.add(node.path);
      placed.add(placedKey(map.id, node.id, node.path));
    }
  };
  // The scan identifies affected maps; it is not a write snapshot. Apply only the path change to the
  // current Map.md inside vault.process, preserving concurrent structural and coordinate edits.
  const save = async (path: string): Promise<void> => {
    let rebased = false;
    const current = await repo.updateMap(path, map => {
      rebased = follow(map);
    });
    changed ||= rebased;
    touch(path, current, true);
    settled(current);
  };
  for (const { file, map } of await repo.readableMaps()) {
    if (!follow(map)) {
      touch(file.path, map, false);
      settled(map);
      continue;
    }
    try {
      await save(file.path);
    } catch {
      for (const node of map.nodes) nodePaths.add(node.path);
      failed.push(file.path);
    }
  }
  let error: Error | undefined;
  for (const path of failed) {
    try {
      const map = await repo.readMap(path);
      // The failed write may have landed after all: its notes are still rebuilt.
      if (follow(map)) await save(path);
      else {
        changed = true;
        settled(map);
        touch(path, map, true);
      }
    } catch (retryError) {
      error ??= retryError instanceof Error ? retryError : new Error(String(retryError));
    }
  }
  return { changed, error, nodePaths, placed, scope: { ...scope, roots: [...scope.roots] } };
}
