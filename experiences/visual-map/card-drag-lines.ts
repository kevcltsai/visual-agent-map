import type { TextNodeLayer } from "./text-node-layer";
import type { MapLayout } from "./map-layout";
import { boxOf, type AnchorLine, type MapCanvas } from "./map-canvas";
import type { RelationLines } from "./relation-lines";
import type { EdgeLayer } from "./edge-layer";
import type { KnowledgeRefLayer } from "./knowledge-ref-layer";
import type { TopicSelection } from "./topic-selection";
import type { MapSession } from "./session/map-session";
import type { AnnotatedImageItem } from "./canvas-items";
import { branchDirectionResolver, lineKind, treeDepthResolver } from "./tree-edge-rules";
import { zoneNeighbours, zoneRects } from "./tree-zones";
import {
  edgePathData,
  relationAxisFor,
  relationLabelPoint,
  relationPathData,
  treeEdgePathData,
  type RelationBox
} from "./relation-geometry";
import { shownEnds } from "../../core/relation-direction";
import { layoutOf, type LayoutKind } from "../../map-layout";
import type { MapDocument, MapNode } from "../../map-model";

/** What the lines that follow dragged cards need from the map view. */
export interface CardDragLinesHost {
  session(): MapSession;
  selection(): TopicSelection;
  textNodes(): TextNodeLayer;
  mapLayout(): MapLayout;
  mapCanvas(): MapCanvas;
  relationLines(): RelationLines;
  knowledgeRefLayer(): KnowledgeRefLayer;
  edgeLayer(): EdgeLayer;
}

