import { TFile } from "obsidian";
import type { Repository } from "../../repository";
import { mapAttachmentPaths } from "../../core/duplicate-attachments";
import { figureBeside, lightOf } from "../../core/live-figure-files";
import { mapPool, NOTE_READS } from "../../core/map-pool";
import { managedMapContainers } from "../../core/repository-settings";

const PICTURES = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp"]);
/** Files of a vault that can name a picture: notes, canvases, bases, records of a chat, exported pages. */
const TEXTS = new Set(["md", "canvas", "base", "json", "jsonl", "txt", "html", "htm", "css", "svg", "excalidraw"]);

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
/** A name can be written with %20, with &amp;, in another case, or broken over two lines by a property: all of them read alike here. */
const plain = (value: string): string =>
  value
    .replace(/(?:%[0-9a-f]{2})+/gi, decoded)
    .replace(/&amp;/gi, "&")
    .replace(/[\s\\]+/g, "")
    .normalize("NFC")
    .toLowerCase();

/** The pictures in the `Attachments` folder of a map: where VAM puts them, so a picture of the user's from elsewhere is never listed. */
async function mapPictures(repo: Repository): Promise<TFile[]> {
  const containers = managedMapContainers(repo.settings);
  const roots = new Set((await repo.mapFiles()).map(file => repo.topicRoot(file.path)));
  return repo.app.vault.getFiles().filter(({ path, extension }) => {
    // No note names the dark picture of a figure: it stays and goes with the picture it belongs to.
    const light = lightOf(path);
    if (light && repo.app.vault.getAbstractFileByPath(light) && figureBeside(repo.app.vault, light)) return false;
    const at = path.indexOf("/Attachments/");
    if (at < 0 || !PICTURES.has(extension.toLowerCase())) return false;
    const root = path.slice(0, at);
    return roots.has(root) || containers.includes(root.slice(0, root.lastIndexOf("/")));
  });
}

/**
 * The pictures of the maps that nothing in the vault names any more, largest first. Any mention of the file name counts as a use, so a
 * picture is rather left out of the list than wrongly put on it. Throws when a file cannot be read: what it uses is then unknown.
 */
export async function unusedPictures(repo: Repository, among?: ReadonlySet<string>): Promise<TFile[]> {
  const { vault } = repo.app;
  const left = new Map<string, { file: TFile; names: string[] }>();
  for (const file of await mapPictures(repo))
    if (!among || among.has(file.path)) {
      // Either picture of a figure being named keeps the figure.
      const dark = figureBeside(vault, file.path)?.dark;
      left.set(file.path, { file, names: [file, ...(dark ? [dark] : [])].map(one => plain(one.name)) });
    }
  if (!left.size) return [];
  for (const { map } of await repo.readableMaps())
    for (const path of mapAttachmentPaths(repo.app, map)) left.delete(path);
  const texts = vault.getFiles().filter(file => TEXTS.has(file.extension.toLowerCase()));
  await mapPool(texts, NOTE_READS, async file => {
    if (!left.size) return;
    const text = plain(await vault.cachedRead(file));
    for (const [path, { names }] of left)
      if (path !== file.path && names.some(name => text.includes(name))) left.delete(path);
  });
  return [...left.values()].map(item => item.file).sort((a, b) => b.stat.size - a.stat.size);
}
