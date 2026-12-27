import { TFile, type App } from "obsidian";
import type { MapDocument } from "../map-model";
import { figureFilesOf } from "./live-figure-files";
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
    const figure = figureFilesOf(from);
    const isFigure = figure && app.vault.getAbstractFileByPath(figure.code) instanceof TFile;
    /** Every file to copy, with its place when the picture is called `to`. */
    const filesAt = (to: string): Array<{ from: string; to: string }> => {
      const own = isFigure ? figureFilesOf(to)! : null;
      return [
        { from, to },
        ...(own ? (["dark", "code"] as const).map(part => ({ from: figure![part], to: own[part] })) : [])
      ];
    };
    const taken = (to: string): boolean => filesAt(to).some(pair => !!app.vault.getAbstractFileByPath(pair.to));
    let to = `${folder}/${name}`;
    for (let n = 1; taken(to); n++) to = `${folder}/${stem} ${n}${extension}`;
    for (const pair of filesAt(to)) {
      const source = app.vault.getAbstractFileByPath(pair.from);
      if (!(source instanceof TFile)) continue;
      await app.vault.createBinary(pair.to, await app.vault.readBinary(source));
      done.push(pair);
    }
  }
  return done;
}
