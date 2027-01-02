// Obsidian closed while a map's folder was being renamed: the folder and the notes have the new place, Map.md still names
// the old one, and no card would open. Put right at the next start.
import type { TFile } from "obsidian";
import type { MapDocument } from "../map-model";
import { rewriteLinkTargets, splitFrontmatter } from "./link-rewrite";
import { rebaseMapNotePaths } from "./repository-map-content";
import { frontmatter } from "./repository-frontmatter";

interface Ports {
  app: {
    vault: {
      getAbstractFileByPath(path: string): unknown;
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
    const at = node.path.indexOf("/Notes/");
    if (at < 0 || repo.hasNote(node.path)) continue;
    const old = node.path.slice(0, at);
    const here = `${root}${node.path.slice(at)}`;
    if (old === root || repo.app.vault.getAbstractFileByPath(old) || !repo.hasNote(here)) continue;
    if (frontmatter(await repo.app.vault.cachedRead(repo.file(here)))["node-id"] === node.id) return old;
  }
  return null;
}

/** The links to cards that the rename had not yet rewritten, in the notes of the cards: a map that keeps its card data derives none. */
async function relink(repo: Ports, old: string, moves: ReadonlyMap<string, string>): Promise<void> {
  const resolve = (link: string): string | undefined => {
    const path = link.endsWith(".md") ? link : `${link}.md`;
    return moves.has(path) ? path : undefined;
  };
  for (const path of moves.values()) {
    const file = repo.file(path);
    if (!(await repo.app.vault.cachedRead(file)).includes(`${old}/`)) continue;
    await repo.app.vault.process(file, text => {
      const { head, body } = splitFrontmatter(text);
      return head + rewriteLinkTargets(body, resolve, moves, path).text;
    });
  }
}

export async function finishInterruptedMoves(repo: Ports, log: (error: unknown) => void): Promise<void> {
  for (const { file, map } of await repo.readableMaps()) {
    try {
      const old = await leftBehind(repo, file.path, map.nodes);
      if (old === null) continue;
      const root = repo.topicRoot(file.path);
      const rebase = (path: string): string => {
        const next = path.startsWith(`${old}/`) ? `${root}${path.slice(old.length)}` : path;
        return repo.app.vault.getAbstractFileByPath(next) ? next : path;
      };
      await repo.updateMap(file.path, current => void rebaseMapNotePaths(current, rebase));
      const pairs = map.nodes.flatMap(node =>
        rebase(node.path) === node.path ? [] : [[node.path, rebase(node.path)]]
      );
      await repo.replaceSourcePaths(pairs as [string, string][]);
      await relink(repo, old, new Map(pairs as [string, string][]));
      await repo.rebuildDerivedData({ roots: [root] });
    } catch (error) {
      log(error);
    }
  }
}
