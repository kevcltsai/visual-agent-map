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
  type MapDocument,
  type MapNode,
  removeNodes,
  removeRelationsForTopics,
  retargetRelationsToTopic
} from "../../map-model";
import { childIndex, walkDescendants } from "../../map-graph";
import { moveNotePath, rebaseMapNotePaths } from "../../repository";
import type VisualAgentMapPlugin from "../../main";
import { type SummaryItem } from "./canvas-items";
import { type CrossMapPaste } from "./cross-map-paste";
import { removeBookTree } from "./book-tree-removal";
import { type MapCanvas } from "./map-canvas";
import { INTERACTIVE_SELECTOR } from "./pan-select";
import { type MapLayout } from "./map-layout";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type MergeFlow } from "./merge-flow";
import { NoteRemoval } from "./note-removal";
import { type NoteWriteRecord } from "./note-write-record";
import { type CardActionHost } from "./card-actions";
import { logErrorNotice } from "../../ui/error-notice-log";
import { citedFrom } from "./knowledge-refs";
import { rememberRemoved, takeHangingTexts } from "./removed-branches";
import { type ClosedGap } from "../../layouts/close-gap";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";

/** What taking cards off the map needs from the map view. */
const REMOVED_TEXT_ID = "vam-removed-branch-text";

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
  noteRecord(): NoteWriteRecord;
  /** AI is writing the card's note now (research, its charts, a task). */
  aiWriting?(card: MapNode): boolean;
}

/** A branch that just left the map: what the bar in its place needs until the user goes on. */
interface RemovedBranch {
  entry: Action;
  node: MapNode;
  title: string;
  /** Every card that left, the picked one included. */
  cards: number;
  /** Where the picked card stood on the stage. */
  at: { x: number; y: number };
  /** The card the keyboard goes on with when the bar is dismissed. */
  next?: string;
  /** The bar's button that holds the focus; a repaint gives it back. */
  focused?: number;
}

type Edges = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

/** The place nearest to `box` inside `view` that covers none of `taken`; its own place moved inside when none is free. */
export function nearestFreePlace(box: Edges, view: Edges, taken: readonly Edges[]): { x: number; y: number } {
  const GAP = 8,
    STEP = 16,
    REACH = 25;
  const width = box.right - box.left,
    height = box.bottom - box.top;
  const inside = (value: number, start: number, end: number): number => Math.max(start, Math.min(value, end));
  const place = (dx: number, dy: number): { x: number; y: number } => ({
    x: inside(box.left + dx, view.left + GAP, view.right - GAP - width),
    y: inside(box.top + dy, view.top + GAP, view.bottom - GAP - height)
  });
  const free = ({ x, y }: { x: number; y: number }): boolean =>
    taken.every(
      item =>
        x + width + GAP <= item.left || x >= item.right + GAP || y + height + GAP <= item.top || y >= item.bottom + GAP
    );
  const home = place(0, 0);
  let best: { x: number; y: number } | null = null,
    nearest = Infinity;
  for (let column = -REACH; column <= REACH; column++)
    for (let row = -REACH; row <= REACH; row++) {
      const spot = place(column * STEP, row * STEP);
      const away = Math.hypot(spot.x - home.x, spot.y - home.y);
      if (away < nearest && free(spot)) {
        best = spot;
        nearest = away;
      }
    }
  return best ?? home;
}

