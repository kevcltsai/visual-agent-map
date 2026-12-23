import { isImage2dAnchor, isAnnotatedImage } from "./canvas-items";
import { CardTaskContext } from "./card-task-context";
import { boxOf, MapCanvas, type AnchorLine } from "./map-canvas";
import { MapLayout } from "./map-layout";
import { MapWrite } from "./map-write";
import { CanvasItemEdits } from "./canvas-item-edits";
import { ImageAnchors } from "./image-anchors";
import { KnowledgeRefLayer } from "./knowledge-ref-layer";
import { TopicSelection } from "./topic-selection";
import { anchorLineKey, RELATION_NAME_KEY, relationIdentity, RelationEditor } from "./relation-editor";
import {
  relationAxisFor,
  pointToBoxLabelPoint,
  pointToBoxPathData,
  pointToBoxStraightLabelPoint,
  pointToBoxStraightPathData,
  relationLabelPoint,
  relationPathData,
  type RelationBox
} from "./relation-geometry";
import { TOPIC_KIND_SHAPES, renderShapeBackground } from "./topic-kind-shape";
import { t } from "../../i18n";
import { shownEnds } from "../../core/relation-direction";
import { MapSession } from "./session/map-session";
import {
  type MapDocument,
  relationAllowed,
  setTopicRelations,
  type TopicRelation,
  type TopicRelationKind
} from "../../map-model";
import { layoutOf } from "../../map-layout";
import { ringMembers, ringSide } from "./image-ring";
import { edgeBoxReader } from "./tree-edge-rules";
import { type Note } from "../../repository";
import { type TopicKind } from "../../note-values";

/** A note shown under an expanded label is cut to this many characters. */
const RELATION_LABEL_NOTE_MAX = 60;

/** What the relation and anchor lines need from the map view. */
export interface RelationLinesHost {
  session(): MapSession;
  canvasItemEdits(): CanvasItemEdits;
  imageAnchors(): ImageAnchors;
  knowledgeRefLayer(): KnowledgeRefLayer;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  mapWrite(): MapWrite;
  selection(): TopicSelection;
  relationEditor(): RelationEditor;
  cardContext(): CardTaskContext;
  shownChanges(): { changed: Set<string>; affected: Set<string> };
  knowledgeRefLabel(id: string): string | null;
  relationMarkerId(): string;
}

