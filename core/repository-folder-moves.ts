import { sameApartFromCards } from "./card-data";
import type { AlsoIn } from "./repository-relocation";
import { TFile, TFolder, normalizePath, type App, type TAbstractFile } from "obsidian";
import { translate, type TranslationKey } from "../i18n";
import { parseMap, type MapDocument } from "../map-model";
import { rebaseMapNotePaths } from "./repository-map-content";
import { safeName } from "./repository-names";
import { parentPath } from "./repository-paths";
import { mapFileIn } from "./map-file-in";
import { isManagedMapPath, type Settings } from "./repository-settings";
import {
  moveTopicsWithRollback,
  type MoveProgress,
  type OrganizeMove,
  type OrganizePlan,
  type TopicMapWrite,
  type TopicRenameOptions,
  type WorkspaceMovePorts
} from "./repository-workspace-move";

/** Files an OS leaves in a folder; they do not make it non-empty. */
const OS_LITTER = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/** The repository a move works through. A scoped view passes its own, so its write guard stays on the move. */
export interface FolderMoveHost {
  app: App;
  settings: Settings;
  isDisposed(): boolean;
  folder(path: string): Promise<void>;
  /** A sibling of `path` whose folded name equals it, other than `exclude`. */
  foldedSibling(path: string, exclude: string): TAbstractFile | null;
  /** Obsidian's rename, with links following. */
  relocate(item: TFile | TFolder, target: string, alsoIn?: AlsoIn): Promise<void>;
  /** See {@link Repository.noteDeriver}. */
  noteDeriver(map: MapDocument, mapPath: string): (path: string, content: string) => string;
  /** Whether a rebuild would leave this note alone for now. */
  noteWaits(file: TFile): Promise<boolean>;
  mapFiles(): Promise<TFile[]>;
  readMap(path: string): Promise<MapDocument>;
  updateMap(
    path: string,
    change: (map: MapDocument) => void,
    recordWrite: (write: TopicMapWrite) => void
  ): Promise<unknown>;
  /** Records the coordinates of a Map.md text a rollback put back. */
  noteRestoredMap(path: string, text: string): void;
  rebuildDerivedData(scope: {
    roots: string[];
    paths?: string[];
    onWrite?: (path: string, before: string, after: string) => void;
  }): Promise<void>;
  markedFiles(key: "agent-map-node"): Promise<TFile[]>;
  rebaseNoteLists(
    file: TFile,
    rebase: (path: string) => string,
    recordPrior: (before: string, after: string) => void
  ): Promise<void>;
  readableMaps(): Promise<{ file: TFile; map: MapDocument }[]>;
  rebaseMapPaths(
    file: TFile,
    rebase: (path: string) => string,
    recordPrior: (before: string, after: string) => void
  ): Promise<void>;
}

const message = (host: FolderMoveHost, key: TranslationKey): string => translate(host.settings.language, key);

function vaultFile(host: FolderMoveHost, path: string): TFile {
  const file = host.app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`${message(host, "error.file_not_found")}: ${path}`);
  return file;
}

/**
 * Moving whole topic folders: renaming a topic, Organize, a map-folder setting change and the legacy-folder cleanup
 * after them. Each of them restores what it moved and wrote when a later step fails.
 */
export class FolderMoves {
  /** Containers that temporarily count as managed while a folder-setting change moves topics into them. */
  private pendingContainers: string[] = [];

  /** Why `path` cannot be a Mind Maps/AIM folder, or null: empty, inside/around the legacy Topics folder, or clashing with the other one. */
  private mapFolderProblem(
    host: FolderMoveHost,
    key: "mindMapsFolder" | "aimFolder",
    path: string
  ): "error.map_folder_invalid" | null {
    const other = host.settings[key === "mindMapsFolder" ? "aimFolder" : "mindMapsFolder"];
    const related = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
    const workspace = host.settings.workspaceFolder;
    if (!path || path === workspace || !path.startsWith(`${workspace}/`)) return "error.map_folder_invalid";
    if (path.split("/").some(part => !part || part === "." || part === "..")) return "error.map_folder_invalid";
    if (related(path, host.settings.topicsFolder) || related(path, other)) return "error.map_folder_invalid";
    return null;
  }

