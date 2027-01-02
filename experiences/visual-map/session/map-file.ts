import { sameApartFromCards } from "../../../core/card-data";
import { type App, Notice, TFile } from "obsidian";
import { t } from "../../../i18n";
import { debugLog } from "../../../log-manager";
import { clone, type MapDocument } from "../../../map-model";
import { isManagedMapPath, type RebuildScope, type Repository } from "../../../repository";
import type VisualAgentMapPlugin from "../../../main";
import { withoutPlaceLines } from "../../../core/repository-note-references";
import { withBooksOf } from "../../../core/book-pipeline/books";
import { type Choice, ChoiceModal } from "../../../ui/modals/choice-modal";
import {
  ensureFolderOf,
  ownNotesOf,
  putBack,
  toTrash,
  trashEmptyFolder,
  trashNotes,
  type TrashedFile
} from "./map-notes-trash";
import type { Action, MapSession } from "./map-session";

/** The deleted map kept for undo: its file text, its document, whether the file is in the trash now, and the undo step. */
export interface DeletedMap {
  path: string;
  content: string;
  map: MapDocument;
  deleted: boolean;
  /** The card notes the user said may go with it, and those in the trash now. */
  notes: readonly string[];
  gone: TrashedFile[];
  deleteAction?: Action;
}

/** The notes a deleted or restored map is written in. By card path too: a deleted map no longer lists its cards. */
const ofMap = (map: MapDocument): RebuildScope => ({
  roots: [],
  paths: map.nodes.map(node => node.path),
  mapIds: [map.id]
});

/** What the map-file operations need from the view: the session, the vault, and the view's own reactions. */
export interface MapFileHost {
  readonly app: App;
  readonly plugin: VisualAgentMapPlugin;
  readonly session: MapSession;
  /** The open map moved to `path` (a no-op path keeps it): tasks follow, and a pending rename-event follow is settled. */
  settlePath(path: string): void;
  /** What Map.md stores for `map`: the camera from before a branch focus, which is view-only. */
  savedForm(map: MapDocument): MapDocument;
  /** The open map is gone from the view: background work, the book review and the session's map are dropped. */
  dropOpenMap(): void;
  enqueue(work: () => Promise<void>): void;
  /** Writes a viewport change still waiting on its timer. */
  flushViewport(): Promise<void>;
  hydrate(): Promise<void>;
  render(): void;
  /** Gives focus back after the button that had it is gone; `firstCard` falls back to the first card. */
  refocus(firstCard: boolean): void;
  undoOne(): Promise<void>;
  updateHistoryButtons(): void;
}

/**
 * The open map's file: rename, delete (to the vault trash, with undo) and restore. Owns the deleted map kept for undo.
 * Moved out of view.ts with MapSession (docs/architecture/map-session.md, step 1a); behaviour unchanged.
 */
export class MapFile {
  deleted: DeletedMap | null = null;
  /** The name typed into the title field while its rename is still writing: the title reads it from the moment of Enter. */
  pending: { mapId: string; name: string } | null = null;
  constructor(private readonly host: MapFileHost) {}

  /** Renames the open map (Map.md title and folder) as one undo step; shared by the dialog, the title field and the chat. */
  async rename(title: string): Promise<void> {
    const { host } = this,
      session = host.session;
    if (!session.map) return;
    if (!isManagedMapPath(host.plugin.settings, session.path)) {
      new Notice(t("ui.legacy_map_view_only"));
      this.pending = null; // the title goes back to the name the map has
      host.render();
      return;
    }
    const before = clone(session.map),
      beforeRoot = host.plugin.repo.topicRoot(session.path);
    host.settlePath(await host.plugin.repo.renameTopic(session.path, title));
    session.map = await host.plugin.repo.readMap(session.path);
    const after = clone(session.map),
      afterRoot = host.plugin.repo.topicRoot(session.path);
    const restore = async (map: MapDocument, root: string, scope?: Repository): Promise<void> => {
      const repo = scope ?? host.plugin.repo;
      host.settlePath(await repo.renameTopic(session.path, map.title, root));
      // Read before the write: a book being written has saved its progress since.
      session.map = clone(withBooksOf(map, await repo.readMap(session.path)));
      // One branch shown alone is view-only: Map.md keeps the camera from before the focus.
      await repo.saveMap(session.path, host.savedForm(session.map));
      await host.plugin.rebuildDerivedData({ roots: [], mapIds: [map.id] }, repo);
      host.render();
    };
    session.history.push({
      undo: scope => restore(before, beforeRoot, scope),
      redo: scope => restore(after, afterRoot, scope),
      onBookSave: "keep"
    });
    host.render();
    host.app.workspace.requestSaveLayout();
  }

  /** Asks whether the card notes go too, then moves the map (and they) to the trash; undo brings back all of it. */
  async confirmDelete(): Promise<void> {
    const { host } = this,
      { map, path } = host.session;
    if (!map) return;
    const notes = await ownNotesOf(host.plugin.repo, path, map);
    if (host.session.map?.id !== map.id) return;
    const count = notes?.own.length ?? 0;
    const cards = notes ? count + notes.shared : map.nodes.length;
    const choices: Choice[] = [
      {
        label: t("ui.delete_map_only"),
        description: [
          ...(cards ? [t("ui.delete_map_notes_stay_0", cards)] : []),
          ...(notes?.shared && !count ? [t("ui.delete_map_all_shared")] : [])
        ].join(" "),
        buttonLabel: t("ui.move_to_trash"),
        named: true,
        warning: true,
        action: () => this.delete(map.id, [])
      }
    ];
    if (notes && count)
      choices.push({
        label: t("ui.delete_map_with_notes_0", count),
        description: [
          t("ui.delete_map_with_notes_desc"),
          ...(notes.shared ? [t("ui.delete_map_shared_notes_0", notes.shared)] : [])
        ].join(" "),
        buttonLabel: t("ui.delete_map_all_to_trash"),
        warning: true,
        action: () => this.delete(map.id, notes.own)
      });
    new ChoiceModal(
      host.app,
      t("ui.delete_0", map.title),
      [t("ui.delete_map_intro"), ...(notes ? [] : [t("ui.delete_map_unread")])].join(" "),
      choices
    ).open();
  }

