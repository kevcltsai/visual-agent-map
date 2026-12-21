import { TFile, type App } from "obsidian";
import type { MapDocument } from "../map-model";
import { baseName } from "./repository-paths";

/** The attachment files a map's canvas items point at (pictures and annotated images) that exist in the vault, each once. */
export function mapAttachmentPaths(app: App, map: Pick<MapDocument, "canvasItems">): string[] {
  const found = new Set<string>();
  for (const item of map.canvasItems ?? []) {
    if (item.kind !== "image" && item.kind !== "annotated-image") continue;
    const path = (item as { path?: unknown }).path;
    if (typeof path === "string" && app.vault.getAbstractFileByPath(path) instanceof TFile) found.add(path);
  }
  return [...found];
}

/**
 * Copies attachment files into `<root>/Attachments`, under the same names (" 1", " 2" … on a clash); returns each source path with its
 * copy. A source that cannot be read throws: the caller cleans up what it made.
 */
export async function copyAttachments(
  app: App,
  root: string,
  sources: readonly string[]
): Promise<Array<{ from: string; to: string }>> {
  const done: Array<{ from: string; to: string }> = [];
  if (!sources.length) return done;
  const folder = `${root}/Attachments`;
  if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
  for (const from of sources) {
    const file = app.vault.getAbstractFileByPath(from);
    if (!(file instanceof TFile)) continue;
    const name = baseName(from),
      dot = name.lastIndexOf("."),
      [stem, extension] = dot <= 0 ? [name, ""] : [name.slice(0, dot), name.slice(dot)];
    let to = `${folder}/${name}`;
    for (let n = 1; app.vault.getAbstractFileByPath(to); n++) to = `${folder}/${stem} ${n}${extension}`;
    await app.vault.createBinary(to, await app.vault.readBinary(file));
    done.push({ from, to });
  }
  return done;
}
