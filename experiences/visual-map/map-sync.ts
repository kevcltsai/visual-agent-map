import { type MapSession } from "./session/map-session";
import { type MapQueue } from "./map-queue";
import { type CanvasHold } from "./canvas-hold";
import { type MapCanvas } from "./map-canvas";
import { type MapWrite } from "./map-write";
import { type BookChapterReview } from "./book-chapter-review";
import { type BookStructurePanel } from "./book-structure-panel";
import { type DeletedMap } from "./session/map-file";
import { type MapDocument } from "../../map-model";
import { type TFile } from "obsidian";
import {
  type NoteHolders,
  type QueuedMove,
  type RenamePair,
  cardRebase,
  lastPlaced,
  placedKey
} from "../../core/rename-batch";
import { rebaseMapNotePaths } from "../../repository";
import type VisualAgentMapPlugin from "../../main";

/** Two readings of a map that say the same but for the camera. */
const sameMap = (a: MapDocument, b: MapDocument): boolean =>
  JSON.stringify({ ...a, viewport: null }) === JSON.stringify({ ...b, viewport: null });

export interface MapSyncHost {
  session(): MapSession;
  closed(): boolean;
  mapQueue(): MapQueue;
  canvasHold(): CanvasHold;
  mapCanvas(): MapCanvas;
  plugin(): VisualAgentMapPlugin;
  mapWrite(): MapWrite;
  chapterReview(): BookChapterReview;
  bookStructurePanel(): BookStructurePanel;
  deletedMap(): DeletedMap | null;
  render(): void;
  /** The map's own data sources: they stand in Map.md and are read with the notes. */
  mapSources(): readonly unknown[];
}

