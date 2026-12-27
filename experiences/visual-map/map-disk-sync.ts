import { type MapSession } from "./session/map-session";
import { type MapQueue } from "./map-queue";
import { type BookChapterReview } from "./book-chapter-review";
import { type CrossMapPaste } from "./cross-map-paste";
import { type MapWrite } from "./map-write";
import { type MapCanvas } from "./map-canvas";
import { type CanvasHold } from "./canvas-hold";
import { type CardMarks } from "./card-marks";
import { type MapNode, type MapDocument } from "../../map-model";
import { UnsyncedPaths, needsReadBack } from "../../core/sync-scope";
import { TFile } from "obsidian";
import { withBooksOf } from "../../core/book-pipeline/books";
import { drawnMapKey } from "./book-pipeline-ui";
import type VisualAgentMapPlugin from "../../main";

export interface MapDiskSyncHost {
  session(): MapSession;
  closed(): boolean;
  mapQueue(): MapQueue;
  chapterReview(): BookChapterReview;
  plugin(): VisualAgentMapPlugin;
  crossMapPaste(): CrossMapPaste;
  mapWrite(): MapWrite;
  mapCanvas(): MapCanvas;
  canvasHold(): CanvasHold;
  cardMarks(): CardMarks;
  /** After cards are refreshed in place: the edges (when a card was) and the header's "researched x / y" follow. */
  followCards(drawn: boolean): void;
  render(): void;
  /** Shows the notes of these cards on them, and fits the cards once at the end. */
  refreshEach(nodes: readonly MapNode[]): void;
  /** A run holds the card, or it waits for one: what is drawn on it (its mark, the text coming in) is the run's. */
  running(node: MapNode): boolean;
  /** A hidden tab is drawn when it is shown, not now. */
  renderLater(): void;
}

