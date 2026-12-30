import { findAnnotatedImage } from "./canvas-items";
import { bySiblingAxis } from "./presentation-order";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import type { PlainView } from "./plain-view";
import { type MapNode, supersededAimNodeIds, visibleNodes } from "../../map-model";
import { CARD_WIDTH } from "../../map-graph";
import { DEFAULT_CARD_HEIGHT, type LayoutKind } from "../../map-layout";
import { ringMembers, ringSide } from "./image-ring";
import { neighborKey, type NavigationSide } from "../../layouts/navigation";
import { anchorHiddenTopicIds } from "./anchor-hide";
import { FLOATING_LAYER_SELECTORS, isObscured } from "./viewport-inset";
import { overlayPositions } from "./layout-preview";
import { actionsFor, CARD_ACTION_REASONS, type CardActionId, type CardActionRunOptions } from "./card-actions";
import type { BranchFocus } from "./branch-focus";
import type { ImageAnchors } from "./image-anchors";
import type { MapCanvas } from "./map-canvas";
import type { MapLayout } from "./map-layout";
import type { MapSearchControl } from "./map-search-control";
import type { MapSession } from "./session/map-session";
import type { TopicSelection } from "./topic-selection";
import type { CardActionContext } from "./card-actions";

/** What the keyboard walk over the cards needs from the map view. */
export interface KeyboardNavHost {
  session(): MapSession;
  mapFind(): MapSearchControl;
  branchFocus(): BranchFocus;
  imageAnchors(): ImageAnchors;
  mapLayout(): MapLayout;
  mapCanvas(): MapCanvas;
  selection(): TopicSelection;
  cardActionContext(target: MapNode | readonly string[] | null): CardActionContext;
  containerEl(): HTMLElement | undefined;
  contentEl(): HTMLElement | undefined;
  focusNode(target: MapNode, persist?: boolean): void;
  paintCards(ids: Iterable<string | null>): void;
  selectMapNode(node: MapNode): void;
  /** The cards where the open list of a selected card lets them stand (for the screen only). */
  madeRoom(nodes: MapNode[]): MapNode[];
  /** The cards as a tree that shows a tab draws them (positions and heights are for the screen only). */
  /** The tab each tree shows: its display of the nodes and its folds (this view only). */
  plain(): PlainView;
}

/** What closes with its own Esc. */
const TAKES_ESCAPE = [
  ".menu",
  ".modal-container",
  ".vam-batch-popover",
  ".vam-usage-panel",
  ".vam-image-action",
  ".vam-presentation-bar"
].join(", ");

