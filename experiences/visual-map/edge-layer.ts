import { boxOf, type AnchorLine, type MapCanvas } from "./map-canvas";
import type { MapLayout } from "./map-layout";
import type { TextNodeLayer } from "./text-node-layer";
import type { RelationLines } from "./relation-lines";
import type { KnowledgeRefLayer } from "./knowledge-ref-layer";
import type { CardMarks } from "./card-marks";
import type { TopicSelection } from "./topic-selection";
import type { RunAvailability } from "./run-availability";
import type { TreeAlignment } from "./tree-alignment";
import type { TreeProofMenu } from "./tree-proof-menu";
import type { MapSession } from "./session/map-session";
import { findAnnotatedImage, type AnnotatedImageItem, type TextItem } from "./canvas-items";
import { imageRootBar, imageRoots } from "./image-root";
import { ringMembers } from "./image-ring";
import { relationPairKey } from "./relation-editor";
import { branchDirectionResolver, edgeBoxReader, lineKind, treeDepthResolver } from "./tree-edge-rules";
import type { PlainTabBar } from "./plain-tab-bar";
import { TREE_KIND_KEY, ZONE_PAD, zoneNeighbours, zoneRects, zoneTrees, type Zone, type ZoneTree } from "./tree-zones";
import {
  edgePathData,
  fishboneSpinePathData,
  pointToBoxPathData,
  pointToBoxStraightPathData,
  relationPathData,
  treeEdgePathData,
  type RelationBox
} from "./relation-geometry";
import { analysisRoles, childIndex, parentIdsForNode, type MapNode } from "../../map-model";
import { layoutOf, type LayoutKind } from "../../map-layout";
import { t } from "../../i18n";
import { goalLines } from "../../core/map-goal";
import type { ChangeWhy } from "./tree-changes";

type CardBox = RelationBox;

/** Numbers the arrowhead `<marker>` ids: two map tabs share one document, so an id must belong to one view. */
let relationMarkerSequence = 0;

/** What the lines and areas drawn on the stage need from the map view. */
export interface EdgeLayerHost {
  session(): MapSession;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  textNodes(): TextNodeLayer;
  relationLines(): RelationLines;
  knowledgeRefLayer(): KnowledgeRefLayer;
  cardMarks(): CardMarks;
  selection(): TopicSelection;
  runAvailability(): RunAvailability;
  treeAlignment(): TreeAlignment;
  canvasNodes(): MapNode[];
  relationsEnabled(): boolean;
  treeProofMenu(): TreeProofMenu;
  plainTabBar(): PlainTabBar;
  /** Moves the whole tree of `rootId` among the trees by the dragged distance (map units); written as one undo step. */
  moveTree(rootId: string, delta: number, zones: readonly Zone[]): void;
}

/**
 * The tree, text, reference, relation and spine lines and the tinted tree areas on the stage, and the highlight of the
 * selected AI card's dependencies.
 */
