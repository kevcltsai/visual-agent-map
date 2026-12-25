import { isLegacyAiCard } from "../../core/legacy-ai-card";
import { frontmatter } from "../../core/repository-frontmatter";
import { MERGE_DONE_NOTICE_MS } from "./merge-flow";
import { backgroundResultNotice, lateUndoNotice, type BackgroundAction } from "../../ui/background-run";
import { noteLanguageOf, outputStructure, t, type ContentLanguage } from "../../i18n";
import { parseYaml, TFile } from "obsidian";
import { noteTextAiLocked } from "../../note-values";
import { noteUndoStep, type ExactBytes } from "./note-undo";
import { type MapDocument } from "../../map-model";
import { History, joinCardUndo, type CardUndoItem } from "../../map-history";
import { type Note, type Repository } from "../../repository";
import { canonicalDetail } from "../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../ai/markdown-blocks";
import type { DetailTemplate } from "../../ai/detail-templates";
import type { UpdateMode } from "../../ai/note-style-recipe";
import { justDoneOf, type JustDone } from "./just-done";
import { AiNoteWriter, NoteTextWriter } from "./ai-note-write";
import { backupNoteFile } from "./note-backup";
import { type QueuedCharts, type WritebackHooks } from "./topic-run";
import type { CardWatch } from "./research-flow";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import type { ResearchObserver } from "../../ai/research-observer";
import type { App, Vault } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession, Action } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";

export const TASK_PROGRESS_PREFIX = "vam-task:";

/** What recording a note write needs from the map view. */
export interface NoteWriteRecordHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  cards(): CardTaskContext;
  closed(): boolean;
  updateHistoryButtons(): void;
  enqueue(work: () => Promise<void>): void;
  travel(redo: boolean): Promise<void>;
  clearOtherViewHistories(): void;
}