  /**
   * Changes the Mind Maps/AIM folder on the same move engine as Organize: every topic in the old container moves to the
   * new one (links, node paths and cited paths follow; any failure restores everything and the setting is unchanged),
   * then the old folder is removed only if it is empty. Returns old Map.md path -> new Map.md path.
   */
  async changeMapFolder(
    host: FolderMoveHost,
    key: "mindMapsFolder" | "aimFolder",
    path: string,
    onProgress?: MoveProgress
  ): Promise<Map<string, string>> {
    const next = normalizePath(path),
      current = host.settings[key];
    if (next === current) return new Map();
    const problem = this.mapFolderProblem(host, key, next);
    if (problem) throw new Error(message(host, problem));
    const old = host.app.vault.getAbstractFileByPath(current);
    const taken = this.foldedClash(host, next);
    if (taken && taken === old && old instanceof TFolder && parentPath(next) === parentPath(current)) {
      const renamed = await this.renameContainer(host, old, next, onProgress);
      host.settings[key] = next;
      return renamed;
    }
    if (taken) throw new Error(translate(host.settings.language, "error.map_folder_case_clash_0", taken.name));
    let mapping = new Map<string, string>();
    if (old instanceof TFolder) {
      const moves: OrganizeMove[] = [];
      for (const file of await host.mapFiles()) {
        const root = parentPath(file.path);
        if (mapFileIn(host.app, root)?.path !== file.path || parentPath(root) !== current) continue;
        let map: MapDocument;
        try {
          map = await host.readMap(file.path);
        } catch {
          throw new Error(message(host, "error.map_folder_unreadable"));
        }
        // An old AIM map stays where it is (the folder keeps it, so it is not removed below).
        if (map.aim) continue;
        const toRoot = normalizePath(`${next}/${root.split("/").at(-1) ?? safeName(map.title)}`);
        if (host.app.vault.getAbstractFileByPath(toRoot)) throw new Error(message(host, "error.map_folder_exists"));
        moves.push({ mapPath: file.path, title: map.title, kind: "mind", fromRoot: root, toRoot });
      }
      if (moves.length || !host.app.vault.getAbstractFileByPath(next)) {
        await host.folder(parentPath(next));
        if (!host.app.vault.getAbstractFileByPath(next)) await host.folder(next);
      }
      mapping = await this.runTopicMoves(host, moves, [next], onProgress);
      const left = host.app.vault.getAbstractFileByPath(current);
      // Never delete a non-empty folder (hidden content on disk counts); a failed removal only leaves an empty folder behind.
      if (left instanceof TFolder && left.children.length === 0 && (await this.emptyOnDisk(host, current))) {
        try {
          await host.app.fileManager.trashFile(left);
        } catch {
          /* The empty old folder stays. */
        }
      }
    }
    host.settings[key] = next;
    return mapping;
  }

  /**
   * The folder or file on the way to `path` whose name differs from it only by letter case, or null. A file system that
   * ignores case (macOS, Windows) has one entry for both names, so `path` cannot be created beside it.
   */
  private foldedClash(host: FolderMoveHost, path: string): TAbstractFile | null {
    let current = "";
    for (const part of path.split("/")) {
      current = current ? `${current}/${part}` : part;
      if (!host.app.vault.getAbstractFileByPath(current)) return host.foldedSibling(current, "");
    }
    return null;
  }