/** The lines between cards: relations and anchor lines, their labels and arrowheads, and adding or removing a relation. */
export class RelationLines {
  constructor(private readonly host: RelationLinesHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get imageAnchors(): ImageAnchors {
    return this.host.imageAnchors();
  }
  private get knowledgeRefLayer(): KnowledgeRefLayer {
    return this.host.knowledgeRefLayer();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get relationEditor(): RelationEditor {
    return this.host.relationEditor();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private get notes(): Map<string, Note> {
    return this.session.notes;
  }
  private shownChanges(): { changed: Set<string>; affected: Set<string> } {
    return this.host.shownChanges();
  }
  private knowledgeRefLabel(id: string): string | null {
    return this.host.knowledgeRefLabel(id);
  }
  /** Evidence and prerequisite links on screen, keyed `from\0to\0kind`; a drag moves them with their cards. */
  relationEls = new Map<string, SVGPathElement>();
  /** The wide transparent path over each relation line (the only part that takes the pointer) and the name shown at its midpoint. */
  relationHitEls = new Map<string, SVGPathElement>();
  private relationLabelEls = new Map<string, SVGTextElement>();
  /** The canvas-coloured inner line of a "derives from" double line, per relation key; it moves with the outer line. */
  relationGapEls = new Map<string, SVGPathElement>();
  private relationData = new Map<string, TopicRelation>();
  /** Labels whose text was written since the last redraw, and which of them show the expanded text. */
  private relationPainted = new Set<string>();
  private relationExpanded = new Set<string>();
  /** Where each label sits, so expanding or collapsing its text keeps it in place. */
  private relationLabelAt = new Map<string, { x: number; y: number }>();
  /** The relation line the user picked (key `from\0to\0kind`); view state only, never written to the file. */
  /** The line under the pointer (shows its name) and the line of a panel row under the pointer (acts like a selection). */
  private hoverRelation: string | null = null;
  private previewRelation: string | null = null;
  /**
   * The anchor lines drawn now, by key `anchor:<imageId>:<anchorId>:<topicId>` (also a key of `relationEls`; no NUL in it,
   * so the topic-relation code that splits a key on NUL never matches one). View state only, rebuilt by `drawRelations`.
   */
  anchorLinks = new Map<string, AnchorLine>();
  /** The topic card under the pointer or keyboard focus: its anchor lines are emphasised like a selected topic's. View state only. */
  hoverTopic: string | null = null;
  /** Cards currently carrying `is-relation-end`, so a repaint only touches the cards that change. */
  private relationEndIds = new Set<string>();
  private get relationMarkerId(): string {
    return this.host.relationMarkerId();
  }
  private get relationBarMarkerId(): string {
    return `${this.relationMarkerId}-bar`;
  }
  /** Adds one relation A -> B in one undoable Map.md change; an illegal one (itself, a duplicate, a cycle for derivation or prerequisite) is refused. */
  async addRelation(fromId: string, toId: string, kind: TopicRelationKind): Promise<void> {
    if (!this.map || !this.cardContext.relationsEnabled()) return;
    // A refused link never enters mapChange, so it leaves no empty undo step (the check below re-runs on the map being edited).
    if (!relationAllowed(this.map.topicRelations ?? [], { kind, from: fromId, to: toId })) return;
    if (this.canvasItemEdits.offTab([fromId, toId])) return;
    await this.mapWrite.mapChange(map => {
      if (!relationAllowed(map.topicRelations ?? [], { kind, from: fromId, to: toId })) return;
      setTopicRelations(map, [...(map.topicRelations ?? []), { kind, from: fromId, to: toId }]);
    }, false);
  }
  /** Removes one relation in one undoable Map.md change. */
  async removeRelation(link: TopicRelation): Promise<void> {
    if (!this.map || !this.cardContext.relationsEnabled() || this.canvasItemEdits.offTab([link.from, link.to])) return;
    await this.mapWrite.mapChange(map => {
      setTopicRelations(
        map,
        (map.topicRelations ?? []).filter(r => relationIdentity(r) !== relationIdentity(link))
      );
    }, false);
  }
  /** Only a map the user may edit takes anchor relations: not AIM, not while picking topics (the same rule as the image itself). */
  anchorRelationsEditable(): boolean {
    return this.cardContext.relationsEnabled() && this.canvasItemEdits.canEditCanvasItems();
  }
  /** One 18px swatch for a type: the card's own outline (TOPIC_KIND_SHAPES), stroked in the type's colour. */
  kindSwatch(parent: HTMLElement, kind: TopicKind): void {
    const swatch = parent.createSpan({ cls: "vam-type-swatch" });
    swatch.setAttr("aria-hidden", "true");
    swatch.dataset.kind = kind;
    let drawn: SVGElement | undefined;
    const collector = {
      appendChild: (child: SVGElement) => {
        drawn = child;
        return child;
      }
    } as unknown as HTMLElement;
    let svg = renderShapeBackground(collector, kind) ?? drawn;
    if (!svg) {
      // A rounded or rectangular type draws no SVG on the card (its CSS frame is the shape); the swatch draws that frame.
      svg = createSvg("svg");
      svg.addClass("vam-kind-shape");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("aria-hidden", "true");
      const frame = createSvg("rect");
      frame.addClass("vam-kind-outline");
      for (const [name, value] of [
        ["x", "0"],
        ["y", "0"],
        ["width", "100"],
        ["height", "100"],
        ["rx", TOPIC_KIND_SHAPES[kind].shape === "rect" ? "10" : "30"],
        ["vector-effect", "non-scaling-stroke"]
      ])
        frame.setAttribute(name, value);
      svg.appendChild(frame);
    }
    swatch.insertBefore(svg, null);
  }
  /** The element a tree line starts or ends at: a card, or the text block a following topic's line starts at. */
  lineEndEl(id: string): HTMLElement | undefined {
    return this.mapCanvas.cardEls.get(id) ?? this.mapCanvas.textEls.get(id);
  }
  /**
   * Semantic links (`supports` and the other kinds, A -> B) in the same layer as the parent-child edges, each leaving
   * the nearest edge of A and entering the nearest edge of B. The kind sets the line pattern in styles.css; the
   * arrowhead is the plain one (all but "related", which has none) or the barred one ("contradicts"); "derives from"
   * is a double line (the outer line, then a canvas-coloured inner line). A link is not drawn when an end is off screen
   * (collapsed); the type of either end never hides a link, and a hand-written cycle is drawn as it is. An AIM map
   * draws none, and its file keeps the key.
   */
  drawRelations(boxFor = edgeBoxReader(boxOf)): void {
    this.relationEls.clear();
    this.relationHitEls.clear();
    this.relationLabelEls.clear();
    this.relationGapEls.clear();
    this.relationData.clear();
    this.relationLabelAt.clear();
    this.relationPainted.clear();
    this.relationExpanded.clear();
    if (!this.mapCanvas.edgesEl || !this.map || !this.cardContext.relationsEnabled()) return;
    this.anchorLinks.clear();
    const links: {
      from: HTMLElement;
      to: HTMLElement;
      key: string;
      kind: TopicRelation["kind"];
      relation: TopicRelation;
      anchor?: AnchorLine;
    }[] = [];
    for (const relation of this.map.topicRelations ?? []) {
      const from = this.mapCanvas.cardEls.get(relation.from) ?? this.knowledgeRefLayer.refEls.get(relation.from),
        to = this.mapCanvas.cardEls.get(relation.to) ?? this.knowledgeRefLayer.refEls.get(relation.to);
      if (!from || !to) continue;
      links.push({
        ...shownEnds(relation.kind, from, to),
        key: relationIdentity(relation),
        kind: relation.kind,
        relation
      });
    }
    // Anchor lines come after the topic lines, so a map without them draws exactly what it did.
    for (const [key, anchor, relation] of this.anchorLinesToDraw()) {
      const card = this.mapCanvas.cardEls.get(anchor.topicId);
      if (!card) continue;
      this.anchorLinks.set(key, anchor);
      links.push({ from: card, to: card, key, kind: relation.kind, relation, anchor });
    }
    if (!links.length) return;
    // Measure every endpoint once, before adding SVG elements; paths and labels share the same geometry.
    const axis = relationAxisFor(layoutOf(this.map).direction);
    const measured = links.map(link => {
      const to = boxFor(link.to);
      if (link.anchor)
        return {
          ...link,
          d: this.anchorPathData(link.anchor, to),
          at: this.anchorLabelPoint(link.anchor, to)
        };
      const from = boxFor(link.from);
      return { ...link, d: relationPathData(from, to, axis), at: relationLabelPoint(from, to, axis) };
    });
    const hotShown = this.shownChanges();
    const defs = createSvg("defs");
    defs.appendChild(this.relationMarker(this.relationMarkerId, false));
    defs.appendChild(this.relationMarker(this.relationBarMarkerId, true));
    this.mapCanvas.edgesEl.appendChild(defs);
    for (const link of measured) {
      const d = link.d,
        marker =
          link.kind === "related"
            ? null
            : `url(#${link.kind === "contradicts" ? this.relationBarMarkerId : this.relationMarkerId})`;
      const path = createSvg("path");
      path.setAttribute("d", d);
      if (marker) path.setAttribute("marker-end", marker);
      path.addClass("vam-relation");
      path.addClass(`vam-relation-${link.kind}`);
      // The basis end of the line is flagged and the card built on it is affected.
      const basisEnd =
        link.kind === "derives_from" ? link.relation.to : link.kind === "supports" ? link.relation.from : "";
      const userEnd = basisEnd === link.relation.to ? link.relation.from : link.relation.to;
      if (
        basisEnd &&
        (hotShown.changed.has(basisEnd) || hotShown.affected.has(basisEnd)) &&
        hotShown.affected.has(userEnd)
      )
        path.addClass("vam-relation-hot");
      // Marks the lines the PNG/SVG export leaves out (the three parts of an anchor line, and its label below).
      if (link.anchor) path.setAttribute("data-anchor-relation", "");
      this.mapCanvas.edgesEl.appendChild(path);
      this.relationEls.set(link.key, path);
      this.relationData.set(link.key, link.relation);
      if (link.kind === "derives_from") {
        // The inner line in the canvas colour leaves the outer one as two rails; its own arrowhead keeps the tip whole.
        const gap = createSvg("path");
        gap.setAttribute("d", d);
        if (marker) gap.setAttribute("marker-end", marker);
        gap.addClass("vam-relation-gap");
        if (link.anchor) gap.setAttribute("data-anchor-relation", "");
        this.mapCanvas.edgesEl.appendChild(gap);
        this.relationGapEls.set(link.key, gap);
      }
      // The wide invisible path is what the pointer meets; the visible line and the parent-child edges ignore it.
      const hit = createSvg("path");
      hit.setAttribute("d", d);
      hit.addClass("vam-relation-hit");
      if (link.anchor) hit.setAttribute("data-anchor-relation", "");
      const key = link.key;
      hit.addEventListener("pointerdown", event => {
        // A press on a line is not a press on the empty canvas: no pan, no marquee, no clearing of the selection.
        event.stopPropagation();
        this.selection.selectRelation(key);
        this.syncRelationClasses();
      });
      // The click (not the press) opens the editor, so the dialog never opens under a pointer that is still down.
      hit.addEventListener("click", event => {
        event.stopPropagation();
        this.selection.selectRelation(key);
        this.syncRelationClasses();
        if (link.anchor)
          this.relationEditor.openAnchorRelationEditor({
            imageId: link.anchor.imageId,
            anchorId: link.anchor.anchorId,
            topicId: link.anchor.topicId
          });
        else this.relationEditor.openRelationEditor(link.relation);
      });
      hit.addEventListener("pointerenter", () => {
        this.hoverRelation = key;
        this.syncRelationClasses();
      });
      hit.addEventListener("pointerleave", () => {
        if (this.hoverRelation === key) this.hoverRelation = null;
        this.syncRelationClasses();
      });
      this.mapCanvas.edgesEl.appendChild(hit);
      this.relationHitEls.set(key, hit);
    }
    for (const link of measured) {
      const label = createSvg("text");
      label.addClass("vam-relation-label");
      if (link.anchor) label.setAttribute("data-anchor-relation", "");
      if (link.anchor && (link.relation as { ring?: boolean }).ring === true && link.kind === "related")
        label.addClass("is-ring-quiet");
      this.mapCanvas.edgesEl.appendChild(label);
      this.relationLabelEls.set(link.key, label);
      this.placeRelationLabel(link.key, link.at);
    }
    // A relation that is gone (removed, merged, collapsed away) cannot stay selected.
    this.selection.pruneRelation(new Set(this.relationEls.keys()));
    if (this.hoverRelation && !this.relationEls.has(this.hoverRelation)) this.hoverRelation = null;
    if (this.previewRelation && !this.relationEls.has(this.previewRelation)) this.previewRelation = null;
  }
  /** Moves one anchor line (all its parts and its label) to meet a topic card that stands at `box`. */
  placeAnchorLine(key: string, line: AnchorLine, box: RelationBox): void {
    const d = this.anchorPathData(line, box);
    this.relationEls.get(key)?.setAttribute("d", d);
    this.relationHitEls.get(key)?.setAttribute("d", d);
    this.relationGapEls.get(key)?.setAttribute("d", d);
    this.placeRelationLabel(key, this.anchorLabelPoint(line, box));
  }
  /**
   * The side of its picture a ring card stands on, or null when the line is not a ring line or the card has been dragged
   * into the picture (the end rule does not hold there; the caller falls back to the curve). Reads only the line it is given:
   * a drag preview passes a moved copy.
   */
  anchorLineSide(line: AnchorLine, box: RelationBox): ReturnType<typeof ringSide> | null {
    const image = line.image;
    if (!image) return null;
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    if (cx > image.x && cx < image.x + image.w && cy > image.y && cy < image.y + image.h) return null;
    return ringSide(image, { x: box.x, y: box.y, w: box.width, h: box.height });
  }
  private anchorPathData(line: AnchorLine, box: RelationBox): string {
    const side = this.anchorLineSide(line, box);
    return side
      ? pointToBoxStraightPathData(line.point, box, side, line.fromAnchor)
      : pointToBoxPathData(line.point, box, line.fromAnchor);
  }
  private anchorLabelPoint(line: AnchorLine, box: RelationBox): { x: number; y: number } {
    const side = this.anchorLineSide(line, box);
    return side
      ? pointToBoxStraightLabelPoint(line.point, box, side, line.fromAnchor)
      : pointToBoxLabelPoint(line.point, box, line.fromAnchor);
  }
  /**
   * Every anchor relation that can be drawn: its anchor has a 2D position (map units from the image's data, so a missing
   * picture file does not matter), and the other end is an id. The caller skips a topic that is not on screen.
   */
  private anchorLinesToDraw(): [string, AnchorLine, TopicRelation][] {
    const out: [string, AnchorLine, TopicRelation][] = [];
    // On a picture with a ring every line is straight (the ring's placement allows for them); other pictures keep curves.
    const ringed = new Set(ringMembers(this.map?.canvasItems ?? [], this.map?.nodes ?? []).map(m => m.imageId));
    for (const item of this.map?.canvasItems ?? []) {
      if (!isAnnotatedImage(item)) continue;
      for (const relation of item.relations ?? []) {
        const anchor = item.anchors.find(a => a.id === relation.from || a.id === relation.to);
        if (!anchor || !isImage2dAnchor(anchor)) continue;
        const point = { x: item.x + anchor.at.x * item.w, y: item.y + anchor.at.y * item.h };
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        const topicId = anchor.id === relation.from ? relation.to : relation.from,
          fromAnchor = shownEnds(relation.kind, relation.from, relation.to).from === anchor.id;
        out.push([
          anchorLineKey(item.id, anchor.id, topicId),
          {
            imageId: item.id,
            anchorId: anchor.id,
            topicId,
            point,
            fromAnchor,
            anchorNote: anchor.note ?? "",
            ...(ringed.has(item.id) ? { image: { x: item.x, y: item.y, w: item.w, h: item.h } } : {})
          },
          relation
        ]);
      }
    }
    return out;
  }
  /** The arrowhead of an analysis line, drawn at the line's start (the parent's end) and turned to point at the parent. */
  analysisArrowMarker(): SVGMarkerElement {
    const marker = createSvg("marker"),
      arrow = createSvg("path");
    marker.setAttribute("id", `${this.relationMarkerId}-analysis`);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "10");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "10");
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("markerUnits", "userSpaceOnUse");
    marker.setAttribute("orient", "auto-start-reverse");
    arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    arrow.addClass("vam-analysis-arrow");
    marker.appendChild(arrow);
    return marker;
  }
  /**
   * An arrowhead whose tip sits exactly on the end of the line (`refX` is the tip), so it stops at the card edge. The
   * barred one puts the bar on the line before the arrowhead's base: past the tip it would sit under the opaque card.
   * Plain: viewBox 10 wide, base x 0, tip x 10. Barred: 14 wide, bar x 1, base x 4, tip x 14.
   */
  relationMarker(id: string, barred: boolean): SVGMarkerElement {
    const marker = createSvg("marker"),
      arrow = createSvg("path"),
      width = barred ? 14 : 10,
      base = barred ? 4 : 0;
    marker.setAttribute("id", id);
    marker.setAttribute("viewBox", `0 0 ${width} 10`);
    marker.setAttribute("refX", String(width));
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", String(width));
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("markerUnits", "userSpaceOnUse");
    marker.setAttribute("orient", "auto");
    arrow.setAttribute("d", `M ${base} 0 L ${width} 5 L ${base} 10 z`);
    arrow.addClass("vam-relation-arrow");
    if (barred) {
      const bar = createSvg("path");
      bar.setAttribute("d", "M 1 0 L 1 10");
      bar.addClass("vam-relation-arrow-bar");
      marker.appendChild(arrow);
      marker.appendChild(bar);
    } else marker.appendChild(arrow);
    return marker;
  }
  /**
   * The text of a relation label: just the name normally; while the line is selected (or hovered) "Name: A → B"
   * ("—" for related) and, on a second line, the note cut to 60 characters with an ellipsis. Text only, never markup.
   */
  private paintRelationLabel(key: string, expanded: boolean): void {
    const label = this.relationLabelEls.get(key),
      link = this.relationData.get(key);
    if (!label || !link) return;
    const name = t(RELATION_NAME_KEY[link.kind]);
    if (!expanded) {
      label.textContent = name;
      return;
    }
    label.textContent = "";
    const anchored = this.anchorLinks.get(key),
      titleOf = (id: string): string =>
        anchored && id === anchored.anchorId
          ? anchored.anchorNote
            ? t("ui.anchor_relation_end_0", anchored.anchorNote)
            : t("ui.anchor_relation_end_empty")
          : (this.notes.get(id)?.title ?? this.knowledgeRefLabel(id) ?? id),
      at = this.relationLabelAt.get(key),
      ends = shownEnds(link.kind, link.from, link.to),
      head = createSvg("tspan");
    head.textContent = t(
      link.kind === "related" ? "ui.relation_label_full_related_0_1_2" : "ui.relation_label_full_0_1_2",
      name,
      titleOf(ends.from),
      titleOf(ends.to)
    );
    if (at) head.setAttribute("x", String(at.x));
    label.appendChild(head);
    if (link.description) {
      const note = createSvg("tspan"),
        chars = Array.from(link.description);
      note.textContent =
        chars.length > RELATION_LABEL_NOTE_MAX
          ? `${chars.slice(0, RELATION_LABEL_NOTE_MAX).join("")}…`
          : link.description;
      if (at) note.setAttribute("x", String(at.x));
      note.setAttribute("dy", "1.3em");
      label.appendChild(note);
    }
  }
  placeRelationLabel(key: string, point: { x: number; y: number }): void {
    this.relationLabelAt.set(key, point);
    const label = this.relationLabelEls.get(key);
    if (!label) return;
    label.setAttribute("x", String(point.x));
    label.setAttribute("y", String(point.y));
    // The tspans of an expanded label carry their own x; they follow the line.
    for (const part of Array.from(label.children)) part.setAttribute("x", String(point.x));
  }
  /**
   * Repaints the relation highlights from the current state, without touching the DOM structure: with topics selected
   * (single or multiple), the semantic lines touching them are `is-related` and the rest `is-dimmed` (parent-child
   * edges stay as they are); the selected (or panel-previewed) line is `is-selected` and shows its name, as does a
   * hovered line; both end cards get `is-relation-end`.
   */
  syncRelationClasses(): void {
    const chosen = new Set(this.selection.state.multiSelected);
    if (this.selection.state.selected) chosen.add(this.selection.state.selected);
    const ends = new Set<string>();
    // A card that is gone cannot stay hovered (mouseleave never comes for a removed card).
    if (this.hoverTopic && !this.mapCanvas.cardEls.has(this.hoverTopic)) this.hoverTopic = null;
    if (
      this.imageAnchors.hoverAnchor &&
      this.imageAnchors.anchorDots.get(this.imageAnchors.hoverAnchor)?.isConnected === false
    )
      this.imageAnchors.hoverAnchor = null;
    // Anchor lines are emphasised by a selected, hovered or focused card and by a hovered or focused anchor; topic lines by the selection only.
    const aimed = new Set(chosen);
    if (this.hoverTopic) aimed.add(this.hoverTopic);
    const anchorsOn = new Set<string>();
    // A picture's own lines never fade while its root topic (the title bar) is selected or hovered: they are its parts' lines.
    const ownRootAimed = new Set<string>();
    for (const [rootId, image] of this.mapLayout.rootsOf()) if (aimed.has(rootId)) ownRootAimed.add(image.id);
    for (const [key, path] of this.relationEls) {
      const anchored = this.anchorLinks.get(key);
      const [fromId, toId] = anchored ? [anchored.topicId, anchored.topicId] : key.split("\u0000");
      const related =
          chosen.has(fromId) ||
          chosen.has(toId) ||
          (!!anchored && this.imageAnchors.hoverAnchor === `${anchored.imageId}\u0000${anchored.anchorId}`),
        active = key === this.selection.state.selectedRelation || key === this.previewRelation;
      if (anchored) {
        const on =
          aimed.has(anchored.topicId) ||
          this.imageAnchors.hoverAnchor === `${anchored.imageId}\u0000${anchored.anchorId}`;
        if (on) anchorsOn.add(`${anchored.imageId}\u0000${anchored.anchorId}`);
        path.toggleClass("is-related", on);
        path.toggleClass(
          "is-dimmed",
          (aimed.size > 0 || !!this.imageAnchors.hoverAnchor) && !on && !ownRootAimed.has(anchored.imageId)
        );
      } else {
        path.toggleClass("is-related", related);
        path.toggleClass("is-dimmed", chosen.size > 0 && !related);
      }
      path.toggleClass("is-selected", active);
      const expanded = active || key === this.hoverRelation;
      this.relationLabelEls.get(key)?.toggleClass("is-expanded", expanded);
      if (this.relationExpanded.has(key) !== expanded || !this.relationPainted.has(key)) {
        this.paintRelationLabel(key, expanded);
        this.relationPainted.add(key);
        if (expanded) this.relationExpanded.add(key);
        else this.relationExpanded.delete(key);
      }
      if (active) {
        ends.add(fromId);
        ends.add(toId);
      }
    }
    for (const [ref, dot] of this.imageAnchors.anchorDots) {
      if (dot.isConnected === false) this.imageAnchors.anchorDots.delete(ref);
      else dot.toggleClass("is-related", anchorsOn.has(ref));
    }
    for (const id of new Set([...this.relationEndIds, ...ends]))
      this.mapCanvas.cardEls.get(id)?.toggleClass("is-relation-end", ends.has(id));
    this.relationEndIds = ends;
  }
  /** A panel row stands for its line: focusing it selects the line, hovering previews it with the same highlight and name. */
  bindRelationRow(row: HTMLElement, link: TopicRelation, ariaLabel: string, key = relationIdentity(link)): void {
    row.tabIndex = 0;
    row.setAttr("role", "group");
    row.setAttr("aria-label", ariaLabel);
    row.addEventListener("focus", () => {
      this.selection.selectRelation(key);
      this.syncRelationClasses();
    });
    row.addEventListener("blur", () => {
      this.selection.deselectRelation(key);
      this.syncRelationClasses();
    });
    row.addEventListener("mouseenter", () => {
      this.previewRelation = key;
      this.syncRelationClasses();
    });
    row.addEventListener("mouseleave", () => {
      if (this.previewRelation === key) this.previewRelation = null;
      this.syncRelationClasses();
    });
  }
}