/** Taking cards off the map (remove, park, relink): the confirmations, the writes and the Undo notice. */
export class TopicRemoval {
  /** The run of removals the showing Notice reports; a removal inside it replaces that Notice. `cards` counts every card that left. */
  private removalRun: { notice: Notice; entries: Action[]; titles: string[]; cards: number; until: number } | null =
    null;
  private removedBranch: RemovedBranch | null = null;
  private removedBar: HTMLElement | null = null;
  private markedView: HTMLElement | null = null;
  private stopWaiting: (() => void) | null = null;
  private readonly noteRemoval: NoteRemoval;
  constructor(private readonly host: TopicRemovalHost) {
    this.noteRemoval = new NoteRemoval({
      ...host,
      enqueue: work => host.mapQueue().enqueue(work),
      aiWriting: id => this.aiWriting(id)
    });
  }
  get cardActions(): Pick<CardActionHost, "remove" | "removeSelected" | "deleteNotes" | "copyAsMap"> {
    return {
      remove: card => this.removeByKey(card),
      removeSelected: () => this.removeSelectedNow(),
      deleteNotes: (ids, branch) => this.noteRemoval.start(ids, branch),
      copyAsMap: ({ id }, withoutNotes) => {
        const title = this.notes.get(id)?.title ?? "";
        void this.plugin.mapCopies.start({ path: this.path, title }, { branch: { id, title }, withoutNotes });
      }
    };
  }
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
  /** AI is on this card, which leaves the map: it stops, and the note does not go away as "running" with nobody to end it. */
  private async stopResearch(card: MapNode): Promise<void> {
    if (!this.plugin.topicRuns.noteRuns.holds(card.path, "takeOff")) return;
    this.plugin.topicRuns.stopTask(card.path);
    if (!this.app.vault.getAbstractFileByPath(card.path)) return;
    const was = this.notes.get(card.id)?.detail.trim() ? "completed" : "idea";
    await this.plugin.repo.markInterruptedRun(card.path, "", () => true, was);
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
      titles = this.titlesOf(removed),
      parkFolder = this.plugin.repo.topicFolder(this.path, "Unassigned");
    for (const item of removed) await this.stopResearch(item);
    const tx = this.mapWrite.beginMapTransaction();
    // A card whose note file is already gone is only taken off the map: there is nothing to park.
    for (const item of removed)
      if (this.app.vault.getAbstractFileByPath(item.path)) tx.park(item.path, parkFolder, before.id, "unassigned");
    let left: SummaryItem[] = [];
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
        // Cards that stay where the picked one was the parent keep their places; else the place it leaves closes up.
        const leaves = !map.nodes.some(item => item.parentId === node.id);
        let closed: ReadonlyMap<string, ClosedGap> | undefined;
        if (!adopted.size && (branch || leaves)) closed = this.mapLayout.removeBranches(map, [node.id]);
        else map.nodes = removeNodes(map.nodes, node.id, branch);
        if (adopterId) {
          removeRelationsForTopics(
            map,
            [...ids].filter(id => id !== node.id)
          );
          this.takeRetargetDrops(retargetRelationsToTopic(map, [node.id], adopterId));
        } else removeRelationsForTopics(map, ids);
        left = this.crossMapPaste.carryMarks(map, before, new Map(adopterId ? [[node.id, adopterId]] : []));
        this.crossMapPaste.dropTextLinks(map, ids);
        takeHangingTexts(map, ids);
        // Cards handed to another one were merged into it: that is not a branch to put back.
        if (!adopterId) this.remember(map, before, [node.id], closed);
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
    this.crossMapPaste.sayLeft(left);
    await this.mapWrite.refreshAfterSavedChange();
    void this.sayCited(titles).catch(logErrorNotice);
    return entry;
  }
  /** Takes a given-up book's tree and run off the open map, for a caller that holds the write queue (book-tree-removal.ts). */
  removeBookTree(mapPath: string, runId: string): Promise<boolean> {
    return removeBookTree(this.host, mapPath, runId);
  }
  /** Keeps in the map what the branches under `topIds` looked like in `was`, so the ▾ beside Undo can put them back on any day. */
  private remember(
    map: MapDocument,
    was: MapDocument,
    topIds: readonly string[],
    closed?: ReadonlyMap<string, ClosedGap>
  ): void {
    const seen = { ...was, nodes: this.mapLayout.onScreenSiblingOrder(was) };
    rememberRemoved(map, seen, topIds, node => this.notes.get(node.id)?.title ?? node.path, new Date(), closed);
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
    // Undone in any way, by its button or the key, what it says is no longer so.
    const { undo } = entry;
    entry.undo = async scope => {
      await undo.call(entry, scope);
      notice.hide();
      if (this.removalRun?.notice === notice) this.removalRun = null;
    };
    this.removalRun = { notice, entries, titles: named, cards: total, until: Date.now() + MERGE_DONE_NOTICE_MS };
  }
  /** The same notice for a picture, a text block, a bracket or a frame that left the map. It stands alone: the run of {@link removalNotice} counts cards. */
  sayItemRemoved(name: string, previous: Action | undefined): void {
    if (this.history.undoEntry === previous) return;
    this.removalRun?.notice.hide();
    this.removalRun = null;
    this.removalNotice([name], 1, previous);
    this.removalRun = null;
  }
  /**
   * Says which other maps cite a card that just left: there it can no longer be read, and for privacy that map does not know which card it
   * was. Looked up after the removal, which never waits for it.
   */
  private async sayCited(titles: ReadonlyMap<string, string>): Promise<void> {
    const map = this.map,
      { vault } = this.app;
    if (!map) return;
    const ids = new Set(titles.keys()),
      cited = new Set<string>(),
      maps: string[] = [];
    for (const file of await this.plugin.repo.mapFiles()) {
      const text = file.path === this.path ? "" : await vault.cachedRead(file).catch(() => "");
      // Most maps cite nothing: only one that names this map is read as a map.
      if (!text.includes('"knowledgeRefs"') || !text.includes(map.id)) continue;
      const other = await this.plugin.repo.readMap(file.path).catch(() => null);
      const found = other ? citedFrom(other, map.id, ids) : [];
      if (!other || !found.length) continue;
      maps.push(other.title);
      for (const id of found) cited.add(id);
    }
    if (!maps.length || this.closed) return;
    const list = (words: string[]): string =>
      // Cut: inside, the notice names the first three and ends in "…"; every card and map is still there.
      words.slice(0, 3).join(t("ui.list_separator")) + (words.length > 3 ? "…" : "");
    backgroundResultNotice(
      t("ui.removed_cited_0_1", list([...cited].map(id => titles.get(id)!)), list(maps)),
      undefined,
      MERGE_DONE_NOTICE_MS
    );
  }
  private titlesOf(cards: readonly MapNode[]): Map<string, string> {
    return new Map(cards.map(card => [card.id, this.notes.get(card.id)?.title ?? card.path]));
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
      if (this.refusedByWriting(branchIds)) return;
      const titles = picked.map(root => this.notes.get(root.id)?.title ?? root.path),
        cards = branchIds.size;
      await this.removeSelected();
      // No new history step (refused, or nothing left to remove): no notice.
      this.removalNotice(titles, cards, previous);
    });
  }
  /**
   * Delete or Backspace on a focused card, and "Remove from map". A leaf leaves the map at once with an Undo notice (it only
   * moves to Unassigned); a card with subtopics takes its whole branch along, and the bar in its place offers the other way.
   */
  removeByKey(node: MapNode): void {
    const map = this.map;
    if (!map) return;
    const branch = map.nodes.some(item => item.parentId === node.id);
    if (!this.runAvailability.mergeUnlocked(branch ? this.branchIds(node.id) : [node.id])) return;
    const title = this.notes.get(node.id)?.title ?? node.path;
    // Focus moves to the next sibling, else the previous one, else the parent, so the keyboard user stays in the tree.
    const siblings = map.nodes.filter(item => (item.parentId ?? null) === (node.parentId ?? null));
    const at = siblings.findIndex(item => item.id === node.id);
    const next = siblings[at + 1] ?? siblings[at - 1] ?? map.nodes.find(item => item.id === node.parentId);
    this.mapQueue.enqueue(async () => {
      const previous = this.history.undoEntry;
      const ids = this.branchIds(node.id);
      if (branch && this.refusedByWriting(ids)) return;
      const spot = this.spotOf(node);
      let entry: Action | undefined;
      // With the bar the focus goes to it instead: a second Delete must not take the next card, which may have a branch too.
      const offers = branch && !!spot;
      this.mapCanvas.focusNodeId = offers ? null : (next?.id ?? null);
      try {
        entry = await this.removeToUnassignedEntry(node, branch);
      } finally {
        this.mapCanvas.focusNodeId = null;
      }
      // The place is off screen (or the card was not drawn): the bar would not be seen there.
      if (!offers) this.removalNotice([title], ids.length, previous);
      else if (entry) this.offerBranch({ entry, node, title, cards: ids.length, at: spot, next: next?.id });
    });
  }
  /** Says which card AI is writing now, when there is one: its branch may not leave the map. */
  private refusedByWriting(ids: Iterable<string>): boolean {
    const wanted = new Set(ids);
    const busy = this.map?.nodes.find(node => wanted.has(node.id) && this.aiWriting(node.id));
    if (busy) new Notice(t("ui.remove_selected_ai_writing_0", this.notes.get(busy.id)?.title ?? busy.path));
    return !!busy;
  }
  /** 逐層看 shows the cards at places of its own, and a card open for reading covers the stage: the bar stands at the bottom, over both. */
  private get pinned(): boolean {
    return !!this.mapCanvas.viewportEl?.classList?.contains("has-levels");
  }
  /** Where a card stands on the stage, when that place is on screen. */
  private spotOf(node: MapNode): { x: number; y: number } | null {
    if (this.pinned) return { x: 0, y: 0 };
    const card = this.mapCanvas.cardEls.get(node.id);
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect();
    if (!card || !view) return null;
    const box = card.getBoundingClientRect();
    if (box.left < view.left || box.top < view.top || box.left >= view.right || box.top >= view.bottom) return null;
    return { x: card.offsetLeft, y: card.offsetTop };
  }
  /** Puts the bar where the branch was. It stays until the user goes on: another change, or a press on anything but the empty canvas. */
  private offerBranch(removed: RemovedBranch): void {
    this.endOffer();
    if (this.closed) return;
    this.removedBranch = removed;
    this.paintRemovedBranch();
    this.placeRemovedBar(removed);
    // The ▾ beside Undo takes the accent colour meanwhile: that is where the branch can be found later.
    this.markedView = this.removedBar?.closest?.<HTMLElement>(".vam-view") ?? null;
    this.markedView?.addClass("has-removed-branch");
    if (!this.removedBar) return;
    this.removedBar.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    this.mapCanvas.announcer?.setText(this.removedText(removed));
    const doc = this.removedBar.ownerDocument;
    const press = (event: Event): void => {
      const target = event.target as Element | null;
      if (target?.closest?.(`.vam-removed-branch`)) return;
      if (target?.closest?.(`.vam-node, .vam-text-node, .vam-canvas-image, ${INTERACTIVE_SELECTOR}`)) this.endOffer();
    };
    doc.addEventListener("pointerdown", press, true);
    this.stopWaiting = () => doc.removeEventListener("pointerdown", press, true);
  }
  /** Once, when it appears: the free place nearest to where the card stood, because the cards that stay may have closed the gap. */
  private placeRemovedBar(removed: RemovedBranch): void {
    const bar = this.removedBar,
      map = this.map,
      canvas = this.mapCanvas.viewportEl;
    if (!bar || !map || !canvas || this.pinned) return;
    const view = canvas.getBoundingClientRect();
    const box = bar.getBoundingClientRect();
    const taken = [
      ...this.mapCanvas.cardEls.values(),
      ...Array.from((canvas.parentElement ?? canvas).querySelectorAll<HTMLElement>(".vam-canvas-overlay > *"))
    ].map(el => el.getBoundingClientRect());
    const at = nearestFreePlace(box, view, taken);
    const { zoom } = map.viewport;
    removed.at = { x: removed.at.x + (at.x - box.left) / zoom, y: removed.at.y + (at.y - box.top) / zoom };
    bar.style.left = `${removed.at.x}px`;
    bar.style.top = `${removed.at.y}px`;
  }
  /** The branch stays removed as it is: the bar goes. */
  endOffer(): void {
    this.stopWaiting?.();
    this.stopWaiting = null;
    this.markedView?.removeClass("has-removed-branch");
    this.markedView = null;
    this.removedBranch = null;
    this.removedBar?.remove();
    this.removedBar = null;
  }
  private removedText({ title, cards }: RemovedBranch): string {
    return t("ui.removed_branch_0_1", title, cards);
  }
  /** Draws the bar on the stage; every repaint calls it, because a repaint empties the stage. */
  paintRemovedBranch(): void {
    this.removedBar?.remove();
    this.removedBar = null;
    const removed = this.removedBranch;
    if (!removed) return;
    const { pinned } = this;
    const stage = pinned ? this.mapCanvas.viewportEl : this.mapCanvas.stageEl;
    // Undone, or the map changed since: there is nothing left to decide here.
    if (!stage || this.history.undoEntry !== removed.entry) {
      this.endOffer();
      return;
    }
    const text = this.removedText(removed);
    const bar = (this.removedBar = stage.createDiv({
      cls: `vam-removed-branch${pinned ? " is-pinned" : ""}`,
      // Named by its own text: Obsidian shows an aria-label as a tooltip, the same words a second time.
      attr: { role: "group", "aria-labelledby": REMOVED_TEXT_ID }
    }));
    if (!pinned) {
      bar.style.left = `${removed.at.x}px`;
      bar.style.top = `${removed.at.y}px`;
    }
    bar.createSpan({ cls: "vam-removed-branch-text", text, attr: { id: REMOVED_TEXT_ID } });
    const actions = bar.createDiv("vam-removed-branch-actions"),
      buttons: HTMLElement[] = [];
    const button = (label: string, run: () => Promise<void>): HTMLElement => {
      const el = actions.createEl("button", { text: label, attr: { type: "button" } }),
        index = buttons.push(el) - 1;
      el.addEventListener("focus", () => (removed.focused = index));
      el.addEventListener("blur", event => {
        // Gone with a repaint: nothing took the focus, so it comes back.
        if (event.relatedTarget) removed.focused = undefined;
      });
      el.addEventListener("click", () => {
        this.endOffer();
        this.mapQueue.enqueue(async () => {
          if (this.history.undoEntry !== removed.entry) {
            new Notice(t("ui.removal_undo_after_change"));
            return;
          }
          await run();
        });
      });
      return el;
    };
    button(t("ui.undo"), async () => {
      this.mapCanvas.focusNodeId = removed.node.id;
      await this.host.travel(false);
    }).addClass("mod-cta");
    // The whole branch comes back first, so the card alone is again one undo step from the map as it was.
    button(t("ui.removed_branch_only_this"), async () => {
      await this.host.travel(false);
      await this.removeInQueue(removed.node, false);
    });
    bar.addEventListener("keydown", event => {
      // The map's own keys (Delete, arrows, letters) are not for the bar.
      if (event.ctrlKey || event.metaKey || event.key === "Tab") return;
      event.stopPropagation();
      if (event.key !== "Escape") return;
      this.endOffer();
      if (removed.next) this.mapCanvas.cardEls.get(removed.next)?.focus({ preventScroll: true });
    });
    if (removed.focused !== undefined) buttons[removed.focused]?.focus({ preventScroll: true });
  }
  /** The delete confirmation of a removal AI proposed (the review window). `hooks` lets a caller run the chosen removal itself and hear about a cancel. */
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
      titles = this.titlesOf(removed),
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
          const closed = this.mapLayout.removeBranches(
            map,
            roots.map(root => root.id)
          );
          removeRelationsForTopics(map, ids);
          this.crossMapPaste.dropTextLinks(map, ids);
          takeHangingTexts(map, ids);
          this.remember(
            map,
            before,
            roots.map(root => root.id),
            closed
          );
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
    void this.sayCited(titles).catch(logErrorNotice);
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
