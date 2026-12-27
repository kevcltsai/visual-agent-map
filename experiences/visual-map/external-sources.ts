import { escapeRegExp } from "../../core/escape-regexp";
import { abortError as aborted } from "../../core/abort";
import {
  constants,
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { isAbsolute, join, normalize, parse, sep } from "node:path";
import { mapPool, NOTE_READS } from "../../core/map-pool";

/**
 * Folders outside the vault used as map data sources. The list lives only on this device, in one file in the OS
 * per-user app-data folder shared by every Obsidian instance on the computer (keyed by the vault's real path and the
 * map id); Obsidian's local storage is the fallback where that file cannot be used and the source of a one-time copy.
 * Never in the vault, data.json, Map.md, a prompt, a note, a log or a share file. Every read re-checks the
 * folder's real location; tasks and the UI only ever see the label (`name`, `name#2`, ...), never the path.
 */
export interface ExternalSource {
  path: string;
  label: string;
  /** The map got it when it was made (a remembered vault), nobody added it here: only what bears on the task is read from it. */
  auto?: true;
}

/** A larger note is skipped, by itself: the rest of the folder is read. There is no limit on how many notes or how deep. */
export const EXTERNAL_MAX_FILE_BYTES = 1024 * 1024;
/** Stands in for the source's root path wherever a read file's text repeats it. */
export const EXTERNAL_PATH_PLACEHOLDER = "[external folder]";

const STORAGE_PREFIX = "vam-map-external-sources:";
const storageKey = (mapId: string): string => `${STORAGE_PREFIX}${mapId}`;

interface LocalStorageApp {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
  vault?: { adapter?: { getBasePath?: () => unknown } };
}

const FILE_NAME = "external-sources.json";
let dirOverride: string | undefined;
/** Tests point the device file at a temp folder; `undefined` restores the OS location. */
export function setExternalSourcesDir(dir: string | undefined): void {
  dirOverride = dir;
}

export function deviceDir(): string {
  if (dirOverride) return dirOverride;
  const home = homedir();
  const os = platform();
  if (os === "darwin") return join(home, "Library", "Application Support", "visual-agent-map");
  if (os === "win32") return join(process.env.APPDATA || join(home, "AppData", "Roaming"), "visual-agent-map");
  return join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "visual-agent-map");
}

/** Device-file key for this vault and map; null where the vault has no real folder (mobile, tests with no vault). */
function deviceKey(app: object, mapId: string): string | null {
  try {
    const base = (app as LocalStorageApp).vault?.adapter?.getBasePath?.();
    if (typeof base !== "string" || !base) return null;
    return `${realpathSync.native(base)}\n${mapId}`;
  } catch {
    return null;
  }
}

/** The file's entries; unreadable or malformed content is an empty set. Never throws. */
function readDeviceEntries(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(deviceDir(), FILE_NAME), "utf8"));
    const entries = (parsed as { entries?: unknown } | null)?.entries;
    if (entries && typeof entries === "object" && !Array.isArray(entries)) return entries as Record<string, unknown>;
  } catch {
    /* missing or malformed: nothing stored yet */
  }
  return {};
}

