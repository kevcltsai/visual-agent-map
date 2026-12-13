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
  chatHighlight(): ChatHighlight;
  cardRuns(): CardRuns;
}

/** Queues the view's writes and tells whether the map a gesture or a task started on is still the one shown. */
export class MapQueue {
  viewEpoch = 0;
  mapOpenEpoch = 0;
  private backgroundEpoch = 0;
  /** The path the open map had before a rename during a write moved it (followPath); null once a VAM move claimed it. */
  followedFrom: string | null = null;

  constructor(private readonly host: MapQueueHost) {}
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
  private get chatHighlight(): ChatHighlight {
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
    return () => !this.closed && this.path === path && this.mapOpenEpoch === epoch && !!this.map;
  }
  /** A queued gesture must still belong to the map where the user made it when it reaches the mutation queue. */
  enqueueMapSession(work: () => Promise<void>, isCurrent = this.captureMapSession()): void {
    this.enqueue(async () => {
      if (isCurrent()) await work();
    });
  }
  /**
   * A card dropped while notes are still being read is written after the read (the queue holds it). By then the view may be
   * closed or showing another map, and the card is not where the drop saw it: the write is dropped, never applied to the wrong map.
   */
  enqueueDrop(work: () => Promise<void>): void {
    if (!this.notesLoading()) {
      this.enqueue(work);
      return;
    }
    this.enqueueMapSession(work);
  }
  captureViewSession(): () => boolean {
    const path = this.path;
    const viewEpoch = this.viewEpoch;
    const mapOpenEpoch = this.mapOpenEpoch;
    return () =>
      !this.closed && this.path === path && this.viewEpoch === viewEpoch && this.mapOpenEpoch === mapOpenEpoch;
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
    if (this.reviewControl.structureReviewTask) this.reviewControl.structureReviewTask.mapPath = next;
  }
  /** Background AI work that belongs to the open map, not accepted plugin-owned topic runs. */
  dropMapBackground(): void {
    this.backgroundEpoch++;
    this.chatHighlight.clearChatHighlight();
    const review = this.reviewControl.structureReviewTask;
    const reviewWindow = this.reviewControl.structureReviewWindow;
    const proposalsWindow = this.reviewControl.treeProposalsWindow;
    this.reviewControl.structureReviewTask = null;
    this.reviewControl.structureReviewWindow = null;
    this.reviewControl.treeProposalsWindow = null;
    const starting = this.cardRuns.takeStarting();
    this.outlineAi.drop();
    for (const controller of starting) controller.abort();
    review?.controller.abort();
    reviewWindow?.close();
    proposalsWindow?.close();
    this.reviewControl.highlightStructure([]);
  }
}
