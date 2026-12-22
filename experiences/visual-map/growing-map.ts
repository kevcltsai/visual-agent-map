import type { GrowingCards } from "../../core/growing-cards";
import { t } from "../../i18n";
import { CARD_WIDTH } from "../../map-graph";
import type { LayoutKind, MapLayout } from "../../map-layout";
import {
  foldedGrowth,
  foldedLayout,
  growthBranch,
  growthCards,
  growthLayout,
  type GrowthBox,
  type GrowthCard
} from "./growth-layout";
import { edgePathData, treeEdgePathData } from "./relation-geometry";
import { fitViewport, READABLE_ZOOM, type CanvasInsets, type MapViewport } from "./viewport-inset";

export interface GrowingMapHost {
  layout(): MapLayout;
  insets(viewport: HTMLElement): CanvasInsets;
  /** Where the zoom controls start, from the left of the canvas; the status line stays clear of them. */
  controlsLeft(viewport: HTMLElement): number;
}
/** The room the status line needs beside the zoom controls, and the height it takes when it has to stand above them. */
const STATUS_MIN_WIDTH = 300;
const STATUS_HEIGHT = 44;
/** What is on the canvas now; made anew for each viewport. */
interface Drawing {
  viewport: HTMLElement;
  layer: HTMLElement;
  status: HTMLElement;
  stage: HTMLElement;
  lines: HTMLElement;
  statusText: HTMLElement;
  /** Turns while no card does and the reply is not over. */
  ending: HTMLElement;
  cards: Map<string, HTMLElement>;
  /** Where the middle of each card stood when the lines were last drawn. */
  middles: Map<string, { x: number; y: number }>;
  /** The first-level card whose branch is being written, or was last. */
  branch: GrowthCard | null;
  /** The map grew too big to read whole: a branch closes when the next one starts. */
  folding: boolean;
}

/**
 * The first map while the AI writes it: every finished card stands in its place, and only the card being written turns. It is a
 * layer over the empty canvas, drawn only: no map node, nothing saved, searched, exported or undone. The real cards replace it
 * when the reply is in and checked. Titles are untrusted and go in as text.
 */
export class GrowingMap {
  private drawing: Drawing | null = null;

  constructor(private readonly host: GrowingMapHost) {}

  /** Draws what is written so far on `viewport`; false when there is no card to draw yet. */
  show(viewport: HTMLElement, growing: GrowingCards): boolean {
    const all = growthCards(growing);
    if (!all.length) {
      this.clear();
      return false;
    }
    if (this.drawing?.viewport !== viewport) this.mount(viewport);
    const now = this.drawing!;
    // Between two cards the last branch stays open, so nothing flickers.
    now.branch = growthBranch(all) ?? now.branch;
    if (!now.folding) now.folding = this.draw(now, all, new Map()) < READABLE_ZOOM;
    if (now.folding) {
      const { cards, under } = foldedGrowth(all, growing.ended ? null : (now.branch?.id ?? null));
      this.draw(now, cards, under);
    }
    this.paintStatus(now, all, growing.ended);
    return true;
  }
  clear(): void {
    this.drawing?.layer.remove();
    this.drawing = null;
  }