  /**
   * Gives a map folder the same name in another letter case. The new name cannot stand beside the old one, so the folder
   * itself is renamed, with everything in it, instead of its topics being moved over one by one. The paths in notes and
   * maps follow, and any failure restores them and the old name, through the shared move engine.
   */
  private async renameContainer(
    host: FolderMoveHost,
    folder: TFolder,
    next: string,
    onProgress?: MoveProgress
  ): Promise<Map<string, string>> {
    const current = folder.path;
    const moved = (path: string): string => `${next}${path.slice(current.length)}`;
    const maps = (await host.mapFiles()).map(file => file.path).filter(path => path.startsWith(`${current}/`));
    if (!maps.length) {
      await host.relocate(folder, next);
      return new Map();
    }
    // An unreadable map could not follow: refused before anything moves.
    for (const path of maps) {
      try {
        await host.readMap(path);
      } catch {
        throw new Error(message(host, "error.map_folder_unreadable"));
      }
    }
    const move: OrganizeMove = {
      mapPath: maps[0],
      title: next.split("/").at(-1) ?? next,
      kind: "mind",
      fromRoot: current,
      toRoot: next
    };
    await this.runMoves(host, [move], onProgress, {
      renameTopic: async path => {
        await host.relocate(folder, next);
        return moved(path);
      },
      undoTopicRename: () => host.relocate(folder, current)
    });
    return new Map(maps.map(path => [path, moved(path)]));
  }

  /** The legacy folders that are cleaned up once empty: the old Topics folder and the old Inbox folder. */
  private legacyCleanupFolders(host: FolderMoveHost): string[] {
    return [host.settings.topicsFolder, `${host.settings.workspaceFolder}/Inbox`];
  }

  /**
   * Whether `path` holds nothing but OS litter on disk. Obsidian's vault tree hides dot-files and dot-folders, so a
   * folder that looks empty there can still hold user content (.git, .sessions, hidden notes): ask the disk. Folders in
   * `allowed` (topics about to move out) do not count. A failed listing counts as not empty.
   */
  private async emptyOnDisk(host: FolderMoveHost, path: string, allowed: Set<string> = new Set()): Promise<boolean> {
    try {
      const listing = await host.app.vault.adapter.list(path);
      return (
        listing.folders.every(folder => allowed.has(folder)) &&
        listing.files.every(file => OS_LITTER.has((file.split("/").at(-1) ?? file).toLowerCase()))
      );
    } catch {
      return false;
    }
  }

  /**
   * Which legacy folders are (or, after `plan`'s moves, will be) empty both in Obsidian's vault tree and on disk (OS
   * litter aside). Never lists a folder that still holds anything, hidden content included.
   */
  async emptyLegacyFolders(host: FolderMoveHost, plan?: OrganizePlan): Promise<string[]> {
    const moving = new Set((plan?.moves ?? []).map(move => move.fromRoot));
    const empty: string[] = [];
    for (const path of this.legacyCleanupFolders(host)) {
      const folder = host.app.vault.getAbstractFileByPath(path);
      if (!(folder instanceof TFolder) || !folder.children.every(child => moving.has(child.path))) continue;
      if (await this.emptyOnDisk(host, path, moving)) empty.push(path);
    }
    return empty;
  }

  /** Moves the legacy Topics/Inbox folders to the trash only if empty (re-checked on disk right before); returns what went. */
  async removeEmptyLegacyFolders(host: FolderMoveHost): Promise<string[]> {
    const removed: string[] = [];
    for (const path of this.legacyCleanupFolders(host)) {
      if (host.isDisposed()) break;
      const folder = host.app.vault.getAbstractFileByPath(path);
      if (!(folder instanceof TFolder) || folder.children.length) continue;
      if (!(await this.emptyOnDisk(host, path))) continue;
      try {
        await host.app.fileManager.trashFile(folder);
        removed.push(path);
      } catch {
        /* The empty folder stays. */
      }
    }
    return removed;
  }

  /**
   * Read-only preview of "Organize workspace folders": every readable topic folder directly inside the legacy Topics
   * folder moves to Mind Maps; an old AIM map (`aim`) stays where it is. Unreadable maps are listed, never moved.
   */
  async planOrganize(host: FolderMoveHost): Promise<OrganizePlan> {
    const plan: OrganizePlan = { moves: [], skipped: [] };
    const reserved = new Set<string>();
    for (const file of await host.mapFiles()) {
      const root = parentPath(file.path);
      if (mapFileIn(host.app, root)?.path !== file.path || parentPath(root) !== host.settings.topicsFolder) continue;
      let map: MapDocument;
      try {
        map = await host.readMap(file.path);
      } catch (error) {
        plan.skipped.push({ mapPath: file.path, error: error instanceof Error ? error.message : String(error) });
        continue;
      }
      // An old AIM map in the legacy Topics folder stays there; nothing creates or fills the AIM folder.
      if (map.aim) continue;
      const container = host.settings.mindMapsFolder;
      // A misconfigured target equal to the source container would rename every topic on every run.
      if (container === host.settings.topicsFolder) continue;
      const base = normalizePath(`${container}/${root.split("/").at(-1) ?? safeName(map.title)}`);
      let toRoot = base,
        number = 2;
      while (host.app.vault.getAbstractFileByPath(toRoot) || reserved.has(toRoot)) toRoot = `${base} ${number++}`;
      reserved.add(toRoot);
      plan.moves.push({ mapPath: file.path, title: map.title, kind: "mind", fromRoot: root, toRoot });
    }
    return plan;
  }

