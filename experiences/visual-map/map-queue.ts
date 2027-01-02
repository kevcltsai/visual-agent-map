import { movedPaths } from "../../core/moved-paths";
import type VisualAgentMapPlugin from "../../main";
import { type CardRuns } from "./card-runs";
import { type ChatHighlight } from "./chat-highlight";
import { type OutlineAiDraft } from "./outline-ai-draft";
import { MapSession } from "./session/map-session";
import { type StructureReviewControl } from "./structure-review-control";

export interface MapQueueHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  closed(): boolean;
  notesLoading(): boolean;
  outlineAi(): OutlineAiDraft;
  reviewControl(): StructureReviewControl;
  chatHighlight(): Pick<ChatHighlight, "clearChatHighlight">;
  cardRuns(): CardRuns;
}

/** Queues the view's writes and tells whether the map a gesture or a task started on is still the one shown. */
export class MapQueue {
  viewEpoch = 0;
  mapOpenEpoch = 0;
  private backgroundEpoch = 0;

  constructor(private readonly host: MapQueueHost) {}
  /** See {@link MapSession.followedFrom}: an undo step made in a closed tab claims the move in the tab that has the map now. */
  get followedFrom(): string | null {
    return this.host.session().followedFrom;
  }
  set followedFrom(path: string | null) {
    this.host.session().followedFrom = path;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map() {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private notesLoading(): boolean {
    return this.host.notesLoading();
  }
  private get outlineAi(): OutlineAiDraft {
    return this.host.outlineAi();
  }
  private get reviewControl(): StructureReviewControl {
    return this.host.reviewControl();
  }
  private get chatHighlight(): ReturnType<MapQueueHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }

  enqueue(work: () => Promise<void>): void {
    void this.plugin.mutate(work).catch(() => {});
  }
  /** Captures this open of a map, not a mutable map object that can be refreshed in place. */
  captureMapSession(): () => boolean {
    const path = this.path,
      epoch = this.mapOpenEpoch;
    return () => !this.closed && movedPaths.same(this.path, path) && this.mapOpenEpoch === epoch && !!this.map;
  }
  /** A queued gesture must still belong to the map where the user made it when it reaches the mutation queue. */
  enqueueMapSession(work: () => Promise<void>, isCurrent = this.captureMapSession()): void {
    this.enqueue(async () => {
      if (isCurrent()) await work();
    });
  }
  /**
   * A card dropped while notes are still being read is written after the read (the queue holds it). By then the view may be
   * closed or showing another map: `later` then writes the new places into the map the card was dropped on, never into another one.
   */
  enqueueDrop(work: () => Promise<void>, later?: () => () => Promise<void>): void {
    if (!this.notesLoading()) {
      this.enqueue(work);
      return;
    }
    const isCurrent = this.captureMapSession(),
      write = later?.();
    this.enqueue(async () => {
      if (isCurrent()) await work();
      else await write?.();
    });
  }
  captureViewSession(): () => boolean {
    const path = this.path;
    const viewEpoch = this.viewEpoch;
    const mapOpenEpoch = this.mapOpenEpoch;
    return () =>
      !this.closed &&
      movedPaths.same(this.path, path) &&
      this.viewEpoch === viewEpoch &&
      this.mapOpenEpoch === mapOpenEpoch;
  }

  /** Logical background session; a reload of the same map does not replace it. */
  captureBackgroundSession(): () => boolean {
    const epoch = this.backgroundEpoch,
      id = this.map?.id;
    return () => !this.closed && this.backgroundEpoch === epoch && this.map?.id === id;
  }
  /** A rename or move keeps the open map's background work: the view-owned tasks follow the new path. */
  followTaskPaths(next: string): void {
    this.outlineAi.followPath(next);
  }
  /** Background AI work that belongs to the open map, not accepted plugin-owned topic runs. */
  dropMapBackground(): void {
    this.backgroundEpoch++;
    this.chatHighlight.clearChatHighlight();
    const reviewWindow = this.reviewControl.structureReviewWindow;
    const proposalsWindow = this.reviewControl.treeProposalsWindow;
    this.reviewControl.structureReviewWindow = null;
    this.reviewControl.treeProposalsWindow = null;
    const starting = this.cardRuns.takeStarting();
    this.outlineAi.drop();
    for (const controller of starting) controller.abort();
    reviewWindow?.close();
    proposalsWindow?.close();
    this.reviewControl.highlightStructure([]);
  }
}