/** What follows a note write of the open map: its undo step and notice, the diagrams added later and the progress line. */
export class NoteWriteRecord {
  /** The text an AI run last wrote to each note: what {@link markAligned} counts as seen, so a change the user made since still shows. */
  readonly runTexts = new Map<string, { summary: string; detail: string }>();
  /** The writes of an AI result this window makes itself. */
  readonly writer = new AiNoteWriter({
    repository: () => this.plugin.repo,
    mutate: () => work => this.plugin.mutate(work),
    clearOtherHistory: () => this.host.clearOtherViewHistories()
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
    if (entry && entry !== previous)
      backgroundResultNotice(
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
    else backgroundResultNotice(message, more, timeout);
  }
  /** A merge or an integration wrote the card `id`: it is marked on the map with its Undo in the header, and nothing is said. */
  markMade(id: string, previous: Action | undefined): void {
    const entry = this.history.undoEntry;
    // Collected for a step of its run (see collectWrites): the run marks its cards.
    // (and nothing to mark when another map was opened meanwhile).
    if (!this.map?.nodes.some(node => node.id === id) || (entry === previous && this.collecting.length)) return;
    this.justDone.made(this.map.id, id, entry === previous ? undefined : entry);
  }
  /** The marks of what was just finished. */
  get justDone(): JustDone {
    return justDoneOf(this.plugin);
  }
  /** What "the note is still as written" means for the background diagram step: every field a user or run can change. */
  private chartSnapshot(note: Note): string {
    return JSON.stringify([
      note.title,
      note.summary,
      note.detail,
      note.prompt,
      note.rules,
      note.visualReferences,
      note.newFindings,
      note.researchMode,
      note.visualMode,
      note.status,
      note.sourcePaths,
      note.referencePaths,
      note.thinkingOrigin
    ]);
  }
  /**
   * Starts the diagram step in the background for a note that was just written and returns at once. The diagrams are
   * applied (as their own undoable entry) only when the note still equals what was written and no run is active on
   * it; otherwise they are dropped and the note stays as written.
   */
  queueCharts(job: {
    path: string;
    saved: Note;
    context: TaskContext;
    detail: string;
    formatIssues?: AiResult["formatIssues"];
    model: string;
    reasoning?: ReasoningLevel;
    language: ContentLanguage;
    template?: DetailTemplate;
    updateMode?: UpdateMode;
    preserve?: (charted: string) => boolean;
    owner?: AbortSignal;
  }): void {
    const path = job.path;
    // AI lock: no diagrams are asked for a locked topic, and a result that lands after a lock is not written.
    if (job.saved.aiLocked) return;
    const map = this.map ?? undefined;
    const read = { ...job.saved };
    this.plugin.addChartsAfterWrite({
      path,
      context: job.context,
      detail: job.detail,
      countIssues: job.formatIssues,
      model: job.model,
      reasoning: job.reasoning,
      owner: job.owner,
      apply: async charted => {
        // A later undo may have parked the note (an undone AI card goes to Unassigned): the diagrams are stale, not an error.
        if (this.plugin.topicRuns.noteRuns.holds(path, "running") || !this.plugin.repo.hasNote(path)) return false;
        const outcome = await this.writer.write({
          path,
          map,
          inQueue: true,
          read,
          anyTopic: true,
          version: note => this.chartSnapshot(note),
          // The caller (the chart queue) has just looked, and nothing here waits for an AI.
          stopped: () => false,
          content: (_latest, raw) => {
            // A legacy AI card (a marked region kept after the flag was cleared, or its metadata) refuses this writer at
            // commit; the write is guarded on these same bytes, so the refusal is a stale chart, not an error.
            if (raw !== undefined && isLegacyAiCard(raw, frontmatter(raw))) return undefined;
            // "Add new findings on top": the diagrams may only touch the new text. The whole Detail is not normalized (that
            // would move the old text); the diagrammed text must still hold every old piece, or the diagrams are dropped.
            const top = job.updateMode === "top";
            if (top && !job.preserve?.(charted)) return undefined;
            return {
              patch: {
                detail: top
                  ? charted
                  : canonicalDetail(guardInlineHtmlLinks(charted), noteLanguageOf(job.language), job.template),
                aiDetail: "follow-up"
              },
              options: { detailTemplate: job.template, structure: outputStructure(job.language) }
            };
          },
          written: ({ before, after }) => {
            if (!this.closed)
              this.recordNoteWrite(path, before, after, t("ui.add_charts_history"), false, undefined, true);
          }
        });
        if (outcome.answer === "gone") throw outcome.error;
        return outcome.answer === "written";
      }
    });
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
      }
    };
    const run = this.collecting.find(item => item.paths.has(path));
    if (run) {
      run.notes.set(path, after.title || path);
      run.items.push({ name: after.title || path, undo: scope => step.undo(scope), redo: scope => step.redo(scope) });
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
    return this.host.app().vault;
  }
  /** Byte-exact backup of a card's text before the pipeline rewrites it (never overwrites an earlier backup). */
  async bookBackupNote(path: string, content: string): Promise<{ ok: true; path: string } | { ok: false }> {
    return (await this.writebackHooks().backupNote?.(path, content)) ?? { ok: false };
  }
  /**
   * What the "only the new content" write-back needs from the vault: the whole text of the note file and a byte-exact backup
   * of it under `<style folder>/<Backups>/<Notes>/`. Each folder level is the first spelling that already exists. The
   * folders are created only when a backup is made.
   */
  writebackHooks(): WritebackHooks {
    const vault = this.host.app().vault;
    return {
      readRaw: async path => {
        const file = vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(path);
        return vault.read(file);
      },
      backupNote: async (path, content) => {
        const saved = await backupNoteFile(vault, {
          styleFolder: this.host.cards().noteStyles.folder(),
          language: this.plugin.settings.language,
          path,
          content
        });
        if (saved.ok) this.justDone.backedUp(path, saved.path);
        return saved;
      }
    };
  }
  recordProofFix(path: string, before: Note, after: Note): void {
    this.recordNoteWrite(path, before, after, t("ui.proof_fix"));
  }
  /** The charts of a card of a batch: after the cross proofread when `watch` is on the card, else now. Stopping `owner` ends them. */
  queueBatchCharts(queued: QueuedCharts, watch: CardWatch | undefined, owner: AbortSignal | undefined): void {
    const job = { ...queued, owner };
    if (watch)
      watch.holdCharts((saved, signal) => this.startHeldCharts({ ...job, saved, detail: saved.detail }, signal));
    else this.queueCharts(job);
  }
  /** Charts that waited for the rest of the batch: none are asked for a note that changed, was locked or has another run on it since. */
  private async startHeldCharts(job: QueuedCharts, signal: AbortSignal): Promise<void> {
    const latest = await this.plugin.repo.readNote(job.path, this.map ?? undefined);
    if (signal.aborted || latest.aiLocked || this.plugin.topicRuns.noteRuns.holds(job.path, "running")) return;
    if (this.chartSnapshot(latest) === this.chartSnapshot(job.saved)) this.queueCharts(job);
  }
}
