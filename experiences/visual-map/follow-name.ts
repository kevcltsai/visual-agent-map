import { TFile, type App } from "obsidian";
import { isDefaultNoteName, isNamedAfter } from "../../core/default-note-names";
import { t } from "../../i18n";
import type { MapDocument, MapNode } from "../../map-model";
import type { Repository } from "../../repository";
import type { Action } from "./session/map-session";

/** What letting a note's file follow its card's name needs. */
export interface FollowNameHost {
  repo: Repository;
  mapPath: string;
  /** Takes the map as saved, when it is still the open one. */
  adopt(map: MapDocument): void;
  /** Something works on this note by its path (research, a book being written): its file stays where it is. */
  busy(path: string): boolean;
}

/** The user's own notes that link to `path`, for which Obsidian would open its "Update links?" window in the middle of typing a name. */
function asksAboutLinks({ vault, metadataCache }: App, path: string): boolean {
  const { getConfig } = vault as unknown as { getConfig?: (key: string) => unknown };
  if (getConfig?.call(vault, "alwaysUpdateLinks") === true) return false;
  const links = metadataCache.resolvedLinks ?? {};
  return Object.keys(links).some(from => {
    if (!links[from][path]) return false;
    const linker = vault.getAbstractFileByPath(from);
    const own = linker instanceof TFile ? metadataCache.getFileCache(linker)?.frontmatter : undefined;
    return own?.["agent-map-node"] === undefined && own?.["visual-agent-map"] === undefined;
  });
}

/**
 * A card got another name: its note's file gets it too, so `[[name` finds it in the user's own notes. Only a file VAM named (「新卡片」, or
 * after the name the card had) follows; one the user named stays. A name that is taken gets a number. The step goes back with the name's
 * own undo; undefined when the file stays as it is. Inside the write queue.
 */
export async function followName(
  host: FollowNameHost,
  node: MapNode,
  was: string,
  title: string
): Promise<Action | undefined> {
  const { repo, mapPath } = host;
  const { app } = repo;
  const from = node.path;
  const file = app.vault.getAbstractFileByPath(from);
  if (!(file instanceof TFile) || !file.parent || !title.trim()) return undefined;
  if (!isDefaultNoteName(file.basename) && !isNamedAfter(file.basename, was)) return undefined;
  if (isNamedAfter(file.basename, title) || host.busy(from) || asksAboutLinks(app, from)) return undefined;
  const to = repo.unique(file.parent.path, title);
  const go = async (source: string, target: string, scope: Repository): Promise<void> => {
    if (host.busy(source) || !app.vault.getAbstractFileByPath(source) || app.vault.getAbstractFileByPath(target))
      throw new Error(t("error.map_transaction_stale"));
    const before = await scope.readMap(mapPath);
    await scope.moveExact(source, target);
    let saved: MapDocument;
    try {
      saved = await scope.updateMap(mapPath, map => {
        for (const item of map.nodes) if (item.path === source) item.path = target;
      });
    } catch (error) {
      await scope.moveExact(target, source);
      throw error;
    }
    repo.ownMoves?.inMap(before, saved, [[source, target]]);
    if (node.path === source) node.path = target;
    host.adopt(saved);
  };
  await go(from, to, repo);
  return { undo: scope => go(to, from, scope ?? repo), redo: scope => go(from, to, scope ?? repo) };
}
