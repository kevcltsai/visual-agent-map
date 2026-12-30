import { boxOf, type AnchorLine, type MapCanvas } from "./map-canvas";
import type { MapLayout } from "./map-layout";
import type { RelationLines } from "./relation-lines";
import type { KnowledgeRefLayer } from "./knowledge-ref-layer";
import type { CardMarks } from "./card-marks";
import type { RunAvailability } from "./run-availability";
import type { TreeAlignment } from "./tree-alignment";
import type { TreeProofMenu } from "./tree-proof-menu";
import type { MapSession } from "./session/map-session";
import type { TextItem } from "./canvas-items";
import { pictureTopics } from "./image-ring";
import { relationPairKey } from "./relation-editor";
import { edgeBoxReader } from "./tree-edge-rules";
import { partLineData, partLinePoint, treeLines, type TreeLine } from "./tree-lines";
import type { PlainTabBar } from "./plain-tab-bar";
import { bracketsOfTrees } from "./summary-text-box";
import type { SummaryItem } from "./canvas-items";
import { TREE_KIND_KEY, ZONE_PAD, zoneNeighbours, zoneRects, zoneTrees, type Zone, type ZoneTree } from "./tree-zones";
import { fishboneSpinePathData, type RelationBox } from "./relation-geometry";
import { parentIdsForNode, type MapNode } from "../../map-model";
import { layoutOf } from "../../map-layout";
import { readPlainTabs } from "../../core/plain-language/tabs";
import { t } from "../../i18n";
import type { LevelView } from "./levels/level-view";
import type { MapLine } from "./levels/level-originals";
import type { ChangeWhy } from "./tree-changes";

type CardBox = RelationBox;

/** Numbers the arrowhead `<marker>` ids: two map tabs share one document, so an id must belong to one view. */
let relationMarkerSequence = 0;

