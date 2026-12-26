import type { App } from "obsidian";
import { formatDate, formatTime } from "../../ai/note-writeback";
import { freeName } from "../../core/note-backup-files";
import { writePool } from "../../core/map-pool";
import { t } from "../../i18n";
import { dropEmpty } from "./note-backup-move";

/** Where the copies are put together, out of Obsidian's sight, before they go to the trash as one folder. */
const DELETED_ROOT = ".visual-agent-map/deleted";
const WRITES = 8;

/**
 * Puts a copy of notes whose text the user deletes into the trash, as deleting a file in Obsidian does: their earlier versions go when
 * Obsidian is closed, and what the user wrote must still be found after that. One folder for all of them, in the trash the user chose in
 * Obsidian; "delete for good" is not followed here, since the files themselves stay. Throws when a copy could not be made: then nothing may be deleted.
 */
export async function copyToTrash(app: App, notes: ReadonlyArray<{ path: string; before: string }>): Promise<void> {
  if (!notes.length) return;
  const { adapter } = app.vault;
  const now = new Date();
  const folder = `${DELETED_ROOT}/${t("ui.deleted_notes_folder_0", `${formatDate(now)} ${formatTime(now)}`)}`;
  for (const at of [DELETED_ROOT.slice(0, DELETED_ROOT.indexOf("/")), DELETED_ROOT, folder])
    if (!(await adapter.exists(at))) await adapter.mkdir(at);
  const taken = new Set(
    (await adapter.list(folder)).files.map(path => path.slice(folder.length + 1).toLocaleLowerCase())
  );
  const files = notes.map(({ path, before }) => {
    const name = freeName(path.slice(path.lastIndexOf("/") + 1), taken);
    taken.add(name.toLocaleLowerCase());
    return { path: `${folder}/${name}`, before };
  });
  try {
    await writePool(files, WRITES, ({ path, before }) => adapter.write(path, before));
    const { getConfig } = app.vault as { getConfig?: (key: string) => unknown };
    const own = getConfig?.call(app.vault, "trashOption") === "local";
    if (own || !(await adapter.trashSystem(folder))) await adapter.trashLocal(folder);
  } catch (error) {
    for (const { path } of files) await adapter.remove(path).catch(() => undefined);
    await dropEmpty(app, folder).catch(() => undefined);
    throw error;
  }
  await dropEmpty(app, DELETED_ROOT).catch(() => undefined); // an empty folder left behind harms nothing
}
