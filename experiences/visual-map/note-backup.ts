/**
 * The earlier versions of notes: a byte copy of a note before its text is replaced. They live in a folder Obsidian does not show
 * (`core/note-backup-files.ts`), so they never stand among the user's own notes in search and link suggestions. Everything here goes
 * through the file adapter: the vault does not know these files.
 */
import { TFile, TFolder, type App, type DataAdapter } from "obsidian";
import { backupNote, type BackupResult } from "../../ai/note-writeback";
import {
  backupFolderOf,
  BACKUP_ROOT,
  newestFirst,
  oldBackupFolders,
  OTHER_BACKUPS,
  versionAt,
  type NoteVersion
} from "../../core/note-backup-files";

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export class NoteBackups {
  /** The folders of cards that have a version, so a menu can tell at once. */
  private folders = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  /** `noteStyles`: up to 0.40.0 the versions were in the note style folder, and what could not be moved still is. */
  constructor(private readonly plugin: { app: App; noteStyles: { folder(): string } }) {}
  private get files(): DataAdapter {
    return this.plugin.app.vault.adapter;
  }
  /** One write into the folder at a time: two never take the same name, and none is written while an old one is moved in. */
  alone<T>(work: () => Promise<T>): Promise<T> {
    const done = this.queue.then(work);
    this.queue = done.catch(() => undefined);
    return done;
  }

  /** Saves `content`; `{ ok: false }` (never a throw) means nothing was saved and the caller must not replace the note. */
  save(path: string, content: string): Promise<BackupResult> {
    const folder = backupFolderOf(content);
    return this.alone(async () => {
      const saved = await backupNote(
        {
          folderExists: folder => this.files.exists(folder),
          list: async folder => (await this.files.list(folder)).files,
          createFolder: folder => this.files.mkdir(folder),
          create: (file, text) => this.files.write(file, text),
          read: file => this.files.read(file)
        },
        { notePath: path, content, folder, now: new Date() }
      );
      if (saved.ok) this.folders.add(folder);
      return saved;
    }).catch(() => ({ ok: false as const }));
  }

  /** Reads which cards have a version. */
  async load(): Promise<void> {
    const found = (await this.files.exists(BACKUP_ROOT)) ? (await this.files.list(BACKUP_ROOT)).folders : [];
    for (const folder of found) this.folders.add(folder);
  }
  noteMoved(folder: string): void {
    this.folders.add(folder);
  }

  /** The folder of this card's versions, or null when the file is no card. */
  private folderOf(path: string): string | null {
    const { vault, metadataCache } = this.plugin.app;
    const note = vault.getAbstractFileByPath(path);
    const front = note instanceof TFile ? metadataCache.getFileCache(note)?.frontmatter : undefined;
    const topic: unknown = front?.["topic-id"];
    const node: unknown = front?.["node-id"];
    if (typeof topic !== "string" || typeof node !== "string") return null;
    return backupFolderOf(`---\ntopic-id: ${topic}\nnode-id: ${node}\n---\n`);
  }
  /** The versions that still stand where Obsidian shows them. */
  oldFiles(): TFile[] {
    const { vault } = this.plugin.app;
    return oldBackupFolders(this.plugin.noteStyles.folder()).flatMap(folder => {
      const found = vault.getAbstractFileByPath(folder);
      return found instanceof TFolder
        ? found.children.filter((file): file is TFile => file instanceof TFile && versionAt(file.path) !== null)
        : [];
    });
  }
  /** Whether this card has an earlier version. */
  has(path: string): boolean {
    const folder = this.folderOf(path);
    return (
      folder !== null && (this.folders.has(folder) || this.oldFiles().some(file => this.folderOf(file.path) === folder))
    );
  }
  private async listed(folder: string): Promise<NoteVersion[]> {
    if (!(await this.files.exists(folder))) return [];
    return (await this.files.list(folder)).files.flatMap(path => versionAt(path) ?? []);
  }
  private async inFolder(folder: string): Promise<NoteVersion[]> {
    const old = this.oldFiles().filter(file => (this.folderOf(file.path) ?? OTHER_BACKUPS) === folder);
    return [...(await this.listed(folder)), ...old.flatMap(file => versionAt(file.path) ?? [])].sort(newestFirst);
  }
  /** The earlier versions of this card, the newest first. */
  async of(path: string): Promise<NoteVersion[]> {
    const folder = this.folderOf(path);
    return folder === null ? [] : this.inFolder(folder);
  }
  /** Every version there is, the newest first: also those of cards that are gone, of maps and of other notes. */
  async all(): Promise<NoteVersion[]> {
    await this.load();
    const kept = await Promise.all([...this.folders].map(folder => this.listed(folder)));
    return [...kept.flat(), ...this.oldFiles().flatMap(file => versionAt(file.path) ?? [])].sort(newestFirst);
  }
  /** The versions that belong with the one at `path`: the same card's, or the same note's when it is no card. */
  async beside(path: string): Promise<NoteVersion[]> {
    const folder = backupFolderOf(await this.files.read(path));
    const versions = await this.inFolder(folder);
    return folder === OTHER_BACKUPS ? versions.filter(({ title }) => title === versionAt(path)?.title) : versions;
  }
  /** Where the version is now that was at `path`: one kept in a list since before the move has its old place in it. */
  async find(path: string): Promise<string | null> {
    if (await this.files.exists(path)) return path;
    return (await this.all()).find(version => nameOf(version.path) === nameOf(path))?.path ?? null;
  }
  read(path: string): Promise<string> {
    return this.files.read(path);
  }
}
