import { FileSystemAdapter, TFolder, type App, type TFile } from "obsidian";
import { errorMessage } from "../../core/error-message";
import { BACKUP_ROOT, cardFolderOf, freeName, oldBackupFolders } from "../../core/note-backup-files";
import { moveUnseen, removeEmptyFolder } from "../../store-fs-adapter";
import type { NoteBackups } from "./note-backup";

/** So many files are moved together; then Obsidian, which hears of each, gets a moment to draw. */
const AT_ONCE = 100;

/** Runs `work` when Obsidian has read the links of every note: before that, a note that links to a file would not be seen. */
export function whenLinksRead(app: App, register: (stop: () => void) => void, work: () => void): void {
  const { metadataCache, vault } = app;
  const read = (): boolean => vault.getMarkdownFiles().every(file => file.path in metadataCache.resolvedLinks);
  if (read()) return work();
  const ref = metadataCache.on("resolved", () => {
    if (!read()) return;
    metadataCache.offref(ref);
    work();
  });
  register(() => metadataCache.offref(ref));
}

/** A name with a quotation mark or a backslash is written differently in JSON. */
const inJson = (text: string): string => JSON.stringify(text).slice(1, -1);

/** The versions the user has put to a use of their own: linked from a note, a canvas or a bookmark, named as a card's source, or open. They stay. */
export async function inUse(app: App, versions: readonly string[]): Promise<Set<string>> {
  const { vault, metadataCache, workspace } = app;
  const paths = new Set(versions);
  const used = new Set<string>();
  const folders = [...new Set(versions.map(path => path.slice(0, path.lastIndexOf("/"))))];
  const add = (path: unknown): void => {
    if (typeof path === "string" && paths.has(path)) used.add(path);
  };
  for (const [from, targets] of Object.entries(metadataCache.resolvedLinks))
    if (!paths.has(from)) for (const path of Object.keys(targets)) add(path);
  // A link to a file Obsidian does not show leads nowhere for it, and may name the file with or without its folder and ending.
  const byName = new Map<string, string[]>();
  for (const path of versions) {
    const name = path.slice(path.lastIndexOf("/") + 1, -".md".length);
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  for (const [from, targets] of Object.entries(metadataCache.unresolvedLinks))
    if (!paths.has(from))
      for (const link of Object.keys(targets))
        byName.get(link.slice(link.lastIndexOf("/") + 1).replace(/\.md$/, ""))?.forEach(add);
  for (const file of vault.getMarkdownFiles()) {
    if (paths.has(file.path)) continue;
    const front = metadataCache.getFileCache(file)?.frontmatter;
    for (const list of [front?.["source-notes"], front?.["reference-materials"]] as unknown[])
      if (Array.isArray(list)) list.forEach(add);
  }
  workspace.iterateAllLeaves(leaf => add((leaf.getViewState().state as { file?: unknown } | undefined)?.file));
  const texts = [
    ...vault.getFiles().flatMap(file => (["canvas", "base"].includes(file.extension) ? [file.path] : [])),
    `${vault.configDir}/bookmarks.json`
  ];
  for (const path of texts) {
    if (!(await vault.adapter.exists(path))) continue;
    const text = await vault.adapter.read(path);
    if (!folders.some(folder => text.includes(folder) || text.includes(inJson(folder)))) continue;
    for (const file of paths) if (text.includes(file) || text.includes(inJson(file))) used.add(file);
  }
  return used;
}

const same = (a: ArrayBuffer, b: ArrayBuffer): boolean => {
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)];
  return x.length === y.length && x.every((byte, i) => byte === y[i]);
};

/** A folder that held only what was moved goes; one with anything else in it stays. */
export async function dropEmpty({ vault: { adapter } }: App, folder: string): Promise<void> {
  if (!(await adapter.exists(folder))) return;
  const { files, folders } = await adapter.list(folder);
  const finder = `${folder}/.DS_Store`; // made by macOS in every folder that was looked at
  if (folders.length || files.some(file => file !== finder)) return;
  if (files.length) await adapter.remove(finder);
  await removeEmptyFolder(adapter as FileSystemAdapter, folder);
}

export interface BackupMove {
  moved: number;
  /** In use by the user; they stay where they are. */
  kept: number;
  /** Still at their old place, and tried again at the next start. */
  failed: number;
  why?: string;
}

/**
 * Moves the versions VAM saved up to 0.40.0 (in the note style folder, among the user's notes) to the folder Obsidian does not show.
 * Only files with the name VAM gives one. Each is moved in one step, so a stop halfway leaves every file at one place or the other, and
 * is compared with what it was. What cannot be moved stays, is still found, and is tried again at the next start. No file is ever deleted.
 */
export async function moveOldBackups(
  app: App,
  backups: NoteBackups,
  styleFolder: string,
  stopped: () => boolean
): Promise<BackupMove> {
  const result: BackupMove = { moved: 0, kept: 0, failed: 0 };
  const { adapter } = app.vault;
  const old = backups.oldFiles();
  if (!old.length || !(adapter instanceof FileSystemAdapter)) return result;
  const used = await inUse(
    app,
    old.map(file => file.path)
  );
  const namesIn = async (folder: string): Promise<Set<string>> => {
    if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
    return new Set((await adapter.list(folder)).files.map(path => path.slice(folder.length + 1).toLocaleLowerCase()));
  };
  /** The new places given out, in small letters: a file system may take two spellings for one name. */
  const given = new Set<string>();
  const move = async (file: TFile): Promise<void> => {
    const before = await adapter.readBinary(file.path);
    const folder = `${BACKUP_ROOT}/${cardFolderOf(new TextDecoder().decode(before))}`;
    const names = await namesIn(folder);
    const place = (name: string): string => `${folder}/${name}`.toLocaleLowerCase();
    const to = `${folder}/${freeName(file.name, { has: name => names.has(name) || given.has(place(name)) })}`;
    given.add(to.toLocaleLowerCase());
    if (await adapter.exists(to)) throw new Error(`${to} exists`);
    await moveUnseen(adapter, file.path, to);
    if (!same(before, await adapter.readBinary(to))) {
      await moveUnseen(adapter, to, file.path);
      throw new Error(`${file.path} changed while it was moved`);
    }
    backups.noteMoved(folder);
  };
  const free = old.filter(file => !used.has(file.path));
  result.kept = old.length - free.length;
  for (let at = 0; at < free.length; at += AT_ONCE) {
    if (stopped()) return result;
    await backups.alone(() =>
      Promise.all(
        free.slice(at, at + AT_ONCE).map(file =>
          move(file).then(
            () => result.moved++,
            (error: unknown) => {
              result.failed++;
              result.why ??= errorMessage(error);
            }
          )
        )
      )
    );
    await new Promise(resolve => window.setTimeout(resolve));
  }
  if (result.moved)
    for (const folder of oldBackupFolders(styleFolder)) {
      if (!(app.vault.getAbstractFileByPath(folder) instanceof TFolder)) continue;
      await dropEmpty(app, folder)
        .then(() => dropEmpty(app, folder.slice(0, folder.lastIndexOf("/"))))
        .catch(() => undefined); // an empty folder left behind harms nothing
    }
  return result;
}
