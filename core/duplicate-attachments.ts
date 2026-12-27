import { TFile, type App } from "obsidian";
import type { MapDocument } from "../map-model";
import { figureBeside, figureFilesOf } from "./live-figure-files";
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
 * copy. A figure is copied with its dark picture and its code. A source that cannot be read throws: the caller cleans up what it made.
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
    const figure = figureBeside(app.vault, from);
    /** Every file to copy, with its place when the picture is called `to`. */
    const filesAt = (to: string): Array<{ source: TFile; to: string }> => {
      const own = figure && figureFilesOf(to)!;
      return [
        { source: file, to },
        ...(own ? [{ source: figure.code, to: own.code }] : []),
        ...(own && figure.dark ? [{ source: figure.dark, to: own.dark }] : [])
      ];
    };
    const taken = (to: string): boolean => {
      const own = figure && figureFilesOf(to)!;
      return [to, ...(own ? [own.code, own.dark] : [])].some(path => !!app.vault.getAbstractFileByPath(path));
    };
    let to = `${folder}/${name}`;
    for (let n = 1; taken(to); n++) to = `${folder}/${stem} ${n}${extension}`;
    for (const { source, to: place } of filesAt(to)) {
      await app.vault.createBinary(place, await app.vault.readBinary(source));
      done.push({ from: source.path, to: place });
    }
  }
  return done;
}
