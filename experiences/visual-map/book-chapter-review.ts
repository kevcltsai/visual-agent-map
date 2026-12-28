import { TFile, type App } from "obsidian";
import { chapterInconsistencies } from "../../core/book-pipeline/consistency";
import { cardRevision } from "../../core/book-pipeline/machine";
import { effectiveOrder, readBookPipeline, type BookPipelineData } from "../../core/book-pipeline/model";
import { chapterBody } from "../../core/book-pipeline/note-sections";
import type VisualAgentMapPlugin from "../../main";
import { alignCallouts, hasProgramCallouts } from "./book-pipeline-callouts";
import {
  BookReviewMemory,
  isReviewResolved,
  isRewriteAsked,
  readReviewState,
  reviewEntries,
  runTrackedRerun,
  type Gate2Card,
  type ReviewProblem,
  type ReviewState
} from "./book-pipeline-review";
import { RewriteUndo } from "./book-rewrite-undo";
import { justDoneOf } from "./just-done";
import type { MapSession } from "./session/map-session";
import { cardVault } from "../../core/card-vault";

export interface BookChapterReviewHost {
  app: App;
  plugin: VisualAgentMapPlugin;
  session: MapSession;
  closed(): boolean;
  /** The window the view lives in (a popout has its own timers). */
  timerWindow(): Window;
  hasBookPipeline(): boolean;
  /** Reads one card's note again into the session. */
  rereadCard(id: string): Promise<void>;
  render(): void;
}

/**
 * The open book's chapter review: which chapters still need a look at gate 2, the ticks in their notes' review boxes (read,
 * answered, folded) and one chapter's rerun. It holds its own state; `drop` ends it when the view leaves the map.
 */
export class BookChapterReview {
  /** Card reruns remembered for this map (memory only). */
  private memory = new BookReviewMemory();
  constructor(private readonly host: BookChapterReviewHost) {}

  /**
   * The chapters that still need a look at gate 2, in reading order: the count in the bar and the cycle of "next chapter to check".
   * The one place the bar decides this; today it is the proofreading rules over the loaded notes.
   */
  cards(data: BookPipelineData): Gate2Card[] {
    const map = this.host.session.map;
    if (!map) return [];
    return reviewEntries({
      proofContext: { runId: data.runId, revisionOf: id => cardRevision(data, id) },
      order: effectiveOrder(data),
      inconsistencies: id => chapterInconsistencies(data, id),
      titleOf: id => this.host.session.notes.get(id)?.title ?? map.nodes.find(node => node.id === id)?.path ?? id,
      noteOf: id => this.host.session.notes.get(id)
    })
      .filter(entry => this.resolved.get(entry.card.id) !== entry.fp)
      .map(entry => entry.card);
  }
  /** Chapters whose review box is ticked for the attention they have now (fingerprint they were ticked for); the bar does not count them. */
  private readonly resolved = new Map<string, string>();
  /** Whether the chapter's box is ticked for the attention it has now (its card then looks done on the map). */
  isResolved(id: string): boolean {
    const ticked = this.resolved.get(id);
    const read =
      ticked && this.host.session.map && this.host.hasBookPipeline()
        ? readBookPipeline(this.host.session.map)
        : undefined;
    if (read?.kind !== "usable" || !this.host.session.notes.get(id)) return false;
    const data = read.data;
    return reviewEntries({
      proofContext: { runId: data.runId, revisionOf: card => cardRevision(data, card) },
      order: [id],
      inconsistencies: card => chapterInconsistencies(data, card),
      titleOf: () => id,
      noteOf: card => this.host.session.notes.get(card)
    }).some(entry => entry.fp === ticked);
  }
  /** Resolutions run one after another (each reads the note and may write it). */
  private noteChain: Promise<void> = Promise.resolve();
  private epoch = 0;

  /** The review's logical map session; ordinary paints and read-backs do not replace it. */
  session(): () => boolean {
    const epoch = this.epoch;
    const mapId = this.host.session.map?.id;
    // No path check: renaming or moving the open map keeps its review (a switch or delete already bumps the epoch).
    return () => !this.host.closed() && this.epoch === epoch && this.host.session.map?.id === mapId;
  }

  drop(): void {
    this.epoch++;
    for (const id of [...this.foldTimers.keys()]) this.cancelFold(id);
    this.foldDue.clear();
    this.resolved.clear();
    this.memory = new BookReviewMemory();
  }