export class EdgeLayer {
  constructor(private readonly host: EdgeLayerHost) {}
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get textNodes(): TextNodeLayer {
    return this.host.textNodes();
  }
  private get relationLines(): RelationLines {
    return this.host.relationLines();
  }
  private get knowledgeRefLayer(): KnowledgeRefLayer {
    return this.host.knowledgeRefLayer();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get treeAlignment(): TreeAlignment {
    return this.host.treeAlignment();
  }
  private get map() {
    return this.host.session().map;
  }
  /** The tinted areas behind the trees (one group per tree), drawn under the lines; by root id. */
  private zonesEl: SVGSVGElement | null = null;
  /** The spine of each fishbone head on screen, keyed by the head's node id; a drag recomputes it. */
  readonly spineEls = new Map<string, SVGPathElement>();
  /** The tree lines this view marked and the overlay lines it added for the selected card's dependencies. */
  /** Ids of this view's two arrowheads (plain, and with a bar for "contradicts"); unique per view so two open maps never share (or lose) one. */
  readonly relationMarkerId = `vam-relation-arrow-${++relationMarkerSequence}`;
  /** Starts the layer of areas on a fresh stage, under the lines. */
  mountZones(stage: HTMLElement): void {
    this.zonesEl = createSvg("svg");
    this.zonesEl.addClass("vam-tree-zones");
    this.zonesEl.setAttribute("aria-hidden", "true");
    this.mapCanvas.zoneEls.clear();
    stage.appendChild(this.zonesEl);
    this.host.plainTabBar().mount(stage);
  }
  /** The tone tabs' bookmarks follow the screen. */
  placePlainTabs(): void {
    this.host.plainTabBar().place();
  }
  /** What the map shows: the true sets, empty while 全部研究 or a batch runs. */
  shownChanges(): { changed: Set<string>; affected: Set<string>; why: Map<string, ChangeWhy> } {
    return this.runAvailability.treeRunActive()
      ? { changed: new Set(), affected: new Set(), why: new Map() }
      : this.treeAlignment.treeChanges();
  }
  /** The cards a free text block still links to (a link whose card is gone is skipped here and cleaned on the next write). */
  liveLinks(
    text: TextItem,
    alive: ReadonlySet<string> = new Set((this.map?.nodes ?? []).map(node => node.id))
  ): string[] {
    return (text.links ?? []).filter(id => alive.has(id));
  }
  /** The head and first-level topic boxes of one spine, read from the cards on screen. */
  spineBoxes(
    headId: string,
    nodes = this.host.canvasNodes(),
    boxFor = boxOf
  ): { head: CardBox; topics: { id: string; box: CardBox }[] } | null {
    const head = this.mapCanvas.cardEls.get(headId);
    if (!head || !this.map) return null;
    const topics: { id: string; box: CardBox }[] = [];
    for (const node of nodes) {
      if (node.parentId !== headId || node.afterTextId) continue;
      const card = this.mapCanvas.cardEls.get(node.id);
      if (card) topics.push({ id: node.id, box: boxFor(card) });
    }
    return { head: boxFor(head), topics };
  }
  /**
   * Sets one spine's path from the cards on screen; `moved` is a card being dragged, whose box is not yet in the DOM,
   * and `boxes` are the measured boxes a drag reuses so each move reads nothing from the DOM.
   */
  placeSpine(
    headId: string,
    moved?: { id: string; box: CardBox },
    boxes: { head: CardBox; topics: { id: string; box: CardBox }[] } | null = this.spineBoxes(headId)
  ): void {
    const path = this.spineEls.get(headId);
    if (!path || !boxes) return;
    const boxFor = (id: string, box: CardBox): CardBox => (moved?.id === id ? moved.box : box);
    path.setAttribute(
      "d",
      fishboneSpinePathData(
        boxFor(headId, boxes.head),
        boxes.topics.map(topic => boxFor(topic.id, topic.box))
      )
    );
  }
  /** The trees that get an area now, or none. */
  zoneTreesNow(): ZoneTree[] {
    return this.zonesEl && this.map && this.mapLayout.zonesAllowed()
      ? zoneTrees(this.map.nodes, new Set(this.mapLayout.rootsOf().keys()))
      : [];
  }
  /** Draws the areas from the cards' places on the stage. */
  drawTreeZones(): void {
    const trees = this.zoneTreesNow();
    if (!trees.length) {
      this.paintZones([]);
      return;
    }
    const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const [id, card] of this.mapCanvas.cardEls) {
      const box = boxOf(card);
      rects.set(id, { x: box.x, y: box.y, w: box.width, h: box.height });
    }
    this.paintZones(
      zoneRects(
        trees,
        id => rects.get(id),
        ids => zoneNeighbours(rects, ids)
      )
    );
  }
  /** The areas as last drawn: what a dragged grip is measured against. */
  private zonesNow: readonly Zone[] = [];
  /**
   * The grip of a tree's area (⠿, top right): drag it up or down and the whole tree takes the place it is dropped at among the
   * trees. While dragging the area follows the pointer; the cards move when it is dropped (one undo step).
   */
  private dragTreeByGrip(grip: SVGElement, group: SVGElement, rootId: string): void {
    grip.addEventListener("pointerdown", down => {
      if (down.button !== 0) return;
      down.preventDefault();
      down.stopPropagation();
      const startX = down.clientX;
      const startY = down.clientY;
      const zoom = this.map?.viewport.zoom || 1;
      const axis = this.treeAxis();
      const along = (event: PointerEvent): number => (axis === "y" ? event.clientY - startY : event.clientX - startX);
      group.addClass("is-dragging");
      const move = (event: PointerEvent): void => {
        const d = along(event) / zoom;
        group.setAttribute("transform", axis === "y" ? `translate(0 ${d})` : `translate(${d} 0)`);
      };
      const end = (event: PointerEvent, drop: boolean): void => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        group.removeClass("is-dragging");
        group.removeAttribute("transform");
        const delta = along(event) / zoom;
        if (drop && Math.abs(delta) > 4) this.host.moveTree(rootId, delta, this.zonesNow);
      };
      const up = (event: PointerEvent): void => end(event, true);
      const cancel = (event: PointerEvent): void => end(event, false);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
    });
    // A click on the grip is not a click on the map behind it.
    for (const type of ["mousedown", "click", "dblclick"])
      grip.addEventListener(type, event => event.stopPropagation());
  }
  /** The axis the trees are stacked on: side by side for a downward or upward layout, else one under the other. */
  treeAxis(): "x" | "y" {
    const direction = this.map ? layoutOf(this.map).direction : "right";
    return direction === "down" || direction === "up" ? "x" : "y";
  }
  /** Sets the areas' places; only a change in which trees have one rebuilds the elements. */
  paintZones(zones: readonly Zone[]): void {
    const zonesEl = this.zonesEl;
    if (!zonesEl) return;
    const same =
      zones.length === this.mapCanvas.zoneEls.size && zones.every(zone => this.mapCanvas.zoneEls.has(zone.rootId));
    if (!same) {
      zonesEl.replaceChildren();
      this.mapCanvas.zoneEls.clear();
      for (const zone of zones) {
        const group = createSvg("g");
        group.addClass("vam-tree-zone", `is-${zone.kind}`);
        const rect = createSvg("rect");
        rect.setAttribute("rx", "18");
        const label = createSvg("text");
        label.textContent = t(TREE_KIND_KEY[zone.kind]);
        const grip = createSvg("text");
        grip.addClass("vam-tree-grip");
        grip.textContent = "⠿";
        const tip = createSvg("title");
        tip.textContent = t("ui.tree_grip_label");
        grip.appendChild(tip);
        this.dragTreeByGrip(grip, group, zone.rootId);
        group.append(rect, label, grip);
        zonesEl.appendChild(group);
        this.mapCanvas.zoneEls.set(zone.rootId, { rect, label, grip });
      }
      this.host.treeProofMenu().markPickedZones();
    }
    for (const zone of zones) {
      const els = this.mapCanvas.zoneEls.get(zone.rootId);
      if (!els) continue;
      els.rect.setAttribute("x", String(zone.rect.x));
      els.rect.setAttribute("y", String(zone.rect.y));
      els.rect.setAttribute("width", String(zone.rect.w));
      els.rect.setAttribute("height", String(zone.rect.h));
      els.label.setAttribute("x", String(zone.rect.x + ZONE_PAD));
      els.label.setAttribute("y", String(zone.rect.y + 6));
      els.grip.setAttribute("x", String(zone.rect.x + zone.rect.w - ZONE_PAD));
      els.grip.setAttribute("y", String(zone.rect.y + 6));
    }
    this.zonesNow = zones;
    this.host.plainTabBar().paint(zones);
  }
  drawEdges(): void {
    if (!this.mapCanvas.edgesEl || !this.mapCanvas.stageEl || !this.map) return;
    this.mapCanvas.edgesEl.replaceChildren();
    this.mapCanvas.edgeEls.clear();
    this.mapCanvas.partLineEls.clear();
    this.spineEls.clear();
    // A parent and child that also hold a relation show only the relation line, so one pair draws one line (decision 39).
    const related = new Set(
      this.host.relationsEnabled() ? (this.map.topicRelations ?? []).map(r => relationPairKey(r.from, r.to)) : []
    );
    const mapDirection = layoutOf(this.map).direction;
    const allNodes = this.map.nodes;
    // With a goal, the lines into the nearest branches are drawn thick; without one nothing here changes.
    const goalOf = goalLines(allNodes, this.map.goal);
    const hotNow = this.shownChanges();
    const edgeDepth = treeDepthResolver(allNodes);
    const directionOf = branchDirectionResolver(
      allNodes,
      mapDirection,
      this.textNodes.drawnTextParents(),
      this.mapLayout.ringDirections(this.map)
    );
    // Lines are collected first and added after every position is read: adding each one before reading the next card's
    // position would make the browser lay out the stage again for every line.
    const lines: SVGPathElement[] = [];
    const boxFor = edgeBoxReader(boxOf);
    const shown = this.host.canvasNodes();
    let analysisArrow = false;
    const analysisOf = analysisRoles(allNodes);
    // Pictures with a root topic: the root's lines start and end at the box of bar and picture; a part with an anchor line has
    // no tree line, one without anchor gets a dashed line from the middle of the picture's lower edge.
    const rootedImages = new Map<string, AnnotatedImageItem>();
    const partOf = new Map<string, { anchored: boolean }>();
    const itemsNow = this.map.canvasItems ?? [];
    for (const [imageId, rootId] of imageRoots(itemsNow, allNodes)) {
      const image = findAnnotatedImage(itemsNow, imageId);
      if (image) rootedImages.set(rootId, image);
    }
    if (rootedImages.size)
      for (const member of ringMembers(itemsNow, allNodes))
        if (rootedImages.get(allNodes.find(n => n.id === member.topicId)?.parentId ?? "")?.id === member.imageId)
          partOf.set(member.topicId, { anchored: member.anchorId !== undefined });
    const unionBox = (image: AnnotatedImageItem): CardBox => {
      const bar = imageRootBar(image);
      return { x: image.x, y: bar.y, width: image.w, height: bar.height + image.h };
    };
    for (const node of shown) {
      const parents = parentIdsForNode(node);
      for (const parentId of parents) {
        // A topic that follows a drawn text block gets its line from the block; when the block is not drawn, from the topic.
        const afterText =
          parentId === node.parentId && node.afterTextId && this.mapCanvas.textEls.has(node.afterTextId)
            ? node.afterTextId
            : null;
        const sourceId = afterText ?? parentId;
        const parent = afterText ? this.mapCanvas.textEls.get(afterText) : this.mapCanvas.cardEls.get(parentId),
          child = this.mapCanvas.cardEls.get(node.id);
        if (!parent || !child) continue;
        if (parentId === node.parentId && related.has(relationPairKey(parentId, node.id))) continue;
        const rootedParent = parentId === node.parentId && !afterText ? rootedImages.get(parentId) : undefined;
        const part = rootedParent ? partOf.get(node.id) : undefined;
        if (part?.anchored && this.host.relationsEnabled()) continue;
        if (rootedParent && part && !part.anchored) {
          const line: AnchorLine = {
            imageId: rootedParent.id,
            anchorId: "",
            topicId: node.id,
            point: { x: rootedParent.x + rootedParent.w / 2, y: rootedParent.y + rootedParent.h },
            fromAnchor: true,
            anchorNote: "",
            image: { x: rootedParent.x, y: rootedParent.y, w: rootedParent.w, h: rootedParent.h }
          };
          const dashed = createSvg("path");
          dashed.setAttribute("d", this.partLineData(line, boxFor(child)));
          dashed.addClass("vam-edge", "vam-image-part-line");
          lines.push(dashed);
          this.mapCanvas.partLineEls.set(node.id, { path: dashed, line });
          continue;
        }
        const path = createSvg("path");
        // The edge follows its parent's arrangement, which a branch of its own may change.
        const direction = lineKind(allNodes, sourceId, node.id, directionOf(parentId)) as LayoutKind;
        const rootedChild = rootedImages.get(node.id);
        const a = rootedParent ? unionBox(rootedParent) : boxFor(parent);
        const b = rootedChild ? unionBox(rootedChild) : boxFor(child);
        path.setAttribute(
          "d",
          direction === "right"
            ? edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2)
            : treeEdgePathData(a, b, direction, edgeDepth(node.id))
        );
        path.addClass("vam-edge");
        // A tree line from a card that changed or is affected up to an affected card.
        if (
          parentId === node.parentId &&
          hotNow.affected.has(parentId) &&
          (hotNow.changed.has(node.id) || hotNow.affected.has(node.id))
        )
          path.addClass("vam-edge-hot");
        if (!node.aimKind && this.cardMarks.styleOf(node.id).includes("line-thick"))
          path.setAttribute("data-line-thick", "");
        if (parentId !== node.parentId) path.addClass("vam-edge-convergence");
        else if (goalOf.size) path.setAttribute("data-goal-line", goalOf.get(node.id) ?? "other");
        // A mind map's own parent line is drawn lighter than the semantic lines (decision 35); AIM and the share viewer keep the accent line.
        if (!this.map.aim && parentId === node.parentId) path.setAttribute("data-parent-line", "");
        // An analysis tree's evidence points up at what it supports: a purple line with an arrow at the parent's end.
        const analysisEdge = !afterText && parentId === node.parentId && analysisOf.get(node.id) === "member";
        if (analysisEdge) {
          path.addClass("vam-edge-analysis");
          path.setAttribute("marker-start", `url(#${this.relationMarkerId}-analysis)`);
          analysisArrow = true;
        }
        lines.push(path);
        this.mapCanvas.edgeEls.set(`${sourceId}\u0000${node.id}`, path);
      }
    }
    // Both kinds of text edge share one lookup, preserving the first matching text item in map order.
    const textsById = new Map<string, TextItem>();
    if (this.mapCanvas.textEls.size)
      for (const item of this.map.canvasItems ?? [])
        if (item.kind === "text" && !textsById.has((item as TextItem).id))
          textsById.set((item as TextItem).id, item as TextItem);
    // A text node hangs from its topic by the same kind of line.
    for (const [textId, textEl] of this.mapCanvas.textEls) {
      const text = textsById.get(textId);
      const parent = text?.parentId ? this.mapCanvas.cardEls.get(text.parentId) : undefined;
      if (!text || !parent || textEl.classList.contains("is-free")) continue;
      const direction = directionOf(text.parentId as string) as LayoutKind;
      const path = createSvg("path");
      const a = boxFor(parent);
      const b = boxFor(textEl);
      path.setAttribute(
        "d",
        direction === "right"
          ? edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2)
          : treeEdgePathData(a, b, direction, edgeDepth(text.parentId as string) + 1)
      );
      path.addClass("vam-edge", "vam-text-edge");
      if (!this.map.aim) path.setAttribute("data-parent-line", "");
      lines.push(path);
    }
    // A free text block is joined to the cards it links to by a dashed line: no arrow, no label (canvas-text-node decision #2).
    let alive: Set<string> | undefined;
    for (const [textId, textEl] of this.mapCanvas.textEls) {
      if (!textEl.classList.contains("is-free")) continue;
      const text = textsById.get(textId);
      if (!text) continue;
      alive ??= new Set(allNodes.map(node => node.id));
      for (const cardId of this.liveLinks(text, alive)) {
        const card = this.mapCanvas.cardEls.get(cardId);
        if (!card) continue;
        const path = createSvg("path");
        path.setAttribute("d", relationPathData(boxFor(textEl), boxFor(card)));
        path.addClass("vam-text-link");
        path.setAttribute("data-text-id", textId);
        path.setAttribute("data-card-id", cardId);
        lines.push(path);
      }
    }
    // A reference hangs from its parent card by a dashed line (F01-x); an orphan reference is not drawn, so it has none.
    this.knowledgeRefLayer.refConnectorEls.clear();
    for (const [refId, { el, parentId }] of this.knowledgeRefLayer.refCardEls) {
      const parent = this.mapCanvas.cardEls.get(parentId);
      if (!parent) continue;
      const path = createSvg("path");
      path.setAttribute("d", relationPathData(boxFor(parent), boxFor(el)));
      path.addClass("vam-edge", "vam-ref-connector");
      path.setAttribute("data-ref-id", refId);
      if (!this.map.aim) path.setAttribute("data-parent-line", "");
      lines.push(path);
      this.knowledgeRefLayer.refConnectorEls.set(refId, path);
    }
    // A fishbone also draws the main bone (spine) of each head that has a first-level topic on screen.
    if (mapDirection === "fishbone") {
      const children = childIndex(shown);
      for (const node of shown) {
        if (node.parentId || !this.mapCanvas.cardEls.has(node.id) || this.spineEls.has(node.id)) continue;
        const path = createSvg("path");
        path.addClass("vam-edge");
        path.setAttribute("data-spine", "");
        if (!this.map.aim) path.setAttribute("data-parent-line", "");
        this.spineEls.set(node.id, path);
        this.placeSpine(node.id, undefined, this.spineBoxes(node.id, children.get(node.id) ?? [], boxFor));
        if (path.getAttribute("d")) lines.push(path);
        else this.spineEls.delete(node.id);
      }
    }
    if (analysisArrow) {
      const defs = createSvg("defs");
      defs.appendChild(this.relationLines.analysisArrowMarker());
      this.mapCanvas.edgesEl.appendChild(defs);
    }
    for (const line of lines) this.mapCanvas.edgesEl.appendChild(line);
    this.drawTreeZones();
    this.relationLines.drawRelations(boxFor);
    this.relationLines.syncRelationClasses();
  }
  /** The dashed line from a picture to a part of its root that has no anchor: from the exact middle of the picture's lower edge (no dot to leave room for). */
  partLineData(line: AnchorLine, box: RelationBox): string {
    const side = this.relationLines.anchorLineSide(line, box);
    return side
      ? pointToBoxStraightPathData(line.point, box, side, true, 0)
      : pointToBoxPathData(line.point, box, line.fromAnchor);
  }
}
