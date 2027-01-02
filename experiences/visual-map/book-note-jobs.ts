/**
 * The notes slot of a picture book: the two jobs the reader starts on one finished chapter, applying their notes and "Find another
 * picture". One job per map, exclusive with a drive; each backs the note up first, spends through the map's budget, re-checks after the
 * model calls and writes once through the note port. Same rules as the run: after dispose nothing is written.
 */
import { movedPaths, PathMap } from "../../core/moved-paths";
import { bookKindOf } from "../../core/book-pipeline/book-kind";
import { keepRunModels } from "../../core/book-pipeline/run-models";
import { isBudgetExhausted } from "../../core/admission";
import { createBudgetAdmission, createStoreBudgetPort } from "../../core/book-pipeline/budget";
import { bodyImageUrls } from "../../core/book-pipeline/body-safety";
import { imageKey } from "../../core/book-pipeline/image-dedupe";
import { formatPipelineLog } from "../../core/book-pipeline/log";
import {
  figureLines,
  readFigure,
  retagRecordLine,
  slotsRecordLine,
  swapFigureStamped,
  type FigureSwap
} from "../../core/book-pipeline/refind-slot";
import { PipelineStore, cardRevision } from "../../core/book-pipeline/machine";
import {
  effectiveOrder,
  readBookPipeline,
  reserveBudget,
  mergeBudget,
  type BookPipelineData
} from "../../core/book-pipeline/model";
import {
  applyNotesStep,
  MAX_NOTE_PARAGRAPHS,
  type ApplyNotesRequest
} from "../../core/steps/book-pipeline/apply-notes";
import { applyReplies, snapshotNotes, type AppliedEdit, type ApplyOutcome } from "../../core/book-pipeline/notes-apply";
import { findNotes } from "../../core/book-pipeline/book-notes";
import { detailBlockOf } from "../../core/book-pipeline/note-sections";
import { parseBookPlanDecisions, parseImageSlots } from "../../core/book-pipeline/plan-text";
import { effectiveSettings } from "../../core/book-pipeline/settings";
import { coverSourceKey } from "../../core/book-pipeline/cover-block";
import { translate, type ContentLanguage } from "../../i18n";
import type { AskedEdit } from "../../core/note-user-words";
import type { MapDocument } from "../../map-model";
import { choosePictures, latestSlotsRecord, shortHash } from "../../core/book-pipeline/image-slots";
import { untilAborted } from "../../core/abort";
import type { MapNode } from "../../map-graph";
import { programStampRaw } from "../../core/book-pipeline/body-integrity";
import { type PictureJob, type PictureSearch, PictureSearcher, offText } from "./book-picture-search";
import { bookScopeRoot } from "../../core/book-tree";
import { BookPipelineRunError, internalCode } from "./book-pipeline-run-error";
import type { BookPipelinePorts, PipelineCard } from "./book-pipeline-run";

/** The chapter notes as the reader's notes are applied to them. */
export interface ChapterNotesPort {
  readText(path: string): Promise<string>;
  write(path: string, transform: (text: string) => string): Promise<"written" | "unchanged" | "refused">;
  /** `next`, an AI's text over `text`, with the user's own words it left out put back. `asked`: the notes it answers. */
  keepWords?(path: string, text: string, next: string, asked: AskedEdit): string;
}

/** What a job asks of the run that owns it. */
export interface BookNoteJobsHost {
  /** True while a drive holds the map: the jobs refuse then. */
  isDriving(mapPath: string): boolean;
  /** The run's exit check of new lines: true when they show something outside `allowed`. */
  exitCheck(cleaned: string, allowed: ReadonlySet<string>): boolean;
}

/** The neighbour's "join not yet checked" line (a rerun and an applied note both write it). Shown to the reader, so it follows the map language itself (zh-CN stays Simplified), not the Traditional-only note.* text. */
export function seamText(language: ContentLanguage, at: number, revision: number | string): string {
  return translate(language, "ui.book_seam_unchecked", at + 1, String(revision));
}