  queueResolve(id: string): Promise<void> {
    const current = this.session();
    this.noteChain = this.noteChain
      .then(async () => {
        if (current()) await this.resolve(id);
      })
      .catch(() => undefined);
    return this.noteChain;
  }
  /**
   * Reads one chapter's note and its box: a ticked box for the attention it has now resolves the chapter (the box folds at once; a
   * chapter whose only problem was the join with a neighbour confirms that join); otherwise the resolution is dropped.
   */
  async resolve(id: string): Promise<void> {
    const map = this.host.session.map;
    const mapPath = this.host.session.path;
    const current = this.session();
    if (!current() || !map || !mapPath) return;
    const read = readBookPipeline(map);
    if (read.kind !== "usable" || read.data.phase !== "gate2" || !effectiveOrder(read.data).includes(id)) return;
    const node = map.nodes.find(item => item.id === id);
    const file = node ? this.host.app.vault.getAbstractFileByPath(node.path) : null;
    if (!node || !(file instanceof TFile)) return;
    const text = await cardVault(this.host.app)
      .read(file)
      .catch(() => null);
    if (!current()) return;
    const note = await this.host.plugin.repo.readNote(node.path).catch(() => null);
    if (!current() || this.host.session.map !== map || text === null || !note) return;
    const entry = reviewEntries({
      proofContext: { runId: read.data.runId, revisionOf: other => cardRevision(read.data, other) },
      order: [id],
      inconsistencies: other => chapterInconsistencies(read.data, other),
      titleOf: () => note.title,
      noteOf: () => note
    })[0];
    const state = readReviewState(text);
    this.host.session.notes.set(id, note);
    // A hand-edited chapter's "rewrite" tick is a one-time command, not a resolution: it runs now, or waits in the box behind a running book.
    if (isRewriteAsked(state))
      void this.host.plugin.bookHandEdits.tick(mapPath, id).then(async () => {
        if (!current()) return;
        await this.host.rereadCard(id);
        if (current() && this.host.session.map === map) this.host.render();
      });
    if (!entry || !isReviewResolved(state, entry.fp)) {
      this.resolved.delete(id);
      this.cancelFold(id);
      // Unticked: the box asks its question again (it was titled "handled" or folded when it was ticked).
      if (entry && state && state.fp === entry.fp && (state.collapsed || state.handled))
        await this.host.plugin.bookCallouts.reopen(node.path);
      // Answered for an attention the chapter no longer has (a kept text edited since, say): the box is written again and asks.
      else if (entry && state && state.fp !== entry.fp && (state.collapsed || state.handled))
        await this.host.plugin.bookCallouts.reconcile(mapPath, this.mayCarryCallouts);
    } else if (state && !state.collapsed && !this.foldDue.delete(id)) {
      // Just ticked: the count drops now, the box says "handled" and folds three seconds later (mockup ⑦-3), in either view mode.
      this.resolved.set(id, entry.fp);
      // "Keep my version" is recorded once, at the tick (the box still asks its question): a later save of the note never moves the kept
      // record to the new text.
      // The note writes are scoped to the note, not the view: a confirmed answer is written through even if the view moves on.
      if (state.accept && !state.handled) await this.keepAnswer(node.path, state, entry.problems);
      await this.host.plugin.bookCallouts.markHandled(node.path);
      if (current()) this.scheduleFold(id);
    } else {
      this.resolved.set(id, entry.fp);
      // "Keep my version" ticked while no view was there to see it (the box still asks its question): recorded now, once.
      if (state?.accept && !state.handled) await this.keepAnswer(node.path, state, entry.problems);
      if (state && !state.collapsed) await this.host.plugin.bookCallouts.collapse(node.path);
      if (entry.problems.every(problem => problem.kind === "seam")) {
        await this.host.plugin.confirmBookSeam(mapPath, id).catch(() => undefined);
        await this.host.plugin.bookCallouts.reconcile(mapPath, this.mayCarryCallouts);
        if (current()) await this.host.rereadCard(id);
      }
    }
    if (current() && this.host.session.map === map) this.host.render();
  }
  /**
   * The first answer of a box: "keep my version" records the text as kept; "accept as it is" (Primary decision, principle C3: the
   * reader's answer stands) records the program's own text the same way, so a whole-book rerun no longer rewrites it. A box that only
   * asks about a join is a join to confirm, not a text to keep.
   */
  private async keepAnswer(path: string, state: ReviewState, problems: readonly ReviewProblem[]): Promise<void> {
    if (state.op) await this.host.plugin.bookHandEdits.keep(path);
    else if (!problems.every(problem => problem.kind === "seam")) await this.host.plugin.bookHandEdits.keep(path, true);
  }
  /** How long a ticked review box stays open under its "handled" title before it folds (mockup ⑦-3; tests shorten it). */
  foldDelayMs = 3000;
  /** Ticked boxes waiting to fold, by card id. */
  private readonly foldTimers = new Map<string, () => void>();
  /** Cards whose wait is over: their next resolution folds the box (and confirms a join). */
  private readonly foldDue = new Set<string>();
  private scheduleFold(id: string): void {
    if (this.foldTimers.has(id)) return;
    const current = this.session();
    const timerWindow = this.host.timerWindow();
    const cancel = (): void => timerWindow.clearTimeout(handle);
    const handle = timerWindow.setTimeout(() => {
      if (this.foldTimers.get(id) !== cancel) return;
      this.foldTimers.delete(id);
      if (!current()) return;
      this.foldDue.add(id);
      void this.queueResolve(id);
    }, this.foldDelayMs);
    this.foldTimers.set(id, cancel);
  }
  private cancelFold(id: string): void {
    const cancel = this.foldTimers.get(id);
    this.foldTimers.delete(id);
    cancel?.();
    this.foldDue.delete(id);
  }
  /**
   * Whether a note of this map may carry a program callout, from the note text this view already holds (the callouts sit in the
   * Detail, which is in memory): a note with none is not read again on a map open. A note not loaded is unknown (read it).
   */
  private readonly mayCarryCallouts = (id: string): boolean | undefined => {
    const note = this.host.session.notes.get(id);
    return note ? hasProgramCallouts(note.detail) : undefined;
  };
  /** After a map opens: its notes are aligned with its run (stale boxes of an earlier run removed, old runs drawn), then ticked boxes are read. */
  async reconcile(path: string, isCurrent: () => boolean): Promise<void> {
    try {
      // A finished book whose rerun was cut short (the plugin was unloaded) is closed first, so the boxes below follow the repaired state.
      await this.host.plugin.bookPipelineRuns?.repairFinished(path).catch(() => undefined);
      await this.host.plugin.bookPipelineRuns?.migrateCovers(path).catch(() => undefined);
      await this.host.plugin.bookCallouts.reconcile(path, this.mayCarryCallouts);
      if (this.host.closed() || !isCurrent() || !this.host.session.map) return;
      const read = readBookPipeline(this.host.session.map);
      if (read.kind !== "usable" || read.data.phase !== "gate2") return;
      // A rewrite queued in a box before the map was closed runs now when nothing is running.
      void this.host.plugin.bookHandEdits.drain(path);
      for (const card of this.cards(read.data)) {
        if (!isCurrent() || this.host.closed()) return;
        await this.queueResolve(card.id);
      }
    } catch {
      // Fire and forget from the map opening: the aligner logs its own failures, and nothing here may break the map.
    }
  }
  /** A save of a chapter note of the open book: its box may have been ticked or unticked. */
  noteModified(path: string): void {
    const read = this.host.session.map ? readBookPipeline(this.host.session.map) : null;
    if (!read || read.kind !== "usable" || read.data.phase !== "gate2") return;
    const id = this.host.session.map?.nodes.find(node => node.path === path)?.id;
    if (id && effectiveOrder(read.data).includes(id)) void this.queueResolve(id);
  }
  /** A chapter as it is before a rewrite, for the undo step of it. */
  undoOf(path: string, { id, path: notePath }: { id: string; path: string }): Promise<RewriteUndo | undefined> {
    const { plugin } = this.host;
    return RewriteUndo.begin(
      {
        repo: plugin.repo,
        running: () => !!plugin.getBookPipelineProgress(path)?.active,
        settled: () => plugin.bookCallouts.idle(),
        saved: ({ id, bookPipeline }) => {
          const open = this.host.session.map;
          if (open?.id === id && bookPipeline !== undefined) open.bookPipeline = bookPipeline;
        }
      },
      path,
      { id, path: notePath }
    );
  }
  /** One chapter's rerun, from the card button or the note: the chapter is read again when this map is still the open one. */
  async rerun(path: string, nodeId: string, overwrite?: { operation: string; fingerprint: string }): Promise<void> {
    const current = this.session();
    const node = this.host.session.map?.nodes.find(item => item.id === nodeId);
    const { plugin } = this.host;
    const undo = node && (await this.undoOf(path, node));
    const body = async (): Promise<string> =>
      node ? chapterBody(alignCallouts((await plugin.repo.readNote(node.path)).detail, undefined)) : "";
    const old = await body().catch(() => undefined);
    let finished = false;
    try {
      await runTrackedRerun(this.memory, nodeId, () =>
        plugin.rerunBookCard(path, nodeId, overwrite ? { overwrite } : {})
      );
      finished = true;
    } finally {
      // A rewrite that stopped or failed half-way can have written too: what it wrote goes back the same way.
      const step = await undo?.end().catch(() => undefined);
      if (current()) {
        if (step) this.host.session.history.push(step);
        await this.host.rereadCard(nodeId);
        if (current()) this.host.render();
        // The rewritten chapter is marked like any card just made; taking the rewrite back takes the mark away. A chapter the run left
        // as it is (the user's own words in it) gets a new plan at most, and no mark.
        const rewritten = finished && step && old !== undefined && (await body().catch(() => old)) !== old;
        const map = this.host.session.map;
        if (rewritten && current() && map) justDoneOf(plugin).made(map.id, nodeId, step);
      }
    }
  }
}
