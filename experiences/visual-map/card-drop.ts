import { type MapSession } from "./session/map-session";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type CanvasImageLayer } from "./canvas-image-layer";
import { type MapDocument, type MapNode, descendants } from "../../map-model";
import { bracketRanges, keepBrackets } from "./branch-marks";
import { childIndex, walkDescendants } from "../../map-graph";
import { layoutOf, reorderTopLevel } from "../../map-layout";

export interface CardDropHost {
  session(): MapSession;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  canvasImageLayer(): CanvasImageLayer;
  placeDroppedCard(map: MapDocument, card: MapNode, position: { x: number; y: number }): void;
  droppedAmongSiblings(map: MapDocument, card: MapNode, dropped?: ReadonlySet<string>): boolean;
  reorderDroppedByRow(map: MapDocument, moved: ReadonlyMap<string, { x: number; y: number }>): void;
}

/** Where a dragged card or group lands: the card under it that may take it as children, and the map edit of a free drop. */
export class CardDrop {
  constructor(private readonly host: CardDropHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get canvasImageLayer(): CanvasImageLayer {
    return this.host.canvasImageLayer();
  }
  private placeDroppedCard(map: MapDocument, card: MapNode, position: { x: number; y: number }): void {
    this.host.placeDroppedCard(map, card, position);
  }
  private droppedAmongSiblings(map: MapDocument, card: MapNode, dropped?: ReadonlySet<string>): boolean {
    return this.host.droppedAmongSiblings(map, card, dropped);
  }
  private reorderDroppedByRow(map: MapDocument, moved: ReadonlyMap<string, { x: number; y: number }>): void {
    this.host.reorderDroppedByRow(map, moved);
  }
  /**
   * The map edit for one dropped card. Built here, not inside enableDrag: the undo history keeps every edit, and a closure made
   * inside the drag shares its scope (the card, the edge helpers) and would keep all of that off-screen after each drop.
   */
  cardDropEdit(nodeId: string, position: { x: number; y: number }, centerX: number): (map: MapDocument) => void {
    return map => {
      const current = map.nodes.find(n => n.id === nodeId);
      if (!current) return;
      const over = bracketRanges(map);
      // A first-level topic dragged in a timeline map is a change of order: re-order, then lay the map out again.
      const root = current.parentId ? map.nodes.find(n => n.id === current.parentId) : undefined;
      if (!map.aim && layoutOf(map).direction === "timeline" && root && !root.parentId && !current.afterTextId) {
        map.nodes = reorderTopLevel(map.nodes, root.id, current.id, centerX);
        keepBrackets(map, over, new Set([nodeId]));
        this.mapLayout.arrangeAll(map);
        return;
      }
      // Let go on top of another card, it stops at the nearest free place; the others stay where the user put them.
      const at = new Map([[current.id, position]]);
      const clear = this.mapLayout.clearOffset(map, at);
      if (this.takesPlace(map, at, clear)) {
        this.placeDroppedCard(map, current, position);
        this.mapLayout.cardsGrew(map, new Set([current.id]), "dropped");
      } else this.placeDroppedCard(map, current, { x: position.x + clear.x, y: position.y + clear.y });
      keepBrackets(map, over, new Set([nodeId]));
    };
  }
  /**
   * Let go between two of its siblings where there is no room: the free place beside them would leave the order as it was, so the
   * drag would do nothing. There the card gets the place it was given, and the siblings after it move on.
   */
  private takesPlace(
    map: MapDocument,
    at: ReadonlyMap<string, { x: number; y: number }>,
    clear: { x: number; y: number }
  ): boolean {
    if (map.aim || (!clear.x && !clear.y) || !this.mapLayout.placesLocally(map)) return false;
    const after = (dx: number, dy: number): MapDocument => ({
      ...map,
      nodes: map.nodes.map(node => {
        const place = at.get(node.id);
        return place ? { ...node, x: place.x + dx, y: place.y + dy } : node;
      })
    });
    const given = after(0, 0);
    const free = after(clear.x, clear.y);
    const dropped = new Set(at.keys());
    return given.nodes.some(node => {
      if (!node.parentId || !dropped.has(node.id) || !this.droppedAmongSiblings(given, node, dropped)) return false;
      const order = (from: MapDocument): string =>
        this.mapLayout
          .onScreenSiblingOrder(from, node.parentId!)
          .filter(item => item.parentId === node.parentId)
          .map(item => item.id)
          .join();
      return order(given) !== order(free);
    });
  }
  /** The map edit for a dropped group of cards (one undo step); built outside enableDrag for the reason of cardDropEdit. */
  groupDropEdit(
    origins: Map<string, { x: number; y: number }>,
    dropX: number,
    dropY: number
  ): (map: MapDocument) => void {
    const from = new Map(origins);
    return map => {
      // The group keeps its shape and moves on together until it covers none of the other cards.
      const at = new Map([...from].map(([id, origin]) => [id, { x: origin.x + dropX, y: origin.y + dropY }]));
      const clear = this.mapLayout.clearOffset(map, at);
      const inPlace = this.takesPlace(map, at, clear);
      const dx = dropX + (inPlace ? 0 : clear.x);
      const dy = dropY + (inPlace ? 0 : clear.y);
      for (const [id, origin] of from) {
        const current = map.nodes.find(n => n.id === id);
        if (!current) continue;
        current.x = Math.round(origin.x + dx);
        current.y = Math.round(origin.y + dy);
      }
      // A picked bar, or a picked card with a picture's root as itself, takes its picture, ring and inner pictures: each moves once,
      // the picked cards already have their place, and the roots are docked on their pictures again.
      const follow = this.canvasImageLayer.pictureFollowers(map, { topics: from.keys() });
      if (follow.images.size)
        this.canvasImageLayer.shiftFollowers(map, follow, Math.round(dx), Math.round(dy), {
          topics: new Set(from.keys()),
          texts: this.canvasImageLayer.textsStay(map, follow.images, new Set(from.keys()))
        });
      // Like a single dropped card: the group takes its place among its siblings, so Auto layout keeps the new order.
      if (map.aim) return;
      const over = bracketRanges(map);
      const rows = new Map<string, { x: number; y: number }>();
      const aligned = new Set<string>();
      const dropped = new Set(from.keys());
      for (const [id, origin] of from) {
        const current = map.nodes.find(n => n.id === id);
        if (!current?.parentId) continue;
        if (this.droppedAmongSiblings(map, current, dropped)) aligned.add(current.parentId);
        else rows.set(id, origin);
      }
      for (const parentId of aligned) map.nodes = this.mapLayout.onScreenSiblingOrder(map, parentId);
      this.reorderDroppedByRow(map, rows);
      keepBrackets(map, over, dropped);
      if (inPlace) this.mapLayout.cardsGrew(map, new Set(from.keys()), "dropped");
    };
  }
  /** True when a picked card dropped with the group's offset has its middle over a card of a dragged branch that stays put. */
  groupDroppedInsideOwnBranch(
    group: Map<string, HTMLElement>,
    origins: Map<string, { x: number; y: number }>,
    delta: { x: number; y: number }
  ): boolean {
    const nodes = this.map?.nodes;
    if (!nodes) return false;
    const inside = new Set<string>();
    for (const id of group.keys()) for (const below of descendants(nodes, id)) if (!group.has(below)) inside.add(below);
    for (const [id, el] of group) {
      const from = origins.get(id);
      if (!from) continue;
      const px = from.x + delta.x + el.offsetWidth / 2;
      const py = from.y + delta.y + el.offsetHeight / 2;
      for (const below of inside) {
        const other = this.mapCanvas.cardEls.get(below);
        if (!other) continue;
        if (px >= other.offsetLeft && px < other.offsetLeft + other.offsetWidth)
          if (py >= other.offsetTop && py < other.offsetTop + other.offsetHeight) return true;
      }
    }
    return false;
  }
  /** True when a card dropped at `position` has its middle over a card of its own branch: it may not land there. */
  droppedInsideOwnBranch(nodeId: string, position: { x: number; y: number }, card: HTMLElement): boolean {
    const dragged = this.map?.nodes.find(item => item.id === nodeId);
    if (!dragged) return false;
    const hit = this.reparentTargetAt(
      position.x + card.offsetWidth / 2,
      position.y + card.offsetHeight / 2,
      [dragged],
      nodeId
    );
    return !!hit?.invalid;
  }
  /**
   * The card under a dragged branch's pointer (map coordinates) that may become its parent, or null when the pointer is
   * over empty space, the dragged card itself (single drag) or the parent every dragged branch already has. A card
   * inside the dragged branches (or a picked card of a group) is returned with `invalid`: it would make a loop.
   */
  reparentTargetAt(
    px: number,
    py: number,
    roots: MapNode[],
    selfId: string
  ): { node: MapNode; invalid: boolean } | null {
    const nodes = this.map?.nodes;
    if (!nodes || !roots.length) return null;
    let found: MapNode | null = null;
    for (const [id, el] of this.mapCanvas.cardEls) {
      // The dragged card is under its own pointer and can sort after the card behind it: it never hides that card.
      if (id === selfId) continue;
      if (px < el.offsetLeft || px >= el.offsetLeft + el.offsetWidth) continue;
      if (py < el.offsetTop || py >= el.offsetTop + el.offsetHeight) continue;
      found = nodes.find(item => item.id === id) ?? found;
    }
    if (!found) return null;
    const target = found;
    // A topic that follows a text block can be dropped on its own topic: that makes it a direct child.
    if (roots.every(root => root.parentId === target.id && !root.afterTextId)) return null;
    const index = childIndex(nodes);
    const invalid = roots.some(root => {
      const below = new Set<string>();
      walkDescendants(index, root.id, below);
      return root.id === target.id || below.has(target.id);
    });
    return { node: target, invalid };
  }
}
