import { type MapSession } from "./session/map-session";
import { type RunAvailability } from "./run-availability";
import { type MapWrite } from "./map-write";
import { type MapLayout } from "./map-layout";
import { type MapCanvas } from "./map-canvas";
import { type MapCamera } from "./map-camera";
import { type TopicSelection } from "./topic-selection";
import { type NoteLoading } from "./note-loading";
import { type MapQueue } from "./map-queue";
import { type TopicRemoval } from "./topic-removal";
import { type CrossMapPaste } from "./cross-map-paste";
import { bracketRanges, type followCards, keepBrackets, leftBehind, textPlaces, wordsOf } from "./branch-marks";
import { type PresentationSession } from "./presentation-session";
import { type MapDocument, type MapNode, canParent, descendants, clone } from "../../map-model";
import { branchDirectionResolver } from "./tree-edge-rules";
import {
  layoutOf,
  resolveLayout,
  orderSiblings,
  reorderSiblings,
  type LayoutKind,
  DEFAULT_CARD_HEIGHT,
  shiftSibling
} from "../../map-layout";
import { arrangeNewTreeWithRings, ringMemberIds } from "../../map-layout-text";
import { type TreeProposal } from "../../core/steps/structure-review/tree-proposals";
import { mergeEligibility } from "./merge-topics";
import { type StructureSuggestion } from "../../core/steps/structure-review/step";
import { type Note } from "../../repository";
import { type AiLockReason } from "../../core/ai-lock";
import { t } from "../../i18n";
import { bySiblingAxis } from "./presentation-order";
import { treeOrderAfterDrop, withTreeOrder } from "./tree-order";
import type { Zone } from "./tree-zones";
import { sideFromOffset } from "../../layouts/balanced";
import { TopicTreeModal } from "../../ui/modals/topic-tree-modal";
import { branchMovesOf } from "./branch-refit/branch-moves";
import { RecentlyRemoved } from "./recently-removed";
import { type OutlineMove } from "../../ui/outline-view";
import { type TFile, type App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

export interface TopicMoveHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  mapCanvas(): MapCanvas;
  mapCamera(): MapCamera;
  selection(): TopicSelection;
  /** Shows a selection that changed on the cards `touched`, without redrawing the map. */
  paintSelection(touched: readonly string[]): void;
  noteLoading(): NoteLoading;
  mapQueue(): MapQueue;
  topicRemoval(): TopicRemoval;
  crossMapPaste(): CrossMapPaste;
  presentationSession(): PresentationSession;
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
}

