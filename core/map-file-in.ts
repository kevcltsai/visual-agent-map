import { TFile, TFolder, type App } from "obsidian";
import { marker } from "./repository-frontmatter";

/** Whether the file says it is a mind map; its name does not tell, the user may have changed it. */
export const isMarkedMap = ({ metadataCache }: App, file: TFile): boolean =>
  file.extension === "md" && marker(metadataCache.getFileCache(file)?.frontmatter?.["visual-agent-map"]);

/** The map file directly in `root`: `Map.md`, else the one that says it is a mind map. */
export function mapFileIn(app: App, root: string): TFile | null {
  const usual = app.vault.getAbstractFileByPath(`${root}/Map.md`);
  if (usual instanceof TFile) return usual;
  const folder = app.vault.getAbstractFileByPath(root);
  if (!(folder instanceof TFolder)) return null;
  const maps = folder.children.filter((file): file is TFile => file instanceof TFile && isMarkedMap(app, file));
  return maps.sort((a, b) => a.path.localeCompare(b.path))[0] ?? null;
}

/** How many notes each topic folder holds in `Notes/`, folders inside it included; `files` is the caller's scan of the vault. */
export function noteCounts(files: readonly TFile[], roots: readonly string[]): Map<string, number> {
  const counts = new Map(roots.map(root => [root, 0]));
  if (!counts.size) return counts;
  for (const { path } of files) {
    for (let i = path.indexOf("/Notes/"); i >= 0; i = path.indexOf("/Notes/", i + 1)) {
      const count = counts.get(path.slice(0, i));
      if (count !== undefined) counts.set(path.slice(0, i), count + 1);
    }
  }
  return counts;
}
