import { type App, TFile, TFolder } from "obsidian";
import type { MapDocument } from "../../../map-model";
import { isManagedMapPath, type Repository } from "../../../repository";
import { t } from "../../../i18n";
import { visibleKnowledgeRefs } from "../knowledge-refs";
import type { MapSource } from "../map-sources";
import { cardVault, takeAway } from "../../../core/card-vault";

export interface TrashedFile {
  path: string;
  content: string;
}

/** The card notes that belong to this map alone, and how many another map needs too. */
export interface OwnNotes {
  own: string[];
  shared: number;
}

/** Null when a map of the vault cannot be read: whether it uses one of the notes is then unknown. */
export async function ownNotesOf(repo: Repository, mapPath: string, map: MapDocument): Promise<OwnNotes | null> {
  const { readable, skippedRoots } = await repo.scanMaps();
  if (skippedRoots.length) return null;
  // A Map.md that lost even its frontmatter is no map to the scan.
  const read = new Set(readable.map(({ file }) => file.path));
  const isMap = (path: string): boolean => path.endsWith("/Map.md") && isManagedMapPath(repo.settings, path);
  if (repo.app.vault.getMarkdownFiles().some(file => isMap(file.path) && !read.has(file.path))) return null;
  const others = readable.filter(({ file }) => file.path !== mapPath).map(item => item.map);
  const listed = new Set(others.flatMap(other => other.nodes.map(node => node.path)));
  const cited = new Set(
    others.flatMap(other =>
      visibleKnowledgeRefs(other)
        .filter(ref => ref.mapId === map.id)
        .map(ref => ref.nodeId)
    )
  );
  // A data source of another map is read by its AI work: the note itself, a folder it is in, or this whole map.
  const sources: MapSource[] = [];
  for (const { file } of readable) {
    if (file.path === mapPath) continue;
    const read = await repo.readMapSources(file.path).catch(() => null);
    if (!read) return null;
    sources.push(...read);
  }
  const isSource = (path: string): boolean =>
    sources.some(source =>
      source.kind === "folder"
        ? path.startsWith(`${source.path}/`)
        : source.path === (source.kind === "map" ? mapPath : path)
    );
  const cards = map.nodes.filter(node => repo.hasNote(node.path));
  const own = cards.filter(node => !listed.has(node.path) && !cited.has(node.id) && !isSource(node.path));
  return { own: [...new Set(own.map(node => node.path))], shared: cards.length - own.length };
}

/**
 * Moves a file to the trash, or fails: Obsidian only shows a message when the system refuses a file (a name too long for its trash), and
 * the caller would take a file that is still there for gone. Someone who set Obsidian to delete for good still gets it in the vault's own
 * trash here.
 */
export async function toTrash(app: App, file: TFile | TFolder): Promise<void> {
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  // The dialog promises a trash and that setting has none, so the file goes to the vault's own .trash folder.
  if (vault.getConfig?.("trashOption") === "none")
    await takeAway(app, file, () => app.vault.adapter.trashLocal(file.path));
  else await app.fileManager.trashFile(file);
  if (await app.vault.adapter.exists(file.path)) throw new Error(t("error.trash_refused_0", file.name));
}

/** Trashes these files, each added to `gone` with its text as it goes, so a failure half-way can be put back. */
export async function trashNotes(app: App, paths: readonly string[], gone: TrashedFile[]): Promise<void> {
  for (const path of paths) {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) continue;
    const content = await cardVault(app).read(file);
    await toTrash(app, file);
    gone.push({ path, content });
  }
}

/** Puts trashed notes back, in the folders they were in. Each one written leaves `gone`. */
export async function putBack(app: App, gone: TrashedFile[]): Promise<void> {
  while (gone.length) {
    const { path, content } = gone[gone.length - 1];
    await ensureFolderOf(app, path);
    await app.vault.create(path, content);
    gone.pop();
  }
}

export async function ensureFolderOf(app: App, path: string): Promise<void> {
  const parts = path.split("/").slice(0, -1);
  for (let at = 1; at <= parts.length; at++) {
    const folder = parts.slice(0, at).join("/");
    if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
  }
}

/** Trashes the folder of a deleted map when no file is left in it, hidden ones included. True when it is gone. */
export async function trashEmptyFolder(app: App, repo: Repository, mapPath: string): Promise<boolean> {
  if (!isManagedMapPath(repo.settings, mapPath)) return true;
  const root = repo.topicRoot(mapPath);
  const folder = app.vault.getAbstractFileByPath(root);
  if (!(folder instanceof TFolder)) return true;
  const empty = async (path: string): Promise<boolean> => {
    const { files, folders } = await app.vault.adapter.list(path);
    if (files.length) return false;
    for (const child of folders) if (!(await empty(child))) return false;
    return true;
  };
  if (!(await empty(root))) return false;
  await toTrash(app, folder);
  return true;
}