/** What one apply-notes job did. `edits` carry the before/after of each replaced paragraph (the undo's input). */
export interface NotesApplyResult {
  applied: number;
  skipped: number;
  marked: number;
  edits: AppliedEdit[];
  /** Paragraphs whose rewrite was refused (left alone, note kept), with the reason. */
  refused?: { id: string; reason: string }[];
}

/**
 * What one refind job did: nothing found, every search call failed (the picture service did not answer; not the same as "none"), both
 * writing nothing, or the swap it wrote with the chapter's text before and after (the undo's input).
 */
export interface RefindDirection {
  explains: string;
  search: string[];
}

export type RefindResult =
  | { kind: "none" }
  | { kind: "failed"; reason: "search_failed" }
  | {
      kind: "replaced";
      path: string;
      before: string;
      after: string;
      swap: FigureSwap;
      language: string;
      /** An atlas book: the text beside the picture may need a redo (the picture is the chapter's subject). */
      atlas?: true;
    };

export class BookNoteJobs {
  private readonly notesJobs = new PathMap<AbortController>();
  private disposed = false;

  constructor(
    private readonly ports: BookPipelinePorts,
    private readonly host: BookNoteJobsHost
  ) {}

  /** The running jobs by map path. */
  get jobs(): ReadonlyMap<string, AbortController> {
    return this.notesJobs;
  }
  /** True while a job holds this map. */
  holds(mapPath: string): boolean {
    return this.notesJobs.has(mapPath);
  }
  /** Cancels the map's job: nothing is written after this, a late answer is dropped. */
  cancel(mapPath: string): void {
    this.notesJobs.get(mapPath)?.abort();
  }
  /** Plugin unload: abort every job; nothing is written afterwards. */
  dispose(): void {
    this.disposed = true;
    for (const job of this.notesJobs.values()) job.abort();
  }

  /**
   * Applies the reader's notes of one chapter (one model call, one budget unit). A separate slot: it refuses while a drive holds the
   * map ("drive_running") or another notes job does ("notes_busy"), and a drive entry refuses ("busy") while it runs. It never changes
   * the book's phase or status (a stopped book stays stopped). Order: reservation check, backup (a failed one writes nothing and spends
   * nothing), the call, a re-check (same run, card still in order, not ai-locked, not cancelled), then one writer transform. A late answer after a
   * cancel, a dispose or a replaced run is never written.
   */
  async apply(mapPath: string, nodeId: string, options: { signal?: AbortSignal } = {}): Promise<NotesApplyResult> {
    return this.inNotesSlot(
      mapPath,
      nodeId,
      options.signal,
      (job, runId) => this.runNotes(mapPath, nodeId, job, runId),
      result => ({
        event: "notes_applied",
        result: "ok",
        counts: { applied: result.applied, skipped: result.skipped }
      }),
      "notes_failed"
    );
  }

  /**
   * One job in the notes slot of a map (the reader's notes, "Find another picture"): refused while a drive or another such job holds
   * the map; the caller's signal cancels it; one log line when it ends (`logged` for a result, `failedEvent` with the error's code).
   */
  private async inNotesSlot<T>(
    mapPath: string,
    nodeId: string,
    signal: AbortSignal | undefined,
    run: (job: AbortController, runId: { value: string }) => Promise<T>,
    logged: (result: T) => { event: string; result: string; counts?: Record<string, number> },
    failedEvent: string
  ): Promise<T> {
    if (this.disposed) throw new BookPipelineRunError("disposed");
    if (this.host.isDriving(mapPath)) throw new BookPipelineRunError("drive_running");
    if (this.notesJobs.has(mapPath)) throw new BookPipelineRunError("notes_busy");
    const job = new AbortController();
    this.notesJobs.set(mapPath, job);
    const onAbort = (): void => job.abort();
    if (signal?.aborted) job.abort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    const started = Date.now();
    const runId = { value: "-" };
    const line = (entry: { event: string; result: string; counts?: Record<string, number> }): void =>
      this.ports.log(
        formatPipelineLog({
          event: entry.event,
          runId: runId.value,
          card: nodeId,
          step: "write",
          attempt: 0,
          result: entry.result,
          ms: Date.now() - started,
          ...(entry.counts ? { counts: entry.counts } : {})
        })
      );
    try {
      const result = await run(job, runId);
      line(logged(result));
      return result;
    } catch (error) {
      line({ event: failedEvent, result: error instanceof BookPipelineRunError ? error.code : internalCode(error) });
      throw error;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      this.notesJobs.delete(mapPath);
    }
  }