/** Moving topics to another parent or place: drag results, chat, keys, the outline and the menus (topic-move.ts). */
export class TopicMove {
  /** The branches taken off this map, and putting one back. */
  readonly recentlyRemoved: RecentlyRemoved;
  constructor(private readonly host: TopicMoveHost) {
    this.recentlyRemoved = new RecentlyRemoved(host);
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
  private get app(): App {
    return this.host.plugin().app;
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
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapCamera(): MapCamera {
    return this.host.mapCamera();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get topicRemoval(): TopicRemoval {
    return this.host.topicRemoval();
  }
  private get crossMapPaste(): CrossMapPaste {
    return this.host.crossMapPaste();
  }
  private get presentationSession(): PresentationSession {
    return this.host.presentationSession();
  }
  /** These branches go under another card: their texts can be fitted to it (branch-refit.ts). */
  private leaving(ids: readonly string[]): void {
    if (this.map) branchMovesOf(this.plugin).leaving(this.map, ids);
  }
  /** True when the branch root leaves a parent that grows in the way `target` grows (balanced: on the same side), so a batch move can carry that branch whole. */
  private growsLikeTarget(map: MapDocument, root: MapNode, target: MapNode): boolean {
    const way = branchDirectionResolver(
      map.nodes,
      layoutOf(map).direction,
      undefined,
      this.mapLayout.ringDirections(map)
    );
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const side = (child: MapNode, parent: MapNode | undefined) => (parent ? Math.sign(child.x - parent.x) : 0);
    const balanced = layoutOf(map).direction === "balanced";
    const targetSide = side(target, target.parentId ? byId.get(target.parentId) : undefined);
    const from = root.parentId ? byId.get(root.parentId) : undefined;
    const grows = way(target.id);
    if (!from || way(from.id) !== grows) return false;
    if (balanced) return targetSide !== 0 && side(root, from) === targetSide;
    // Any other layout: the branch root must also sit on the side the target grows (a branch hand-placed on the other side of its parent is laid out again).
    if (grows === "right") return root.x > from.x;
    if (grows === "left") return root.x < from.x;
    if (grows === "down") return root.y > from.y;
    if (grows === "up") return root.y < from.y;
    return true;
  }
  /** A branch became a top-level tree: it is laid out below the rest; a text block with followers inside it goes with it, as it would in Auto layout. */
  private arrangeTree(map: MapDocument, rootId: string, ids: Set<string>): void {
    const out = arrangeNewTreeWithRings(
      map.nodes,
      map.canvasItems ?? [],
      rootId,
      ids,
      this.mapLayout.cardHeightOf,
      layoutOf(map),
      this.mapLayout.textWidthOf
    );
    map.nodes = out.nodes;
    if (map.canvasItems) map.canvasItems = out.items;
  }
  treeProposalBlocked(proposal: TreeProposal): boolean {
    const { targetId } = proposal;
    switch (proposal.kind) {
      case "move":
        return !!this.runAvailability.aiLockReason("move", [targetId], undefined, { to: proposal.newParentId ?? null });
      case "merge": {
        const ids = [targetId, proposal.mergeIntoId ?? ""];
        const eligible = mergeEligibility({
          ids,
          nodes: this.map?.nodes ?? [],
          hasNote: () => true,
          busy: () => false
        });
        return !eligible.ok || !!this.runAvailability.mergeLockReason(ids, eligible.targetId);
      }
      default:
        return !!this.runAvailability.aiLockReason("addChild", [targetId]);
    }
  }
  /** Why a structure suggestion may not be applied (AI lock), or null: what it adds, moves or removes, and where. */
  structureLockReason(suggestion: StructureSuggestion, fresh?: ReadonlyMap<string, Note>): AiLockReason | null {
    switch (suggestion.kind) {
      case "strengthen":
        return this.runAvailability.aiLockReason("addChild", [suggestion.targetId], fresh);
      case "move":
        return this.runAvailability.aiLockReason("move", [suggestion.targetId], fresh, {
          to: suggestion.newParentId ?? null
        });
      case "reduce":
        return this.runAvailability.aiLockReason("remove", [suggestion.targetId], fresh);
      default:
        return (
          this.runAvailability.aiLockReason("remove", [suggestion.targetId], fresh) ??
          (suggestion.mergeIntoId
            ? this.runAvailability.aiLockReason("addChild", [suggestion.mergeIntoId], fresh)
            : null)
        );
    }
  }
  /** Moves one topic and its branch under a new parent, in one undo step. */
  async moveTopic(node: MapNode, parent: MapNode): Promise<void> {
    if (!this.runAvailability.mergeUnlocked([node.id, parent.id])) return;
    await this.mapWrite.mapChange(map => this.moveWithin(map, node.id, parent.id));
  }
  /** What moving a topic and its branch does to `map` (inside a map change). */
  moveWithin(map: MapDocument, id: string, parentId: string): void {
    this.leaving([id]);
    if (!canParent(map.nodes, id, parentId)) throw new Error(t("ui.circular_links_are_not_allowed"));
    const over = bracketRanges(map);
    // The siblings first take the order on screen, so the moved topic's place among them in the map's order is what is seen.
    map.nodes = this.mapLayout.onScreenSiblingOrder(map);
    const moving = map.nodes.find(item => item.id === id)!;
    const oldParentId = moving.parentId;
    moving.parentId = parentId;
    // A move is explicit: the topic no longer follows a text block (moving it onto its own topic makes it a direct child).
    delete moving.afterTextId;
    map.nodes.find(item => item.id === parentId)!.collapsed = false;
    // The order is decided before the layout: the topic comes last among the new parent's direct children (text-follower
    // groups and every other card keep their places), the place the arrangement gives it below them.
    map.nodes = this.moveLastAmongSiblings(map.nodes, parentId, id);
    keepBrackets(map, over, new Set([id]));
    const movedIds = new Set([id, ...descendants(map.nodes, id)]);
    this.closeGapAt(map, id, oldParentId, parentId, movedIds);
    this.mapLayout.arrangeMoved(map, parentId, movedIds);
  }
  /** `id` placed after the other direct children of `parentId` (not text followers) in the map's order; the rest keep their places. */
  private moveLastAmongSiblings(nodes: MapNode[], parentId: string, id: string): MapNode[] {
    const kids = nodes.filter(item => item.parentId === parentId && !item.afterTextId).map(item => item.id);
    return orderSiblings(nodes, parentId, [...kids.filter(kid => kid !== id), id]);
  }
  /**
   * A card left `oldParentId`: the place it left closes up as it does when a card is removed (layouts/close-gap.ts): what stood before
   * and after it comes closer by the freed space, and everything else keeps the place the user gave it. Laying the old branch out
   * again moved hundreds of cards that had nothing to do with it (B22). Nothing when there was no parent, the parent still is the
   * parent, or its branch is folded. `moved`: the card that left and its own branch, still where they were.
   */
  private closeGapAt(
    map: MapDocument,
    id: string,
    oldParentId: string | null,
    newParentId: string,
    moved: ReadonlySet<string>
  ): void {
    if (!oldParentId || oldParentId === newParentId) return;
    const old = map.nodes.find(item => item.id === oldParentId);
    if (!old || old.collapsed) return;
    // As if it left the map from its old parent; its texts go along with it.
    const rest = {
      ...map,
      nodes: map.nodes.map(item => (item.id === id ? { ...item, parentId: oldParentId } : { ...item }))
    };
    this.mapLayout.removeBranches(rest, [id], 1);
    const placed = new Map(rest.nodes.map(item => [item.id, item]));
    for (const node of map.nodes) {
      const to = moved.has(node.id) ? undefined : placed.get(node.id);
      if (to) Object.assign(node, { x: to.x, y: to.y });
    }
    if (rest.canvasItems) map.canvasItems = rest.canvasItems;
  }
  /**
   * reorder_topics: the listed children of `parent` take the given order among their siblings, in one undoable Map.md change,
   * then the branch is laid out again in that order (a first-level topic of a timeline map: the whole map, as a drag does).
   * Nothing is written when they already are in that order.
   */
  async chatReorderChildren(parent: MapNode, ids: string[]): Promise<void> {
    await this.mapWrite.mapChange(map => {
      // The children first take the order on screen (what the model was told), so the reorder keeps what was seen.
      const aligned = this.mapLayout.onScreenSiblingOrder(map);
      const next = orderSiblings(aligned, parent.id, ids);
      if (next === aligned) return;
      const over = bracketRanges(map);
      map.nodes = next;
      keepBrackets(map, over);
      if (!map.aim && layoutOf(map).direction === "timeline" && !parent.parentId) this.mapLayout.arrangeAll(map);
      else this.mapLayout.arrangeBranch(map, parent.id, new Set(descendants(map.nodes, parent.id)), undefined);
    });
  }
  /**
   * move_topic with `beforeId`: the card goes under `parent` (or stays there) right in front of `before`, in one undoable Map.md
   * change. From another place of the map it takes the place of `before`, and only what has to make room moves; within its own row the
   * branch is laid out again in the new order. A first-level topic of a timeline map is laid out as a dragged one is: the whole map again.
   * False (nothing written) when `before` is no longer a child of `parent` on the map being edited.
   */
  async chatMoveBefore(node: MapNode, parent: MapNode, before: MapNode): Promise<boolean> {
    if (!this.runAvailability.mergeUnlocked([node.id, parent.id])) return false;
    const box = { placed: false };
    this.leaving([node.id]);
    await this.mapWrite.mapChange(map => {
      const moving = map.nodes.find(item => item.id === node.id);
      const target = map.nodes.find(item => item.id === parent.id);
      const next = map.nodes.find(item => item.id === before.id);
      if (
        !moving ||
        !target ||
        next?.parentId !== parent.id ||
        next.afterTextId ||
        !canParent(map.nodes, node.id, parent.id)
      )
        return;
      const over = bracketRanges(map);
      // The children of the new parent first take the order on screen (what the model was told), so the reorder keeps what was seen.
      map.nodes = this.mapLayout.onScreenSiblingOrder(map);
      const oldParentId = map.nodes.find(item => item.id === node.id)?.parentId ?? null;
      moving.parentId = parent.id;
      delete moving.afterTextId;
      const opened = !!target.collapsed;
      target.collapsed = false;
      map.nodes = reorderSiblings(map.nodes, parent.id, node.id, before.id);
      keepBrackets(map, over, new Set([node.id]));
      box.placed = true;
      const branch = new Set([node.id, ...descendants(map.nodes, node.id)]);
      this.closeGapAt(map, node.id, oldParentId, parent.id, branch);
      if (!map.aim && layoutOf(map).direction === "timeline" && !target.parentId) this.mapLayout.arrangeAll(map);
      else if (oldParentId !== parent.id && this.mapLayout.arrangeBefore(map, parent.id, branch, before.id, opened))
        return;
      else this.mapLayout.arrangeBranch(map, parent.id, new Set(descendants(map.nodes, parent.id)), undefined);
    });
    return box.placed;
  }
  /**
   * A card dropped on empty canvas takes the place it was dropped at. The arrangements lay siblings out in array order, so it
   * takes that place among its siblings there too; otherwise "Auto layout" would put it straight back.
   */
  placeDroppedCard(map: MapDocument, card: MapNode, position: { x: number; y: number }): void {
    const before = { x: card.x, y: card.y };
    card.x = Math.round(position.x);
    card.y = Math.round(position.y);
    if (!card.parentId || map.aim) return;
    if (this.droppedAmongSiblings(map, card)) map.nodes = this.mapLayout.onScreenSiblingOrder(map, card.parentId);
    else this.reorderDroppedByRow(map, new Map([[card.id, before]]));
  }
  /**
   * A balanced, radial, timeline or fishbone map lays siblings out in array order while the picture book reads them by y
   * (bookReadingOrder), so a card dropped past a sibling moves to its place in the array too, or Auto layout would put it back.
   * `moved` holds the dropped cards (one, or a picked group) with where each was before. Only those cards move; the others keep
   * their order, and dropped cards that land in the same gap keep their on-screen order. A drop that crosses no sibling changes
   * nothing. In a balanced root the siblings are those on the card's own side (`sideFromOffset`, as bookReadingOrder).
   */
  reorderDroppedByRow(map: MapDocument, moved: ReadonlyMap<string, { x: number; y: number }>): void {
    const rings = ringMemberIds(map.nodes, map.canvasItems ?? []);
    const byKey = new Map<string, MapNode[]>();
    for (const id of moved.keys()) {
      const card = map.nodes.find(item => item.id === id);
      if (!card?.parentId || rings.has(card.id)) continue;
      if (!["balanced", "radial", "timeline", "fishbone"].includes(this.mapLayout.directionOf(map, card.id))) continue;
      const key = `${card.parentId}\u0000${card.afterTextId ?? ""}`;
      const list = byKey.get(key);
      if (list) list.push(card);
      else byKey.set(key, [card]);
    }
    const byRow = bySiblingAxis("y");
    for (const cards of byKey.values()) {
      const { parentId, afterTextId } = cards[0];
      const parent = map.nodes.find(item => item.id === parentId);
      if (!parent) continue;
      const split = this.mapLayout.directionOf(map, cards[0].id) === "balanced" && !parent.parentId && !afterTextId;
      const halfAt = (x: number): string =>
        split ? (sideFromOffset(x - parent.x) ?? (x < parent.x ? "left" : "right")) : "";
      const dropped = new Set(cards.map(card => card.id));
      const siblings = map.nodes.filter(item => item.parentId === parentId && item.afterTextId === afterTextId);
      const rowOf = (half: string) =>
        siblings.filter(item => !dropped.has(item.id) && halfAt(item.x) === half).sort(byRow);
      const belowAt = (at: { x: number; y: number }) => rowOf(halfAt(at.x)).filter(item => byRow(item, at) < 0).length;
      const crossed = cards.some(card => {
        const before = moved.get(card.id)!;
        return halfAt(before.x) !== halfAt(card.x) || belowAt(before) !== belowAt(card);
      });
      if (!crossed) continue;
      const placed = cards.filter(card => rowOf(halfAt(card.x)).length).sort(byRow);
      const ids = siblings.filter(item => !placed.includes(item)).map(item => item.id);
      const lastAfter = new Map<string, string>();
      for (const card of placed) {
        const half = halfAt(card.x);
        const row = rowOf(half);
        const next = row[belowAt(card)];
        if (next) {
          ids.splice(ids.indexOf(next.id), 0, card.id);
          continue;
        }
        ids.splice(ids.indexOf(lastAfter.get(half) ?? row[row.length - 1].id) + 1, 0, card.id);
        lastAfter.set(half, card.id);
      }
      map.nodes = orderSiblings(map.nodes, parentId!, ids);
    }
  }
  /**
   * Whether a dropped card sits in its siblings' lane: close to their column (right/left maps) or row (down/up maps), and
   * between them or within one card of the first or last. Anywhere else is empty canvas, where a drop only moves the card.
   */
  droppedAmongSiblings(map: MapDocument, card: MapNode, dropped?: ReadonlySet<string>): boolean {
    // A ring card is placed by hand: dropping it only moves it.
    if (ringMemberIds(map.nodes, map.canvasItems ?? []).has(card.id)) return false;
    // In a group drop the lane is that of the siblings left in place, not of the other dropped cards.
    const others = map.nodes.filter(
      item =>
        item.parentId === card.parentId &&
        item.afterTextId === card.afterTextId &&
        item.id !== card.id &&
        !dropped?.has(item.id)
    );
    if (!others.length) return false;
    const direction = this.mapLayout.directionOf(map, card.id) as LayoutKind;
    const vertical = direction === "down" || direction === "up";
    if (!vertical && direction !== "right" && direction !== "left") return false;
    const along = (item: MapNode): number => (vertical ? item.x : item.y);
    const across = (item: MapNode): number => (vertical ? item.y : item.x);
    // As far as the place right before the first sibling or right after the last one, where a card let go on them is put.
    const least = vertical ? 300 : DEFAULT_CARD_HEIGHT;
    const { gap } = resolveLayout(layoutOf(map));
    const reach = (item: MapNode): number => {
      const box = this.mapLayout.topicBox(item, DEFAULT_CARD_HEIGHT, map);
      return Math.max(least, Math.ceil(vertical ? box.w : box.h) + gap);
    };
    const lane = vertical ? DEFAULT_CARD_HEIGHT : 300;
    const first = Math.min(...others.map(along)) - reach(card);
    const last = Math.max(...others.map(item => along(item) + reach(item)));
    return (
      along(card) >= first && along(card) <= last && others.some(item => Math.abs(across(item) - across(card)) < lane)
    );
  }
  /**
   * Alt+Up/Down (Left/Right): the card trades places with the sibling before or after it, and the branch is laid out again in
   * that order. One undo step. Nothing is written when the card is already first or last.
   */
  /** `focusCard` false: the caller (the outline) keeps the keyboard focus, so the repaint does not move it to the canvas card. */
  async shiftSiblingByKey(node: MapNode, offset: -1 | 1, focusCard = true): Promise<void> {
    const map = this.map;
    if (!map || !node.parentId || map.aim) return;
    const aligned = this.mapLayout.onScreenSiblingOrder(map);
    if (shiftSibling(aligned, node.id, offset) === aligned) return;
    if (!this.runAvailability.mergeUnlocked([node.id, node.parentId])) return;
    const parentId = node.parentId;
    if (focusCard) this.mapCanvas.focusNodeId = node.id;
    try {
      await this.mapWrite.mapChange(change => {
        const next = shiftSibling(this.mapLayout.onScreenSiblingOrder(change), node.id, offset);
        const over = bracketRanges(change);
        change.nodes = next;
        keepBrackets(change, over, new Set([node.id]));
        const parent = change.nodes.find(item => item.id === parentId);
        if (layoutOf(change).direction === "timeline" && parent && !parent.parentId) this.mapLayout.arrangeAll(change);
        else this.mapLayout.arrangeBranch(change, parentId, new Set(descendants(change.nodes, parentId)), undefined);
      });
    } finally {
      this.mapCanvas.focusNodeId = null;
    }
  }
  /**
   * Drags a whole tree by its grip: the tree takes the place among the trees it was dropped at. Only the order of the trees
   * changes (the layout stacks them in that order), so the whole map is laid out again in the same, single undo step and
   * "arrange map" later keeps the order. Nothing is written when the order stays.
   */
  moveTreeByGrip(rootId: string, delta: number, zones: readonly Zone[]): void {
    this.mapQueue.enqueue(() => this.writeTreeOrder(rootId, delta, zones));
  }
  private async writeTreeOrder(rootId: string, delta: number, zones: readonly Zone[]): Promise<void> {
    const map = this.map;
    if (!map || map.aim || this.host.offTab([rootId])) return;
    const direction = layoutOf(map).direction;
    const axis = direction === "down" || direction === "up" ? "x" : "y";
    const current = map.nodes
      .filter(node => !node.parentId && zones.some(zone => zone.rootId === node.id))
      .map(node => node.id);
    const order = treeOrderAfterDrop(zones, current, { rootId, delta }, axis);
    if (withTreeOrder(map.nodes, order) === map.nodes) return;
    if (!this.runAvailability.mergeUnlocked(map.nodes.map(node => node.id))) return;
    await this.mapWrite.mapChange(change => {
      change.nodes = withTreeOrder(change.nodes, order);
      this.mapLayout.arrangeAll(change);
    });
  }
  chooseSelectedParent(copyNodes: boolean): void {
    if (!this.map) return;
    const roots = this.topicRemoval.selectedRoots();
    if (!this.runAvailability.mergeUnlocked(roots.flatMap(root => this.topicRemoval.branchIds(root.id)))) return;
    new TopicTreeModal(
      this.app,
      copyNodes ? t("ui.copy_to") : t("ui.move_to"),
      t("ui.choose_a_new_parent_topic"),
      this.map.nodes,
      target => this.notes.get(target.id)?.title ?? target.path,
      target => copyNodes || roots.every(root => canParent(this.map!.nodes, root.id, target.id)),
      target =>
        this.mapQueue.enqueue(() =>
          copyNodes ? this.copySelected(target) : this.moveBranches(this.topicRemoval.selectedRoots(), target)
        )
    ).open();
  }
  /**
   * Moves the branches under `roots` below `target` (null = to the top level), as one history entry. Each branch keeps
   * its own descendants; the moved branches are laid out once, in the same entry. With `before` (a child of `target`) the
   * moved topics are placed right in front of it instead of last. `texts`: every text block of the branches goes along (a cut
   * that is pasted); a drag leaves the ones the layout does not place where they are.
   */
  async moveBranches(
    roots: MapNode[],
    target: MapNode | null,
    clearSelection = true,
    before?: MapNode,
    texts = false
  ): Promise<void> {
    if (!this.map) return;
    if (this.host.offTab([...(target ? [target.id] : []), ...roots.map(root => root.id)])) return;
    if (!this.runAvailability.mergeUnlocked([...(target ? [target.id] : []), ...roots.map(root => root.id)])) return;
    this.leaving(roots.map(root => root.id));
    let brackets: ReturnType<typeof followCards> = { moved: [], left: [] };
    const undrawn = this.map.canvasItems ? this.crossMapPaste.undrawnBrackets() : [];
    await this.mapWrite.mapChange(map => {
      const was = clone(map);
      const moved = new Set<string>();
      const branchOf = new Map<string, Set<string>>();
      // The siblings take the order on screen first; each moved topic then comes last among the new parent's children (before the layout).
      if (target) {
        map.nodes = this.mapLayout.onScreenSiblingOrder(map);
        // The moved branches go under the target in the order they have on screen: by their place along the target's sibling axis (the selection lists them in the saved order, which may differ, also across old parents).
        if (roots.length > 1) {
          const vertical = ["down", "up"].includes(this.mapLayout.directionOf(map, target.id));
          const along = (root: MapNode) => {
            const node = map.nodes.find(item => item.id === root.id)!;
            return vertical ? node.x : node.y;
          };
          roots = [...roots].sort((a, b) => along(a) - along(b));
        }
      }
      // Decided per branch before the move: it leaves a parent that grows the way the target grows (and on the same side in a balanced map).
      const carried = new Set(
        target && roots.length > 1 ? roots.filter(root => this.growsLikeTarget(map, root, target)).map(r => r.id) : []
      );
      for (const root of roots) {
        if (target && !canParent(map.nodes, root.id, target.id))
          throw new Error(t("ui.circular_links_are_not_allowed"));
        const moving = map.nodes.find(item => item.id === root.id)!;
        moving.parentId = target?.id ?? null;
        delete moving.afterTextId;
        if (target) map.nodes = this.moveLastAmongSiblings(map.nodes, target.id, root.id);
        if (target && before) map.nodes = reorderSiblings(map.nodes, target.id, root.id, before.id);
        const branch = new Set([root.id, ...descendants(map.nodes, root.id)]);
        branchOf.set(root.id, branch);
        for (const id of branch) moved.add(id);
      }
      // First the brackets that stay under their card: one that follows its cards takes in those that went before.
      keepBrackets(map, bracketRanges(was), new Set(roots.map(root => root.id)));
      brackets = this.crossMapPaste.followCards(map);
      if (target) {
        map.nodes.find(node => node.id === target.id)!.collapsed = false;
        // One layout for the moved branches under the target, in the same history entry as the move.
        if (roots.length > 1 && !before && this.mapLayout.placesLocally(map)) {
          // A batch move keeps the branches' distances to each other: the top branch is laid out, the rest shift by the same offset, then only overlaps are pushed apart.
          // The lead comes from the branches that grow like the target (the others are laid out again, so their offset must not move the carried ones); with none, from all.
          const leads = roots.filter(root => carried.has(root.id));
          const lead = (leads.length ? leads : roots)
            .map(root => map.nodes.find(item => item.id === root.id)!)
            .reduce((a, b) => (b.y < a.y ? b : a));
          const start = new Map(
            map.nodes.filter(node => moved.has(node.id)).map(node => [node.id, { x: node.x, y: node.y }])
          );
          const first = start.get(lead.id)!;
          const leadCarried = carried.has(lead.id);
          const everyone = leadCarried
            ? new Map(map.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
            : undefined;
          const items = leadCarried && map.canvasItems ? clone(map.canvasItems) : undefined;
          // The other moved roots are not laid out yet: set aside, so their old places are not "the previous sibling" the lead is put below (it would land far from the target, ahead of its true order).
          const asideIds = new Set(roots.filter(root => root.id !== lead.id).map(root => root.id));
          const setParent = (parentId: string | null) => {
            map.nodes = map.nodes.map(node => (asideIds.has(node.id) ? { ...node, parentId } : node));
          };
          setParent(null);
          try {
            this.mapLayout.arrangeBranch(map, target.id, branchOf.get(lead.id)!, undefined);
          } finally {
            setParent(target.id);
          }
          const placed = map.nodes.find(node => node.id === lead.id)!;
          const dx = placed.x - first.x,
            dy = placed.y - first.y;
          // A lead that grows like the target is carried whole (its hand-placed inner offsets stay): the layout only gave the offset, so what it pushed is put back and only real overlaps are pushed below.
          if (everyone) {
            for (const node of map.nodes) {
              const home = everyone.get(node.id);
              if (home) Object.assign(node, home);
            }
            if (items) map.canvasItems = items;
          }
          // Only branches that are carried (or the lead, already arranged) shift and push; a branch of another way is left for the arrangement below.
          const left = new Set(
            roots
              .filter(root => !carried.has(root.id) && root.id !== lead.id)
              .flatMap(root => [...branchOf.get(root.id)!])
          );
          const rest = new Set(
            [...moved].filter(id => !left.has(id) && (leadCarried || !branchOf.get(lead.id)!.has(id)))
          );
          for (const node of map.nodes) {
            const was = rest.has(node.id) ? start.get(node.id) : undefined;
            if (was) Object.assign(node, { x: was.x + dx, y: was.y + dy });
          }
          this.mapLayout.pushFrom(map, rest, 0, true);
          // A branch that grows another way than the target is arranged under it (it may be re-arranged).
          for (const root of roots)
            if (root.id !== lead.id && !carried.has(root.id))
              this.mapLayout.arrangeBranch(map, target.id, branchOf.get(root.id)!, undefined);
        } else this.mapLayout.arrangeMoved(map, target.id, moved);
      } else {
        for (const root of roots) this.arrangeTree(map, root.id, branchOf.get(root.id)!);
      }
      const behind = texts ? leftBehind(map, was, textPlaces(was, moved)) : new Map();
      if (behind.size) this.crossMapPaste.bringTexts(map, behind);
      if (brackets.left.length) this.crossMapPaste.keepWords(map, wordsOf(was, brackets.left, map));
    });
    const { left } = brackets;
    // A bracket this arrangement did not draw before the move either is no news.
    const items = brackets.moved.filter(item => !undrawn.some(({ id }) => id === item.id));
    // Under a card the brackets were lost because their cards parted; as trees, because nothing can stand over top cards.
    this.crossMapPaste.sayMarks({ items, left: target ? [] : left }, true);
    if (target) this.crossMapPaste.sayLeft(left);
    // The change has drawn the map already: only the cards that are no longer selected are painted again.
    const { touched } = this.selection.afterMove(clearSelection);
    if (touched.length) this.host.paintSelection(touched);
  }
  /**
   * The topic outline's only way to move a topic: a drop next to a row or under it (`target`, `place`), or Alt+Up/Down (`shift`).
   * Returns the reason in words when the move is refused (nothing is written then), null otherwise. The write is moveBranches
   * (one history entry) or the canvas's Alt+arrow sibling shift; no other reparent code.
   */
  async outlineMove(id: string, to: OutlineMove): Promise<string | null> {
    const map = this.map;
    const node = map?.nodes.find(item => item.id === id);
    if (!map || !node) return null;
    if (
      this.presentationSession.presentation ||
      this.noteLoading.notesLoading() ||
      this.runAvailability.bookLock([id]).structure ||
      map.aim
    )
      return t("ui.outline_move_readonly");
    const merging = (ids: string[]): string | null =>
      ids.some(item => this.runAvailability.isMerging(item)) ? t("ui.merge_locked") : null;
    if ("shift" in to) {
      if (!node.parentId) return null;
      if (this.host.offTab([node.id])) return null;
      const reason = merging([node.id, node.parentId]);
      if (reason) return reason;
      this.mapQueue.enqueue(() => this.shiftSiblingByKey(node, to.shift, false));
      return null;
    }
    const target = map.nodes.find(item => item.id === to.target);
    const parent = to.place === "into" ? target : map.nodes.find(item => item.id === target?.parentId);
    if (!target || !parent || (to.place !== "into" && (target.id === id || target.afterTextId))) return null;
    if (!canParent(map.nodes, id, parent.id)) return t("ui.circular_links_are_not_allowed");
    if (this.host.offTab([parent.id, node.id])) return null;
    const reason = merging([parent.id, node.id]);
    if (reason) return reason;
    let before: MapNode | undefined;
    if (to.place !== "into") {
      const siblings = this.mapLayout
        .onScreenSiblingOrder(map)
        .filter(item => item.parentId === parent.id && !item.afterTextId);
      const others = siblings.filter(item => item.id !== id);
      const at = others.findIndex(item => item.id === target.id);
      before = to.place === "before" ? target : others[at + 1];
      if (node.parentId === parent.id && !node.afterTextId) {
        const slot = before ? others.indexOf(before) : others.length;
        const next = [...others.slice(0, slot), node, ...others.slice(slot)];
        if (next.every((item, index) => item.id === siblings[index].id)) return null;
      }
    }
    this.mapQueue.enqueue(() => this.moveBranches([node], parent, false, before));
    return null;
  }
  async claimToCurrent(file: TFile): Promise<void> {
    if (!this.map) return;
    const id = crypto.randomUUID(),
      original = file.path;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .unpark(original, this.plugin.repo.topicFolder(this.path, "Notes"), this.map.id, this.map.id)
      .editMap(this.path, (map, resolve) => {
        map.nodes.push({
          id,
          path: resolve(original),
          parentId: null,
          x: 80,
          y: Math.max(-100, ...map.nodes.map(item => item.y)) + 240,
          collapsed: false
        });
      })
      .commit();
    this.selection.setSelected(id);
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    const node = this.map?.nodes.find(item => item.id === id);
    if (node) this.mapCamera.focusNode(node);
  }
  private async copySelected(target: MapNode): Promise<void> {
    // The relations between two copied cards come along, as in a paste; copyBranches leaves out the others.
    const relations = this.map?.topicRelations ?? [];
    await this.crossMapPaste.copyBranches(this.topicRemoval.selectedRoots(), target, { relations });
  }
}
