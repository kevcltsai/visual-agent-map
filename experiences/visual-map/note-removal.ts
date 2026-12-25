/**
 * 「刪除筆記，留標題和摘要」: takes the text out of the notes of one card, several, or a branch. The cards, their titles and their summaries
 * stay; every note is backed up first (「打開舊版」), and one undo puts all of them back byte for byte. The map shows the result at once; the
 * files follow, and a closed Obsidian goes on with them at the next start.
 */
import { Notice } from "obsidian";
import { contentHash } from "../../core/content-hash";
import { isRecord } from "../../core/is-record";
import { hasNoteText } from "../../core/bare-note";
import { mapPool, NOTE_READS, writePool } from "../../core/map-pool";
import type { UnfinishedWork } from "../../core/unfinished-work";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { type CardUndoItem, joinCardUndo } from "../../map-history";
import { descendants, type MapNode } from "../../map-model";
import type { Note, Repository } from "../../repository";
import type { MapSession } from "./session/map-session";
import type { NoteWriteRecord } from "./note-write-record";

export interface NoteRemovalHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  noteRecord(): NoteWriteRecord;
  enqueue(work: () => Promise<void>): void;
  render(): void;
  aiWriting(id: string): boolean;
}
/** What a removal still has to do, by the note as it was: one that reads otherwise by then was changed, and stays. */
export interface NoteRemovalWork {
  id: string;
  notes: { path: string; hash: string }[];
}
type Backup = (path: string, content: string) => Promise<{ ok: boolean }>;

export function readNoteRemoval(value: unknown): NoteRemovalWork | null {
  if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.notes)) return null;
  const whole = value.notes.every(
    note => isRecord(note) && typeof note.path === "string" && typeof note.hash === "string"
  );
  return whole ? (value as unknown as NoteRemovalWork) : null;
}

/** Puts `to` in the place of `from`; false, with nothing written, when the note is not `from` any more. */
async function replaceNote(repo: Repository, path: string, from: string, to: string): Promise<boolean> {
  return (await repo.updateNoteRawGuarded(path, () => to, { expectedContent: from })) === "written";
}
async function takeText(
  repo: Repository,
  backup: Backup,
  note: { path: string; before: string; after: string }
): Promise<boolean> {
  // Nothing is taken out that was not kept first.
  if (!(await backup(note.path, note.before)).ok) throw new Error(t("ui.notes_delete_no_backup"));
  return replaceNote(repo, note.path, note.before, note.after);
}

/** Goes on with the removals a closed Obsidian cut off. */
export async function finishRemovals(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork>,
  backup: Backup
): Promise<void> {
  for (const work of await kept.left()) {
    await writePool(work.notes, NOTE_READS, async ({ path, hash }) => {
      if (repo.isDisposed() || !repo.hasNote(path)) return;
      const before = await repo.readNoteText(path);
      if (contentHash(before) === hash)
        await takeText(repo, backup, { path, before, after: repo.bareNote(path, before) });
    });
    if (!repo.isDisposed()) await kept.done(work.id);
  }
}

export class NoteRemoval {
  constructor(private readonly host: NoteRemovalHost) {}

  /** The notes of these cards; `branch`: of everything below them too. */
  start(ids: readonly string[], branch = false): void {
    const { path } = this.host.session();
    this.host.enqueue(async () => {
      const { map } = this.host.session();
      if (!map || this.host.session().path !== path) return;
      const all = new Set(branch ? ids.flatMap(id => [id, ...descendants(map.nodes, id)]) : ids);
      await this.remove(map.nodes.filter(node => all.has(node.id)));
    });
  }

  private async remove(nodes: readonly MapNode[]): Promise<void> {
    const session = this.host.session();
    const plugin = this.host.plugin(),
      { repo } = plugin,
      { map, history } = session;
    // The menu asked before this ran: AI work that started since would write its text back in.
    if (nodes.some(node => this.host.aiWriting(node.id))) return void new Notice(t("ui.split_busy"));
    const read = await mapPool(nodes, NOTE_READS, async node => {
      if (!repo.hasNote(node.path)) return [];
      const before = await repo.readNoteText(node.path);
      const after = repo.bareNote(node.path, before);
      if (!hasNoteText(before, after)) return [];
      return [
        {
          id: node.id,
          path: node.path,
          before,
          after,
          note: await repo.noteFromContent(node.path, after, map ?? undefined)
        }
      ];
    });
    const notes = read.flat();
    if (!notes.length)
      return void new Notice(t(nodes.length > 1 ? "ui.notes_delete_none" : "ui.notes_delete_none_one"));
    // Shown first: the files take a moment for a large branch.
    const shown = new Map<string, Note>(session.notes);
    for (const item of notes) shown.set(item.id, item.note);
    session.useNotes(shown);
    this.host.render();
    const kept = plugin.mapCopies.removals;
    const work = {
      id: crypto.randomUUID(),
      notes: notes.map(({ path, before }) => ({ path, hash: contentHash(before) }))
    };
    const done = new Set<string>();
    let failure: Error | undefined;
    try {
      await kept?.keep(work);
      await writePool(notes, NOTE_READS, async item => {
        if (repo.isDisposed()) return;
        if (await takeText(repo, (path, text) => plugin.backupBookNote(path, text), item)) done.add(item.id);
      });
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    // Unloaded in the middle: what is left is done at the next start.
    if (repo.isDisposed()) return;
    await kept?.done(work.id);
    const previous = history.undoEntry;
    const items: CardUndoItem[] = notes
      .filter(item => done.has(item.id))
      .map(({ path, before, after, note }) => {
        const swap = (from: string, to: string) => async (scope?: Repository) => {
          if (!(await replaceNote(scope ?? repo, path, from, to))) throw new Error(path);
        };
        return { name: note.title, undo: swap(after, before), redo: swap(before, after) };
      });
    if (items.length)
      history.pushSolo(
        joinCardUndo(items, t("ui.notes_delete_history"), NOTE_READS),
        notes.map(item => item.id)
      );
    this.host.render();
    if (items.length)
      this.host
        .noteRecord()
        .undoNotice(t(items.length > 1 ? "ui.notes_deleted_0" : "ui.notes_deleted_one", items.length), previous);
    // A card whose note stayed (it was changed meanwhile, or the writing failed) shows it again.
    if (items.length < notes.length) plugin.rereadAllViews();
    if (failure) throw failure;
  }
}
