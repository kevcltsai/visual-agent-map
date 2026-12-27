/**
 * 「刪除筆記，留標題和摘要」: takes the text out of the notes of one card, several, or a branch. The cards, their titles and their summaries
 * stay; a copy of every note goes to the trash first, one is an earlier version until Obsidian is closed (「打開舊版」), and one undo puts all of them back byte for byte. The map shows the result at once; the
 * files follow. Obsidian closed in the middle, of the removal or of its undo: the next start does the rest, and still offers the undo.
 */
import { Notice } from "obsidian";
import { PlainError } from "../../ai/plain-error";
import { isRecord } from "../../core/is-record";
import { hasNoteText } from "../../core/bare-note";
import { frontmatter } from "../../core/repository-frontmatter";
import { noteTitle } from "../../core/repository-note-body";
import { mapPool, NOTE_READS, writePool } from "../../core/map-pool";
import type { UnfinishedWork } from "../../core/unfinished-work";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { joinCardUndo } from "../../map-history";
import { descendants, type MapNode } from "../../map-model";
import type { Note, Repository } from "../../repository";
import type { MapSession } from "./session/map-session";
import { copyToTrash } from "./deleted-notes";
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
/** Puts copies of these notes into the trash (deleted-notes.ts); nothing is taken out when it throws. */
type ToTrash = (notes: readonly RemovedNote[]) => Promise<void>;
/** `copyToTrash`, with the reason in words the user can act on. */
export const toTrash =
  (plugin: VisualAgentMapPlugin): ToTrash =>
  notes =>
    copyToTrash(plugin.app, notes).catch((error: unknown) => {
      plugin.logs.appendLog("error", asError(error).message, error);
      throw new Error(t("ui.notes_delete_no_backup"));
    });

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

/** Writes the notes as they were (`back`), or without their text. `changed` reads neither way and stays; `failed` could not be written. */
async function swapNotes(repo: Repository, notes: readonly RemovedNote[], back: boolean): Promise<Swapped> {
  const result: Swapped = { done: [], changed: [], failed: [] };
  await writePool(notes, NOTE_READS, async note => {
    if (repo.isDisposed()) return;
    const [from, to] = back ? [note.after, note.before] : [note.before, note.after];
    try {
      const there =
        repo.hasNote(note.path) &&
        ((await replaceNote(repo, note.path, from, to)) || (await repo.readNoteText(note.path)) === to);
      result[there ? "done" : "changed"].push(note);
    } catch (error) {
      result.failure ??= asError(error);
      result.failed.push(note);
    }
  });
  return result;
}
interface Swapped {
  done: RemovedNote[];
  changed: RemovedNote[];
  failed: RemovedNote[];
  failure?: Error;
}

/** Puts the notes of a removal back. `left`: what could not be written; it is kept where that is possible, and can be given back again. */
export async function giveBack(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork> | undefined,
  work: NoteRemovalWork
): Promise<{ done: RemovedNote[]; changed: string[]; left?: UnfinishedUndo }> {
  // Without room for it the notes themselves may still fit.
  await kept?.keep(work).catch(() => undefined);
  const { done, changed, failed, failure } = await swapNotes(repo, work.notes, true);
  const result = { done, changed: changed.map(titleOf) };
  if (failure) return { ...result, left: { work: { ...work, notes: failed }, failure } };
  if (!repo.isDisposed()) await kept?.done(work.id);
  return result;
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
  backup: Backup,
  trash: ToTrash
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
      // Again also for one that got there before Obsidian was closed: twice in the trash is better than not at all.
      const left = await mapPool(work.notes, NOTE_READS, async note =>
        repo.hasNote(note.path) && (await repo.readNoteText(note.path)) === note.before ? [note] : []
      );
      await trash(left.flat());
      await writePool(left.flat(), NOTE_READS, async note => {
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
  await kept?.keep(work);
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

/**
 * The history step of a removal: puts its notes back, and takes their text out again. A note changed since stays, and `skipped` names it.
 * One that could not be written throws with the reason, so the step stays where it is and can be pressed again.
 */
function removalStep(
  repo: Repository,
  kept: UnfinishedWork<NoteRemovalWork> | undefined,
  notes: RemovedNote[],
  /** Some notes could not be written: the maps read them again, and the log keeps the cause. */
  partly: (failure: Error) => void
): Pick<ReturnType<typeof joinCardUndo>, "label" | "skipped" | "undo" | "redo"> {
  const back = workOf(notes, true);
  // Only what was put back is taken out again.
  let going = notes;
  const ended = (done: RemovedNote[], changed: string[]): void => {
    if (!done.length && changed.length)
      throw new PlainError(t("ui.history_kept_all_cards_0", [...new Set(changed)].join(t("ui.proof_join"))));
    going = done;
    step.skipped = changed;
  };
  const step = {
    label: t("ui.notes_delete_history"),
    skipped: [] as string[],
    onBookSave: "keep" as const,
    undo: async (scope?: Repository): Promise<void> => {
      const { done, changed, left } = await giveBack(scope ?? repo, kept, { ...back, notes: going });
      if (left) {
        partly(left.failure);
        throw new PlainError(t("ui.notes_back_failed_0", left.work.notes.length));
      }
      ended(done, changed);
    },
    redo: async (scope?: Repository): Promise<void> => {
      const work = workOf(going, false);
      await keptWhile(repo, kept, work, async () => {
        const { done, changed, failure } = await swapNotes(scope ?? repo, going, false);
        if (failure) {
          partly(failure);
          throw failure;
        }
        ended(done, changed.map(titleOf));
      });
    }
  };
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
      await keptWhile(repo, kept, workOf(notes, false), async () => {
        await toTrash(plugin)(notes);
        await writePool(notes, NOTE_READS, async item => {
          if (repo.isDisposed()) return;
          if (await takeText(repo, (path, text) => plugin.backupBookNote(path, text), item)) done.add(item.id);
        });
      });
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    // Unloaded in the middle: what is left is done at the next start.
    if (repo.isDisposed()) return;
    const previous = history.undoEntry;
    const taken = notes.filter(item => done.has(item.id));
    if (taken.length)
      history.pushSolo(
        removalStep(repo, kept, taken, failure => {
          plugin.logs.appendLog("error", failure.message, failure);
          plugin.rereadAllViews();
        }),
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
