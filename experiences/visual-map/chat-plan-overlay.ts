import { movedPaths } from "../../core/moved-paths";
import { t } from "../../i18n";
import { CARD_HEIGHT_MIN, CARD_WIDTH } from "../../map-graph";
import { layoutOf, resolveLayout, type PushHints } from "../../map-layout";
import type { MapDocument, MapNode } from "../../map-model";
import { findAnnotatedImage, isImage2dAnchor, type AnnotatedImageItem } from "./canvas-items";
import { planGhostLayout, type PlanGhostEdge, type PlanGhostRelation, type PlanGhostSpec } from "./chat-plan-preview";
import { imageRoots } from "./image-root";
import type { LevelView } from "./levels/level-view";
import type { MapSession } from "./session/map-session";

export interface PlanPreviewState {
  token: number;
  anchors: { imageId: string; x: number; y: number; note: string }[];
  cards?: PlanGhostSpec[];
  relations?: PlanGhostRelation[];
  moves?: { imageId: string; anchorId: string; x: number; y: number; imageRef?: string }[];
}

export interface PlanPreviewHost {
  session: MapSession;
  /** The token of the plan that is current; a preview with another one is not drawn. */
  planToken(): number;
  stage(): HTMLElement | null;
  cardEls(): ReadonlyMap<string, HTMLElement>;
  imageEls(): ReadonlyMap<string, HTMLElement>;
  shownCards(): MapNode[];
  /** 逐層看 draws the plan's cards of its own trees itself; the rest is drawn here, clear of those trees. */
  levels(): Pick<LevelView, "holds" | "boxes" | "planChanged">;
  pushHints(map: MapDocument): PushHints;
}

/**
 * The preview of the chat plan that waits for the user's yes, drawn on the canvas: the anchors it would place or move as dashed
 * dots on their pictures, and the cards and links it would make as dashed cards. It holds the preview; drawn only, never in
 * map.nodes, the file or the history. The layout of the dashed cards is chat-plan-preview.ts.
 */
export class PlanPreview {
  /** What the pending plan would draw, or null; it only counts while its token is the plan's current one. */
  current: PlanPreviewState | null = null;

  constructor(private readonly host: PlanPreviewHost) {}

