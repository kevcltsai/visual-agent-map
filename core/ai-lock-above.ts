import { App, TFile } from "obsidian";
import { movedPaths } from "./moved-paths";
import type { MapDocument } from "../map-model";
import { readAiLocked } from "../note-values";
import { cardVault } from "./card-vault";
import { managedNodeIds } from "./ai-lock";
import { frontmatter } from "./repository-frontmatter";

/** True when a card above the card of this note is AI locked: the lock holds for everything under a locked card. */
export async function cardLockedAbove(
  app: App,
  readMap: (path: string) => Promise<MapDocument>,
  path: string
): Promise<boolean> {
  // The map is the Map.md of a folder above the note: found by path, so a broken note elsewhere stops nothing.
  for (let folder = path; folder.includes("/");) {
    folder = folder.slice(0, folder.lastIndexOf("/"));
    const file = app.vault.getAbstractFileByPath(`${folder}/Map.md`);
    if (!(file instanceof TFile)) continue;
    let map: MapDocument;
    try {
      map = await readMap(file.path);
    } catch {
      continue;
    }
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const managed = managedNodeIds(map);
    const seen = new Set<string>();
    let up = byId.get(map.nodes.find(node => movedPaths.same(node.path, path))?.parentId ?? "");
    for (; up && !seen.has(up.id); up = byId.get(up.parentId ?? "")) {
      seen.add(up.id);
      if (managed.has(up.id)) return true;
      const above = app.vault.getAbstractFileByPath(up.path);
      if (!(above instanceof TFile)) continue;
      try {
        if (readAiLocked(frontmatter(await cardVault(app).cachedRead(above)))) return true;
      } catch {
        /* Properties that do not parse read as unlocked, as on the card itself. */
      }
    }
  }
  return false;
}
