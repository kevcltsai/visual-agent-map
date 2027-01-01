/**
 * The vaults of this computer and the files in one of them. An export may write outside the open vault, so every path is checked against
 * the vault's real folder, a file that is there is never written over, and what changes is written beside it first.
 */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  stat,
  unlink
} from "node:fs/promises";
import { homedir, platform } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { linkPath } from "./compare";
import { nameKey } from "./names";

export interface VaultPlace {
  name: string;
  root: string;
}
interface Electron {
  remote?: {
    app?: { getPath?(name: "userData"): string };
    dialog?: { showOpenDialog?(options: object): Promise<{ canceled: boolean; filePaths: string[] }> };
  };
}
function electron(): Electron | undefined {
  try {
    return (window as unknown as { require?(name: string): Electron }).require?.("electron");
  } catch {
    return undefined;
  }
}

/** The folder Obsidian keeps its own files of this computer in; asked of the app, else where each system puts it. */
function obsidianFolder(): string {
  const told = electron()?.remote?.app?.getPath?.("userData");
  if (told) return told;
  const home = homedir();
  const os = platform();
  if (os === "darwin") return join(home, "Library", "Application Support", "obsidian");
  if (os === "win32") return join(process.env.APPDATA || join(home, "AppData", "Roaming"), "obsidian");
  return join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "obsidian");
}

/**
 * The vaults Obsidian knows, the last opened first, read from its own list. It is not a documented file: where it gives nothing,
 * the user picks a folder.
 */
export async function knownVaults(folder = obsidianFolder()): Promise<VaultPlace[]> {
  let list: unknown;
  try {
    list = (JSON.parse(await readFile(join(folder, "obsidian.json"), "utf8")) as { vaults?: unknown } | null)?.vaults;
  } catch {
    return [];
  }
  if (!list || typeof list !== "object") return [];
  const found = Object.values(list as Record<string, { path?: unknown; ts?: unknown } | null>)
    .filter((item): item is { path: string; ts?: unknown } => typeof item?.path === "string")
    .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
  const places = await Promise.all(found.map(({ path }) => vaultAt(path)));
  return places.filter((place): place is VaultPlace => !!place);
}

/**
 * Where Obsidian keeps the settings of the vault in this folder: a hidden folder, whose name the user can change on each device.
 * Of several, the one Obsidian wrote to last.
 */
async function settingsFolder(root: string): Promise<string | undefined> {
  let last: { path: string; time: number } | undefined;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.name.startsWith(".")) continue;
    const path = join(root, entry.name);
    for (const file of ["workspace.json", "app.json"]) {
      const time = await stat(join(path, file)).then(
        found => found.mtimeMs,
        () => -1
      );
      if (time > (last?.time ?? -1)) last = { path, time };
    }
  }
  return last?.path;
}

/** The vault in this folder; undefined when it is none or is not there now. */
export async function vaultAt(folder: string): Promise<VaultPlace | undefined> {
  try {
    const root = await realpath(folder);
    return (await settingsFolder(root)) === undefined ? undefined : { name: basename(root), root };
  } catch {
    return undefined;
  }
}

/** The system's window to pick a folder; undefined when it was closed. */
export async function pickFolder(title: string): Promise<string | undefined> {
  const answer = await electron()?.remote?.dialog?.showOpenDialog?.({ title, properties: ["openDirectory"] });
  return answer?.canceled ? undefined : answer?.filePaths[0];
}

/** Obsidian's own settings of a vault that a note written there has to follow. */
interface VaultSettings {
  attachmentFolderPath?: string;
  useMarkdownLinks?: boolean;
  showInlineTitle?: boolean;
}

/** How far the clock of a disk may be behind this computer's, in ms. */
const CLOCK = 5000;

export class VaultFiles {
  /** Every file by the key of its name, with its paths from the root. */
  private readonly names = new Map<string, string[]>();
  readonly folders: string[] = [];
  private constructor(
    readonly place: VaultPlace,
    private readonly settings: VaultSettings
  ) {}