  /** Holds what the plan waiting for a yes would draw (nothing when it would draw nothing) and draws it. */
  show(
    token: number,
    anchors: PlanPreviewState["anchors"],
    cards: PlanGhostSpec[],
    relations: PlanGhostRelation[] = [],
    moves: NonNullable<PlanPreviewState["moves"]> = []
  ): void {
    this.current =
      anchors.length || cards.length || relations.length || moves.length
        ? {
            token,
            anchors,
            ...(cards.length ? { cards } : {}),
            ...(relations.length ? { relations } : {}),
            ...(moves.length ? { moves } : {})
          }
        : null;
    this.repaint();
  }
  private repaint(): void {
    this.syncImages();
    this.paintGhosts();
    this.host.levels().planChanged();
  }
  /** The anchors the pending plan would place on this image (none once the plan is settled or replaced). */
  private anchorsOf(imageId: string): { x: number; y: number; note: string }[] {
    const preview = this.current;
    if (!preview || preview.token !== this.host.planToken()) return [];
    return preview.anchors.filter(a => a.imageId === imageId && Number.isFinite(a.x) && Number.isFinite(a.y));
  }
  /**
   * The anchors the pending plan would move on this image: only those still on the picture with a 2D position (an anchor deleted
   * since is not drawn), each with where it is now.
   */
  private movesOf(image: AnnotatedImageItem): { x: number; y: number; from: { x: number; y: number } }[] {
    const preview = this.current;
    if (!preview?.moves || preview.token !== this.host.planToken()) return [];
    return preview.moves.flatMap(move => {
      if (move.imageId !== image.id || !Number.isFinite(move.x) || !Number.isFinite(move.y)) return [];
      // The same check Apply makes: another file under the same id is stale, so nothing is drawn.
      if (move.imageRef !== undefined && !movedPaths.same(move.imageRef, image.path)) return [];
      const anchor = image.anchors.find(entry => entry.id === move.anchorId);
      return anchor && isImage2dAnchor(anchor)
        ? [{ x: move.x, y: move.y, from: { x: anchor.at.x, y: anchor.at.y } }]
        : [];
    });
  }
  label(image: AnnotatedImageItem, name: string): string {
    const previewed = this.anchorsOf(image.id).length;
    const moved = this.movesOf(image).length;
    let label = t("ui.annotated_image_label", image.note || name);
    if (previewed) label = t("ui.annotated_image_label_preview_0_1", label, previewed);
    return moved ? t("ui.annotated_image_label_move_0_1", label, moved) : label;
  }
  /** "N anchors" (and the plan's preview count); empty when the picture has no anchor and the plan places none. */
  countText(image: AnnotatedImageItem): string {
    const previewed = this.anchorsOf(image.id).length;
    return previewed
      ? t("ui.annotated_image_anchor_count_preview_0_1", image.anchors.length, previewed)
      : image.anchors.length
        ? t("ui.annotated_image_anchor_count", image.anchors.length)
        : "";
  }
  /**
   * Draws the plan's anchors as dashed dots on one annotated image, replacing what was drawn before. The dots are fixed spans
   * placed by numbers only; the note is untrusted and never reaches the page (the plan card shows it as text).
   */
  paintImage(el: HTMLElement, image: AnnotatedImageItem, name: string): void {
    for (const old of Array.from(el.querySelectorAll(".is-preview"))) old.remove();
    for (const old of Array.from(el.querySelectorAll(".vam-anchor-preview-note"))) old.remove();
    for (const old of Array.from(el.querySelectorAll(".vam-anchor-move-link"))) old.remove();
    const preview = this.anchorsOf(image.id);
    const moves = this.movesOf(image);
    el.querySelector(".vam-annotated-count")?.setText(this.countText(image));
    // An image root's card carries the count instead of the old bar.
    const map = this.host.session.map;
    const rootId = map ? imageRoots(map.canvasItems ?? [], map.nodes).get(image.id) : undefined;
    if (rootId !== undefined)
      this.host.cardEls().get(rootId)?.querySelector(".vam-annotated-count")?.setText(this.countText(image));
    el.setAttr("aria-label", this.label(image, name));
    if (!preview.length && !moves.length) return;
    // Numbers only, clamped to the picture.
    const pct = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 1e6) / 1e4;
    for (const point of preview) {
      const dot = el.createSpan("vam-anchor is-preview");
      dot.setAttr("aria-hidden", "true");
      dot.style.left = `${pct(point.x)}%`;
      dot.style.top = `${pct(point.y)}%`;
    }
    for (const move of moves) {
      // A light line from where the anchor is (it stays there) to the dashed dot; the picture's own box is its 0-100 space.
      const link = el.createSpan("vam-anchor-move-link");
      link.setAttr("aria-hidden", "true");
      const svg = createSvg("svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      const line = createSvg("line");
      line.setAttribute("x1", String(pct(move.from.x)));
      line.setAttribute("y1", String(pct(move.from.y)));
      line.setAttribute("x2", String(pct(move.x)));
      line.setAttribute("y2", String(pct(move.y)));
      svg.appendChild(line);
      link.appendChild(svg);
      const dot = el.createSpan("vam-anchor is-preview is-move-target");
      dot.setAttr("aria-hidden", "true");
      dot.style.left = `${pct(move.x)}%`;
      dot.style.top = `${pct(move.y)}%`;
    }
    const note = el.createDiv("vam-anchor-preview-note");
    note.setAttr("aria-hidden", "true");
    note.setText(
      [
        preview.length ? t("ui.annotated_image_preview_note") : "",
        moves.length ? t("ui.annotated_image_move_note") : ""
      ]
        .filter(Boolean)
        .join(" ")
    );
  }
  /** Brings the dashed dots on the canvas in line with the pending plan, without a full render (so the focus stays put). */
  syncImages(): void {
    for (const [id, el] of this.host.imageEls()) {
      const image = findAnnotatedImage(this.host.session.map?.canvasItems ?? [], id);
      if (image) this.paintImage(el, image, image.path.split("/").pop() ?? image.path);
    }
  }
  /** Forgets the plan's preview (the plan was applied, cancelled, replaced or its map left) and takes the dots and dashed cards off the canvas. */
  clear(): void {
    if (!this.current) return;
    this.current = null;
    this.repaint();
  }
  /** The cards the pending plan would make; none once it is settled or replaced. */
  cards(): readonly PlanGhostSpec[] {
    return this.current?.token === this.host.planToken() ? (this.current.cards ?? []) : [];
  }
  /**
   * Draws the cards the pending plan would make as dashed cards in their own layer of the stage (V3.3 E3), replacing what was drawn
   * before. The layer is not a card, an edge or a canvas item: the export, the search, the drag and the keyboard never see it, and it
   * takes no pointer. Titles are untrusted and go in as text.
   */
  paintGhosts(): void {
    const stage = this.host.stage();
    if (!stage) return;
    for (const old of Array.from(stage.querySelectorAll(".vam-plan-ghosts"))) old.remove();
    // While dashed cards are drawn, the empty canvas's "the map will appear here" line steps aside (styles.css): it sat on them.
    stage.removeClass("has-plan-ghosts");
    const preview = this.current;
    const map = this.host.session.map;
    if (!preview || !map || preview.token !== this.host.planToken()) return;
    if (!preview.cards?.length && !preview.relations?.length) return;
    const levels = this.host.levels();
    const shown = this.host.shownCards().filter(node => !levels.holds(node.id));
    const boxes = new Map(
      shown.map(node => {
        const el = this.host.cardEls().get(node.id);
        return [
          node.id,
          {
            x: node.x,
            y: node.y,
            width: el?.offsetWidth || node.width || CARD_WIDTH,
            height: el?.offsetHeight || node.height || CARD_HEIGHT_MIN
          }
        ] as const;
      })
    );
    // A new topic stands right of everything, also of the trees 逐層看 draws.
    levels.boxes().forEach(({ x, y, w, h }, i) => boxes.set(`tree:${i}`, { x, y, width: w, height: h }));
    // The dashed cards keep clear of the cards and of each other the way new cards do (A9 local push); no card moves.
    const hints = this.host.pushHints(map);
    const layout = planGhostLayout(
      preview.cards ?? [],
      boxes,
      parentId => shown.flatMap(node => (node.parentId === parentId ? [boxes.get(node.id)!] : [])),
      preview.relations ?? [],
      {
        nodes: shown,
        boxOf: id => {
          const box = boxes.get(id);
          return hints.boxOf?.(id) ?? (box ? { dx: 0, dy: 0, w: box.width, h: box.height } : undefined);
        },
        decorations: hints.decorations ?? [],
        direction: layoutOf(map).direction,
        gap: resolveLayout(layoutOf(map)).gap
      }
    );
    if (!layout.cards.length && !layout.relations.length) return;
    const layer = stage.createDiv("vam-plan-ghosts");
    stage.addClass("has-plan-ghosts");
    layer.setAttr("aria-hidden", "true");
    // Each line is a dashed rule turned from one end to the other (plain boxes: nothing the edge layer reads).
    const rule = (edge: PlanGhostEdge, cls: string): void => {
      const dx = edge.to.x - edge.from.x,
        dy = edge.to.y - edge.from.y;
      const line = layer.createDiv(cls);
      line.style.left = `${edge.from.x}px`;
      line.style.top = `${edge.from.y}px`;
      line.style.width = `${Math.round(Math.hypot(dx, dy))}px`;
      line.style.transform = `rotate(${Math.round((Math.atan2(dy, dx) * 180 * 100) / Math.PI) / 100}deg)`;
    };
    for (const edge of layout.edges) rule(edge, "vam-plan-ghost-edge");
    for (const edge of layout.relations) rule(edge, "vam-plan-ghost-edge is-relation");
    for (const card of layout.cards) {
      const el = layer.createDiv(card.more ? "vam-plan-ghost is-more" : "vam-plan-ghost");
      el.style.left = `${card.x}px`;
      el.style.top = `${card.y}px`;
      el.style.width = `${card.width}px`;
      el.style.height = `${card.height}px`;
      el.createEl("small", { cls: "vam-plan-ghost-label", text: t("ui.map_chat_ghost_label") });
      el.createDiv({
        cls: "vam-plan-ghost-title",
        text: card.more ? t("ui.map_chat_ghost_more_0", card.more) : card.title
      });
    }
  }
}