  private mount(viewport: HTMLElement): void {
    this.clear();
    const layer = viewport.createDiv("vam-growing");
    const stage = layer.createDiv("vam-growing-stage");
    stage.setAttr("aria-hidden", "true");
    const status = layer.createDiv("vam-growing-status");
    this.drawing = {
      viewport,
      layer,
      status,
      stage,
      lines: stage.createDiv("vam-growing-lines"),
      statusText: status.createSpan("vam-growing-status-text"),
      ending: status.createSpan("vam-growing-spinner"),
      cards: new Map(),
      middles: new Map(),
      branch: null,
      folding: false
    };
  }
  /** Draws these cards and frames them; returns the zoom that shows them all. */
  private draw(now: Drawing, cards: readonly GrowthCard[], under: ReadonlyMap<string, number>): number {
    this.paintCards(now, cards, under);
    const layout = this.host.layout();
    const arrange = now.folding ? foldedLayout : growthLayout;
    const place = arrange(cards, layout, id => now.cards.get(id)?.offsetHeight || undefined, now.branch?.id ?? null);
    let moved = false;
    for (const [id, box] of place) {
      const { style } = now.cards.get(id)!;
      const [left, top] = [`${box.x}px`, `${box.y}px`];
      const [middle, before] = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }, now.middles.get(id)];
      // A new card is just there; one that has to make room glides (styles.css), and the lines come back when it has.
      if (before && Math.hypot(middle.x - before.x, middle.y - before.y) > 1) moved = true;
      now.middles.set(id, middle);
      Object.assign(style, { left, top });
    }
    if (moved) {
      now.lines.remove();
      now.lines = now.stage.createDiv("vam-growing-lines");
    }
    this.paintEdges(now.lines, cards, place, layout.direction);
    const boxes = [...place.values()];
    // The column a branch opens in is in the frame from the first title to the last card, so the map does not slide to and fro.
    const [root, first] = [
      place.get(cards[0].id),
      place.get(cards.find(card => card.parentId === cards[0].id)?.id ?? "")
    ];
    if (root && first && (layout.direction === "right" || layout.direction === "left"))
      boxes.push({ ...first, x: 2 * first.x - root.x });
    // Where the AI writes: its first-level card, the column beside it and what stands there.
    const branch = place.get(now.branch?.id ?? "");
    const near = branch && root ? [branch, { ...branch, x: 2 * branch.x - root.x }] : [];
    for (const card of cards)
      if ((card.writing || card.parentId === now.branch?.id) && place.has(card.id)) near.push(place.get(card.id)!);
    return this.fit(now, boxes, near);
  }
  private paintCards(now: Drawing, cards: readonly GrowthCard[], under: ReadonlyMap<string, number>): void {
    const shown = new Set(cards.map(card => card.id));
    for (const [id, el] of now.cards)
      if (!shown.has(id)) {
        el.remove();
        now.cards.delete(id);
        now.middles.delete(id);
      }
    for (const card of cards) {
      let el = now.cards.get(card.id);
      if (!el) {
        el = now.stage.createDiv("vam-growing-card");
        el.style.width = `${CARD_WIDTH}px`;
        now.cards.set(card.id, el);
      }
      const below = under.get(card.id);
      const text = JSON.stringify([card.title, card.summary, card.writing, card.waiting, below]);
      if (el.dataset.text === text) continue;
      el.dataset.text = text;
      el.toggleClass("is-writing", card.writing);
      el.toggleClass("is-waiting", card.waiting);
      el.empty();
      el.createDiv({ cls: "vam-growing-title", text: card.title });
      if (card.summary) el.createDiv({ cls: "vam-growing-summary", text: card.summary });
      if (below) el.createDiv({ cls: "vam-growing-under", text: t("ui.map_growing_under_0", below) });
      if (card.writing) el.createSpan("vam-growing-spinner");
    }
  }
  private paintEdges(
    lines: HTMLElement,
    cards: readonly GrowthCard[],
    place: ReadonlyMap<string, GrowthBox>,
    direction: LayoutKind
  ): void {
    const depth = new Map<string, number>();
    const svg = createSvg("svg");
    svg.addClass("vam-growing-edges");
    for (const card of cards) {
      const level = card.parentId ? (depth.get(card.parentId) ?? 0) + 1 : 0;
      depth.set(card.id, level);
      const a = card.parentId ? place.get(card.parentId) : undefined;
      const b = place.get(card.id);
      if (!a || !b) continue;
      const line = createSvg("path");
      line.setAttribute("d", linePath(a, b, direction, level));
      if (card.writing) line.addClass("is-writing");
      svg.appendChild(line);
    }
    lines.empty();
    lines.appendChild(svg);
  }
  /** Shows all `boxes`; on a canvas where that is too small to read, only what is `near` the card being written. */
  private fit(now: Drawing, boxes: readonly GrowthBox[], near: readonly GrowthBox[]): number {
    const size = { width: now.viewport.clientWidth, height: now.viewport.clientHeight };
    const insets = this.host.insets(now.viewport);
    const line = this.placeStatus(now, size.width, insets);
    const frame = (shown: readonly GrowthBox[], maxZoom: number, minZoom?: number): MapViewport => {
      const [root] = shown;
      const middle = { x: root.x + root.width / 2, y: root.y + root.height / 2 };
      return fitViewport(boundsOf(shown), size, { ...insets, bottom: insets.bottom + line }, maxZoom, middle, minZoom);
    };
    const whole = frame(boxes, 1);
    const view = whole.zoom >= READABLE_ZOOM ? whole : frame(near.length ? near : boxes, READABLE_ZOOM, READABLE_ZOOM);
    now.stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    return whole.zoom;
  }
  /** Beside the zoom controls, or above them on a narrow canvas; returns the height it takes from the map there. */
  private placeStatus(now: Drawing, width: number, insets: CanvasInsets): number {
    const right = Math.min(width, this.host.controlsLeft(now.viewport));
    const beside = right - insets.left >= STATUS_MIN_WIDTH;
    const { style } = now.status;
    style.left = `${insets.left}px`;
    style.right = `${beside ? width - right : 0}px`;
    style.bottom = `${beside ? 20 : insets.bottom + 4}px`;
    return beside ? 0 : STATUS_HEIGHT;
  }
  private paintStatus(now: Drawing, cards: readonly GrowthCard[], ended: boolean): void {
    const done = cards.filter(card => !card.writing && !card.waiting).length;
    const text = ended
      ? t("ui.map_growing_done_0", done)
      : now.branch
        ? t("ui.map_growing_0_1", done, now.branch.title)
        : t(cards.some(card => card.waiting) ? "ui.map_growing_listed" : "ui.map_growing_first");
    if (now.statusText.textContent !== text) now.statusText.setText(text);
    now.ending.toggleClass(
      "is-off",
      cards.some(card => card.writing)
    );
  }
}

function boundsOf(boxes: readonly GrowthBox[]): { minX: number; minY: number; maxX: number; maxY: number } {
  return {
    minX: Math.min(...boxes.map(box => box.x)),
    minY: Math.min(...boxes.map(box => box.y)),
    maxX: Math.max(...boxes.map(box => box.x + box.width)),
    maxY: Math.max(...boxes.map(box => box.y + box.height))
  };
}

/** The line a real card would get: a balanced map's left half is drawn like a map that grows left. */
function linePath(a: GrowthBox, b: GrowthBox, direction: LayoutKind, depth: number): string {
  if (direction === "balanced")
    return treeEdgePathData(a, b, b.x + b.width / 2 < a.x + a.width / 2 ? "left" : "right", depth);
  if (direction === "right") return edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2);
  return treeEdgePathData(a, b, direction, depth);
}
