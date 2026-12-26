import { blockFolderNames, noteBackupFolderNames } from "./blocks/block-files";
import { contentHash } from "./content-hash";

/**
 * Where the earlier versions of notes are kept: a folder whose name starts with a dot, which Obsidian does not list, search or suggest
 * links to. Not the plugin's own folder: that one is deleted with the plugin. One folder per card, so a card's versions are found without reading a file.
 */
export const BACKUP_ROOT = ".visual-agent-map/note-backups";
/** The folder of what is no card: a map, or a note of the user's that the AI chat changed. */
export const OTHER_BACKUPS = `${BACKUP_ROOT}/other`;

const PROPERTIES = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const idIn = (properties: string, key: string): string =>
  new RegExp(`^${key}:[ \\t]*(["']?)(.+?)\\1[ \\t]*\\r?$`, "m").exec(properties)?.[2] ?? "";
/** An id as part of a folder name; one that could not be a name (a hand-edited note) is hashed. */
const safeId = (id: string): string => (/^[\w-]{1,64}$/.test(id) ? id : contentHash(id));

/** The folder for the versions of the card this text is of (a backup is a byte copy, so it still says which card it is). */
export function backupFolderOf(content: string): string {
  const properties = PROPERTIES.exec(content)?.[1] ?? "";
  const topic = idIn(properties, "topic-id");
  const node = idIn(properties, "node-id");
  return topic && node ? `${BACKUP_ROOT}/${safeId(topic)} ${safeId(node)}` : OTHER_BACKUPS;
}

/** One earlier version, as its file name tells it. */
export interface NoteVersion {
  path: string;
  /** The note's name when it was saved. */
  title: string;
  saved: Date;
  /** Sorts versions by age: the time, then the number of one saved in the same second. */
  order: string;
}
const NAME = /^(.+) (\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2})(\d{2})(?: \((\d+)\))?\.md$/;
/** Null for a file whose name VAM did not make: that one is somebody else's. */
export function versionAt(path: string): NoteVersion | null {
  const found = NAME.exec(path.slice(path.lastIndexOf("/") + 1));
  if (!found) return null;
  const [year, month, day, hour, minute, second] = found.slice(2, 8).map(Number);
  const saved = new Date(year, month - 1, day, hour, minute, second);
  if (saved.getMonth() !== month - 1 || saved.getDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  return { path, title: found[1], saved, order: `${found.slice(2, 8).join("")} ${(found[8] ?? "0").padStart(6, "0")}` };
}
export const newestFirst = (a: NoteVersion, b: NoteVersion): number =>
  a.order < b.order ? 1 : a.order > b.order ? -1 : 0;

/** The folders up to 0.40.0 (`<style folder>/<Backups>/<Notes>`), in every spelling. */
export function oldBackupFolders(styleFolder: string): string[] {
  return blockFolderNames("backup").flatMap(backups =>
    noteBackupFolderNames().map(name => `${styleFolder}/${backups}/${name}`)
  );
}

/** `name` with a number no file in `taken` (lower case) has. */
export function freeName(name: string, taken: { has(name: string): boolean }): string {
  if (!taken.has(name.toLocaleLowerCase())) return name;
  const stem = name.replace(/(?: \(\d+\))?\.md$/, "");
  for (let n = 2; ; n++) if (!taken.has(`${stem} (${n}).md`.toLocaleLowerCase())) return `${stem} (${n}).md`;
}