  /** `notes`: the card notes that go too, as the user was told; one another map took since stays. */
  private delete(mapId: string, notes: readonly string[]): void {
    const { host } = this,
      session = host.session;
    host.enqueue(async () => {
      if (session.map?.id !== mapId) return;
      await host.flushViewport();
      const { path } = session,
        map = clone(session.map),
        content = await host.app.vault.read(host.plugin.repo.file(path));
      const deleted: DeletedMap = { path, content, map, notes, gone: [], deleted: false };
      this.deleted = deleted;
      try {
        await this.trash(deleted);
      } catch (error) {
        if (!deleted.deleted) this.deleted = null;
        throw error;
      }
      deleted.deleteAction = {
        label: t("ui.delete_mind_map"),
        undo: () => this.restore(),
        redo: () => this.deleteRestored()
      };
      session.history.push(deleted.deleteAction);
      host.render();
    });
  }

  /** The map first, so its work stops before a note goes. Whatever fails, all that went is put back. */
  private async trash(deleted: DeletedMap): Promise<void> {
    const { host } = this,
      { repo } = host.plugin;
    const now = deleted.notes.length ? await ownNotesOf(repo, deleted.path, deleted.map) : { own: [] };
    if (!now) throw new Error(t("ui.delete_map_unread"));
    const still = new Set(now.own);
    await toTrash(repo.app, repo.file(deleted.path));
    deleted.deleted = true;
    host.dropOpenMap();
    try {
      await trashNotes(
        repo.app,
        deleted.notes.filter(path => still.has(path)),
        deleted.gone
      );
    } catch (error) {
      await this.restore();
      throw error;
    }
    const root = repo.topicRoot(deleted.path);
    const left = !(await trashEmptyFolder(host.app, repo, deleted.path).catch(() => false));
    await this.rememberDeleted(root, left);
    await host.plugin.rebuildDerivedData(ofMap(deleted.map));
  }

  /** The folders of maps the user deleted: "Repair missing map" does not offer them. */
  private async rememberDeleted(root: string, deleted: boolean): Promise<void> {
    const { plugin } = this.host;
    const before = plugin.settings.deletedMaps ?? [];
    if (before.includes(root) === deleted) return;
    plugin.settings.deletedMaps = deleted ? [...before, root] : before.filter(item => item !== root);
    // The map is where the user wanted it either way: a list that was not saved only offers the folder again.
    await plugin.saveSettings().catch(error => debugLog.appendLog("error", `Deleted maps not saved: ${String(error)}`));
  }

  async restore(): Promise<void> {
    const { host } = this,
      deleted = this.deleted;
    if (!deleted?.deleted) return;
    if ([deleted.path, ...deleted.gone.map(note => note.path)].some(path => host.app.vault.getAbstractFileByPath(path)))
      throw new Error(t("ui.restore_path_occupied"));
    await putBack(host.app, deleted.gone);
    await ensureFolderOf(host.app, deleted.path);
    await host.app.vault.create(deleted.path, deleted.content);
    deleted.deleted = false;
    await this.rememberDeleted(host.plugin.repo.topicRoot(deleted.path), false);
    // The trash holds notes that say everything themselves; a map that keeps its own data takes it out of them again. Each card reads
    // the same either way, so a map file that cannot be written now holds back nothing.
    await host.plugin.repo.cards
      .takeAgain(deleted.path, (note, path) => host.plugin.repo.cards.placed(path, withoutPlaceLines(note)))
      .catch(error => debugLog.appendLog("error", `Restored notes keep their record: ${String(error)}`));
    host.session.open(deleted.path, clone(deleted.map));
    await host.plugin.rebuildDerivedData(ofMap(deleted.map));
    await host.hydrate();
    host.render();
    // The restore button that had focus is gone: the selected or first card (else the canvas) takes it.
    host.refocus(true);
  }

  async deleteRestored(): Promise<void> {
    const { host } = this,
      deleted = this.deleted;
    if (!deleted || deleted.deleted) return;
    const file = host.app.vault.getAbstractFileByPath(deleted.path);
    const content = file instanceof TFile ? await host.app.vault.read(file) : null;
    if (content === null || !sameApartFromCards(content, deleted.content))
      throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    // What the map keeps of its cards may have changed since it came back.
    deleted.content = content;
    await this.trash(deleted);
    host.render();
    host.refocus(false);
  }

  /** The Restore button: undo the delete when it is still the next undo step, else restore and make the restore one step. */
  async restoreFromUi(): Promise<void> {
    const { host } = this,
      history = host.session.history;
    await host.flushViewport();
    if (history.undoEntry === this.deleted?.deleteAction) {
      await host.undoOne();
      host.refocus(true);
    } else {
      await this.restore();
      history.clear();
      history.push({
        label: t("ui.restore_deleted_map"),
        undo: () => this.deleteRestored(),
        redo: () => this.restore()
      });
      host.updateHistoryButtons();
    }
  }
}
