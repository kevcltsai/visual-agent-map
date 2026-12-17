import { t } from "../../i18n";
import { normalizePath, Notice, TFile, TFolder, type TAbstractFile } from "obsidian";
import {
  NoteStyleStore,
  type SaveRecipeInput,
  type SaveRecipeResult,
  type StyleFilePort
} from "../../ai/note-style-store";
import { upgradeNotice } from "../../ui/background-run";
import type { PartCategory } from "../../ai/note-style-recipe";
import type { Repository, Settings } from "../../repository";
import type { App } from "obsidian";
/** What the note style actions read on the plugin. */
export interface NoteStylePlugin {
  app: App;
  noteStyles: NoteStyleStore;
  logs: { appendLog(level: "warn", line: string): void };
  ready: Promise<unknown>;
  settings: Settings;
  repo: Pick<Repository, "readableMaps">;
}

/** The vault operations of the note style store (Vault and FileManager APIs only). */
export function noteStylePort(app: () => App): StyleFilePort {
  const folderAt = (path: string) => {
    const found = app().vault.getAbstractFileByPath(normalizePath(path));
    return found instanceof TFolder ? found : null;
  };
  return {
    list: async folder =>
      (folderAt(folder)?.children ?? [])
        .filter((child): child is TFile => child instanceof TFile && child.extension === "md")
        .map(child => child.name),
    read: path => {
      const file = app().vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) return Promise.reject(new Error(path));
      return app().vault.read(file);
    },
    folderExists: path => folderAt(path) !== null,
    createFolder: async path => {
      let current = "";
      for (const part of normalizePath(path).split("/")) {
        current = current ? `${current}/${part}` : part;
        if (!app().vault.getAbstractFileByPath(current)) await app().vault.createFolder(current);
      }
    },
    create: async (path, content) => {
      await app().vault.create(normalizePath(path), content);
    },
    modify: async (path, content) => {
      const file = app().vault.getAbstractFileByPath(normalizePath(path));
      if (!(file instanceof TFile)) throw new Error(path);
      await app().vault.modify(file, content);
    },
    trash: async path => {
      const file = app().vault.getAbstractFileByPath(normalizePath(path));
      if (file instanceof TFile) await app().fileManager.trashFile(file);
    },
    // FileManager.renameFile (not Vault.rename): it also updates links to the file; it rejects when the target exists.
    rename: async (from, to) => {
      const file = app().vault.getAbstractFileByPath(normalizePath(from));
      if (!(file instanceof TFile)) throw new Error(from);
      await app().fileManager.renameFile(file, normalizePath(to));
    }
  };
}
/** Reads the style files into the store once at start (read only), so a `file:` style resolves on its first use. */
export async function refreshNoteStyles(plugin: NoteStylePlugin): Promise<void> {
  try {
    await plugin.noteStyles.refresh();
  } catch (error) {
    plugin.logs.appendLog(
      "warn",
      `Note styles were not read at start: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
/**
 * Converts the 0.28.0 custom templates and tones once (the one write VAM makes on load), then says once which maps
 * carried a style that is no longer used. After the first load that has done both, nothing is scanned or written.
 * Never throws.
 */
export async function migrateNoteStyles(plugin: NoteStylePlugin): Promise<void> {
  try {
    await plugin.ready;
    const marker = plugin.settings.noteStyleRecipe;
    if (marker?.migrated && marker.mapsNotified) return;
    // Read only: maps with a style of their own, by title (the file name when the title is empty), in path order.
    const found = new Map<string, string>();
    for (const { file, map } of await plugin.repo.readableMaps()) {
      const styled = [map.detailTemplateId, map.toneId].some(id => typeof id === "string" && id !== "");
      if (styled) found.set(file.path, map.title.trim() || file.name.replace(/\.md$/i, ""));
    }
    const mapsWithStyle = [
      ...new Set([...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, name]) => name))
    ];
    const result = await plugin.noteStyles.migrateLegacy({ mapsWithStyle });
    if (result.status === "already" && result.error) {
      plugin.logs.appendLog("warn", `Note style maps record was not saved: ${result.error}`);
    } else if (result.status === "failed") {
      plugin.logs.appendLog("warn", `Note style conversion failed: ${result.error ?? "unknown error"}`);
      new Notice(t("ui.note_style_migrate_failed"));
    } else if (result.notify) {
      const maps = result.notify.maps.join(t("ui.list_separator"));
      const text = [
        t("ui.note_style_maps_notice_0", maps),
        result.notify.defaultName ? t("ui.note_style_maps_notice_default_0", result.notify.defaultName) : ""
      ]
        .filter(Boolean)
        .join(" ");
      upgradeNotice(text);
    }
  } catch (error) {
    plugin.logs.appendLog(
      "warn",
      `Note style conversion did not run: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
/** Creates the block folders (Templates and Tones) when they are missing, shows where they are and reveals the folder. */
export async function openNoteStylesFolder(plugin: NoteStylePlugin): Promise<string | null> {
  try {
    const folder = await plugin.noteStyles.ensureBlockFolder();
    new Notice(t("ui.note_style_folder_opened_0", folder));
    const target = plugin.app.vault.getAbstractFileByPath(normalizePath(folder));
    if (target) {
      // Best effort: the file explorer shows the folder when it is open; the Notice names the path either way.
      const explorer = plugin.app.workspace.getLeavesOfType?.("file-explorer")?.[0]?.view as
        { revealInFolder?: (item: TAbstractFile) => void } | undefined;
      explorer?.revealInFolder?.(target);
    }
    return folder;
  } catch (error) {
    // The raw system error goes to the log; the Notice says what to do.
    plugin.logs.appendLog(
      "warn",
      `${t("ui.note_style_folder_open_failed")} ${error instanceof Error ? error.message : String(error)}`
    );
    new Notice(t("ui.note_style_folder_open_failed"));
    return null;
  }
}
/**
 * "Edit" a part of the custom note styles: a built-in is first saved as "My <name>" (a new file, no setting changes), a
 * file is opened as it is. Opens the file in a tab and returns the ref now behind it, or null (with a Notice) when it
 * could not be done.
 */
export async function editNotePart(
  plugin: NoteStylePlugin,
  category: PartCategory,
  ref: string
): Promise<string | null> {
  try {
    // A built-in is copied once: a file that already holds the same text is opened instead of another copy.
    const { ref: target, created } = await plugin.noteStyles.copyPartOnce(category, ref);
    if (created) new Notice(t("ui.part_notice_saved_as_0", target.slice("file:".length)));
    await plugin.noteStyles.refresh();
    const path = plugin.noteStyles.partFilePath(category, target);
    const file = path ? plugin.app.vault.getAbstractFileByPath(normalizePath(path)) : null;
    if (!(file instanceof TFile)) throw new Error("not a file");
    await plugin.app.workspace.getLeaf("tab").openFile(file);
    return target;
  } catch {
    new Notice(t("ui.block_notice_open_failed"));
    return null;
  }
}
/**
 * The topics (notes) that name a style in their `note-style` frontmatter, read from the metadata cache. Read only: the
 * clean-up of unused copies and the delete and rename confirmations need the styles the topics choose, which the store
 * cannot see.
 */
export function topicNoteStyleRefs(plugin: NoteStylePlugin): { path: string; ref: string }[] {
  const found: { path: string; ref: string }[] = [];
  for (const file of plugin.app.vault.getMarkdownFiles()) {
    const ref: unknown = plugin.app.metadataCache.getFileCache(file)?.frontmatter?.["note-style"];
    if (typeof ref === "string" && ref) found.push({ path: file.path, ref });
  }
  return found;
}
/** Saves a custom style from the editor and says what happened in a Notice; the result goes back to the editor. */
export async function saveNoteRecipe(plugin: NoteStylePlugin, input: SaveRecipeInput): Promise<SaveRecipeResult> {
  const result = await plugin.noteStyles.saveRecipe(input);
  if (result.ok) new Notice(t("ui.recipe_notice_saved_0", result.ref.slice("file:".length)));
  else
    new Notice(
      t(
        result.reason === "name"
          ? "ui.recipe_notice_name_unavailable"
          : result.reason === "changed"
            ? "ui.recipe_notice_changed"
            : "ui.recipe_notice_failed"
      )
    );
  return result;
}