/** The cards the canvas draws, the arrow-key walk between them, the card keys' actions and the keyboard focus move. */
export class KeyboardNav {
  constructor(private readonly host: KeyboardNavHost) {}
  private get mapFind(): MapSearchControl {
    return this.host.mapFind();
  }
  private get branchFocus(): BranchFocus {
    return this.host.branchFocus();
  }
  private get imageAnchors(): ImageAnchors {
    return this.host.imageAnchors();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get map() {
    return this.host.session().map;
  }
  /**
   * The keyboard is on nothing, and nothing that takes Esc itself is open: another map or a note beside it was just opened. The map
   * takes Esc then (view scope); unclaimed, Obsidian moves the typing into that note.
   */
  nowhere(event: KeyboardEvent): boolean {
    const doc = this.host.contentEl()?.ownerDocument;
    if (!doc?.body || event.isComposing || event.defaultPrevented || doc.activeElement !== doc.body) return false;
    return !doc.querySelector(TAKES_ESCAPE);
  }
  /** What the canvas draws: visible nodes minus interim AIM results already superseded by their run's conclusion. */
  canvasNodes(): MapNode[] {
    if (!this.map) return [];
    const superseded = supersededAimNodeIds(this.map);
    const open = this.mapFind.searchOpen;
    const shown = visibleNodes(this.host.plain().folded(this.map.nodes), {
      ...(this.branchFocus.branchFocus ? { rootId: this.branchFocus.branchFocus.id } : {}),
      ...(open ? { expand: open.expanded } : {})
    });
    // Topics hidden by a clicked anchor (and their branches) are left out; the other cards keep their places.
    const byAnchor = this.imageAnchors.hiddenAnchors?.size
      ? anchorHiddenTopicIds(this.map.canvasItems ?? [], this.map.nodes, this.imageAnchors.hiddenAnchors)
      : null;
    const nodes =
      superseded.size || byAnchor?.size
        ? shown.filter(node => !superseded.has(node.id) && !byAnchor?.has(node.id))
        : shown;
    // A view only: these copies carry display positions and must never be written back to the map.
    const placed = this.host.madeRoom(open?.positions.size ? overlayPositions(nodes, open.positions) : nodes);
    return this.host.plain().display(placed);
  }
  /** Arrow keys walk the tree: left to the parent, right to the first child, up/down among siblings. */
  keyboardNeighbor(node: MapNode, key: string): MapNode | undefined {
    const target = this.displayedNeighbor(node, key);
    // The walk follows the displayed order; hand back the real node so nothing downstream sees display coordinates.
    return target && (this.map?.nodes.find(item => item.id === target.id) ?? target);
  }
  displayedNeighbor(node: MapNode, key: string): MapNode | undefined {
    if (!this.map || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return undefined;
    const shown = this.canvasNodes();
    // From a picture's root bar each arrow goes to the nearest part of its own ring that way; only with none there does the usual walk leave the ring.
    const barPart = this.imageRootPartToward(node, key, shown);
    if (barPart) return barPart;
    const byY = bySiblingAxis("y");
    const byX = bySiblingAxis("x");
    // Cards in a branch with its own arrangement follow that arrangement's keys; timeline, radial and fishbone follow the right map's.
    const direction = this.mapLayout.directionOf(this.map, node.id) as LayoutKind;
    const byId = new Map(shown.map(item => [item.id, item]));
    // In a balanced map a card's half is the half of its first-level topic; the root has none.
    const sideOf = (card: MapNode): NavigationSide => {
      if (!card.parentId) return "root";
      let top = card;
      for (let guard = 0; top.parentId && guard < 10000; guard++) {
        const up = byId.get(top.parentId);
        if (!up?.parentId) break;
        top = up;
      }
      const root = byId.get(top.parentId ?? "");
      return root && top.x < root.x ? "left" : "right";
    };
    const move = neighborKey(direction, key, direction === "balanced" ? sideOf(node) : undefined);
    const vertical = direction === "down" || direction === "up";
    const order = vertical ? byX : byY;
    const kids = shown.filter(item => item.parentId === node.id).sort(order);
    if (move === "parent") return shown.find(item => item.id === node.parentId);
    if (move === "child") return kids[0];
    if (move === "child-left" || move === "child-right") {
      const root = byId.get(node.id) ?? node;
      return shown
        .filter(item => item.parentId === node.id && item.x < root.x === (move === "child-left"))
        .sort(byY)[0];
    }
    // The cards around a picture form one cycle of their own (clockwise); the other top-level topics do not walk into it.
    const ringMine = ringMembers(this.map.canvasItems ?? [], this.map.nodes);
    if (ringMine.some(member => member.topicId === node.id)) {
      if (move === "sibling-" || move === "sibling+") return this.ringCycleNeighbor(node, key, shown, ringMine);
    }
    let siblings = shown.filter(item => (item.parentId ?? null) === (node.parentId ?? null));
    if (!node.parentId && ringMine.length) {
      const around = new Set(ringMine.map(member => member.topicId));
      siblings = siblings.filter(item => !around.has(item.id));
    }
    // A balanced root keeps each half's topics in their own walk.
    if (direction === "balanced" && node.parentId && !byId.get(node.parentId)?.parentId) {
      const mine = sideOf(node);
      siblings = siblings.filter(item => sideOf(item) === mine);
    }
    siblings.sort(order);
    const index = siblings.findIndex(item => item.id === node.id);
    return move === "sibling-" ? siblings[index - 1] : move === "sibling+" ? siblings[index + 1] : undefined;
  }
  /**
   * Arrow keys around an image root. From the bar: the part standing on that side of the PICTURE (left, right, above, below, as
   * the ring places it) that is nearest the middle of that side. From a part: the arrow pointing at the picture goes to the bar.
   * Undefined for any other card, or when no part stands on that side (the usual walk applies).
   */
  private imageRootPartToward(node: MapNode, key: string, shown: readonly MapNode[]): MapNode | undefined {
    const roots = this.mapLayout.rootsOf(this.map);
    const side = (card: MapNode, image: { x: number; y: number; w: number; h: number }) => {
      const box = this.mapLayout.topicBox(card, DEFAULT_CARD_HEIGHT, this.map, roots);
      return { side: ringSide(image, box), box };
    };
    const SIDE = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" } as const;
    const TOWARD = { left: "ArrowRight", right: "ArrowLeft", top: "ArrowDown", bottom: "ArrowUp" } as const;
    const image = roots.get(node.id);
    if (!image) {
      const parentImage = node.parentId ? roots.get(node.parentId) : undefined;
      const parent = parentImage && shown.find(item => item.id === node.parentId);
      return parent && parentImage && TOWARD[side(node, parentImage).side] === key ? parent : undefined;
    }
    const wanted = SIDE[key as keyof typeof SIDE];
    const horizontal = wanted === "left" || wanted === "right";
    const middle = horizontal ? image.y + image.h / 2 : image.x + image.w / 2;
    let best: MapNode | undefined;
    let bestDistance = Infinity;
    for (const part of shown) {
      if (part.parentId !== node.id) continue;
      const { side: at, box } = side(part, image);
      if (at !== wanted) continue;
      const distance = Math.abs((horizontal ? box.y + box.h / 2 : box.x + box.w / 2) - middle);
      if (distance < bestDistance) {
        best = part;
        bestDistance = distance;
      }
    }
    return best;
  }
  /**
   * The next ring card for an arrow key: the cards of one picture are walked clockwise (top row left to right, right column
   * downwards, bottom row right to left, left column upwards) and the walk wraps, so every card is reached once from any card.
   * The key that goes forward on a card is the one that points the way the walk runs there (right on the top row, left on the
   * bottom row, down on the right column, up on the left column); the opposite key goes back.
   */
  private ringCycleNeighbor(
    node: MapNode,
    key: string,
    shown: readonly MapNode[],
    members: readonly { imageId: string; topicId: string }[]
  ): MapNode | undefined {
    const mine = members.find(member => member.topicId === node.id);
    const image = mine && findAnnotatedImage(this.map?.canvasItems ?? [], mine.imageId);
    if (!mine || !image) return undefined;
    const picture = { x: image.x, y: image.y, w: image.w, h: image.h };
    const SIDES = ["top", "right", "bottom", "left"] as const;
    const FORWARD = { top: "ArrowRight", right: "ArrowDown", bottom: "ArrowLeft", left: "ArrowUp" } as const;
    const stand = (card: MapNode): { side: (typeof SIDES)[number]; along: number } => {
      const rect = {
        x: card.x,
        y: card.y,
        w: card.width ?? CARD_WIDTH,
        h: this.mapLayout.cardHeightOf(card.id) ?? card.height ?? DEFAULT_CARD_HEIGHT
      };
      const side = ringSide(picture, rect);
      const cx = rect.x + rect.w / 2,
        cy = rect.y + rect.h / 2;
      return { side, along: side === "top" ? cx : side === "right" ? cy : side === "bottom" ? -cx : -cy };
    };
    const cards = shown
      .filter(card => members.some(member => member.imageId === mine.imageId && member.topicId === card.id))
      .map(card => ({ card, ...stand(card) }))
      .sort(
        (a, b) => SIDES.indexOf(a.side) - SIDES.indexOf(b.side) || a.along - b.along || (a.card.id < b.card.id ? -1 : 1)
      );
    const index = cards.findIndex(item => item.card.id === node.id);
    if (index < 0 || cards.length < 2) return undefined;
    const forward = key === FORWARD[cards[index].side];
    return cards[(index + (forward ? 1 : cards.length - 1)) % cards.length].card;
  }
  moveKeyboardFocus(target: MapNode): void {
    const card =
      this.mapCanvas.cardEls.get(target.id) ??
      this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(target.id)}"]`);
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect(),
      rect = card?.getBoundingClientRect();
    // Off the canvas, or under the toolbar / zoom controls / hint, counts as not seen: the camera follows.
    if (view && rect && isObscured(rect, view, this.floatingControlRects())) this.host.focusNode(target, false);
    if (this.selection.state.multiSelectMode) {
      // Topic selection mode: moving focus must not clear the topics already ticked.
      this.host.paintCards(this.selection.moveTabStop(target.id).touched);
    } else {
      // A full render (AIM) rebuilds every card and restores focus to focusNodeId, so name the target first.
      this.mapCanvas.focusNodeId = target.id;
      try {
        this.host.selectMapNode(target);
      } finally {
        this.mapCanvas.focusNodeId = null;
      }
    }
    (this.mapCanvas.cardEls.get(target.id) ?? card)?.focus({ preventScroll: true });
  }
  /** Screen rectangles of the floating layers that cover part of the canvas (FLOATING_LAYER_SELECTORS). */
  floatingControlRects(): { left: number; top: number; right: number; bottom: number }[] {
    const rects = [];
    for (const selector of FLOATING_LAYER_SELECTORS) {
      const el = (this.host.containerEl() ?? this.host.contentEl())?.querySelector?.<HTMLElement>(selector);
      const rect = el?.getBoundingClientRect?.();
      if (rect && rect.right > rect.left && rect.bottom > rect.top) rects.push(rect);
    }
    // Obsidian's own bar floats over the canvas's corner too.
    const status = this.host.contentEl()?.ownerDocument?.querySelector?.(".status-bar")?.getBoundingClientRect?.();
    if (status && status.right > status.left && status.bottom > status.top) rects.push(status);
    return rects;
  }
  /** The tab stop when nothing moved it: the selected card, else the first root, else the first card. */
  defaultTabStop(shown: MapNode[]): string | null {
    return (
      (this.selection.state.selected && shown.some(node => node.id === this.selection.state.selected)
        ? this.selection.state.selected
        : null) ??
      shown.find(node => !node.parentId)?.id ??
      shown[0]?.id ??
      null
    );
  }
  /**
   * A map key's card action (V3.3 B10): the action `id` for `node` from the card action list, under the gates its menus
   * use. undefined: the action is not offered for this card; null: it cannot run now (a merging card says why, once per
   * press); otherwise the run, which re-reads the moment.
   */
  cardKeyAction(
    id: CardActionId,
    /** The card, or the picked cards. */
    target: MapNode | readonly string[],
    event?: KeyboardEvent,
    options?: CardActionRunOptions
  ): (() => void) | null | undefined {
    const entry = actionsFor("key", this.host.cardActionContext(target)).find(row => row.action.id === id);
    if (!entry) return undefined;
    if (!entry.availability.ok) {
      if (entry.availability.reasonKey === CARD_ACTION_REASONS.merging && !event?.repeat)
        new Notice(t("ui.merge_locked"));
      // The key is taken (F2 would otherwise rename the open file) and says why.
      if (entry.availability.reasonKey === CARD_ACTION_REASONS.plainTab)
        return () => void (event?.repeat || new Notice(t("ui.card_action_off_plain_tab")));
      // The picked cards stay picked, and a card AI is writing stays on the map: the key would look dead.
      const { reasonKey, reasonArgs = [] } = entry.availability;
      if (id === "remove-selected" || reasonKey === "ui.remove_selected_ai_writing_0")
        return () => void new Notice(t(reasonKey, ...reasonArgs));
      return null;
    }
    return () => entry.action.run({ ...this.host.cardActionContext(target), surface: "key" }, options);
  }
}
