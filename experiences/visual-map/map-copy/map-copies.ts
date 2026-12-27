import { type App, Notice, normalizePath, type TFile } from "obsidian";
import { uniqueDefaultName } from "../../../core/default-names";
import { type PendingCopy, readPendingCopy } from "../../../core/pending-notes";
import { UnfinishedWork } from "../../../core/unfinished-work";
import { t } from "../../../i18n";
import { plainNotice } from "../../../ai/plain-error";
import type VisualAgentMapPlugin from "../../../main";
import type { Repository } from "../../../repository";
import { backgroundResultNotice } from "../../../ui/background-run";
import { errorNotice } from "../note-style-picker";
import { finishCopies, writeCopiedNotes } from "./copy-map";
import {
  finishRemovals,
  toTrash,
  giveBack,
  readNoteRemoval,
  type NoteRemovalWork,
  type UnfinishedUndo,
  workOf
} from "../note-removal";

/** 「複製」 and 「複製成新的心智圖」: the new map opens at once and its notes are written behind it, also over a restart. */
export class MapCopies {
  /** The note removals that were cut off (note-removal.ts); undefined where the plugin has no folder. */
  removals?: UnfinishedWork<NoteRemovalWork>;
  private left: PendingCopy[] = [];
  constructor(private readonly plugin: VisualAgentMapPlugin) {}
  private get repo(): Repository {
    return this.plugin.repo;
  }

  /**
   * Copies the map at `source`, or its branch under `branch`, and opens the copy in a tab of its own. A branch is named by its card, a
   * whole map 「… 副本」.
   */
  async start(
    source: { path: string; title: string },
    options: { branch?: { id: string; title: string }; withoutNotes?: boolean } = {}
  ): Promise<void> {
    let copy: PendingCopy | undefined;
    let opened = "";
    const made = this.plugin.mutate(async () => {
      const titles = (await this.repo.topics()).map(topic => topic.title);
      const name = options.branch?.title.trim();
      const title =
        name && !titles.includes(name)
          ? name
          : uniqueDefaultName(t("ui.duplicate_map_title", name || source.title), titles);
      opened = await this.repo.duplicateMap(source.path, title, {
        rootId: options.branch?.id,
        withoutNotes: options.withoutNotes,
        notesLater: pending => (copy = pending)
      });
    });
    // The queue has already said why.
    if (
      !(await made.then(
        () => true,
        () => false
      ))
    )
      return;
    // Outside the mutation: the new tab opens its map through mutate. The files come after it, so nothing keeps the map from the screen;
    // whatever the user changes meanwhile waits for them in the same queue.
    await this.plugin.openMapInNewTab(opened).catch(error => errorNotice(error));
    if (copy) await this.write(copy, opened);
  }
  private write(copy: PendingCopy, mapPath: string): Promise<void> {
    return this.plugin.mutate(async () => {
      try {
        await writeCopiedNotes(this.repo, copy);
        // A change that came between the two was made without the files: the notes it touches follow it now.
        const { nodes } = await this.repo.readMap(mapPath);
        const paths = new Set(copy.notes.map(note => note.path));
        if (nodes.length !== paths.size || nodes.some(node => !paths.has(node.path)))
          await this.repo.rebuildDerivedData({ roots: [copy.root] });
      } catch (error) {
        this.failed(copy, error);
      }
    });
  }
  private failed(copy: PendingCopy, error: unknown): void {
    if (this.repo.isDisposed()) return;
    this.plugin.logs.appendLog(
      "error",
      `${copy.root}: ${error instanceof Error ? error.message : String(error)}`,
      error
    );
    const missing = copy.notes.filter(note => this.repo.pendingNotes.has(note.path)).length;
    if (missing) new Notice(t("ui.map_copy_unwritten_0", missing), 0);
  }

  /** At startup, before any map is read: the notes an earlier run did not get to write read as if they were there. */
  async load(): Promise<void> {
    const { adapter } = this.plugin.app.vault as Partial<App["vault"]>;
    const folder = this.plugin.manifest.dir;
    if (!adapter || !folder) return;
    this.repo.pendingNotes.store = new UnfinishedWork(
      adapter,
      normalizePath(`${folder}/pending-notes`),
      readPendingCopy
    );
    this.removals = new UnfinishedWork(adapter, normalizePath(`${folder}/pending-removals`), readNoteRemoval);
    try {
      this.left = await this.repo.pendingNotes.store.left();
      for (const copy of this.left) this.repo.pendingNotes.hold(copy);
    } catch (error) {
      this.plugin.logs.appendLog("error", error instanceof Error ? error.message : String(error), error);
    }
  }
  /** The history went with the closed Obsidian: the notice has the undo of a removal that ended only now, so it does not go by itself. */
  private async finishRemovals(): Promise<void> {
    const { removals, plugin, repo } = this;
    if (!removals) return;
    const { removed, failure, undos } = await finishRemovals(
      repo,
      removals,
      (path, text) => plugin.backupBookNote(path, text),
      toTrash(plugin)
    );
    if (repo.isDisposed()) return;
    if (failure) plugin.logs.appendLog("error", failure.message, failure);
    for (const undo of undos) this.restNotice(undo);
    if (removed.length)
      this.undoNotice(
        failure
          ? t("ui.notes_delete_late_failed_0_1", plainNotice(failure), removed.length)
          : t("ui.notes_deleted_late_0", removed.length),
        workOf(removed, true)
      );
    else if (failure) backgroundResultNotice(t("ui.notes_delete_late_failed_0", plainNotice(failure)), undefined, 0);
  }
  private restNotice({ work, failure }: UnfinishedUndo): void {
    this.plugin.logs.appendLog("error", failure.message, failure);
    this.undoNotice(t("ui.notes_back_failed_0", work.notes.length), work);
  }
  /** A press takes the notice away, so what could not be written is offered again. */
  private undoNotice(message: string, work: NoteRemovalWork): void {
    const { removals, plugin, repo } = this;
    if (!removals) return;
    const putBack = async (): Promise<void> => {
      let result: Awaited<ReturnType<typeof giveBack>> = { done: [], changed: [] };
      await plugin.mutate(async () => {
        result = await giveBack(repo, removals, work);
      });
      plugin.rereadAllViews();
      if (result.changed.length)
        new Notice(
          t(
            result.done.length ? "ui.history_kept_cards_0" : "ui.history_kept_all_cards_0",
            [...new Set(result.changed)].join(t("ui.proof_join"))
          )
        );
      if (result.left) this.restNotice(result.left);
    };
    backgroundResultNotice(message, { label: t("ui.undo"), open: () => void putBack().catch(() => undefined) }, 0);
  }
  /** The rest of what a closed Obsidian cut off. Inside `mutate`, before a repair takes a card without a file for a lost one. */
  async finish(): Promise<void> {
    const copies = this.left;
    this.left = [];
    for (const copy of copies)
      try {
        await finishCopies(this.repo, [copy]);
      } catch (error) {
        this.failed(copy, error);
      }
    try {
      await this.finishRemovals();
    } catch (error) {
      this.plugin.logs.appendLog("error", error instanceof Error ? error.message : String(error), error);
    }
  }
}

/** Runs `use` with the file of the note at `path`; one still waiting to be written is written first. */
export function withNoteFile(repo: Repository, path: string, use: (file: TFile) => unknown): void {
  const run = (): void => void use(repo.file(path));
  if (repo.pendingNotes?.has(path)) repo.pendingNotes.write(path).then(run).catch(errorNotice);
  else run();
}