  /**
   * The start of a notes-slot job: the map and its book read, the chapter found in the book's order and one budget unit reserved.
   * `refuseIfGone` throws once the job is cancelled or the run disposed.
   */
  private async openChapterJob(
    mapPath: string,
    nodeId: string,
    job: AbortController,
    runIdOut: { value: string }
  ): Promise<{
    notes: NonNullable<BookPipelinePorts["notes"]>;
    map: MapDocument;
    state: BookPipelineData;
    order: string[];
    node: MapNode;
    refuseIfGone: () => void;
  }> {
    const refuseIfGone = (): void => {
      if (job.signal.aborted || this.disposed) throw new BookPipelineRunError(this.disposed ? "disposed" : "cancelled");
    };
    refuseIfGone();
    const notes = this.ports.notes;
    if (!notes) throw new BookPipelineRunError("unreadable");
    if (this.ports.blocked(mapPath)) throw new BookPipelineRunError("blocked");
    const map = await this.ports.readMap(mapPath);
    refuseIfGone();
    const read = readBookPipeline(map);
    if (read.kind === "absent") throw new BookPipelineRunError("missing");
    if (read.kind === "unusable") throw new BookPipelineRunError("unusable");
    const state = read.data;
    runIdOut.value = state.runId;
    const order = effectiveOrder(state);
    const node = map.nodes.find(item => item.id === nodeId);
    if (!node || !order.includes(nodeId)) throw new BookPipelineRunError("missing");
    if (!reserveBudget(state.budget)) throw new BookPipelineRunError("budget");
    return { notes, map, state, order, node, refuseIfGone };
  }

  /** A notes-slot job's budget: every model call is one unit, saved through the map guard (same run only) before the provider is asked. */
  private chapterJobStore(mapPath: string, state: BookPipelineData, refuseIfGone: () => void): PipelineStore {
    return new PipelineStore(state, next =>
      this.ports.mutate(async () => {
        refuseIfGone();
        await this.ports.updateMap(mapPath, doc => {
          refuseIfGone();
          const found = readBookPipeline(doc);
          if (found.kind !== "usable" || found.data.runId !== state.runId) throw new BookPipelineRunError("stale");
          doc.bookPipeline = {
            ...found.data,
            budget: mergeBudget(found.data.budget, next.budget),
            revision: found.data.revision + 1
          };
        });
      })
    );
  }