  /**
   * Moves each planned topic folder with Obsidian's rename (so links update) via renameTopic. Any failure restores every
   * topic already moved (folder, Map.md text, path references). Returns old Map.md path -> new Map.md path.
   */
  async organize(host: FolderMoveHost, plan: OrganizePlan, onProgress?: MoveProgress): Promise<Map<string, string>> {
    return this.runTopicMoves(host, plan.moves, [], onProgress);
  }

  /**
   * The shared move engine (Organize and folder-setting changes): re-checks for AIM work right before the first write,
   * moves each topic, and on any failure restores every topic already moved. `alsoManaged` lists containers that are
   * not yet in the settings but hold topics during the move (so renameTopic and the rollback accept them).
   */
  private async runTopicMoves(
    host: FolderMoveHost,
    moves: OrganizeMove[],
    alsoManaged: string[] = [],
    onProgress?: MoveProgress
  ): Promise<Map<string, string>> {
    this.pendingContainers = alsoManaged;
    try {
      return await this.runMoves(host, moves, onProgress, {
        renameTopic: (path, title, target, options) => this.renameTopic(host, path, title, target, options),
        undoTopicRename: (path, root, write) => this.undoTopicRename(host, path, root, write)
      });
    } finally {
      this.pendingContainers = [];
    }
  }

  /** Runs `moves` through the move engine; `steps` says how one folder moves and how that is undone. */
  private runMoves(
    host: FolderMoveHost,
    moves: OrganizeMove[],
    onProgress: MoveProgress | undefined,
    steps: Pick<WorkspaceMovePorts, "renameTopic" | "undoTopicRename">
  ): Promise<Map<string, string>> {
    return moveTopicsWithRollback(
      {
        app: host.app,
        isDisposed: () => host.isDisposed(),
        message: key => message(host, key),
        folder: path => host.folder(path),
        rebuildDerivedData: scope => host.rebuildDerivedData(scope),
        markedFiles: key => host.markedFiles(key),
        rebaseNoteLists: (file, rebase, recordPrior) => host.rebaseNoteLists(file, rebase, recordPrior),
        readableMaps: () => host.readableMaps(),
        rebaseMapPaths: (file, rebase, recordPrior) => host.rebaseMapPaths(file, rebase, recordPrior),
        ...steps
      },
      moves,
      onProgress
    );
  }

