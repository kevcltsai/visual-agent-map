import { historyShelfOf } from "./session/history-shelf";
import { MERGE_DONE_NOTICE_MS } from "./merge-flow";
import { backgroundResultNotice, lateUndoNotice, type BackgroundAction } from "../../ui/background-run";
import { t } from "../../i18n";
import { parseYaml, TFile } from "obsidian";
import { noteTextAiLocked } from "../../note-values";
import { noteUndoStep, type ExactBytes } from "./note-undo";
import { type MapDocument } from "../../map-model";
import { effectiveOrder, readBookPipeline } from "../../core/book-pipeline/model";
import { History, joinCardUndo, type CardUndoItem } from "../../map-history";
import { type Note, type Repository } from "../../repository";
import { justDoneOf, type JustDone } from "./just-done";
import { AiNoteWriter, NoteTextWriter } from "./ai-note-write";
import type { WritebackHooks } from "./topic-run";
import type { CardWrite } from "./card-research";
import type { ChartSteps, ChartTarget } from "./research-charts";
import type { ResearchObserver } from "../../ai/research-observer";
import type { App, Vault } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession, Action } from "./session/map-session";
import { copyToTrash } from "./deleted-notes";
import type { CardTaskContext } from "./card-task-context";
import { cardVault } from "../../core/card-vault";

export const TASK_PROGRESS_PREFIX = "vam-task:";

/** What recording a note write needs from the map view. */
export interface NoteWriteRecordHost {
  /** The view the map is open in. */
  owner(): object;
  app(): App;
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  cards(): CardTaskContext;
  closed(): boolean;
  updateHistoryButtons(): void;
  enqueue(work: () => Promise<void>): void;
  travel(redo: boolean): Promise<void>;
}

