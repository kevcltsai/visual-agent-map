import type { App } from "obsidian";
import { errorMessage } from "../../core/error-message";
import { BACKUP_ROOT, oldBackupFolders, versionAt, VERSIONS_ROOT } from "../../core/note-backup-files";
import type { NoteBackups } from "./note-backup";
import { dropEmpty, inUse } from "./note-backup-move";

/** The folder both kinds are in. */
const HIDDEN = VERSIONS_ROOT.slice(0, VERSIONS_ROOT.indexOf("/"));
/** So many files are deleted together; then Obsidian gets a moment to draw. */
const AT_ONCE = 100;

export interface Cleared {
  deleted: number;
  /** Still there, and tried again at the next start. */
  failed: number;
  why?: string;
}

/**
 * Deletes these versions: only files with the name VAM gives one, and none the user has linked to, bookmarked or put in a canvas. Not into
 * the trash: they are many, and nobody chose to look at them there. Stopped halfway, the next start does the rest.
 */
async function deleteVersions(app: App, paths: readonly string[], stopped: () => boolean): Promise<Cleared> {
  const { adapter } = app.vault;
  const result: Cleared = { deleted: 0, failed: 0 };
  const versions = paths.filter(path => versionAt(path) !== null);
  if (!versions.length) return result;
  const used = await inUse(app, versions);
  const free = versions.filter(path => !used.has(path));
  for (let at = 0; at < free.length && !stopped(); at += AT_ONCE) {
    await Promise.all(
      free.slice(at, at + AT_ONCE).map(path =>
        adapter.remove(path).then(
          () => result.deleted++,
          (error: unknown) => {
            result.failed++;
            result.why ??= errorMessage(error);
          }
        )
      )
    );
    await new Promise(resolve => window.setTimeout(resolve));
  }
  return result;
}

/** The folders of cards under `root`, then `root` itself, each only when nothing is in it any more. */
async function dropFolders(app: App, root: string): Promise<void> {
  const { adapter } = app.vault;
  if (!(await adapter.exists(root))) return;
  for (const folder of (await adapter.list(root)).folders) await quietly(dropEmpty(app, folder));
  await dropEmpty(app, root);
}
/** An empty folder left behind harms nothing. */
const quietly = (work: Promise<void>): Promise<void> => work.catch(() => undefined);

/** Deletes the versions of these times Obsidian was open (`NoteBackups.now`, `NoteBackups.leftOver`). */
export function clearVersions(
  app: App,
  backups: NoteBackups,
  times: readonly string[],
  stopped: () => boolean
): Promise<Cleared> {
  return backups.alone(async () => {
    const paths = (await Promise.all(times.map(time => backups.under(time)))).flat();
    const cleared = await deleteVersions(app, paths, stopped);
    for (const time of times) await quietly(dropFolders(app, time));
    await quietly(dropEmpty(app, VERSIONS_ROOT));
    await quietly(dropEmpty(app, HIDDEN));
    return cleared;
  });
}

/** What piled up while VAM never deleted a version, wherever it is; those the user has put to a use of their own are not counted. */
export async function piledUp(app: App, backups: NoteBackups): Promise<string[]> {
  // Obsidian hears a moment later of what was just moved out of its sight.
  const there = await Promise.all(
    backups.oldFiles().map(async ({ path }) => ((await app.vault.adapter.exists(path)) ? [path] : []))
  );
  const paths = [...(await backups.under(BACKUP_ROOT)), ...there.flat()];
  const used = await inUse(app, paths);
  return paths.filter(path => !used.has(path));
}
/** Deletes what piled up, after the user said so. */
export async function clearPiledUp(
  app: App,
  backups: NoteBackups,
  styleFolder: string,
  stopped: () => boolean
): Promise<Cleared> {
  const cleared = await backups.alone(async () => {
    const done = await deleteVersions(app, await piledUp(app, backups), stopped);
    await quietly(dropFolders(app, BACKUP_ROOT));
    await quietly(dropEmpty(app, HIDDEN));
    return done;
  });
  for (const folder of oldBackupFolders(styleFolder))
    await quietly(dropEmpty(app, folder).then(() => dropEmpty(app, folder.slice(0, folder.lastIndexOf("/")))));
  await backups.load();
  return cleared;
}