/** What the lines and areas drawn on the stage need from the map view. */
export interface EdgeLayerHost {
  session(): MapSession;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  relationLines(): RelationLines;
  knowledgeRefLayer(): KnowledgeRefLayer;
  cardMarks(): CardMarks;
  runAvailability(): RunAvailability;
  treeAlignment(): TreeAlignment;
  canvasNodes(): MapNode[];
  relationsEnabled(): boolean;
  treeProofMenu(): TreeProofMenu;
  plainTabBar(): PlainTabBar;
  levels(): LevelView;
  /** Moves the whole tree of `rootId` among the trees by the dragged distance (map units); written as one undo step. */
  moveTree(rootId: string, delta: number, zones: readonly Zone[]): void;
  /** Has the map drawn again when its tab is shown. */
  drawLater(): void;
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
      : this.treeAlignment.shownChanges();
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
  /** The trees that get an area, or none. Known before the first paint too: else 逐層看 opens with all the cards for a moment. */
  zoneTreesNow(): ZoneTree[] {
    const tabs = this.map?.plainTabs;
    return this.map && this.mapLayout.zonesAllowed()
      ? zoneTrees(
          this.map.nodes,
          pictureTopics(this.map.canvasItems, this.map.nodes, id => readPlainTabs(tabs, id).length > 0)
        )
      : [];
  }
  /** The lines the user drew between cards and from the points of pictures, for 「閱讀」 (levels/level-originals.ts). */
  linesNow(): readonly MapLine[] {
    const lines = this.relationLines;
    return [...lines.relationData].map(([key, { from, to }]): MapLine => {
      const anchor = lines.anchorLinks.get(key);
      return {
        ends: anchor ? [anchor.topicId] : [from, to],
        parts: () =>
          [lines.relationEls, lines.relationGapEls, lines.relationHitEls, lines.relationLabelEls].flatMap(
            els => els.get(key) ?? []
          ),
        ...(anchor
          ? { place: ({ x, y, w, h }) => lines.placeAnchorLine(key, anchor, { x, y, width: w, height: h }) }
          : {})
      };
    });
  }
  /** Draws the areas from the cards' places on the stage. */
  drawTreeZones(): void {
    if (!this.zonesEl) return;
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
        ids => zoneNeighbours(rects, ids),
        this.bracketsNow()
      )
    );
  }
  /** Where the words of each tree's summary brackets stand now. */
  bracketsNow(): ReturnType<typeof bracketsOfTrees> {
    const items = new Map((this.map?.canvasItems ?? []).map(item => [item.id, item]));
    return bracketsOfTrees(this.mapCanvas.summaryEls.values(), id => {
      const item = items.get(id);
      return item?.kind === "summary" ? (item as SummaryItem).parentId : undefined;
    });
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
  paintZones(areas: readonly Zone[]): void {
    const zones = this.host.levels().zones(areas);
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
    // In a hidden tab every card measures 0, so these lines and tree areas are only right once drawn again.
    if (this.mapCanvas.hiddenTab()) this.host.drawLater();
    this.mapCanvas.edgesEl.replaceChildren();
    this.mapCanvas.edgeEls.clear();
    this.mapCanvas.partLineEls.clear();
    this.spineEls.clear();
    this.knowledgeRefLayer.refConnectorEls.clear();
    // Lines are collected first and added after every position is read: adding each one before reading the next card's
    // position would make the browser lay out the stage again for every line.
    const boxFor = edgeBoxReader(boxOf);
    const described = this.describeLines(boxFor);
    const hotNow = this.shownChanges();
    const lines = described.map(line => this.lineElement(line, hotNow));
    const analysisArrow = described.some(line => line.startArrow);
    if (analysisArrow) {
      const defs = createSvg("defs");
      defs.appendChild(this.relationLines.analysisArrowMarker());
      this.mapCanvas.edgesEl.appendChild(defs);
    }
    for (const line of lines) this.mapCanvas.edgesEl.appendChild(line);
    this.drawTreeZones();
    this.relationLines.drawRelations(boxFor);
    this.relationLines.syncRelationClasses();
    this.host.levels().afterLines({ spineEls: this.spineEls, refs: this.knowledgeRefLayer });
  }
  /** What there is to draw, read from the open map and from the cards on screen. */
  private describeLines(boxFor: (el: HTMLElement) => CardBox): TreeLine[] {
    const map = this.map;
    if (!map) return [];
    const { cardEls, textEls } = this.mapCanvas;
    const { refCardEls } = this.knowledgeRefLayer;
    const relationsEnabled = this.host.relationsEnabled();
    const related = new Set(relationsEnabled ? (map.topicRelations ?? []).map(r => relationPairKey(r.from, r.to)) : []);
    const items = map.canvasItems ?? [];
    const textsById = new Map<string, TextItem>();
    if (textEls.size)
      for (const item of items)
        if (item.kind === "text" && !textsById.has((item as TextItem).id))
          textsById.set((item as TextItem).id, item as TextItem);
    const alive = new Set(map.nodes.map(node => node.id));
    const boxIn = (els: ReadonlyMap<string, HTMLElement>) => (id: string) => {
      const el = els.get(id);
      return el && boxFor(el);
    };
    return treeLines({
      nodes: map.nodes,
      shown: this.host.canvasNodes(),
      direction: layoutOf(map).direction,
      parentsOf: parentIdsForNode,
      related: (a, b) => related.has(relationPairKey(a, b)),
      items,
      anchorLines: relationsEnabled,
      rings: this.mapLayout.ringDirections(map),
      texts: [...textEls].flatMap(([id, el]) => {
        const text = textsById.get(id);
        if (!text) return [];
        const free = el.classList.contains("is-free");
        return [
          { id, parentId: free ? null : (text.parentId ?? null), links: free ? this.liveLinks(text, alive) : [] }
        ];
      }),
      refs: [...refCardEls].map(([id, { parentId }]) => ({ id, parentId })),
      thick: node => !node.aimKind && this.cardMarks.styleOf(node.id).includes("line-thick"),
      lightParentLines: !map.aim,
      cardBox: boxIn(cardEls),
      textBox: boxIn(textEls),
      refBox: id => {
        const ref = refCardEls.get(id);
        return ref && boxFor(ref.el);
      }
    });
  }
  /** One described line as an element of the map, kept where a drag, the levels and the change marks look for it. */
  private lineElement(line: TreeLine, hotNow: { changed: Set<string>; affected: Set<string> }): SVGPathElement {
    const path = createSvg("path");
    path.setAttribute("d", line.d);
    path.addClass(...line.classes);
    for (const mark of line.marks) path.setAttribute(mark, "");
    if (line.startArrow) path.setAttribute("marker-start", `url(#${this.relationMarkerId}-analysis)`);
    if (line.kind === "tree") {
      // A tree line from a card that changed or is affected up to an affected card.
      if (
        line.own &&
        hotNow.affected.has(line.parentId!) &&
        (hotNow.changed.has(line.to) || hotNow.affected.has(line.to))
      )
        path.addClass("vam-edge-hot");
      if (!line.own) path.addClass("vam-edge-convergence");
      this.mapCanvas.edgeEls.set(`${line.from}\u0000${line.to}`, path);
    } else if (line.kind === "part") {
      const { id, x, y, w, h } = line.picture!;
      const image = { x, y, w, h };
      const point = partLinePoint(image);
      const anchor = { imageId: id, anchorId: "", topicId: line.to, point, fromAnchor: true, anchorNote: "", image };
      this.mapCanvas.partLineEls.set(line.to, { path, line: anchor });
    } else if (line.kind === "link") {
      path.setAttribute("data-text-id", line.from);
      path.setAttribute("data-card-id", line.to);
    } else if (line.kind === "ref") {
      path.setAttribute("data-ref-id", line.to);
      this.knowledgeRefLayer.refConnectorEls.set(line.to, path);
    } else if (line.kind === "spine") this.spineEls.set(line.from, path);
    return path;
  }
  /** The line of a part without a point while its card or its picture is dragged. */
  partLineData(line: AnchorLine, box: RelationBox): string {
    return partLineData(line.point, line.image, box);
  }
}
