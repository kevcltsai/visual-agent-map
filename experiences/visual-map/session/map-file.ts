import { type App, Notice, TFile } from "obsidian";
import { t } from "../../../i18n";
import { clone, type MapDocument } from "../../../map-model";
import { isManagedMapPath, type Repository } from "../../../repository";
import type VisualAgentMapPlugin from "../../../main";
import { ChoiceModal } from "../../../ui/modals/choice-modal";
import type { Action, MapSession } from "./map-session";

/** The deleted map kept for undo: its file text, its document, whether the file is in the trash now, and the undo step. */
export interface DeletedMap {
  path: string;
  content: string;
  map: MapDocument;
  deleted: boolean;
  deleteAction?: Action;
}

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
  constructor(private readonly host: MapFileHost) {}

  /** The notes a rename, restore or repeated delete of `map` at `path` can change: its folder, and its cards wherever they are. */
  private notesOf(path: string, map: MapDocument): { roots: string[]; paths: string[] } {
    return { roots: [this.host.plugin.repo.topicRoot(path)], paths: map.nodes.map(node => node.path) };
  }

  /** Renames the open map (Map.md title and folder) as one undo step; shared by the dialog, the title field and the chat. */
  async rename(title: string): Promise<void> {
    const { host } = this,
      session = host.session;
    if (!session.map) return;
    if (!isManagedMapPath(host.plugin.settings, session.path)) {
      new Notice(t("ui.legacy_map_view_only"));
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
      session.map = clone(map);
      // One branch shown alone is view-only: Map.md keeps the camera from before the focus.
      await repo.saveMap(session.path, host.savedForm(session.map));
      await host.plugin.rebuildDerivedData(this.notesOf(session.path, map), repo);
      host.render();
    };
    session.history.push({
      undo: scope => restore(before, beforeRoot, scope),
      redo: scope => restore(after, afterRoot, scope)
    });
    host.render();
    host.app.workspace.requestSaveLayout();
  }

  /** Asks, then moves only Map.md to the vault trash (the notes stay); undo restores it. */
  confirmDelete(): void {
    const { host } = this,
      session = host.session;
    if (!session.map) return;
    new ChoiceModal(
      host.app,
      t("ui.delete_mind_map"),
      t("ui.move_only_the_map_file_to_the_vault_trash_keep_all_notes_you"),
      [
        {
          label: t("ui.delete_0", session.map.title),
          description: t("ui.topic_notes_will_be_kept"),
          buttonLabel: t("ui.move_to_trash"),
          warning: true,
          action: () =>
            host.enqueue(async () => {
              if (!session.map) return;
              await host.flushViewport();
              const path = session.path,
                file = host.plugin.repo.file(path),
                content = await host.app.vault.read(file),
                map = clone(session.map);
              this.deleted = { path, content, map, deleted: true };
              try {
                await host.app.fileManager.trashFile(file);
              } catch (error) {
                this.deleted = null;
                throw error;
              }
              host.dropOpenMap();
              await host.plugin.rebuildDerivedData();
              const deleteAction: Action = {
                label: t("ui.delete_mind_map"),
                undo: async () => {
                  await this.restore();
                },
                redo: async () => {
                  await this.deleteRestored();
                }
              };
              this.deleted.deleteAction = deleteAction;
              session.history.push(deleteAction);
              host.render();
            })
        }
      ]
    ).open();
  }

  async restore(): Promise<void> {
    const { host } = this,
      deleted = this.deleted;
    if (!deleted?.deleted) return;
    if (host.app.vault.getAbstractFileByPath(deleted.path)) throw new Error(t("ui.restore_path_occupied"));
    await host.app.vault.create(deleted.path, deleted.content);
    deleted.deleted = false;
    host.session.open(deleted.path, clone(deleted.map));
    await host.plugin.rebuildDerivedData(this.notesOf(deleted.path, deleted.map));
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
    if (!(file instanceof TFile) || (await host.app.vault.read(file)) !== deleted.content)
      throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    await host.app.fileManager.trashFile(file);
    deleted.deleted = true;
    host.dropOpenMap();
    await host.plugin.rebuildDerivedData(this.notesOf(deleted.path, deleted.map));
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
