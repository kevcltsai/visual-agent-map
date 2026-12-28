import { blockFolderNames, noteBackupFolderNames } from "./blocks/block-files";
import { contentHash } from "./content-hash";

/**
 * Where the earlier versions of notes are kept while Obsidian is open: a folder whose name starts with a dot, which Obsidian does not
 * list, search or suggest links to. In it one folder per time Obsidian was open (`sessionFolder`), and in that one folder per card, so a
 * card's versions are found without reading a file.
 */
export const VERSIONS_ROOT = ".visual-agent-map/note-versions";
/** Where the versions of before were kept, which were never deleted. Nothing is saved here any more; the user says what becomes of them. */
export const BACKUP_ROOT = ".visual-agent-map/note-backups";
/** The folder name of what is no card: a map, or a note of the user's that the AI chat changed. */
export const NO_CARD = "other";

/** The versions of one time Obsidian was open, on one computer: another one that shares the vault must not take them for left over. */
export const sessionFolder = (device: string, start: number): string => `${VERSIONS_ROOT}/${device}-${start}`;
/** Left over on this computer from a time Obsidian was open before. */
export const isLeftOver = (folder: string, device: string, now: string): boolean =>
  folder !== now &&
  folder.startsWith(`${VERSIONS_ROOT}/${device}-`) &&
  /^\d+$/.test(folder.slice(`${VERSIONS_ROOT}/${device}-`.length));

const PROPERTIES = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const idIn = (properties: string, key: string): string =>
  new RegExp(`^${key}:[ \\t]*(["']?)(.+?)\\1[ \\t]*\\r?$`, "m").exec(properties)?.[2] ?? "";
/** An id as part of a folder name; one that could not be a name (a hand-edited note) is hashed. */
const safeId = (id: string): string => (/^[\w-]{1,64}$/.test(id) ? id : contentHash(id));

/** The folder name for the versions of the card this text is of (a version is a byte copy, so it still says which card it is). */
export function cardFolderOf(content: string): string {
  const properties = PROPERTIES.exec(content)?.[1] ?? "";
  const topic = idIn(properties, "topic-id") || idIn(properties, "agent-map-id");
  const node = idIn(properties, "node-id");
  return topic && node ? `${safeId(topic)} ${safeId(node)}` : NO_CARD;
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