  static async open(place: VaultPlace): Promise<VaultFiles> {
    let settings: VaultSettings = {};
    try {
      settings =
        (JSON.parse(
          await readFile(join((await settingsFolder(place.root)) ?? place.root, "app.json"), "utf8")
        ) as VaultSettings) ?? {};
    } catch {
      // A vault nobody changed a setting of has no such file.
    }
    const files = new VaultFiles(place, settings);
    await files.scan();
    return files;
  }
  /** Reads the names again: the user goes on working in that vault. */
  async scan(): Promise<void> {
    this.names.clear();
    this.folders.length = 0;
    await this.walk("");
    this.folders.sort((a, b) => a.localeCompare(b));
  }
  /** Fails when the vault is not there now: a disk that was taken out looks as if every file of it were gone. */
  async mustBeThere(): Promise<void> {
    if (!(await vaultAt(this.place.root))) throw Object.assign(new Error("the vault is gone"), { code: "ENODEV" });
  }
  private async walk(folder: string): Promise<void> {
    const entries = await readdir(join(this.place.root, folder), { withFileTypes: true });
    const below: string[] = [];
    for (const entry of entries) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      // A file that iCloud keeps in the cloud stands there as ".name.icloud": its name is taken all the same.
      const cloud = /^\.(.+)\.icloud$/.exec(entry.name)?.[1];
      if (cloud) this.know(folder ? `${folder}/${cloud}` : cloud);
      else if (entry.name.startsWith(".")) continue;
      else if (entry.isDirectory()) below.push(path);
      else this.know(path);
    }
    this.folders.push(...below);
    for (const path of below) await this.walk(path);
  }
  private know(path: string): void {
    const key = nameKey(basename(path));
    const paths = this.names.get(key);
    if (!paths) this.names.set(key, [path]);
    else if (!paths.includes(path)) paths.push(path);
  }
  get markdownLinks(): boolean {
    return this.settings.useMarkdownLinks === true;
  }
  get titleInText(): boolean {
    return this.settings.showInlineTitle === false;
  }
  /** The keys of all file names, for a name nobody has. */
  taken(): Set<string> {
    return new Set(this.names.keys());
  }
  pathsOf(name: string): readonly string[] {
    return this.names.get(nameKey(name)) ?? [];
  }
  hasNote = (name: string): boolean => this.names.has(nameKey(`${name}.md`)) || this.names.has(nameKey(name));
  /** Whether a link leads to a file: by its name alone, or by the folders it names. */
  leadsTo = (target: string): boolean => {
    const path = nameKey(linkPath(target).replace(/^(?:\.{0,2}\/)+/, ""));
    if (!path.includes("/")) return this.hasNote(path);
    const name = basename(path);
    return [...this.pathsOf(name), ...this.pathsOf(`${name}.md`)].some(other => {
      const full = `/${nameKey(other)}`;
      return full.endsWith(`/${path}`) || full.endsWith(`/${path}.md`);
    });
  };
  /** Where Obsidian would put a file added to a note in `folder`. */
  attachmentFolder(folder: string): string {
    const set = (this.settings.attachmentFolderPath ?? "/").replace(/\\/g, "/");
    if (set.startsWith("./")) return [folder, set.slice(2)].filter(Boolean).join("/");
    return set.replace(/^\/+|(?<!\/)\/+$/g, "").replace(/^\.$/, "");
  }

  async read(path: string): Promise<string | undefined> {
    try {
      return await readFile(join(this.place.root, path), "utf8");
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
      throw error;
    }
  }
  async holds(path: string, from: string): Promise<boolean> {
    try {
      const target = join(this.place.root, path);
      if ((await stat(target)).size !== (await stat(from)).size) return false;
      return (await readFile(target)).equals(await readFile(from));
    } catch {
      return false;
    }
  }

  /** The folders above these files that are not there yet, the innermost last. */
  async missingFolders(folders: readonly string[]): Promise<string[]> {
    const paths = new Set<string>();
    for (const folder of folders) {
      const names = folder.split("/").filter(name => name && name !== ".");
      if (names.includes("..")) throw new Error(`${folder}: outside the vault`);
      names.forEach((_, at) => paths.add(names.slice(0, at + 1).join("/")));
    }
    const missing: string[] = [];
    for (const path of paths) await lstat(join(this.place.root, path)).catch(() => missing.push(path));
    return missing;
  }
  /** Makes a folder and those above it. Refuses one that leads out of the vault. */
  async makeFolder(folder: string): Promise<void> {
    let path = "";
    for (const name of folder.split("/").filter(name => name && name !== ".")) {
      path = path ? `${path}/${name}` : name;
      const full = join(this.place.root, path);
      try {
        await mkdir(full);
        this.folders.push(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const real = await realpath(full);
      if (!real.startsWith(this.place.root.endsWith(sep) ? this.place.root : this.place.root + sep))
        throw new Error(`${path}: outside the vault`);
    }
  }
  /** Writes a file that must not be there yet, whole or not at all. */
  async create(path: string, data: string | { copyOf: string }): Promise<void> {
    const target = join(this.place.root, path);
    const temp = await this.beside(target, data);
    try {
      try {
        // Fails when the name is taken, and the file is there with all of its text at once.
        await link(temp, target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw error;
        // A disk without hard links (exFAT, a network drive): an empty file holds the name, and the whole text takes its place at once.
        await (await open(target, "wx")).close();
        try {
          await rename(temp, target);
        } catch (failed) {
          await unlink(target).catch(() => undefined);
          throw failed;
        }
      }
    } finally {
      await unlink(temp).catch(() => undefined);
    }
    this.know(path);
  }
  /** Puts `text` in place of `expected`; false when the file says something else by now. */
  async replace(path: string, expected: string, text: string): Promise<boolean> {
    const target = join(this.place.root, path);
    if ((await lstat(target)).isSymbolicLink()) return false;
    const temp = await this.beside(target, text);
    try {
      if ((await this.read(path)) !== expected) return false;
      await rename(temp, target);
      return true;
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }
  private async beside(target: string, data: string | { copyOf: string }): Promise<string> {
    const temp = join(dirname(target), `.vam-export-${randomUUID()}.tmp`);
    try {
      if (typeof data !== "string") await copyFile(data.copyOf, temp, constants.COPYFILE_EXCL);
      else {
        const file = await open(temp, "wx");
        try {
          await file.writeFile(data, "utf8");
          await file.sync();
        } finally {
          await file.close();
        }
      }
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
    return temp;
  }
  async sizeOf(path: string): Promise<number | undefined> {
    try {
      return (await stat(join(this.place.root, path))).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  /** Not older than `at`: a file that lay there before an export is none of its files. A copy of a clock may be a little behind. */
  async since(path: string, at: number): Promise<boolean> {
    return (await stat(join(this.place.root, path))).ctimeMs >= at - CLOCK;
  }
  async remove(path: string): Promise<void> {
    await unlink(join(this.place.root, path));
    const key = nameKey(basename(path));
    const left = this.pathsOf(basename(path)).filter(other => other !== path);
    if (left.length) this.names.set(key, left);
    else this.names.delete(key);
  }
  /** Only an empty folder goes. */
  async removeFolder(path: string): Promise<void> {
    await rmdir(join(this.place.root, path)).catch(() => undefined);
  }
  /** Leftovers of a write that was cut off. */
  async sweep(folders: readonly string[]): Promise<void> {
    for (const folder of new Set(folders))
      for (const name of await readdir(join(this.place.root, folder)).catch(() => [] as string[]))
        if (/^\.vam-export-[0-9a-f-]{36}\.tmp$/.test(name))
          await unlink(join(this.place.root, folder, name)).catch(() => undefined);
  }
  /** The notes changed after `since` that name this file, apart from `except`. */
  async usedSince(name: string, since: number, except: ReadonlySet<string>): Promise<boolean> {
    for (const paths of this.names.values())
      for (const path of paths) {
        if (!/\.(?:md|canvas)$/i.test(path) || except.has(path)) continue;
        const full = join(this.place.root, path);
        const changed = await stat(full).then(
          info => info.mtimeMs,
          () => 0
        );
        if (changed < since - CLOCK) continue;
        const text = (await this.read(path)) ?? "";
        // However it is written there: more than is needed may stay, never less.
        const plain = text.replace(/(?:%[0-9a-f]{2})+/gi, code => {
          try {
            return decodeURIComponent(code);
          } catch {
            return code;
          }
        });
        if (nameKey(plain).includes(nameKey(name))) return true;
      }
    return false;
  }
}