/** The tree, relation, anchor and connector lines and the tree areas that move with cards while they are dragged. */
export class CardDragLines {
  constructor(private readonly host: CardDragLinesHost) {}
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get textNodes(): TextNodeLayer {
    return this.host.textNodes();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get relationLines(): RelationLines {
    return this.host.relationLines();
  }
  private get knowledgeRefLayer(): KnowledgeRefLayer {
    return this.host.knowledgeRefLayer();
  }
  private get edgeLayer(): EdgeLayer {
    return this.host.edgeLayer();
  }
  private get spineEls(): ReadonlyMap<string, SVGPathElement> {
    return this.edgeLayer.spineEls;
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /** The picked cards that move together when one of them is dragged in selection mode, by id. */
  groupDragMembers(node: MapNode, card: HTMLElement): Map<string, HTMLElement> {
    const members = new Map<string, HTMLElement>();
    for (const id of this.selection.state.multiSelected) {
      const el = id === node.id ? (this.mapCanvas.cardEls.get(id) ?? card) : this.mapCanvas.cardEls.get(id);
      if (el && this.map?.nodes.some(item => item.id === id)) members.set(id, el);
    }
    return members;
  }
  /**
   * The edges touching a group of cards that move by the same offset. An edge with both ends in the group moves
   * with both; an edge with one end in the group keeps the other end where it was measured. An image root's tree lines
   * meet the box of its bar and picture; `resizing` names a picture whose size is live (`update`'s third argument is its width).
   */
  groupDragEdges(
    group: Map<string, HTMLElement>,
    movingImages?: ReadonlySet<string>,
    resizing?: AnnotatedImageItem
  ): { update: (dx: number, dy: number, width?: number) => void } {
    const rootImages = this.mapLayout.rootsOf(this.map);
    let live: { w: number; h: number } | null = null;
    /** A tree line's end: a root's box is its bar and its picture (live size while resized). */
    const lineBox = (box: RelationBox | undefined, id: string): RelationBox | undefined => {
      const image = box ? rootImages.get(id) : undefined;
      if (!box || !image) return box;
      const size = live && image.id === resizing?.id ? live : image;
      return { ...box, width: live && image.id === resizing?.id ? live.w : box.width, height: box.height + size.h };
    };
    const nodes = this.map?.nodes ?? [];
    const edgeDepth = treeDepthResolver(nodes);
    const directionOf = branchDirectionResolver(
      nodes,
      layoutOf(this.map).direction,
      this.textNodes.drawnTextParents(),
      this.mapLayout.ringDirections(this.map)
    );
    const base = new Map<string, RelationBox>();
    for (const [id, el] of group) base.set(id, boxOf(el));
    /** The ends that stay: `update` measures them together before it writes, so no line forces a layout of its own. */
    const far = new Map<string, RelationBox | undefined>();
    const measureFar = (id: string): RelationBox | undefined => {
      const el = this.relationLines.lineEndEl(id);
      const box = el ? boxOf(el) : undefined;
      far.set(id, box);
      return box;
    };
    const boxFor = (id: string): RelationBox | undefined =>
      base.get(id) ?? (far.has(id) ? far.get(id) : measureFar(id));
    const shifted = (id: string, dx: number, dy: number): RelationBox | undefined => {
      const box = boxFor(id);
      return box && group.has(id) ? { ...box, x: box.x + dx, y: box.y + dy } : box;
    };
    const tree: { key: string; parentId: string; childId: string; direction: string; depth: number }[] = [];
    for (const key of this.mapCanvas.edgeEls.keys()) {
      const [parentId, childId] = key.split("\u0000");
      if (!group.has(parentId) && !group.has(childId)) continue;
      if (!boxFor(parentId) || !boxFor(childId)) continue;
      tree.push({
        key,
        parentId,
        childId,
        direction: lineKind(nodes, parentId, childId, directionOf(parentId)),
        depth: edgeDepth(childId)
      });
    }
    const linked: { key: string; fromId: string; toId: string }[] = [];
    for (const key of this.relationLines.relationEls.keys()) {
      const { fromId, toId } = this.lineEnds(key);
      if (!group.has(fromId) && !group.has(toId)) continue;
      if (boxFor(fromId) && boxFor(toId)) linked.push({ key, fromId, toId });
    }
    // An anchor line stays on its anchor (the image does not move); only its card end follows. When a picture itself
    // moves (`movingImages`), its lines also start from the moved anchors, whichever card they end at.
    const anchored: { key: string; line: AnchorLine }[] = [];
    for (const [key, line] of this.relationLines.anchorLinks)
      if ((group.has(line.topicId) || movingImages?.has(line.imageId)) && boxFor(line.topicId))
        anchored.push({ key, line });
    // Each fishbone spine touched by a member (the head, or a first-level topic of the head) follows the move.
    const spineIds = new Set<string>();
    for (const id of group.keys()) {
      const member = nodes.find(item => item.id === id);
      const parentId = member?.parentId;
      if (this.spineEls.has(id)) spineIds.add(id);
      else if (parentId && !member?.afterTextId && this.spineEls.has(parentId)) spineIds.add(parentId);
    }
    const spines = [...spineIds].flatMap(id => {
      const boxes = this.edgeLayer.spineBoxes(id);
      return boxes ? [{ id, boxes }] : [];
    });
    const zones = this.dragZones();
    return {
      update: (dx, dy, width) => {
        for (const id of far.keys()) measureFar(id);
        live = resizing && width !== undefined ? { w: width, h: width * (resizing.h / resizing.w) } : null;
        zones(
          new Map([...base].map(([id, box]) => [id, { x: box.x + dx, y: box.y + dy, w: box.width, h: box.height }]))
        );
        for (const { id, boxes } of spines) {
          const move = (item: string, box: RelationBox): RelationBox =>
            group.has(item) ? (shifted(item, dx, dy) ?? box) : box;
          this.edgeLayer.placeSpine(id, undefined, {
            head: move(id, boxes.head),
            topics: boxes.topics.map(topic => ({ id: topic.id, box: move(topic.id, topic.box) }))
          });
        }
        for (const link of linked) {
          const path = this.relationLines.relationEls.get(link.key);
          const from = shifted(link.fromId, dx, dy),
            to = shifted(link.toId, dx, dy);
          if (!path || !from || !to) continue;
          const axis = relationAxisFor(layoutOf(this.map).direction),
            d = relationPathData(from, to, axis);
          path.setAttribute("d", d);
          this.relationLines.relationHitEls.get(link.key)?.setAttribute("d", d);
          this.relationLines.relationGapEls.get(link.key)?.setAttribute("d", d);
          this.relationLines.placeRelationLabel(link.key, relationLabelPoint(from, to, axis));
        }
        for (const { key, line } of anchored) {
          const box = shifted(line.topicId, dx, dy);
          if (!box) continue;
          const from = movingImages?.has(line.imageId)
            ? {
                ...line,
                point: { x: line.point.x + dx, y: line.point.y + dy },
                ...(line.image ? { image: { ...line.image, x: line.image.x + dx, y: line.image.y + dy } } : {})
              }
            : line;
          this.relationLines.placeAnchorLine(key, from, box);
        }
        for (const [partId, { path, line }] of this.mapCanvas.partLineEls) {
          const resized = line.imageId === resizing?.id && line.image;
          const box = group.has(partId) ? shifted(partId, dx, dy) : resized ? boxFor(partId) : undefined;
          if (!box) continue;
          const moves = movingImages?.has(line.imageId) && line.image;
          const from = moves
            ? {
                ...line,
                point: { x: line.point.x + dx, y: line.point.y + dy },
                image: { ...line.image!, x: line.image!.x + dx, y: line.image!.y + dy }
              }
            : resized && live
              ? {
                  ...line,
                  point: { x: line.image!.x + live.w / 2, y: line.image!.y + live.h },
                  image: { ...line.image!, w: live.w, h: live.h }
                }
              : line;
          path.setAttribute("d", this.edgeLayer.partLineData(from, box));
        }
        for (const [refId, { parentId }] of this.knowledgeRefLayer.refCardEls)
          if (group.has(parentId)) this.knowledgeRefLayer.placeRefConnector(refId, shifted(parentId, dx, dy));
        for (const edge of tree) {
          const path = this.mapCanvas.edgeEls.get(edge.key);
          const parent = lineBox(shifted(edge.parentId, dx, dy), edge.parentId),
            child = lineBox(shifted(edge.childId, dx, dy), edge.childId);
          if (!path || !parent || !child) continue;
          path.setAttribute(
            "d",
            edge.direction !== "right"
              ? treeEdgePathData(parent, child, edge.direction as LayoutKind, edge.depth)
              : edgePathData(parent.x + parent.width, parent.y + parent.height / 2, child.x, child.y + child.height / 2)
          );
        }
      }
    };
  }
  /** The cards a relation line is drawn from and to (`shownEnds`), read from its key. */
  private lineEnds(key: string): { fromId: string; toId: string } {
    const [from, to, kind] = key.split("\u0000"),
      ends = shownEnds(kind, from, to);
    return { fromId: ends.from, toId: ends.to };
  }
  /**
   * The edges touching one card, with the geometry they need already measured. `update` moves only those edges to
   * the dragged card's new position; every other edge stays untouched.
   */
  dragEdges(id: string, card: HTMLElement): { update: (x: number, y: number) => void } {
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const mapDirection = layoutOf(this.map).direction;
    const nodes = this.map?.nodes ?? [];
    const edgeDepth = treeDepthResolver(nodes);
    const directionOf = branchDirectionResolver(
      nodes,
      mapDirection,
      this.textNodes.drawnTextParents(),
      this.mapLayout.ringDirections(this.map)
    );
    const rootImages = this.mapLayout.rootsOf(this.map);
    const touching: {
      key: string;
      direction: string;
      depth: number;
      dragIsParent: boolean;
      far: { x: number; y: number; width: number; height: number };
    }[] = [];
    for (const key of this.mapCanvas.edgeEls.keys()) {
      const [parentId, childId] = key.split("\u0000");
      if (parentId !== id && childId !== id) continue;
      const otherId = parentId === id ? childId : parentId;
      const other = this.relationLines.lineEndEl(otherId);
      if (!other) continue;
      touching.push({
        key,
        direction: lineKind(nodes, parentId, childId, directionOf(parentId)),
        depth: edgeDepth(childId),
        dragIsParent: parentId === id,
        // A root's line meets the box of its bar and picture.
        far: {
          x: other.offsetLeft,
          y: other.offsetTop,
          width: other.offsetWidth,
          height: other.offsetHeight + (rootImages.get(otherId)?.h ?? 0)
        }
      });
    }
    const linked: { key: string; dragIsFrom: boolean; far: RelationBox }[] = [];
    for (const key of this.relationLines.relationEls.keys()) {
      const { fromId, toId } = this.lineEnds(key);
      if (fromId !== id && toId !== id) continue;
      const other = this.mapCanvas.cardEls.get(fromId === id ? toId : fromId);
      if (other) linked.push({ key, dragIsFrom: fromId === id, far: boxOf(other) });
    }
    const anchored = [...this.relationLines.anchorLinks].filter(([, line]) => line.topicId === id);
    // A fishbone spine ends at the leftmost bone joint, so dragging the head or one of its first-level topics moves it.
    const dragged = this.map?.nodes.find(node => node.id === id);
    const spineId = this.spineEls.has(id)
      ? id
      : dragged?.parentId && !dragged.afterTextId && this.spineEls.has(dragged.parentId)
        ? dragged.parentId
        : null;
    // Measured once at drag start; `update` swaps in the dragged card's box instead of re-reading the DOM.
    const spineBoxes = spineId ? this.edgeLayer.spineBoxes(spineId) : null;
    const zones = this.dragZones();
    return {
      update: (x, y) => {
        zones(new Map([[id, { x, y, w: size.width, h: size.height }]]));
        if (spineId && spineBoxes) this.edgeLayer.placeSpine(spineId, { id, box: { x, y, ...size } }, spineBoxes);
        for (const link of linked) {
          const path = this.relationLines.relationEls.get(link.key);
          if (!path) continue;
          const mine = { x, y, ...size },
            from = link.dragIsFrom ? mine : link.far,
            to = link.dragIsFrom ? link.far : mine,
            axis = relationAxisFor(layoutOf(this.map).direction),
            d = relationPathData(from, to, axis);
          path.setAttribute("d", d);
          this.relationLines.relationHitEls.get(link.key)?.setAttribute("d", d);
          this.relationLines.relationGapEls.get(link.key)?.setAttribute("d", d);
          this.relationLines.placeRelationLabel(link.key, relationLabelPoint(from, to, axis));
        }
        for (const [key, line] of anchored) this.relationLines.placeAnchorLine(key, line, { x, y, ...size });
        const part = this.mapCanvas.partLineEls.get(id);
        if (part) part.path.setAttribute("d", this.edgeLayer.partLineData(part.line, { x, y, ...size }));
        for (const edge of touching) {
          // A background synchronize may redraw the edges mid-drag; always move the current path elements.
          const path = this.mapCanvas.edgeEls.get(edge.key);
          if (!path) continue;
          if (edge.direction !== "right") {
            const mine = { x, y, ...size };
            const kind = edge.direction as LayoutKind;
            path.setAttribute(
              "d",
              edge.dragIsParent
                ? treeEdgePathData(mine, edge.far, kind, edge.depth)
                : treeEdgePathData(edge.far, mine, kind, edge.depth)
            );
          } else if (edge.dragIsParent)
            path.setAttribute(
              "d",
              edgePathData(x + size.width, y + size.height / 2, edge.far.x, edge.far.y + edge.far.height / 2)
            );
          else
            path.setAttribute(
              "d",
              edgePathData(edge.far.x + edge.far.width, edge.far.y + edge.far.height / 2, x, y + size.height / 2)
            );
        }
      }
    };
  }
  /**
   * The areas while cards are dragged: every card is measured once now, and the returned function redraws the areas for
   * the cards that stand somewhere else (`moved`: id -> box), reading nothing from the DOM.
   */
  private dragZones(): (moved: ReadonlyMap<string, { x: number; y: number; w: number; h: number }>) => void {
    const trees = this.edgeLayer.zoneTreesNow();
    if (!trees.length) return () => undefined;
    const base = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const [id, card] of this.mapCanvas.cardEls) {
      const box = boxOf(card);
      base.set(id, { x: box.x, y: box.y, w: box.width, h: box.height });
    }
    const brackets = this.edgeLayer.bracketsNow();
    return moved => {
      const now = new Map(base);
      for (const [id, rect] of moved) now.set(id, rect);
      this.edgeLayer.paintZones(
        zoneRects(
          trees,
          id => now.get(id),
          ids => zoneNeighbours(now, ids),
          brackets
        )
      );
    };
  }
}
