import type { MapDocument } from "../../map-model";
import { TFile } from "obsidian";
import { rebaseMapNotePaths, type Repository } from "../../repository";
import { frontmatter } from "../../core/repository-frontmatter";
import type { RebuildScope } from "../../core/rebuild-scope";
import { cardRebase, touchedPaths, type RenamePair } from "../../core/rename-batch";

/** Which note is at a path: path to node id. */
export type NoteHolders = ReadonlyMap<string, string>;

/** The node id of the note now at each path the moves left; a path nothing took since, or that holds no card's note, is left out. */
export async function refilledHolders(repo: Repository, pairs: readonly RenamePair[]): Promise<NoteHolders> {
  const holders = new Map<string, string>();
  for (const path of new Set(pairs.map(([from]) => from))) {
    const file = repo.app.vault.getAbstractFileByPath(path);
    const id = file instanceof TFile ? frontmatter(await repo.app.vault.read(file).catch(() => ""))["node-id"] : "";
    if (typeof id === "string" && id) holders.set(path, id);
  }
  return holders;
}

/**
 * Rebases every readable map through the moves. A map whose save failed is read and rebased once more after the others
 * (its file was not written, so the moves still apply to it); a second failure is returned, after the other maps.
 */
export async function rebaseMaps(
  repo: Repository,
  pairs: readonly RenamePair[],
  holders: NoteHolders = new Map()
): Promise<{ changed: boolean; error?: Error; nodePaths: Set<string>; scope: RebuildScope }> {
  let changed = false;
  const failed: string[] = [];
  const nodePaths = new Set<string>();
  const rebase = cardRebase(pairs, holders);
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
  // The scan identifies affected maps; it is not a write snapshot. Apply only the path change to the
  // current Map.md inside vault.process, preserving concurrent structural and coordinate edits.
  const save = async (path: string): Promise<void> => {
    let rebased = false;
    const current = await repo.updateMap(path, map => {
      rebased = rebaseMapNotePaths(map, rebase);
    });
    changed ||= rebased;
    touch(path, current, true);
    for (const node of current.nodes) nodePaths.add(node.path);
  };
  for (const { file, map } of await repo.readableMaps()) {
    const rebased = rebaseMapNotePaths(map, rebase);
    if (!rebased) {
      touch(file.path, map, false);
      for (const node of map.nodes) nodePaths.add(node.path);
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
      if (rebaseMapNotePaths(map, rebase)) await save(path);
      else {
        changed = true;
        touch(path, map, true);
      }
    } catch (retryError) {
      error ??= retryError instanceof Error ? retryError : new Error(String(retryError));
    }
  }
  return { changed, error, nodePaths, scope: { ...scope, roots: [...scope.roots] } };
}
