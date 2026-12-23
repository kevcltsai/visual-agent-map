import { MERGE_DONE_NOTICE_MS } from "./merge-flow";
import { isTransactionError, type TransactionEntry } from "./map-transaction";
import { backgroundResultNotice } from "../../ui/background-run";
import { t } from "../../i18n";
import { type App, Notice, type TFile } from "obsidian";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import { type Action } from "./session/map-session";
import {
  clone,
  descendants,
  type MapNode,
  removeNodes,
  removeRelationsForTopics,
  retargetRelationsToTopic
} from "../../map-model";
import { childIndex, walkDescendants } from "../../map-graph";
import { moveNotePath, rebaseMapNotePaths } from "../../repository";
import type VisualAgentMapPlugin from "../../main";
import { type CrossMapPaste } from "./cross-map-paste";
import { removeBookTree } from "./book-tree-removal";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type MergeFlow } from "./merge-flow";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";

/** What taking cards off the map needs from the map view. */
export interface TopicRemovalHost {
  app(): App;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mergeFlow(): MergeFlow;
  crossMapPaste(): CrossMapPaste;
  mapLayout(): MapLayout;
  selection(): TopicSelection;
  mapCanvas(): MapCanvas;
  mapQueue(): MapQueue;
  closed(): boolean;
  render(): void;
  travel(redo: boolean): Promise<void>;
  /** AI is writing the card's note now (research, its charts, a task). */
  aiWriting?(card: MapNode): boolean;
}

