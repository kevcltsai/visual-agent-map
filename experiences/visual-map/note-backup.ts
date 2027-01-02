/**
 * The earlier versions of notes: a byte copy of a note before its text is replaced, kept until Obsidian is closed
 * (`note-version-clear.ts`). They live in a folder Obsidian does not show (`core/note-backup-files.ts`), so they never stand among the
 * user's own notes in search and link suggestions. Everything here goes through the file adapter: the vault does not know these files.
 */
import { presentPath } from "../../core/moved-paths";
import { TFile, TFolder, type App, type DataAdapter } from "obsidian";
import { backupNote, type BackupResult } from "../../ai/note-writeback";
import {
  BACKUP_ROOT,
  cardFolderOf,
  isLeftOver,
  newestFirst,
  NO_CARD,
  oldBackupFolders,
  sessionFolder,
  versionAt,
  VERSIONS_ROOT,
  type NoteVersion
} from "../../core/note-backup-files";

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const DEVICE_SLOT = "vam-device";
const OLD_SLOT = "vam-old-versions";
/** What the user said of the versions that piled up; "deleted": that is done, and what comes to stand there later was not asked about. */
export type OldVersionsAnswer = "keep" | "delete" | "deleted";
interface DeviceStorage {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
}

export class NoteBackups {
  /** The folders of cards that have a version, so a menu can tell at once. */
  private folders = new Set<string>();
  private device = "";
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

  /** A name for this computer, made once and kept on it: the vault may be open on another one at the same time. */
  get computer(): string {
    if (this.device) return this.device;
    const storage = this.plugin.app as DeviceStorage | undefined;
    const kept = storage?.loadLocalStorage?.(DEVICE_SLOT);
    if (typeof kept === "string" && /^[0-9a-f]{8}$/.test(kept)) return (this.device = kept);
    this.device = crypto.randomUUID().slice(0, 8);
    storage?.saveLocalStorage?.(DEVICE_SLOT, this.device);
    return this.device;
  }
  /** Kept on this computer: the user was asked about the versions that are on this one. Null: not asked, or not answered yet. */
  get answer(): OldVersionsAnswer | null {
    const kept = (this.plugin.app as DeviceStorage).loadLocalStorage?.(OLD_SLOT);
    return kept === "keep" || kept === "delete" || kept === "deleted" ? kept : null;
  }
  set answer(answer: OldVersionsAnswer) {
    (this.plugin.app as DeviceStorage).saveLocalStorage?.(OLD_SLOT, answer);
  }
  /** Where versions are saved now. It is the same until Obsidian is closed, also when VAM is turned off and on or updated meanwhile. */
  get now(): string {
    return sessionFolder(this.computer, Math.round(performance.timeOrigin));
  }

  /** Saves `content`; `{ ok: false }` (never a throw) means nothing was saved and the caller must not replace the note. */
  save(path: string, content: string): Promise<BackupResult> {
    return this.alone(async () => {
      const folder = `${this.now}/${cardFolderOf(content)}`;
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

  private async foldersIn(folder: string): Promise<string[]> {
    return (await this.files.exists(folder)) ? (await this.files.list(folder)).folders : [];
  }
  /** Reads which cards have a version. */
  load(): Promise<void> {
    return this.alone(async () => {
      const times = await this.foldersIn(VERSIONS_ROOT);
      this.folders = new Set((await Promise.all([BACKUP_ROOT, ...times].map(root => this.foldersIn(root)))).flat());
    });
  }
  /** The folders this computer left over: Obsidian ended before it could delete them. */
  async leftOver(): Promise<string[]> {
    return (await this.foldersIn(VERSIONS_ROOT)).filter(folder => isLeftOver(folder, this.computer, this.now));
  }
  /** Every version in `root` (one time Obsidian was open, or the folder of before); a file with a name VAM did not make is not one. */
  async under(root: string): Promise<string[]> {
    const cards = await this.foldersIn(root);
    return (await Promise.all(cards.map(folder => this.listed(folder)))).flat().map(({ path }) => path);
  }
  noteMoved(folder: string): void {
    this.folders.add(folder);
  }

  /** The name of the folder of this card's versions, or null when the file is no card. */
  private folderOf(path: string): string | null {
    const { vault, metadataCache } = this.plugin.app;
    const note = vault.getAbstractFileByPath(presentPath(vault, path));
    const front = note instanceof TFile ? metadataCache.getFileCache(note)?.frontmatter : undefined;
    const topic: unknown = front?.["topic-id"] ?? front?.["agent-map-id"];
    const node: unknown = front?.["node-id"];
    if (typeof topic !== "string" || typeof node !== "string") return null;
    return cardFolderOf(`---\ntopic-id: ${topic}\nnode-id: ${node}\n---\n`);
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
    const card = this.folderOf(path);
    return (
      card !== null &&
      (!!this.foldersOf(card).length || this.oldFiles().some(file => this.folderOf(file.path) === card))
    );
  }
  private foldersOf(card: string): string[] {
    return [...this.folders].filter(folder => nameOf(folder) === card);
  }
  private async listed(folder: string): Promise<NoteVersion[]> {
    if (!(await this.files.exists(folder))) return [];
    return (await this.files.list(folder)).files.flatMap(path => versionAt(path) ?? []);
  }
  private async ofCard(card: string): Promise<NoteVersion[]> {
    const old = this.oldFiles().filter(file => (this.folderOf(file.path) ?? NO_CARD) === card);
    const kept = await Promise.all(this.foldersOf(card).map(folder => this.listed(folder)));
    return [...kept.flat(), ...old.flatMap(file => versionAt(file.path) ?? [])].sort(newestFirst);
  }
  /** The earlier versions of this card, the newest first. */
  async of(path: string): Promise<NoteVersion[]> {
    const card = this.folderOf(path);
    return card === null ? [] : this.ofCard(card);
  }
  /** Every version there is, the newest first: also those of cards that are gone, of maps and of other notes. */
  async all(): Promise<NoteVersion[]> {
    await this.load();
    const kept = await Promise.all([...this.folders].map(folder => this.listed(folder)));
    return [...kept.flat(), ...this.oldFiles().flatMap(file => versionAt(file.path) ?? [])].sort(newestFirst);
  }
  /** The versions that belong with the one at `path`: the same card's, or the same note's when it is no card. */
  async beside(path: string): Promise<NoteVersion[]> {
    const card = cardFolderOf(await this.files.read(path));
    const versions = await this.ofCard(card);
    return card === NO_CARD ? versions.filter(({ title }) => title === versionAt(path)?.title) : versions;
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