/** Follows what happens to the open map's files from outside: a change, a move or rename, a deletion. */
export class MapSync {
  constructor(private readonly host: MapSyncHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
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
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get chapterReview(): BookChapterReview {
    return this.host.chapterReview();
  }
  private get bookStructurePanel(): BookStructurePanel {
    return this.host.bookStructurePanel();
  }
  private get deletedMap(): DeletedMap | null {
    return this.host.deletedMap();
  }
  private render(): void {
    this.host.render();
  }
  private refreshTimer: number | null = null;
  /**
   * The opening ({@link MapQueue.mapOpenEpoch}) and path whose Map.md changed and was not read yet: a card note that
   * changes meanwhile restarts the timer but must not hide it.
   */
  private unreadMap: string | null = null;
  /** The card notes of that opening that changed and were not read yet. */
  private unreadNotes: { opening: string; paths: Map<string, true> } | null = null;
  cancelPendingRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }
  changed(file: TFile): void {
    if (this.closed || (file.path !== this.path && !this.map?.nodes.some(node => node.path === file.path))) return;
    this.cancelPendingRefresh();
    const path = this.path,
      epoch = this.mapQueue.mapOpenEpoch;
    const opening = `${epoch}:${path}`;
    if (file.path === path) this.unreadMap = opening;
    else {
      if (this.unreadNotes?.opening !== opening) this.unreadNotes = { opening, paths: new Map() };
      this.unreadNotes.paths.set(file.path, true);
    }
    const isCurrent = () => !this.closed && this.path === path && this.mapQueue.mapOpenEpoch === epoch;
    const timer = window.setTimeout(() => {
      if (this.refreshTimer !== timer) return;
      this.refreshTimer = null;
      if (!isCurrent()) return;
      if (this.canvasHold.dragging) {
        this.changed(file);
        return;
      }
      // The chat field is a text field too, but it is where the user waits for the map to change: only an IME
      // composition in it holds the repaint back.
      if (this.mapCanvas.typingInField()) {
        this.changed(file);
        return;
      }
      this.mapQueue.enqueue(async () => {
        if (!isCurrent()) return;
        const notes = this.unreadNotes?.opening === opening ? this.unreadNotes.paths : undefined;
        this.unreadNotes = null;
        // Only card notes changed: the others are as this view has them, and equal notes need no new paint.
        let only = notes;
        const map = this.unreadMap === opening ? await this.plugin.repo.readMap(path) : null;
        if (!isCurrent()) return;
        this.unreadMap = null;
        // VAM's own late write of the card data in Map.md arrives here too. The map says what this view shows: there is nothing to
        // take over, and the user's undo steps stay.
        const own = !!map && !!this.map && sameMap(map, this.map);
        if (own) only = undefined;
        if (map && !own) {
          only = undefined;
          const before = this.map;
          this.session.adopt(map);
          this.history.clear();
          await this.plugin.rebuildDerivedData({
            roots: [],
            paths: before?.nodes.map(node => node.path),
            mapIds: before ? [before.id, map.id] : [map.id]
          });
        }
        if (!isCurrent()) return;
        const shown = (): string =>
          JSON.stringify([Array.from(this.session.notes), own ? this.host.mapSources() : null]);
        const before = only || own ? shown() : null;
        await this.mapWrite.hydrate(isCurrent, undefined, undefined, only);
        if (!isCurrent() || before === shown()) return;
        if (own) this.mapCanvas.renderForRun();
        else this.render();
      });
    }, 400);
    this.refreshTimer = timer;
  }
  /**
   * After "Organize workspace folders" or a file-explorer rename moved maps: follow the open map to its new path (the
   * next synchronize reloads it).
   */
  relocate(moved: Map<string, string>): void {
    const next = moved.get(this.path);
    // The rename event may already have moved the view (followPath, while VAM was writing): the steps still clear.
    if (!next && ![...moved.values()].includes(this.path)) return;
    if (next && next !== this.path) {
      this.mapQueue.followTaskPaths(next);
      this.session.moveTo(next);
    }
    this.mapQueue.followedFrom = null;
    this.history.clear();
  }
  /**
   * A rename event while VAM is writing: only the open map's path follows, so the read-back at the end of the write finds
   * it. The undo history is left to whoever moved it: a VAM rename keeps it, relocate clears it, and a move nobody
   * claimed by the end of the write (one made outside VAM) clears it in synchronize.
   */
  followPath(oldPath: string, newPath: string): void {
    if (this.path !== oldPath || newPath === oldPath) return;
    this.mapQueue.followedFrom ??= oldPath;
    this.mapQueue.followTaskPaths(newPath);
    this.session.moveTo(newPath);
  }
  /**
   * A batch of rename events (perf ticket 10), in event order: the open map's note paths follow every move in memory;
   * the plugin then reads back what changed through synchronize. `outside` says the batch holds a move made outside
   * VAM, which clears the undo steps as each outside rename did before (they may name a path or a source list that
   * moved); VAM's own renames keep them. The map's own path already followed when the event arrived.
   */
  renamed(
    pairs: readonly RenamePair[],
    outside: boolean,
    holders: NoteHolders = new Map(),
    placed: ReadonlySet<string> = new Set(),
    /** The events of `pairs`, with the cards VAM's own steps placed. */
    queue: readonly QueuedMove[] = []
  ): void {
    if (!this.map) return;
    const mapId = this.map.id,
      follow = cardRebase(pairs, holders, (path, nodeId) => lastPlaced(queue, placedKey(mapId, nodeId, path)));
    // A card that is already where Map.md has it is not moved again.
    const rebase = (path: string, nodeId?: string): string =>
      nodeId && placed.has(placedKey(mapId, nodeId, path)) ? path : follow(path, nodeId);
    const changed = rebaseMapNotePaths(this.map, rebase);
    // A reply's staged cards live on this.map; the map they started from follows the same moves, or a card another tab
    // parked in Unassigned/ meanwhile looks changed by the reply when the batch is written.
    if (this.session.staging?.base) rebaseMapNotePaths(this.session.staging.base, rebase);
    // A picture or other file that is not a note (counted for the stale-link repair, P31) clears the undo steps only when
    // this map places it: renaming an unrelated attachment keeps them.
    const notes = pairs.some(([from, to]) => /\.md$/i.test(from) || /\.md$/i.test(to));
    if (outside && (notes || changed)) this.history.clear();
  }
  deleted(file: TFile): void {
    if (file.path === this.path) {
      this.mapQueue.dropMapBackground();
      this.session.close();
      this.chapterReview.drop();
      this.bookStructurePanel.dropBookOwnerLength();
      if (this.deletedMap?.path !== file.path) this.history.clear();
      this.render();
    } else this.changed(file);
  }
}