/** Re-reads the file, sets one key, writes a temp file and renames it over the real one. False when it cannot. */
function writeDeviceEntry(key: string, value: unknown): boolean {
  const dir = deviceDir();
  const temp = join(dir, `${FILE_NAME}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* a folder we do not own keeps its mode */
    }
    const entries = readDeviceEntries();
    entries[key] = value;
    writeFileSync(temp, JSON.stringify({ version: 1, entries }), { mode: 0o600 });
    renameSync(temp, join(dir, FILE_NAME));
    return true;
  } catch {
    try {
      unlinkSync(temp);
    } catch {
      /* no temp file was left */
    }
    return false;
  }
}

function cleanSources(raw: unknown): ExternalSource[] {
  if (!Array.isArray(raw)) return [];
  const result: ExternalSource[] = [];
  const labels = new Set<string>();
  for (const item of raw) {
    const entry = item as { path?: unknown; label?: unknown; auto?: unknown } | null;
    if (!entry || typeof entry.path !== "string" || typeof entry.label !== "string") continue;
    if (!entry.path || !entry.label || labels.has(entry.label)) continue;
    labels.add(entry.label);
    result.push({ path: entry.path, label: entry.label, ...(entry.auto === true ? { auto: true as const } : {}) });
  }
  return result;
}

function loadLocal(app: object, mapId: string): unknown {
  try {
    return (app as LocalStorageApp).loadLocalStorage?.(storageKey(mapId));
  } catch {
    return null;
  }
}

/**
 * This map's external sources from the device file (shared by every Obsidian profile on this computer); anything
 * malformed is dropped. A vault+map the file does not know yet is copied once from local storage. Never throws.
 */
export function loadExternalSources(app: object, mapId: string | undefined): ExternalSource[] {
  if (!mapId) return [];
  const key = deviceKey(app, mapId);
  if (key === null) return cleanSources(loadLocal(app, mapId));
  const stored = readDeviceEntries()[key];
  if (Array.isArray(stored)) return cleanSources(stored);
  const migrated = cleanSources(loadLocal(app, mapId));
  if (migrated.length) writeDeviceEntry(key, migrated);
  return migrated;
}

export function saveExternalSources(app: object, mapId: string, sources: readonly ExternalSource[]): void {
  const list = cleanSources(sources);
  const key = deviceKey(app, mapId);
  // An empty list is stored as [] (not removed) so the old local-storage copy is not migrated back in.
  if (key !== null && writeDeviceEntry(key, list)) return;
  (app as LocalStorageApp).saveLocalStorage?.(storageKey(mapId), list.length ? list : null);
}

/** A folder used on some map of this vault. `newMaps`: another vault the user added since VAM says so; every new map starts with it. */
export interface RememberedSource extends Pick<ExternalSource, "path" | "label"> {
  newMaps?: true;
}

/** The vault's own list sits beside the lists of its maps, under a name no map id can be. */
const REMEMBERED = ":remembered";

/** The folders remembered for this vault, on this device only. The first time, those its maps already use: they are not put on new maps. */
export function rememberedSources(app: object): RememberedSource[] {
  const key = deviceKey(app, REMEMBERED);
  if (key === null) return [];
  const entries = readDeviceEntries();
  const stored = entries[key];
  if (Array.isArray(stored)) {
    const flags = new Set(
      (stored as { path?: unknown; newMaps?: unknown }[]).filter(item => item?.newMaps === true).map(item => item.path)
    );
    return cleanRemembered(stored).map(item => (flags.has(item.path) ? { ...item, newMaps: true as const } : item));
  }
  const vault = key.slice(0, -REMEMBERED.length);
  return cleanRemembered(
    Object.entries(entries).flatMap(([at, list]) =>
      at.startsWith(vault) && Array.isArray(list) ? (list as unknown[]) : []
    )
  );
}
/** One entry a folder; two folders of one name are both kept. */
function cleanRemembered(raw: readonly unknown[]): RememberedSource[] {
  const found = new Map<string, RememberedSource>();
  for (const item of raw)
    for (const { path } of cleanSources([item]))
      if (!found.has(path)) found.set(path, { path, label: parse(path).base || path });
  const used = new Set<string>();
  return [...found.values()].map(item => {
    const label = allocateExternalLabel(item.label, used);
    used.add(label);
    return { ...item, label };
  });
}
function saveRemembered(app: object, list: readonly RememberedSource[]): void {
  const key = deviceKey(app, REMEMBERED);
  if (key !== null) writeDeviceEntry(key, list);
}
function rememberSource(app: object, path: string, vault: boolean): void {
  const known = rememberedSources(app);
  const others = known.filter(item => item.path !== path);
  const was = known.find(item => item.path === path);
  saveRemembered(app, [
    ...others,
    { path, label: parse(path).base || path, ...(vault || was?.newMaps ? { newMaps: true as const } : {}) }
  ]);
}
/** New maps no longer start with it and the panel no longer offers it. Maps that have it keep it. */
export function forgetSource(app: object, path: string): void {
  saveRemembered(
    app,
    rememberedSources(app).filter(item => item.path !== path)
  );
}

/**
 * The folders a map starts with. A copy, or a branch made a map of its own, has what the map it came from has; any other new map the
 * remembered vaults. A map that already has a list keeps it.
 */
export function startExternalSources(app: object, mapId: string, fromMapId?: string): void {
  const key = deviceKey(app, mapId);
  if (key === null || Array.isArray(readDeviceEntries()[key])) return;
  const sources =
    fromMapId !== undefined
      ? loadExternalSources(app, fromMapId)
      : rememberedSources(app)
          .filter(item => item.newMaps)
          .map(({ path, label }) => ({ path, label, auto: true as const }));
  // An empty list of its own is written for a copy only: it says that nothing was to come along.
  if (sources.length || fromMapId !== undefined) writeDeviceEntry(key, sources);
}

/** First of `name`, `name#2`, `name#3`... that no label of this map uses. Assigned once; never recomputed. */
export function allocateExternalLabel(name: string, used: ReadonlySet<string>): string {
  if (!used.has(name)) return name;
  for (let n = 2; ; n++) if (!used.has(`${name}#${n}`)) return `${name}#${n}`;
}

export interface ExternalScope {
  /** Absolute filesystem path of the vault; without it nothing outside can be judged, so nothing is allowed. */
  vaultBase?: string;
  home?: string;
}

export type ExternalRejection =
  "relative" | "malformed" | "no-vault-path" | "missing" | "not-folder" | "root" | "home" | "vault" | "inside-vault";

export type ExternalCheck = { ok: true; real: string } | { ok: false; reason: ExternalRejection };

const within = (inner: string, outer: string): boolean =>
  inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

/** Pasted text to the path stored: trimmed, a trailing separator removed (never from a root). */
export function cleanExternalInput(input: string): string {
  const text = input.trim();
  const root = parse(text).root;
  let end = text.length;
  while (end > root.length && (text[end - 1] === "/" || text[end - 1] === "\\")) end--;
  return text.slice(0, end);
}

/**
 * Decides whether `input` may be a source. The scope test runs on the `realpath`, so a link at the folder itself or at
 * any parent that points to the filesystem root, the home folder or above, the vault or above, or inside the vault is
 * refused. Run it on every read too: nothing from an earlier check is trusted.
 */
export async function checkExternalRoot(input: string, scope: ExternalScope): Promise<ExternalCheck> {
  const text = cleanExternalInput(input);
  if (!text || !isAbsolute(text)) return { ok: false, reason: "relative" };
  if (text.includes("\0") || text.split(/[\\/]/).includes("..") || normalize(text) !== text)
    return { ok: false, reason: "malformed" };
  if (!scope.vaultBase) return { ok: false, reason: "no-vault-path" };
  let real: string;
  let vaultReal: string;
  try {
    real = await realpath(text);
    vaultReal = await realpath(scope.vaultBase);
  } catch {
    return { ok: false, reason: "missing" };
  }
  try {
    if (!(await lstat(real)).isDirectory()) return { ok: false, reason: "not-folder" };
  } catch {
    return { ok: false, reason: "missing" };
  }
  if (parse(real).root === real) return { ok: false, reason: "root" };
  const home = scope.home ?? homedir();
  let homeReal = home;
  try {
    homeReal = await realpath(home);
  } catch {
    /* an unresolvable home is compared as written */
  }
  if (within(homeReal, real)) return { ok: false, reason: "home" };
  if (within(vaultReal, real)) return { ok: false, reason: "vault" };
  if (within(real, vaultReal)) return { ok: false, reason: "inside-vault" };
  return { ok: true, real };
}

/** An Obsidian vault holds a settings folder; its name can be changed, so it is known by what Obsidian writes in it. */
async function isVaultFolder(real: string): Promise<boolean> {
  try {
    for (const entry of await readdir(real, { withFileTypes: true }))
      if (entry.isDirectory() && entry.name.startsWith(".")) {
        const inside = await readdir(join(real, entry.name)).catch((): string[] => []);
        if (inside.includes("app.json") || inside.includes("workspace.json")) return true;
      }
  } catch {
    /* not readable: the listing says so */
  }
  return false;
}

/** Why a source, or one note of it, is not read. Carries no path. */
export type ExternalUnreadableReason = "unreadable" | "too-large";
export class ExternalSourceError extends Error {
  constructor(readonly reason: ExternalUnreadableReason) {
    super(reason);
  }
}

const isMarkdown = (name: string): boolean => name.toLowerCase().endsWith(".md");

export interface ExternalFile {
  absolute: string;
  relative: string;
  size: number;
  /** Changes when the file does. */
  stamp: string;
  /** The time of the last change. */
  changed: number;
}
/** A note, or a folder (its name ends with `/`), that is left out while the rest is read. The name is relative to the source. */
export interface ExternalSkip {
  name: string;
  reason: ExternalUnreadableReason;
}
export interface ExternalListing {
  real: string;
  files: ExternalFile[];
  skipped: ExternalSkip[];
  /** The folder is an Obsidian vault of its own. */
  vault: boolean;
}

/**
 * The `.md` files of a source after a fresh range check: dot-folders skipped, links (files and folders) never followed. A note over
 * 1 MB, or a note or subfolder that cannot be opened, is left out by itself and named in `skipped`. Only a source that is gone, not
 * allowed or cannot be opened at all is refused, with an ExternalSourceError.
 */
export async function listExternalSource(
  source: ExternalSource,
  scope: ExternalScope,
  signal: AbortSignal
): Promise<ExternalListing> {
  const check = await checkExternalRoot(source.path, scope);
  if (!check.ok) throw new ExternalSourceError("unreadable");
  const files: ExternalFile[] = [];
  const skipped: ExternalSkip[] = [];
  // A list, not a call inside a call: a folder may be as deep as the disk allows. The last one in is the next one read.
  const waiting: { dir: string; relative: string }[] = [{ dir: check.real, relative: "" }];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { dir, relative } = next;
    if (signal.aborted) throw aborted();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      if (!relative) throw new ExternalSourceError("unreadable");
      skipped.push({ name: `${relative}/`, reason: "unreadable" });
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const folders: typeof waiting = [];
    const notes: { absolute: string; relative: string }[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".")) folders.push({ dir: join(dir, entry.name), relative: rel });
      } else if (entry.isFile() && isMarkdown(entry.name))
        notes.push({ absolute: join(dir, entry.name), relative: rel });
    }
    const infos = await mapPool(notes, NOTE_READS, async note => {
      if (signal.aborted) throw aborted();
      return lstat(note.absolute).then(
        info => ({
          size: info.size,
          changed: info.mtimeMs,
          stamp: `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
        }),
        () => null
      );
    });
    notes.forEach((note, index) => {
      const info = infos[index];
      if (info === null) skipped.push({ name: note.relative, reason: "unreadable" });
      else if (info.size > EXTERNAL_MAX_FILE_BYTES) skipped.push({ name: note.relative, reason: "too-large" });
      else files.push({ ...note, ...info });
    });
    waiting.push(...folders.reverse());
  }
  if (signal.aborted) throw aborted();
  return { real: check.real, files: inPathOrder(files), skipped, vault: await isVaultFolder(check.real) };
}

/** Folder by folder, name by name: the order the notes get their numbers in. */
function inPathOrder(files: readonly ExternalFile[]): ExternalFile[] {
  const parts = new Map(files.map(file => [file, file.relative.split("/")]));
  return [...files].sort((a, b) => {
    const [left, right] = [parts.get(a)!, parts.get(b)!];
    const at = left.findIndex((part, index) => part !== right[index]);
    return at < 0 ? 0 : left[at] < (right[at] ?? "") ? -1 : 1;
  });
}

/** Replaces every spelling of the source's root (as typed, real, and with the other slash) in file text. */
export function scrubExternalPaths(text: string, roots: readonly string[]): string {
  const spellings = new Set<string>();
  for (const root of roots) {
    if (!root) continue;
    spellings.add(root);
    spellings.add(root.replace(/\\/g, "/"));
    spellings.add(root.replace(/\//g, "\\"));
  }
  const ordered = [...spellings].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!ordered.length) return text;
  return text.replace(new RegExp(ordered.map(escapeRegExp).join("|"), "g"), EXTERNAL_PATH_PLACEHOLDER);
}

/** The file calls readExternalFile makes; a test replaces them to play a swap between two of the calls. */
export interface FileIo {
  realpath: typeof realpath;
  lstat: typeof lstat;
  stat: typeof stat;
  open: typeof open;
}
const DEFAULT_FILE_IO: FileIo = { realpath, lstat, stat, open };

/**
 * Reads one listed file without trusting the listing: its real path must still be inside the source, it is opened
 * with O_NOFOLLOW (a link swapped in since the listing is refused), and the same handle is checked (regular file, size)
 * and read, at most 1 MB + 1 byte. Where O_NOFOLLOW does not exist (Windows) an lstat check stands in for it.
 */
export async function readExternalFile(
  absolute: string,
  rootReal: string,
  io: FileIo = DEFAULT_FILE_IO
): Promise<string> {
  let handle;
  try {
    if (!within(await io.realpath(absolute), rootReal)) throw new ExternalSourceError("unreadable");
    const noFollow = constants.O_NOFOLLOW as number | undefined;
    if (noFollow === undefined && !(await io.lstat(absolute)).isFile()) throw new ExternalSourceError("unreadable");
    handle = await io.open(absolute, constants.O_RDONLY | (noFollow ?? 0));
    const info = await handle.stat();
    if (!info.isFile()) throw new ExternalSourceError("unreadable");
    // O_NOFOLLOW only covers the last path part. A parent swapped for a link before or during the open is caught here:
    // the path must still resolve inside the source, and to the very file the handle holds (same device and inode).
    const after = await io.realpath(absolute);
    if (!within(after, rootReal)) throw new ExternalSourceError("unreadable");
    const there = await io.stat(after);
    if (there.dev !== info.dev || there.ino !== info.ino) throw new ExternalSourceError("unreadable");
    if (info.size > EXTERNAL_MAX_FILE_BYTES) throw new ExternalSourceError("too-large");
    // As large as the note says it is, plus one byte that shows it grew meanwhile; then the most a note may hold.
    let buffer = new Uint8Array(info.size + 1);
    let length = 0;
    for (;;) {
      if (length === buffer.length) {
        if (length > EXTERNAL_MAX_FILE_BYTES) break;
        const larger = new Uint8Array(EXTERNAL_MAX_FILE_BYTES + 1);
        larger.set(buffer);
        buffer = larger;
      }
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > EXTERNAL_MAX_FILE_BYTES) throw new ExternalSourceError("too-large");
    return new TextDecoder("utf-8").decode(buffer.subarray(0, length));
  } catch (error) {
    throw error instanceof ExternalSourceError ? error : new ExternalSourceError("unreadable");
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** What the panel says of a source: how many notes it can read, which ones it skips, whether it is a vault; or why it cannot be read. */
export type ExternalStatus =
  { count: number; skipped: ExternalSkip[]; vault: boolean } | { unreadable: ExternalUnreadableReason };
export async function externalSourceStatus(
  source: ExternalSource,
  scope: ExternalScope,
  signal: AbortSignal
): Promise<ExternalStatus> {
  try {
    const { files, skipped, vault } = await listExternalSource(source, scope, signal);
    return { count: files.length, skipped, vault };
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "AbortError")) throw aborted();
    return { unreadable: error instanceof ExternalSourceError ? error.reason : "unreadable" };
  }
}

/**
 * Every root (as typed and real) of all the external sources of one map. A file of one source may quote another
 * source's path, so each file's text is scrubbed with this whole set.
 */
export async function externalScrubRoots(sources: readonly ExternalSource[]): Promise<string[]> {
  const roots = new Set<string>();
  for (const source of sources) {
    roots.add(source.path);
    const text = cleanExternalInput(source.path);
    if (text) roots.add(text);
    try {
      roots.add(await realpath(text));
    } catch {
      /* a folder that is gone has no other spelling to find */
    }
  }
  return [...roots];
}

/** Root paths of the given sources, as typed and real (best effort, synchronous); for the share leak gate. */
export function externalForbiddenPaths(sources: readonly ExternalSource[]): string[] {
  const paths = new Set<string>();
  for (const source of sources) {
    const text = cleanExternalInput(source.path);
    if (text) paths.add(text);
    try {
      paths.add(realpathSync(text));
    } catch {
      /* a folder that is gone has no other spelling to find */
    }
  }
  return [...paths];
}

export type AddExternalResult =
  | { ok: true; source: ExternalSource; sources: ExternalSource[] }
  | { ok: false; reason: ExternalRejection | "duplicate" };

/** Adds and removals of one map's list run one after another, so none of them writes from an older copy of the list. */
const commitQueues = new WeakMap<object, Map<string, Promise<unknown>>>();
function enqueueCommit<T>(app: object, mapId: string, task: () => Promise<T>): Promise<T> {
  const queues = commitQueues.get(app) ?? new Map<string, Promise<unknown>>();
  commitQueues.set(app, queues);
  const run = (queues.get(mapId) ?? Promise.resolve()).then(task, task);
  const tail = run.catch(() => undefined);
  queues.set(mapId, tail);
  void tail.then(() => {
    if (queues.get(mapId) === tail) queues.delete(mapId);
  });
  return run;
}

/**
 * Checks and stores one pasted folder for a map. The check can take a while, so the list is read only when the add
 * commits (inside the queue): the duplicate test, the label (unique among every label the map holds now) and the write
 * all use that fresh list. A source removed meanwhile stays removed; two adds at once both stay.
 */
export async function addExternalSource(
  app: object,
  mapId: string,
  input: string,
  scope: ExternalScope
): Promise<AddExternalResult> {
  const check = await checkExternalRoot(input, scope);
  if (!check.ok) return check;
  const text = cleanExternalInput(input);
  return enqueueCommit(app, mapId, async (): Promise<AddExternalResult> => {
    const existing = loadExternalSources(app, mapId);
    for (const item of existing) {
      let other = item.path;
      try {
        other = await realpath(item.path);
      } catch {
        /* compared as written */
      }
      if (item.path === text || other === check.real) return { ok: false, reason: "duplicate" };
    }
    const name = parse(text).base || parse(check.real).base;
    const label = allocateExternalLabel(name, new Set(existing.map(item => item.label)));
    const source = { path: text, label };
    const sources = [...existing, source];
    saveExternalSources(app, mapId, sources);
    const vault = await isVaultFolder(check.real);
    rememberSource(app, text, vault);
    return { ok: true, source, sources };
  });
}

/**
 * Removes the source the caller saw: label and stored path must both match the current list. A label that now belongs
 * to another folder (removed and re-added from another window) is left alone and reported as `removed: false`.
 */
export function removeExternalSource(
  app: object,
  mapId: string,
  expected: ExternalSource
): Promise<{ removed: boolean; sources: ExternalSource[] }> {
  return enqueueCommit(app, mapId, async () => {
    const current = loadExternalSources(app, mapId);
    const sources = current.filter(item => !(item.label === expected.label && item.path === expected.path));
    const removed = sources.length !== current.length;
    if (removed) saveExternalSources(app, mapId, sources);
    return { removed, sources };
  });
}