/** Taking cards off the map (remove, park, relink): the confirmations, the writes and the Undo notice. */
export class TopicRemoval {
  /** The run of removals the showing Notice reports; a removal inside it replaces that Notice. `cards` counts every card that left. */
  private removalRun: { notice: Notice; entries: Action[]; titles: string[]; cards: number; until: number } | null =
    null;
  constructor(private readonly host: TopicRemovalHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get notes(): MapSession["notes"] {
    return this.host.session().notes;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get path(): MapSession["path"] {
    return this.host.session().path;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mergeFlow(): MergeFlow {
    return this.host.mergeFlow();
  }
  private get crossMapPaste(): CrossMapPaste {
    return this.host.crossMapPaste();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get app(): App {
    return this.host.app();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /**
   * Removes a topic (or its branch) to Unassigned in one undo step; `adopterId` first takes over its children (merge). It runs in the
   * plugin's write queue like the right-click removal, so a book run's state write (also queued) never reads Map.md before the removal
   * and saves it after (which put the removed card back on the map while its note sat in Unassigned). Callers already in the queue use
   * {@link removeInQueue}.
   */
  removeToUnassigned(node: MapNode, branch: boolean, adopterId?: string): Promise<void> {
    return this.plugin.mutate(() => this.removeInQueue(node, branch, adopterId));
  }
  /** {@link removeToUnassigned} for a caller that already holds the write queue. */
  async removeInQueue(node: MapNode, branch: boolean, adopterId?: string): Promise<void> {
    await this.removeToUnassignedEntry(node, branch, adopterId);
  }
  /** The same, handing back the undo step it pushed (undefined when nothing was removed). */
  async removeToUnassignedEntry(
    node: MapNode,
    branch: boolean,
    adopterId?: string
  ): Promise<TransactionEntry | undefined> {
    // Already gone (a second press queued before the first removal landed): no write, no undo step, no notice.
    if (!this.map?.nodes.some(item => item.id === node.id)) return;
    const before = clone(this.map),
      ids = branch ? new Set([node.id, ...descendants(before.nodes, node.id)]) : new Set([node.id]);
    if (!this.runAvailability.mergeUnlocked(adopterId ? [...ids, adopterId] : ids)) return;
    const removed = before.nodes.filter(item => ids.has(item.id)),
      parkFolder = this.plugin.repo.topicFolder(this.path, "Unassigned");
    const tx = this.mapWrite.beginMapTransaction();
    // A card whose note file is already gone is only taken off the map: there is nothing to park.
    for (const item of removed)
      if (this.app.vault.getAbstractFileByPath(item.path)) tx.park(item.path, parkFolder, before.id, "unassigned");
    const entry = await tx
      .editMap(this.path, map => {
        const adopted = new Set<string>();
        if (adopterId)
          for (const item of map.nodes)
            if (item.parentId === node.id) {
              item.parentId = adopterId;
              adopted.add(item.id);
              for (const id of descendants(map.nodes, item.id)) adopted.add(id);
            }
        map.nodes = removeNodes(map.nodes, node.id, branch);
        if (adopterId) {
          removeRelationsForTopics(
            map,
            [...ids].filter(id => id !== node.id)
          );
          this.takeRetargetDrops(retargetRelationsToTopic(map, [node.id], adopterId));
        } else removeRelationsForTopics(map, ids);
        this.crossMapPaste.dropTextLinks(map, ids);
        if (adopterId && adopted.size) {
          const adopter = map.nodes.find(item => item.id === adopterId);
          if (adopter) adopter.collapsed = false;
          this.mapLayout.arrangeBranch(map, adopterId, adopted, undefined);
        }
      })
      .commit();
    this.selection.afterRemove();
    this.history.push(entry);
    if (adopterId) this.mergeFlow.noticeDroppedCycles();
    await this.mapWrite.refreshAfterSavedChange();
    return entry;
  }
  /** Takes a given-up book's tree and run off the open map, for a caller that holds the write queue (book-tree-removal.ts). */
  removeBookTree(mapPath: string, runId: string): Promise<boolean> {
    return removeBookTree(this.host, mapPath, runId);
  }
  /** AI is writing this card's note now (research, its charts, a task): the card may not leave the map. */
  aiWriting(id: string): boolean {
    const card = this.map?.nodes.find(node => node.id === id);
    return !!card && this.host.aiWriting?.(card) === true;
  }
  /** A card and everything below it. */
  branchIds(id: string): string[] {
    return [id, ...(this.map ? descendants(this.map.nodes, id) : [])];
  }
  /**
   * The Undo notice of a removal by key or of the selection (`cards` left the map; `titles` name what was picked). While the
   * last one still shows and nothing else entered the history since, the new removal joins it: one Notice with the card
   * count and "Undo all", which undoes the whole run (approved mockup, 2026-11-08, option A). Every removal notice stands
   * where Obsidian puts its notices, like the other result notices (owner, 2026-12-20: like notices show in one place).
   * The button says "Undo" for one history step, however many cards it holds; Mod+Z still undoes one step at a time.
   */
  private removalNotice(titles: readonly string[], cards: number, previous: Action | undefined): void {
    const entry = this.history.undoEntry;
    if (!entry || entry === previous || !titles.length) return;
    const prior = this.removalRun;
    const joins = !!prior && prior.until > Date.now() && prior.entries.at(-1) === previous;
    prior?.notice.hide();
    const entries = joins ? [...prior.entries, entry] : [entry],
      named = joins ? [...prior.titles, ...titles] : [...titles],
      total = (joins ? prior.cards : 0) + cards;
    const names = named.slice(0, 3).join(t("ui.list_separator")) + (named.length > 3 ? "…" : "");
    const message =
      total === 1
        ? t("ui.removed_0_undo_available", named[0])
        : t("ui.removed_0_cards_1_undo_available", String(total), names);
    const notice = backgroundResultNotice(
      message,
      {
        label: entries.length === 1 ? t("ui.undo") : t("ui.undo_all"),
        open: () => {
          if (this.removalRun?.notice === notice) this.removalRun = null;
          if (this.closed) return;
          // The map changed after the removal: Undo here would take that change back too, so it says why and points to Mod+Z.
          if (this.history.undoEntry !== entries.at(-1)) {
            new Notice(t("ui.removal_undo_after_change"));
            return;
          }
          // Newest first; stops at the first step that is no longer on top (an outside change or a failed undo).
          this.mapQueue.enqueue(async () => {
            for (const step of [...entries].reverse()) {
              if (this.history.undoEntry !== step) {
                new Notice(t("ui.removal_undo_after_change"));
                return;
              }
              await this.host.travel(false);
            }
          });
        }
      },
      MERGE_DONE_NOTICE_MS
    );
    this.removalRun = { notice, entries, titles: named, cards: total, until: Date.now() + MERGE_DONE_NOTICE_MS };
  }
  /** A removal that hands its links to another card records what was dropped, like a merge does. */
  private takeRetargetDrops(result: { droppedCycles: number; droppedSamePair: number }): void {
    this.mergeFlow.takeRetargetDrops(result);
  }
  selectedRoots(): MapNode[] {
    if (!this.map) return [];
    const index = childIndex(this.map.nodes);
    const picked = this.map.nodes.filter(node => this.selection.state.multiSelected.has(node.id));
    const below = new Set<string>();
    for (const node of picked) {
      // Walked on its own: one shared set would stop a walk at what another pick already reached.
      const branch = new Set<string>();
      walkDescendants(index, node.id, branch);
      for (const id of branch) below.add(id);
    }
    return picked.filter(node => !below.has(node.id));
  }
  /**
   * Remove selected: the picked branches leave the map at once (their notes go to Unassigned) with the same Undo notice as
   * Delete on a card, naming the picked cards and counting every card that left, folded subtopics included (owner,
   * 2026-12-20: a removal that can be undone asks nothing first).
   */
  removeSelectedNow(): void {
    const roots = this.selectedRoots();
    if (!roots.length || !this.runAvailability.mergeUnlocked(roots.flatMap(root => this.branchIds(root.id)))) return;
    this.mapQueue.enqueue(async () => {
      const previous = this.history.undoEntry,
        picked = this.selectedRoots();
      // The menu offered the removal before this ran: AI work that started since (or queued ahead) holds it back again.
      const branchIds = new Set(picked.flatMap(root => this.branchIds(root.id)));
      const busy = this.map?.nodes.find(node => branchIds.has(node.id) && this.aiWriting(node.id));
      if (busy) {
        new Notice(t("ui.remove_selected_ai_writing_0", this.notes.get(busy.id)?.title ?? busy.path));
        return;
      }
      const titles = picked.map(root => this.notes.get(root.id)?.title ?? root.path),
        cards = branchIds.size;
      await this.removeSelected();
      // No new history step (refused, or nothing left to remove): no notice.
      this.removalNotice(titles, cards, previous);
    });
  }
  /**
   * Delete or Backspace on a focused card. A leaf leaves the map at once with an Undo notice (it only moves to
   * Unassigned); a card with subtopics asks first, exactly like the remove tool.
   */
  removeByKey(node: MapNode): void {
    const map = this.map;
    if (!map) return;
    if (map.nodes.some(item => item.parentId === node.id)) {
      this.confirmRemoveNode(node);
      return;
    }
    if (!this.runAvailability.mergeUnlocked([node.id])) return;
    const title = this.notes.get(node.id)?.title ?? node.path;
    // Focus moves to the next sibling, else the previous one, else the parent, so the keyboard user stays in the tree.
    const siblings = map.nodes.filter(item => (item.parentId ?? null) === (node.parentId ?? null));
    const at = siblings.findIndex(item => item.id === node.id);
    const next = siblings[at + 1] ?? siblings[at - 1] ?? map.nodes.find(item => item.id === node.parentId);
    this.mapQueue.enqueue(async () => {
      const previous = this.history.undoEntry;
      this.mapCanvas.focusNodeId = next?.id ?? null;
      try {
        await this.removeInQueue(node, false);
      } finally {
        this.mapCanvas.focusNodeId = null;
      }
      this.removalNotice([title], 1, previous);
    });
  }
  /** The delete confirmation. `hooks` lets a caller run the chosen removal itself and hear about a cancel. */
  confirmRemoveNode(
    node: MapNode,
    hooks: { run?: (work: () => Promise<void>) => void; dismissed?: () => void } = {}
  ): void {
    // Refused at the door: the dialog does not open for a card that is merging (or has merging cards in its branch).
    if (!this.runAvailability.mergeUnlocked(this.branchIds(node.id))) {
      hooks.dismissed?.();
      return;
    }
    const run = hooks.run ?? ((work: () => Promise<void>) => this.mapQueue.enqueue(work));
    new ChoiceModal(
      this.app,
      t("ui.remove_from_map"),
      t("ui.the_note_will_move_to_this_topic_s_unassigned_folder_you_can"),
      [
        {
          label: t("ui.remove_only_this_node_children_become_roots"),
          warning: true,
          action: () => run(() => this.removeInQueue(node, false))
        },
        {
          label: t("ui.remove_entire_branch_0", this.branchIds(node.id).length),
          warning: true,
          action: () => run(() => this.removeInQueue(node, true))
        }
      ],
      hooks.dismissed
    ).open();
  }
  private async removeSelected(): Promise<void> {
    if (!this.map) return;
    const before = clone(this.map),
      ids = new Set<string>();
    const roots = this.selectedRoots();
    for (const root of roots) {
      const branchIds = new Set([root.id, ...descendants(before.nodes, root.id)]);
      for (const id of branchIds) ids.add(id);
    }
    if (!this.runAvailability.mergeUnlocked(ids)) return;
    const removed = before.nodes.filter(node => ids.has(node.id)),
      parkFolder = this.plugin.repo.topicFolder(this.path, "Unassigned"),
      viewport = clone(this.map.viewport);
    const tx = this.mapWrite.beginMapTransaction();
    // A card whose note file is already gone is only taken off the map: there is nothing to park.
    for (const node of removed)
      if (this.app.vault.getAbstractFileByPath(node.path)) tx.park(node.path, parkFolder, before.id, "unassigned");
    let entry: TransactionEntry;
    try {
      entry = await tx
        .editMap(this.path, map => {
          // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
          map.viewport = clone(viewport);
          map.nodes = map.nodes.filter(node => !ids.has(node.id));
          removeRelationsForTopics(map, ids);
          this.crossMapPaste.dropTextLinks(map, ids);
        })
        .commit();
    } catch (error) {
      this.host.render();
      if (isTransactionError(error, "rollback-failed"))
        throw Object.assign(
          new AggregateError(
            (error as Partial<AggregateError>).errors ?? [error],
            t("error.batch_remove_rollback_failed")
          ),
          { kind: "rollback-failed" as const }
        );
      throw error;
    }
    this.selection.afterRemove();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  async relinkMissingNode(node: MapNode, file: TFile): Promise<void> {
    if (!this.map) return;
    const original = file.path;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .unpark(original, this.plugin.repo.topicFolder(this.path, "Notes"), this.map.id, this.map.id)
      .editMap(this.path, (map, resolve) => {
        const replacement = map.nodes.find(item => item.id === node.id);
        if (!replacement) throw new Error(t("ui.the_node_to_relink_was_not_found"));
        rebaseMapNotePaths(map, moveNotePath(replacement.path, resolve(original)));
      })
      .commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  async parkFile(file: TFile, collection: "Unassigned" | "Archive", state: "unassigned" | "archived"): Promise<void> {
    if (!this.map) return;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .park(file.path, this.plugin.repo.topicFolder(this.path, collection), this.map.id, state)
      .commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
}