/** Reads the open map and its notes back from disk after a write, and redraws what differs. */
export class MapDiskSync {
  constructor(private readonly host: MapDiskSyncHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): MapSession["notes"] {
    return this.host.session().notes;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get chapterReview(): BookChapterReview {
    return this.host.chapterReview();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get crossMapPaste(): CrossMapPaste {
    return this.host.crossMapPaste();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private render(): void {
    this.host.render();
  }
  private get app(): VisualAgentMapPlugin["app"] {
    return this.host.plugin().repo.app;
  }
  syncHold = 0;
  syncPending = false;
  unsyncedPaths: UnsyncedPaths | null = null;
  /** Files changed while VAM was writing that this view has not read back yet (the plugin fills it; see synchronize). */
  get unsynced(): UnsyncedPaths {
    return (this.unsyncedPaths ??= new UnsyncedPaths());
  }
  /**
   * Reads the map back after a write. With `scope` (the end of a plugin write) only when a file this view collected since
   * its last read-back is its Map.md or one of its notes; `scope.seq` is the plugin's event number when the read-back
   * started. Without it, always.
   */
  async synchronize(scope?: { seq: number }): Promise<void> {
    if (this.mapQueue.followedFrom) {
      // Moved during the write by a rename no VAM step claimed (an outside one): the undo steps name the old paths. A
      // move rolled back to where it started changed nothing.
      if (this.mapQueue.followedFrom !== this.path) this.history.clear();
      this.mapQueue.followedFrom = null;
    }
    // A batch of chat writes reads the map back once, when it is done.
    if (this.syncHold > 0) {
      this.syncPending = true;
      return;
    }
    if (!this.path || !this.map || this.closed) return;
    const current = this.mapQueue.captureViewSession();
    const map = this.map;
    const path = this.path;
    const snapshot = this.unsynced.snapshot(),
      seq = scope?.seq ?? 0;
    if (
      scope &&
      !needsReadBack(
        snapshot,
        this.path,
        this.map.nodes.map(node => node.path)
      )
    ) {
      // Nothing of this map changed: what was collected is done with (a later change to Map.md reads every note anyway).
      this.unsynced.settle(snapshot, [], seq);
      return;
    }
    if (!(this.app.vault.getAbstractFileByPath(this.path) instanceof TFile)) {
      this.mapQueue.dropMapBackground();
      this.session.close();
      this.chapterReview.drop();
      this.history.clear();
      this.render();
      return;
    }
    // Map.md is read once here; its goal and sources go to hydrate instead of being read again.
    const { map: disk, ...meta } = await this.plugin.repo.readMapMeta(path);
    if (!current() || this.map !== map) return;
    const structureChanged = drawnMapKey(disk) !== drawnMapKey(map);
    const drawn = (doc: MapDocument): string => drawnMapKey(withBooksOf(doc, {}));
    if (structureChanged) {
      disk.viewport = map.viewport;
      this.session.adopt(disk);
      // A book that only went on (its phase, its status) leaves the user's own steps.
      if (drawn(disk) === drawn(map)) this.history.bookSaved();
      else {
        this.history.clear();
        this.crossMapPaste.restoreCrossProxies();
      }
    } else if (
      JSON.stringify([disk.bookPipeline, disk.bookPipelines, disk.activeBookId]) !==
      JSON.stringify([map.bookPipeline, map.bookPipelines, map.activeBookId])
    ) {
      // A runner write of only the book's bookkeeping: the data is taken in place, with no redraw (the cards would flicker).
      map.bookPipeline = disk.bookPipeline;
      if (disk.bookPipelines === undefined) delete map.bookPipelines;
      else map.bookPipelines = disk.bookPipelines;
      if (disk.activeBookId === undefined) delete map.activeBookId;
      else map.activeBookId = disk.activeBookId;
      this.history.bookSaved();
    }
    // The cards and the settings are the same: the notes that did not change are as this view has them. (A book run saves
    // its own bookkeeping in Map.md many times per chapter.)
    const only = scope && snapshot.full === null && !structureChanged ? snapshot.paths : undefined;
    // A note this view lacks (its read failed, or it was gone) is read too, so it is compared as well.
    const compared = only && map.nodes.filter(node => only.has(node.path) || !this.notes.has(node.id));
    const shown = (): string =>
      JSON.stringify(compared ? compared.map(node => this.notes.get(node.id) ?? null) : Array.from(this.notes));
    const before = shown();
    const hydrationMap = this.map;
    const read = await this.mapWrite.hydrate(current, undefined, meta, only);
    if (!current() || this.map !== hydrationMap) return;
    // A note or ancestor whose read threw stays collected and is read again at the end of the next write. (Tests that
    // replace hydrate return nothing: nothing failed.)
    this.unsynced.settle(snapshot, (read as typeof read | undefined)?.failedPaths ?? [], seq);
    if (structureChanged || before !== shown()) {
      // The chat field is a text field too, but it is where the user waits for the map to change: only an IME
      // composition in it counts as editing (same rule as changed()).
      const editing = this.mapCanvas.typingInField();
      if (structureChanged && !this.canvasHold.dragging) this.render();
      else if (!editing && !this.canvasHold.dragging) this.mapCanvas.renderForRun();
      else this.refreshCards();
    }
  }
  /**
   * An AI run settled: reload once the queue is free, then redraw. While the user types in a field only the cards change,
   * and `later` asks for the full redraw when the typing ends.
   */
  reloadAfterAiRun(later: () => void): void {
    this.mapQueue.enqueue(async () => {
      const before = this.notes;
      await this.mapWrite.hydrate();
      const changed = (this.map?.nodes ?? []).filter(
        node => JSON.stringify(before.get(node.id)) !== JSON.stringify(this.notes.get(node.id))
      );
      if (this.mapCanvas.typingInField()) {
        // A card whose result was read back while its run still held it keeps its running mark until the run is over: now.
        const marked = (this.map?.nodes ?? []).filter(node => {
          const drawn = this.mapCanvas.cardEls.get(node.id)?.dataset.status;
          return (
            !changed.includes(node) &&
            drawn !== undefined &&
            drawn !== this.notes.get(node.id)?.status &&
            !this.host.running(node)
          );
        });
        this.refreshCards([...changed, ...marked]);
        later();
      } else if (!changed.length && this.mapCanvas.hiddenTab()) this.host.renderLater();
      else this.mapCanvas.renderForRun();
    });
  }
  /** Shows the notes of `nodes` (default: all) on the cards already drawn, without replacing any element (a field being typed in stays). */
  refreshCards(nodes: readonly MapNode[] = this.map?.nodes ?? []): void {
    // Cards are refreshed without redrawing the edges each time (a redraw reads every card's layout); once at the end.
    if (nodes.length) this.cardMarks.withPaintMarks(() => this.host.refreshEach(nodes));
    // Also with no card to refresh: a run that ended changes the header's count of running ones.
    this.host.followCards(nodes.length > 0);
  }
}
