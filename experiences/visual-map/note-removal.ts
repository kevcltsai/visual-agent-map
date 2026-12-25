/**
 * 「刪除筆記，留標題和摘要」: takes the text out of the notes of one card, several, or a branch. The cards, their titles and their summaries
 * stay; every note is backed up first (「打開舊版」), and one undo puts all of them back byte for byte. The map shows the result at once; the
 * files follow. Obsidian closed in the middle, of the removal or of its undo: the next start does the rest, and still offers the undo.
 */
import { Notice } from "obsidian";
import { isRecord } from "../../core/is-record";
import { hasNoteText } from "../../core/bare-note";
import { frontmatter } from "../../core/repository-frontmatter";
import { noteTitle } from "../../core/repository-note-body";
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
/** A removal, or with `back` its undo, over the notes it is for. One that reads neither way by then was changed, and stays. */
export interface NoteRemovalWork {
  id: string;
  back?: boolean;
  notes: RemovedNote[];
}
export interface RemovedNote {
  path: string;
  before: string;
  after: string;
}
type Backup = (path: string, content: string) => Promise<{ ok: boolean }>;

export function readNoteRemoval(value: unknown): NoteRemovalWork | null {
  if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.notes)) return null;
  const whole = value.notes.every(
    note => isRecord(note) && [note.path, note.before, note.after].every(part => typeof part === "string")
  );
  return whole ? (value as unknown as NoteRemovalWork) : null;
}

/** Puts `to` in the place of `from`; false, with nothing written, when the note is not `from` any more. */
async function replaceNote(repo: Repository, path: string, from: string, to: string): Promise<boolean> {
  return (await repo.updateNoteRawGuarded(path, () => to, { expectedContent: from })) === "written";
}
async function takeText(repo: Repository, backup: Backup, note: RemovedNote): Promise<boolean> {
  // Nothing is taken out that was not kept first.
  if (!(await backup(note.path, note.before)).ok) throw new Error(t("ui.notes_delete_no_backup"));
  return replaceNote(repo, note.path, note.before, note.after);
}

/** An undo that did not get to write all its notes: `work` has the ones that are left. */
export interface UnfinishedUndo {
  work: NoteRemovalWork;
  failure: Error;
}
const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/**
 * Puts the notes of an undo that is in no history back. `changed`: the titles of those that were changed since, which stay as they are.
 * `left`: what could not be written; it stays kept, and the same work can be given back again.
 */
export async function giveBack(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork>,
  work: NoteRemovalWork
): Promise<{ changed: string[]; left?: UnfinishedUndo }> {
  // Without room for it the notes themselves may still fit.
  await kept.keep(work).catch(() => undefined);
  const changed: string[] = [],
    notes: RemovedNote[] = [];
  let failure: Error | undefined;
  await writePool(work.notes, NOTE_READS, async note => {
    if (repo.isDisposed()) return;
    try {
      if (repo.hasNote(note.path)) {
        if (await replaceNote(repo, note.path, note.after, note.before)) return;
        if ((await repo.readNoteText(note.path)) === note.before) return;
      }
      changed.push(titleOf(note));
    } catch (error) {
      failure ??= asError(error);
      notes.push(note);
    }
  });
  if (failure) return { changed, left: { work: { ...work, notes }, failure } };
  if (!repo.isDisposed()) await kept.done(work.id);
  return { changed };
}
const titleOf = ({ path, before }: RemovedNote): string =>
  noteTitle(before, frontmatter(before), path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, ""));

/**
 * Goes on with what a closed Obsidian cut off. `removed`: the notes that are without their text now because of it. A removal that fails
 * (`failure`) ends there, as one the user sees does: tried again at a later start, it would empty notes that were put back meanwhile. An
 * undo that fails (`undos`) stays kept, since it only gives back.
 */
export async function finishRemovals(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork>,
  backup: Backup
): Promise<{ removed: RemovedNote[]; failure?: Error; undos: UnfinishedUndo[] }> {
  const removed: RemovedNote[] = [],
    undos: UnfinishedUndo[] = [];
  let failure: Error | undefined;
  for (const work of await kept.left()) {
    if (work.back) {
      const { left } = await giveBack(repo, kept, work);
      if (left) undos.push(left);
      continue;
    }
    try {
      await writePool(work.notes, NOTE_READS, async note => {
        if (repo.isDisposed() || !repo.hasNote(note.path)) return;
        if ((await repo.readNoteText(note.path)) === note.before) await takeText(repo, backup, note);
      });
    } catch (error) {
      failure ??= asError(error);
    }
    if (repo.isDisposed()) break;
    // Asked of the files: the run before this one took some of them.
    const gone = await mapPool(work.notes, NOTE_READS, async note =>
      repo.hasNote(note.path) && (await repo.readNoteText(note.path)) === note.after ? [note] : []
    );
    await kept.done(work.id);
    removed.push(...gone.flat());
  }
  return { removed, failure, undos };
}

/** Runs `run` with its work kept until it ended: only a closed Obsidian leaves it for the next start. */
async function keptWhile(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork> | undefined,
  work: NoteRemovalWork,
  run: () => Promise<void>
): Promise<void> {
  // An undo is worth a try also where its work cannot be kept: it only gives back.
  await kept?.keep(work).catch(error => {
    if (!work.back) throw error;
  });
  try {
    await run();
  } finally {
    if (!repo.isDisposed()) await kept?.done(work.id);
  }
}

export const workOf = (notes: readonly RemovedNote[], back: boolean): NoteRemovalWork => ({
  id: crypto.randomUUID(),
  back,
  notes: notes.map(({ path, before, after }) => ({ path, before, after }))
});

/** The history step: puts all these notes back, and takes their text out again; a note changed since stays, and `skipped` names it. */
function removalStep(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork> | undefined,
  notes: readonly RemovedNote[]
): ReturnType<typeof joinCardUndo> {
  const items = notes.map((note): CardUndoItem => {
    const { path, before, after } = note;
    const swap = (from: string, to: string) => async (scope?: Repository) => {
      const place = scope ?? repo;
      if (!place.hasNote(path) || !(await replaceNote(place, path, from, to))) throw new Error(path);
    };
    return { name: titleOf(note), undo: swap(after, before), redo: swap(before, after) };
  });
  const step = joinCardUndo(items, t("ui.notes_delete_history"), NOTE_READS);
  const { undo, redo } = step;
  step.undo = scope => keptWhile(repo, kept, workOf(notes, true), () => undo(scope));
  step.redo = scope => keptWhile(repo, kept, workOf(notes, false), () => redo(scope));
  return step;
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
    const done = new Set<string>();
    let failure: Error | undefined;
    try {
      await keptWhile(repo, kept, workOf(notes, false), () =>
        writePool(notes, NOTE_READS, async item => {
          if (repo.isDisposed()) return;
          if (await takeText(repo, (path, text) => plugin.backupBookNote(path, text), item)) done.add(item.id);
        })
      );
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    // Unloaded in the middle: what is left is done at the next start.
    if (repo.isDisposed()) return;
    const previous = history.undoEntry;
    const taken = notes.filter(item => done.has(item.id));
    if (taken.length)
      history.pushSolo(
        removalStep(repo, kept, taken),
        notes.map(item => item.id)
      );
    this.host.render();
    if (taken.length)
      this.host
        .noteRecord()
        .undoNotice(t(taken.length > 1 ? "ui.notes_deleted_0" : "ui.notes_deleted_one", taken.length), previous);
    // A card whose note stayed (it was changed meanwhile, or the writing failed) shows it again.
    if (taken.length < notes.length) plugin.rereadAllViews();
    if (failure) throw failure;
  }
}
