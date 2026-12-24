/**
 * The note backup service: copies a note byte for byte into the vault's backup folder (`<style folder>/<backup>/<notes>`).
 * One helper for the map view's write-back and the plugin (the picture-book runner and the notes apply), so a backup never
 * needs an open map tab.
 */
import { TFile, TFolder, type App, type Vault } from "obsidian";
import { backupNote, type BackupResult } from "../../ai/note-writeback";
import { CANONICAL_LANGUAGES } from "../../ai/note-style-file";
import { resolveBlockFolder } from "../../core/blocks/block-files";
import { translate, type UiLanguage } from "../../i18n";

const folderIn = (vault: Vault, path: string): TFolder | null => {
  const found = vault.getAbstractFileByPath(path);
  return found instanceof TFolder ? found : null;
};
function noteBackupFolder(vault: Vault, input: { styleFolder: string; language: UiLanguage }): string {
  const exists = (candidate: string): boolean => folderIn(vault, candidate) !== null;
  const backups = resolveBlockFolder(input.styleFolder, "backup", exists, input.language);
  const names = [...new Set(CANONICAL_LANGUAGES.map(code => translate(code, "ui.style_folder_backup_notes")))];
  const notes =
    names.find(name => exists(`${backups}/${name}`)) ?? translate(input.language, "ui.style_folder_backup_notes");
  return `${backups}/${notes}`;
}

/**
 * The newest earlier version of a card, or null. A backup is a byte copy, so it still says which card it is: found also after the card
 * was renamed, and on another computer.
 */
export function latestNoteBackup(
  app: Pick<App, "vault" | "metadataCache">,
  input: { styleFolder: string; language: UiLanguage; path: string }
): string | null {
  const cardOf = (file: TFile): string | null => {
    const front = app.metadataCache.getFileCache(file)?.frontmatter;
    const topic: unknown = front?.["topic-id"];
    const node: unknown = front?.["node-id"];
    return topic && node ? JSON.stringify([topic, node]) : null;
  };
  const note = app.vault.getAbstractFileByPath(input.path);
  const card = note instanceof TFile ? cardOf(note) : null;
  if (!card) return null;
  let newest: TFile | null = null;
  for (const file of folderIn(app.vault, noteBackupFolder(app.vault, input))?.children ?? [])
    if (file instanceof TFile && (!newest || file.stat.ctime > newest.stat.ctime) && cardOf(file) === card)
      newest = file;
  return newest?.path ?? null;
}

const creating = new WeakMap<Vault, Map<string, Promise<unknown>>>();
/** Cards of one run are backed up at the same moment: the folder is made once, and the others wait for it instead of failing. */
async function ensureFolder(vault: Vault, folder: string): Promise<void> {
  if (folderIn(vault, folder)) return;
  let busy = creating.get(vault);
  if (!busy) creating.set(vault, (busy = new Map<string, Promise<unknown>>()));
  let made = busy.get(folder);
  if (!made) {
    made = vault.createFolder(folder).finally(() => busy.delete(folder));
    busy.set(folder, made);
  }
  await made;
}

/** Backs `content` up; `{ ok: false }` (never a throw) means nothing was saved and the caller must not replace the note. */
export function backupNoteFile(
  vault: Vault,
  input: { styleFolder: string; language: UiLanguage; path: string; content: string }
): Promise<BackupResult> {
  const folderAt = (path: string): TFolder | null => folderIn(vault, path);
  return backupNote(
    {
      folderExists: async candidate => folderAt(candidate) !== null,
      list: async folder =>
        (folderAt(folder)?.children ?? []).filter(child => child instanceof TFile).map(child => child.name),
      createFolder: folder => ensureFolder(vault, folder),
      create: async (file, text) => {
        await vault.create(file, text);
      },
      read: async file => {
        const found = vault.getAbstractFileByPath(file);
        if (!(found instanceof TFile)) throw new Error(file);
        return vault.read(found);
      }
    },
    { notePath: input.path, content: input.content, folder: noteBackupFolder(vault, input), now: new Date() }
  ).catch(() => ({ ok: false as const }));
}