  private async runNotes(
    mapPath: string,
    nodeId: string,
    job: AbortController,
    runIdOut: { value: string }
  ): Promise<NotesApplyResult> {
    const { notes, map, state, node, refuseIfGone } = await this.openChapterJob(mapPath, nodeId, job, runIdOut);
    const signal = job.signal;
    const gone = (): boolean => signal.aborted || this.disposed;
    refuseIfGone();
    const path = node.path;
    let raw: string;
    try {
      raw = await notes.readText(path);
    } catch {
      throw new BookPipelineRunError("unreadable");
    }
    if ((await this.ports.readCard(path).catch(() => undefined))?.aiLocked) throw new BookPipelineRunError("ai_locked");
    refuseIfGone();
    const items = snapshotNotes(raw);
    if (!items.length) throw new BookPipelineRunError("nothing");
    const sent = items.flatMap(item => (item.encoded ? [item.encoded] : [])).slice(0, MAX_NOTE_PARAGRAPHS);
    if (!sent.length) return { applied: 0, skipped: 0, marked: 0, edits: [] };
    // The copy comes first: when it fails nothing is spent and nothing is replaced.
    const saved = await this.ports.backupNote(path, raw).catch(() => ({ ok: false as const }));
    refuseIfGone();
    if (!saved.ok) throw new BookPipelineRunError("backup_failed");
    const rootNode = bookScopeRoot(map);
    const [card, root] = await Promise.all([
      this.ports.readCard(path),
      rootNode ? this.ports.readCard(rootNode.path) : undefined
    ]);
    refuseIfGone();
    const { config } = keepRunModels(state, this.ports.config(mapPath));
    const request: ApplyNotesRequest = {
      language: config.language,
      model: config.authorModel,
      reasoning: config.reasoning,
      usageMapPath: mapPath,
      settings: effectiveSettings(root?.settings ?? {}, root ? parseBookPlanDecisions(root.raw) : {}),
      plan: card.prompt,
      items: sent
    };
    // One call is one unit; nothing else of the saved state changes.
    const store = this.chapterJobStore(mapPath, state, refuseIfGone);
    const admission = createBudgetAdmission(createStoreBudgetPort(store));
    let replies: { id: string; text: string }[];
    let refused: { id: string; reason: string }[];
    try {
      refuseIfGone();
      const result = await untilAborted(signal, this.ports.runPlan(applyNotesStep, request, { signal, admission }));
      replies = result.paragraphs;
      refused = result.refused;
    } catch (error) {
      if (error instanceof BookPipelineRunError) throw error;
      if (isBudgetExhausted(error)) throw new BookPipelineRunError("budget");
      refuseIfGone();
      throw error;
    } finally {
      store.dispose();
    }
    // Re-check before the commit: same run, the card still in order and on the map, not locked meanwhile, no cancel.
    refuseIfGone();
    const fresh = await this.ports.readMap(mapPath);
    const again = readBookPipeline(fresh);
    refuseIfGone();
    if (again.kind !== "usable" || again.data.runId !== state.runId || !effectiveOrder(again.data).includes(nodeId))
      throw new BookPipelineRunError("stale");
    if (!movedPaths.same(fresh.nodes.find(item => item.id === nodeId)?.path, path))
      throw new BookPipelineRunError("stale");
    if ((await this.ports.readCard(path).catch(() => undefined))?.aiLocked) throw new BookPipelineRunError("ai_locked");
    refuseIfGone();
    let outcome: ApplyOutcome | undefined;
    const asks = items.flatMap(item => findNotes(item.text).map(ask => ask.note));
    const asked = { said: asks.join("\n"), noted: true as const };
    const written = await notes.write(path, text => {
      // The last gate, inside the write: a cancel that came while the writer waited changes nothing.
      if (gone()) {
        outcome = undefined;
        return text;
      }
      outcome = applyReplies(
        text,
        items,
        replies,
        refused.map(r => r.id)
      );
      // The AI's rewrite is a program write: a chapter that was as the program left it keeps a matching fingerprint (a hand edit stays one).
      const next = programStampRaw(text, outcome.text);
      return notes.keepWords?.(path, text, next, asked) ?? next;
    });
    // A cancel that arrives after the transform has written is too late to undo anything: the job finishes normally (undo record,
    // highlight, seams). Only a job that wrote nothing reports the cancel.
    if (!(written === "written" && outcome)) refuseIfGone();
    if (written === "refused") throw new BookPipelineRunError("stale");
    const done = written === "written" && outcome ? outcome : undefined;
    if (!done) return { applied: 0, skipped: 0, marked: 0, edits: [] };
    if (done.applied.length) await this.markNeighbourSeams(mapPath, again.data, nodeId, config.language, fresh);
    return { applied: done.applied.length, skipped: done.skipped, marked: done.marked, edits: done.applied, refused };
  }

  /**
   * "Find another picture" for one placed picture of a chapter (V3.3 P5.1b). The notes slot: refused while a drive or another notes or
   * refind job holds the map. Only a picture the fill placed and recorded (the slot record's hash of `url`) is searched for again; a picture
   * the reader put in is refused ("not_slot"). The search is the fill's own (finder asked again with the book's pictures excluded, the
   * fit test, the probes, the look, Commons, the last resort), each model call one budget unit; no diagram is drawn. Order as the notes
   * job: reservation check, backup, the search, a re-check (same run, card in order, same path, not ai-locked, not cancelled), then one
   * writer transform that swaps only the picture's lines, its Sources entry and its record item. Nothing found, a cancel, a failure or
   * a text changed meanwhile writes nothing.
   */
  async refind(
    mapPath: string,
    nodeId: string,
    url: string,
    options: { signal?: AbortSignal; direction?: RefindDirection } = {}
  ): Promise<RefindResult> {
    return this.inNotesSlot(
      mapPath,
      nodeId,
      options.signal,
      (job, runId) => this.runRefind(mapPath, nodeId, url, job, runId, options.direction),
      result => ({
        event: "refind_slot",
        result: result.kind === "replaced" ? "ok" : result.kind === "failed" ? result.reason : "none"
      }),
      "refind_slot"
    );
  }