  async renameTopic(
    host: FolderMoveHost,
    mapPath: string,
    title: string,
    targetRoot?: string,
    options: TopicRenameOptions = {}
  ): Promise<string> {
    const file = vaultFile(host, mapPath),
      root = file.parent;
    if (
      !(root instanceof TFolder) ||
      !(isManagedMapPath(host.settings, mapPath) || this.pendingContainers.some(c => mapPath.startsWith(`${c}/`)))
    )
      throw new Error(message(host, "error.legacy_map_view_only"));
    // A rename keeps the topic in the container it is already in (Mind Maps, AIM or legacy Topics).
    const desired = targetRoot
      ? normalizePath(targetRoot)
      : normalizePath(`${parentPath(root.path)}/${safeName(title)}`);
    if (
      desired !== root.path &&
      (host.app.vault.getAbstractFileByPath(desired) || (!targetRoot && host.foldedSibling(desired, root.path)))
    )
      throw new Error(message(host, "error.topic_folder_exists"));
    const originalRoot = root.path;
    const originalMapPath = file.path,
      originalContent = await host.app.vault.read(vaultFile(host, originalMapPath));
    const renamed = parseMap(originalContent); // an unreadable map is refused before anything moves
    // A rename only changes this topic's folder: rebuild just it (or nothing, when a batch rebuilds once itself).
    const rebuild = async (): Promise<void> => {
      if (options.rebuild !== false) await host.rebuildDerivedData({ roots: [originalRoot, desired] });
    };
    const next = `${desired}/${file.name}`;
    let moved = false;
    let write: TopicMapWrite | undefined;
    try {
      if (desired !== originalRoot) {
        // A note the rebuild below would write again anyway gets that text with its new links, in one write: on a big map
        // the second write of every card's note was a third of the wait.
        let alsoIn: AlsoIn | undefined;
        if (options.rebuild !== false) {
          renamed.title = title;
          rebaseMapNotePaths(renamed, path =>
            path.startsWith(`${originalRoot}/`) ? `${desired}/${path.slice(originalRoot.length + 1)}` : path
          );
          const derive = host.noteDeriver(renamed, next);
          const cards = new Set(renamed.nodes.map(node => node.path));
          alsoIn = async file =>
            cards.has(file.path) && !(await host.noteWaits(file)) ? text => derive(file.path, text) : undefined;
        }
        await host.relocate(root, desired, alsoIn);
        moved = true;
        if (!(host.app.vault.getAbstractFileByPath(desired) instanceof TFolder))
          throw new Error(message(host, "error.move_not_applied"));
      }
      const rebasePath = (path: string): string =>
        path.startsWith(`${originalRoot}/`) ? `${desired}/${path.slice(originalRoot.length + 1)}` : path;
      await host.updateMap(
        next,
        map => {
          map.title = title;
          rebaseMapNotePaths(map, rebasePath);
        },
        entry => {
          write = entry;
          options.recordWrite?.(entry);
        }
      );
      await rebuild();
      return next;
    } catch (error) {
      const rollbackErrors: unknown[] = [];
      if (moved || write) {
        try {
          await this.undoTopicRename(host, moved ? next : originalMapPath, originalRoot, write);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
        try {
          await rebuild();
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      if (rollbackErrors.length) {
        const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
        throw new Error(
          `Topic rename failed (${describe(error)}); rollback also failed (${rollbackErrors.map(describe).join("; ")}).`
        );
      }
      throw error;
    }
  }

  /** Undo only bytes this rename wrote. A later edit is preserved and reported; folder recovery is still attempted. */
  private async undoTopicRename(
    host: FolderMoveHost,
    mapPath: string,
    originalRoot: string,
    write: TopicMapWrite | undefined
  ): Promise<void> {
    const currentRoot = parentPath(mapPath);
    const failures: unknown[] = [];
    if (write) {
      try {
        await host.app.vault.process(vaultFile(host, mapPath), current => {
          if (current === write.before) return current;
          // What the map keeps of its cards may have changed since, and stays as it is now (core/card-store.ts).
          if (!sameApartFromCards(current, write.after))
            throw new Error("Topic map changed after rename; rollback would overwrite edits.");
          return write.before;
        });
      } catch (error) {
        failures.push(error);
      }
    }
    if (currentRoot !== originalRoot) {
      try {
        const folder = host.app.vault.getAbstractFileByPath(currentRoot);
        if (!(folder instanceof TFolder) || host.app.vault.getAbstractFileByPath(originalRoot))
          throw new Error("Renamed topic folder could not be restored safely.");
        await host.relocate(folder, originalRoot);
        if (
          !(host.app.vault.getAbstractFileByPath(originalRoot) instanceof TFolder) ||
          host.app.vault.getAbstractFileByPath(currentRoot)
        )
          throw new Error(message(host, "error.move_not_applied"));
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length)
      throw new AggregateError(
        failures,
        failures.map(error => (error instanceof Error ? error.message : String(error))).join("; ")
      );
    if (write) host.noteRestoredMap(`${originalRoot}/${mapPath.slice(currentRoot.length + 1)}`, write.before);
  }
}
