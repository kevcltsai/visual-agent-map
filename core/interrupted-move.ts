// Obsidian closed while a map's folder was being renamed: the folder and the notes have the new place, Map.md still names
// the old one, and no card would open. Put right at the next start.
import type { TFile } from "obsidian";
import type { MapDocument } from "../map-model";
import { isNoteBackupPath } from "./blocks/block-files";
import { repairMovedLinks } from "./link-rewrite";
import { rebaseMapNotePaths } from "./repository-map-content";
import { frontmatter } from "./repository-frontmatter";

interface Ports {
  app: {
    vault: {
      getAbstractFileByPath(path: string): unknown;
      getFiles(): TFile[];
      cachedRead(file: TFile): Promise<string>;
      process(file: TFile, change: (text: string) => string): Promise<string>;
    };
  };
  topicRoot(mapPath: string): string;
  hasNote(path: string): boolean;
  file(path: string): TFile;
  readableMaps(): Promise<{ file: TFile; map: MapDocument }[]>;
  updateMap(path: string, change: (map: MapDocument) => void): Promise<unknown>;
  replaceSourcePaths(pairs: [string, string][]): Promise<void>;
  rebuildDerivedData(scope: { roots: string[] }): Promise<void>;
}

/**
 * The folder the map of `mapPath` still names for its notes, when that folder is gone and the notes stand in the map's own
 * folder; null otherwise. A note counts only when it says it is that card, so nothing is taken over by name alone.
 */
async function leftBehind(repo: Ports, mapPath: string, nodes: { id: string; path: string }[]) {
  const root = repo.topicRoot(mapPath);
  for (const node of nodes) {
    if (repo.hasNote(node.path)) continue;
    // A folder above the map may itself be called Notes, so every place that reads like one is tried.
    for (let at = node.path.indexOf("/Notes/"); at >= 0; at = node.path.indexOf("/Notes/", at + 1)) {
      const old = node.path.slice(0, at);
      const here = `${root}${node.path.slice(at)}`;
      if (old === root || repo.app.vault.getAbstractFileByPath(old) || !repo.hasNote(here)) continue;
      if (frontmatter(await repo.app.vault.cachedRead(repo.file(here)))["node-id"] === node.id) return old;
    }
  }
  return null;
}

/**
 * The full-path links into the moved folder that the rename had not yet rewritten, in every note and canvas of the vault: to cards, to
 * the map and to its pictures, from this map or from elsewhere. Every note is read, which only this repair does.
 */
async function relink(repo: Ports, old: string, root: string, log: (error: unknown) => void): Promise<void> {
  const moves = new Map(
    repo.app.vault
      .getFiles()
      .filter(file => file.path.startsWith(`${root}/`))
      .map(file => [`${old}${file.path.slice(root.length)}`, file.path])
  );
  for (const file of repo.app.vault.getFiles()) {
    // A backup is a byte copy of a note: it stays as it was.
    if ((file.extension !== "md" && file.extension !== "canvas") || isNoteBackupPath(file.path)) continue;
    const repair =
      file.extension === "md"
        ? (text: string) => repairMovedLinks(text, moves)
        : (text: string) =>
            text.replace(/("file"\s*:\s*")([^"\\]+)"/g, (all: string, key: string, path: string) =>
              moves.has(path) ? `${key}${moves.get(path)}"` : all
            );
    // One note that cannot be read or written must not keep every card of the map closed.
    try {
      const before = await repo.app.vault.cachedRead(file);
      if (repair(before) !== before) await repo.app.vault.process(file, repair);
    } catch (error) {
      log(error);
    }
  }
}

export async function finishInterruptedMoves(repo: Ports, log: (error: unknown) => void): Promise<void> {
  const maps = await repo.readableMaps();
  for (const { file, map } of maps) {
    try {
      const old = await leftBehind(repo, file.path, map.nodes);
      if (old === null) continue;
      // The same cards in a second map: one folder is a copy of the other, and which of them the links meant cannot be
      // told. Nothing is touched; the old folder's name given back still opens everything.
      const ids = new Set(map.nodes.map(node => node.id));
      if (maps.some(other => other.file !== file && other.map.nodes.some(node => ids.has(node.id)))) {
        log(new Error(`${file.path}: its notes moved, but another map holds the same cards; left as it is`));
        continue;
      }
      const root = repo.topicRoot(file.path);
      const rebase = (path: string): string => {
        const next = path.startsWith(`${old}/`) ? `${root}${path.slice(old.length)}` : path;
        return repo.app.vault.getAbstractFileByPath(next) ? next : path;
      };
      // Before the map is told: closed again in here, the next start still finds the map behind and finishes.
      await relink(repo, old, root, log);
      await repo.updateMap(file.path, current => void rebaseMapNotePaths(current, rebase));
      const pairs = map.nodes.flatMap(node =>
        rebase(node.path) === node.path ? [] : [[node.path, rebase(node.path)]]
      );
      await repo.replaceSourcePaths(pairs as [string, string][]);
      await repo.rebuildDerivedData({ roots: [root] });
    } catch (error) {
      log(error);
    }
  }
}