  private async runRefind(
    mapPath: string,
    nodeId: string,
    url: string,
    job: AbortController,
    runIdOut: { value: string },
    direction?: RefindDirection
  ): Promise<RefindResult> {
    const { notes, map, state, order, node, refuseIfGone } = await this.openChapterJob(mapPath, nodeId, job, runIdOut);
    const signal = job.signal;
    const gone = (): boolean => signal.aborted || this.disposed;
    const path = node.path;
    let raw: string;
    let card: PipelineCard;
    try {
      [raw, card] = await Promise.all([notes.readText(path), this.ports.readCard(path)]);
    } catch {
      throw new BookPipelineRunError("unreadable");
    }
    refuseIfGone();
    if (card.aiLocked) throw new BookPipelineRunError("ai_locked");
    const { config } = keepRunModels(state, this.ports.config(mapPath));
    const language = config.language;
    // Only a picture the fill placed and recorded, still where it wrote it: a picture the reader put in (or moved, or doubled) is theirs.
    const detail = detailBlockOf(raw) ?? "";
    const item = latestSlotsRecord(detail)?.slots.find(
      entry => entry.state === "placed" && entry.hash === shortHash(url)
    );
    const planned = item ? parseImageSlots(card.prompt)?.find(entry => entry.index === item.index) : undefined;
    // An annotation steers the search: its own explains and terms stand in for the planned slot's (nothing else of the slot changes).
    // Its terms are alternatives (the planner's go together), and Commons joins a slot's terms into one query: only the first is kept,
    // since four joined found no file at all (live 2026-12-05).
    const slot =
      planned && direction
        ? { ...planned, explains: direction.explains, search: direction.search.slice(0, 1) }
        : planned;
    const block = readFigure(raw, url, language);
    const recordLine = slotsRecordLine(raw);
    if (!item || !slot || !block || !recordLine) throw new BookPipelineRunError("not_slot");
    // The copy comes first: when it fails nothing is spent and nothing is replaced.
    const saved = await this.ports.backupNote(path, raw).catch(() => ({ ok: false as const }));
    refuseIfGone();
    if (!saved.ok) throw new BookPipelineRunError("backup_failed");
    // What the book shows elsewhere (the other chapters' pictures and covers), this chapter's other pictures and cover, and the picture
    // being replaced: none of them is offered again.
    const avoid = new Set<string>([imageKey(url), ...bodyImageUrls(detail).map(imageKey)]);
    const own = coverSourceKey(raw);
    if (own) avoid.add(own);
    for (const id of order) {
      const other = id === nodeId ? undefined : map.nodes.find(entry => entry.id === id);
      const page = other ? await this.ports.readCard(other.path).catch(() => undefined) : undefined;
      if (!page) continue;
      for (const href of bodyImageUrls(page.detail)) avoid.add(imageKey(href));
      const cover = coverSourceKey(page.raw);
      if (cover) avoid.add(cover);
    }
    refuseIfGone();
    const store = this.chapterJobStore(mapPath, state, refuseIfGone);
    const pictures: PictureJob = {
      mapPath,
      controller: job,
      admission: createBudgetAdmission(createStoreBudgetPort(store)),
      config,
      commonsBudget: { waited: 0, spent: false },
      probeGate: { active: 0, waiters: [] }
    };
    const searcher = new PictureSearcher(this.ports, (cleaned, allowed) => this.host.exitCheck(cleaned, allowed));
    const taken = (key: string): boolean => avoid.has(key);
    let found: PictureSearch;
    try {
      refuseIfGone();
      found = await searcher.searchPictures(
        pictures,
        card,
        [slot],
        new Map([[slot.index, 0]]),
        undefined,
        [...avoid],
        taken,
        { again: true, draw: false }
      );
    } catch (error) {
      if (error instanceof BookPipelineRunError) throw error;
      if (isBudgetExhausted(error)) throw new BookPipelineRunError("budget");
      refuseIfGone();
      throw error;
    } finally {
      store.dispose();
    }
    refuseIfGone();
    const outcome = choosePictures([slot], found.perSlot, taken, language).get(slot.index);
    const figure = outcome && "figure" in outcome ? outcome.figure : undefined;
    if (!figure)
      return found.searchesAsked > 0 && found.searchesAnswered === 0
        ? { kind: "failed", reason: "search_failed" }
        : { kind: "none" };
    const to = figureLines(figure, block.lines[0].endsWith("\r"));
    // The exit check: the new lines may show this one picture and nothing else.
    if (this.host.exitCheck(to.join("\n"), new Set([figure.href]))) throw new Error("slots_unsafe");
    const retagged = retagRecordLine(recordLine, slot.index, shortHash(figure.href), !!offText(slot, figure, found));
    if (!retagged) throw new BookPipelineRunError("not_slot");
    const swap: FigureSwap = {
      block: { from: block.lines, to },
      entry: {
        ...(block.entry !== undefined ? { from: block.entry, ...(block.href ? { fromHref: block.href } : {}) } : {}),
        ...(figure.source ? { to: figure.source.entry, href: figure.source.href } : {})
      },
      record: { from: recordLine, to: retagged }
    };
    // Re-check before the commit: same run, the card still in order and on the map at the same path, not locked meanwhile, no cancel.
    const fresh = await this.ports.readMap(mapPath);
    const again = readBookPipeline(fresh);
    refuseIfGone();
    if (again.kind !== "usable" || again.data.runId !== state.runId || !effectiveOrder(again.data).includes(nodeId))
      throw new BookPipelineRunError("stale");
    if (!movedPaths.same(fresh.nodes.find(entry => entry.id === nodeId)?.path, path))
      throw new BookPipelineRunError("stale");
    if ((await this.ports.readCard(path).catch(() => undefined))?.aiLocked) throw new BookPipelineRunError("ai_locked");
    refuseIfGone();
    let done: { before: string; after: string } | undefined;
    const written = await notes.write(path, text => {
      done = undefined;
      // The last gate, inside the write: a cancel that came while the writer waited changes nothing.
      if (gone()) return text;
      const next = swapFigureStamped(text, swap, language);
      if (next === undefined) return text;
      done = { before: text, after: next };
      return next;
    });
    if (!(written === "written" && done)) {
      refuseIfGone();
      throw new BookPipelineRunError("stale");
    }
    const { before, after } = done;
    return {
      kind: "replaced",
      path,
      before,
      after,
      swap,
      language,
      ...(bookKindOf(state.kind) === "atlas" ? { atlas: true as const } : {})
    };
  }

  /** The body changed: both neighbours' joins are worth a look, as after a rerun. */
  private async markNeighbourSeams(
    mapPath: string,
    state: BookPipelineData,
    nodeId: string,
    language: ContentLanguage,
    map: MapDocument
  ): Promise<void> {
    const stateOrder = effectiveOrder(state);
    const at = stateOrder.indexOf(nodeId);
    // The card's revision and the map's own (every saved change of the run counts one, an applied notes job included): a second apply
    // writes a different line, so an accepted tick of a neighbour's mixed box no longer counts (plan §7-2).
    const revision = `${cardRevision(state, nodeId)}.${state.revision}`;
    for (const other of [stateOrder[at - 1], stateOrder[at + 1]]) {
      const path = other ? map.nodes.find(item => item.id === other)?.path : undefined;
      if (!path || this.disposed) continue;
      await this.ports
        .writePipelineFields(path, { pipelineSeam: seamText(language, at, revision) })
        .catch(() => undefined);
    }
    if (state.phase === "gate2" && this.ports.callouts && !this.disposed) {
      try {
        void Promise.resolve(this.ports.callouts.reconcile(mapPath)).catch(() => undefined);
      } catch {
        // a port that throws must not undo a written chapter
      }
    }
  }
}