/** What follows a note write of the open map: its undo step and notice, the diagrams added later and the progress line. */
export class NoteWriteRecord {
  /** The text an AI run last wrote to each note: what {@link markAligned} counts as seen, so a change the user made since still shows. */
  readonly runTexts = new Map<string, { summary: string; detail: string }>();
  /** The writes of an AI result this window makes itself. */
  readonly writer = new AiNoteWriter({
    repository: () => this.plugin.repo,
    mutate: () => work => this.plugin.mutate(work),
    clearOtherHistory: (_origin, note) => {
      for (const view of this.host.plugin().views())
        if (view !== this.host.owner()) view.historyTravel.clearUndoHistory();
      historyShelfOf(this.host.plugin()).forgetNote(note);
    }
  });
  /** The changes of a note's own text (the texts of a tab), and the one backup of a card before a run replaces its text. */
  readonly texts = new NoteTextWriter({
    repository: () => this.plugin.repo,
    readRaw: path => this.writebackHooks().readRaw!(path),
    backupNote: (path, content) => this.bookBackupNote(path, content),
    isLocked: raw => noteTextAiLocked(raw, parseYaml)
  });
  constructor(private readonly host: NoteWriteRecordHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** The progress key of this map's multi-select synthesis or AI merge (a name no Vault path can have). */
  taskProgressKey(kind: "integration" | "merge", mapPath = this.path): string {
    return `${TASK_PROGRESS_PREFIX}${kind}:${mapPath}`;
  }
  /**
   * Stage, seconds and the unsaved preview of one synthesis or merge request. `key` is the note path (child synthesis) or a
   * task key. The entry belongs to the caller: `end()` runs when the answer arrives (before anything is written), and again
   * in the caller's finally. A key that already has an entry (a chart step of that note) is left alone.
   */
  startTaskProgress(key: string, model: string): { observer?: ResearchObserver; end: () => void } {
    const progress = this.plugin.researchProgress;
    if (!progress || progress.get(key)) return { end: () => {} };
    let attempt = "starting";
    progress.begin(key, attempt, Date.now(), model);
    const entry = progress.get(key);
    let ended = false;
    const current = (): boolean => !ended && !!entry && progress.get(key) === entry;
    return {
      observer: {
        onAttempt: id => {
          if (!current()) return;
          attempt = id;
          progress.newAttempt(key, id, Date.now());
        },
        onStage: (id, stage, query) => {
          if (current()) progress.stage(key, id, stage, Date.now(), query);
        },
        onPreview: (id, fields) => {
          if (current()) progress.preview(key, id, fields ?? {});
        }
      },
      end: () => {
        if (!current()) return;
        ended = true;
        progress.end(key, attempt);
      }
    };
  }
  /**
   * A done Notice with Undo while the write is still the newest history step (the merge pattern). A press that comes too late
   * says so: the button never does nothing without a word. `more`: buttons before it.
   */
  undoNotice(
    message: string,
    previous: Action | undefined,
    timeout = MERGE_DONE_NOTICE_MS,
    more: readonly BackgroundAction[] = []
  ): void {
    const entry = this.history.undoEntry;
    // Collected for a step of its run (see collectWrites): the run tells it, with one Undo for all of it.
    if (entry === previous && this.collecting.length) return;
    if (entry && entry !== previous) {
      const notice = backgroundResultNotice(
        message,
        [
          ...more,
          {
            label: t("ui.undo"),
            open: () => {
              if (this.closed) return;
              // Asked when its turn comes: another change may wait in the queue before it.
              this.host.enqueue(async () => {
                if (this.history.undoEntry === entry) await this.host.travel(false);
                else lateUndoNotice(this.history.holds(entry));
              });
            }
          }
        ],
        timeout
      );
      // Undone in any way, by its button or the key, what it says is no longer so.
      const { undo } = entry;
      entry.undo = async scope => {
        await undo.call(entry, scope);
        notice.hide();
      };
    } else backgroundResultNotice(message, more, timeout);
  }
  /** A merge or an integration wrote the card `id`: it is marked on the map with its Undo in the header, and nothing is said. */
  markMade(id: string, previous: Action | undefined): void {
    const entry = this.history.undoEntry;
    // Collected for a step of its run (see collectWrites): the run marks its cards.
    // (and nothing to mark when another map was opened meanwhile).
    if (!this.map?.nodes.some(node => node.id === id) || (entry === previous && this.collecting.length)) return;
    this.justDone.made(this.map.id, id, entry === previous ? undefined : entry);
  }
  /** A copy of notes the user deletes text from, in the trash; throws when it could not be made. */
  toTrash(notes: ReadonlyArray<{ path: string; before: string }>): Promise<void> {
    return copyToTrash(this.host.app(), notes);
  }
  /** The marks of what was just finished. */
  get justDone(): JustDone {
    return justDoneOf(this.plugin);
  }
  /** Keeps one write of a card's research, or of the charts VAM adds to a note by itself, as its undo step. */
  record({ kind, path, before, after, bytes }: CardWrite): void {
    if (kind === "text") this.recordNoteWrite(path, before, after, t("ui.research_task"), true, bytes && { bytes });
    else if (kind === "proof") this.recordProofFix(path, before, after);
    else if (kind === "picture") this.recordNoteWrite(path, before, after, t("ui.research_image_undo"));
    else if (!this.closed)
      this.recordNoteWrite(path, before, after, t("ui.add_charts_history"), false, undefined, true);
  }
  /** Where the charts of a note of this map go. */
  charts(steps: ChartSteps = {}): ChartTarget {
    return {
      map: () => this.map ?? undefined,
      origin: this.host.owner(),
      record: write => this.record(write),
      ...steps
    };
  }
  /** A card of this map's book while it is being written: AI is locked on it for the user, so what is written is the book's. */
  private inRunningBook(path: string): boolean {
    const read = this.map && readBookPipeline(this.map);
    const id = this.map?.nodes.find(node => node.path === path)?.id;
    return read?.kind === "usable" && read.data.status === "running" && !!id && effectiveOrder(read.data).includes(id);
  }
  recordNoteWrite(
    path: string,
    before: Note,
    after: Note,
    label: string,
    followsAligned = false,
    exact?: ExactBytes,
    /** Diagrams VAM added by itself to a note it had just written. */
    diagrams = false
  ): void {
    this.runTexts.set(path, { summary: after.summary, detail: after.detail });
    const written = noteUndoStep({ repo: this.plugin.repo, path, before, after, label, followsAligned, exact });
    // Undoing the write also stops the diagrams still being made for it: they could only land on text the user took back.
    const step = {
      ...written,
      undo: async (scope?: Repository): Promise<void> => {
        await written.undo(scope);
        this.plugin.abortChartJobs(path);
      },
      onBookSave: this.inRunningBook(path) ? ("drop" as const) : ("keep" as const)
    };
    const run = this.collecting.find(item => item.paths.has(path));
    if (run) {
      run.notes.set(path, after.title || path);
      run.items.push({
        name: after.title || path,
        undo: scope => step.undo(scope),
        redo: scope => step.redo(scope),
        onBookSave: step.onBookSave
      });
    } else if (diagrams) this.history.pushDiagrams(step, path);
    else this.history.push(step);
    if (!run && !diagrams) this.history.noteWrites(step, [path]);
    this.host.updateHistoryButtons();
  }
  /** The runs whose note writes become one undo step at their end instead of a step each (see {@link collectWrites}). */
  private collecting: Array<{ paths: ReadonlySet<string>; items: CardUndoItem[]; notes: Map<string, string> }> = [];
  /**
   * Until `end()`, the writes of these notes are not undo steps of their own: they are collected in `items`, oldest first (`notes`: their titles by path), for
   * the run to push as one step. A write after `end()` is a step of its own again.
   */
  collectWrites(paths: Iterable<string>): { items: CardUndoItem[]; notes: Map<string, string>; end: () => void } {
    const run = { paths: new Set(paths), items: [] as CardUndoItem[], notes: new Map<string, string>() };
    this.collecting.push(run);
    return {
      items: run.items,
      notes: run.notes,
      end: () => void (this.collecting = this.collecting.filter(item => item !== run))
    };
  }
  /**
   * Runs `work` (an integration) and makes all it writes to `nodes` one undo step, also when it stopped or failed
   * half-way: what was written until then goes back at once. `live`: the map it began on is still open. The first of `nodes`, which
   * the others are integrated into, is marked with it on the map.
   */
  async asOneStep(
    nodes: ReadonlyArray<{ id: string; path: string }>,
    live: () => boolean,
    work: () => Promise<void>
  ): Promise<void> {
    const { history } = this;
    const writes = this.collectWrites(nodes.map(node => node.path));
    try {
      await work();
    } finally {
      writes.end();
      if (writes.items.length && live()) {
        const previous = history.undoEntry;
        const step = joinCardUndo(writes.items, t("ui.synthesize_subtopics"));
        history.pushSolo(
          step,
          nodes.map(node => node.id)
        );
        history.noteWrites(
          step,
          nodes.map(node => node.path)
        );
        this.host.updateHistoryButtons();
        this.markMade(nodes[0].id, previous);
      }
    }
  }
  /** The vault the notes are in. */
  vault(): Vault {
    return cardVault(this.host.app());
  }
  /** Byte-exact backup of a card's text before the pipeline rewrites it (never overwrites an earlier backup). */
  async bookBackupNote(path: string, content: string): Promise<{ ok: true; path: string } | { ok: false }> {
    return (await this.writebackHooks().backupNote?.(path, content)) ?? { ok: false };
  }
  /**
   * What the "only the new content" write-back needs from the vault: the whole text of the note file and a byte-exact backup
   * of it (note-backup.ts).
   */
  writebackHooks(): WritebackHooks {
    const vault = this.vault();
    return {
      readRaw: async path => {
        const file = vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(path);
        return vault.read(file);
      },
      backupNote: async (path, content) => {
        const saved = await this.plugin.backupBookNote(path, content);
        if (saved.ok) this.justDone.backedUp(path, saved.path);
        return saved;
      }
    };
  }
  recordProofFix(path: string, before: Note, after: Note): void {
    this.recordNoteWrite(path, before, after, t("ui.proof_fix"));
  }
}
