import type { GrowingCards } from "../../core/growing-cards";
import { t } from "../../i18n";
import { CARD_WIDTH } from "../../map-graph";
import type { LayoutKind, MapLayout } from "../../map-layout";
import {
  foldedGrowth,
  growthBranch,
  growthCards,
  growthLayout,
  type GrowthBox,
  type GrowthCard
} from "./growth-layout";
import { edgePathData, treeEdgePathData } from "./relation-geometry";
import { fitViewport, READABLE_ZOOM, type CanvasInset } from "./viewport-inset";

export interface GrowingMapHost {
  layout(): MapLayout;
  insets(viewport: HTMLElement): CanvasInset;
}
/** What is on the canvas now; made anew for each viewport. */
interface Drawing {
  viewport: HTMLElement;
  layer: HTMLElement;
  stage: HTMLElement;
  lines: HTMLElement;
  statusText: HTMLElement;
  /** Turns while no card does and the reply is not over. */
  ending: HTMLElement;
  cards: Map<string, HTMLElement>;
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
      stage,
      lines: stage.createDiv("vam-growing-lines"),
      statusText: status.createSpan("vam-growing-status-text"),
      ending: status.createSpan("vam-growing-spinner"),
      cards: new Map(),
      branch: null,
      folding: false
    };
  }
  /** Draws these cards and frames them; returns the zoom that shows them all. */
  private draw(now: Drawing, cards: readonly GrowthCard[], under: ReadonlyMap<string, number>): number {
    this.paintCards(now, cards, under);
    const layout = this.host.layout();
    const place = growthLayout(cards, layout, id => now.cards.get(id)?.offsetHeight || undefined, now.branch?.id);
    let moved = false;
    for (const [id, box] of place) {
      const { style } = now.cards.get(id)!;
      const [left, top] = [`${box.x}px`, `${box.y}px`];
      // A new card is just there; one that has to make room glides (styles.css), and the lines come back when it has.
      if (id !== cards.at(-1)?.id && style.top && (style.left !== left || style.top !== top)) moved = true;
      Object.assign(style, { left, top });
    }
    if (moved) {
      now.lines.remove();
      now.lines = now.stage.createDiv("vam-growing-lines");
    }
    this.paintEdges(now.lines, cards, place, layout.direction);
    return this.fit(now, [...place.values()]);
  }
  private paintCards(now: Drawing, cards: readonly GrowthCard[], under: ReadonlyMap<string, number>): void {
    const shown = new Set(cards.map(card => card.id));
    for (const [id, el] of now.cards)
      if (!shown.has(id)) {
        el.remove();
        now.cards.delete(id);
      }
    for (const card of cards) {
      let el = now.cards.get(card.id);
      if (!el) {
        el = now.stage.createDiv("vam-growing-card");
        el.style.width = `${CARD_WIDTH}px`;
        now.cards.set(card.id, el);
      }
      const below = under.get(card.id);
      const text = JSON.stringify([card.title, card.summary, card.writing, below]);
      if (el.dataset.text === text) continue;
      el.dataset.text = text;
      el.toggleClass("is-writing", card.writing);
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
  private fit(now: Drawing, boxes: readonly GrowthBox[]): number {
    const bounds = {
      minX: Math.min(...boxes.map(box => box.x)),
      minY: Math.min(...boxes.map(box => box.y)),
      maxX: Math.max(...boxes.map(box => box.x + box.width)),
      maxY: Math.max(...boxes.map(box => box.y + box.height))
    };
    const size = { width: now.viewport.clientWidth, height: now.viewport.clientHeight };
    const root = boxes[0];
    const view = fitViewport(bounds, size, this.host.insets(now.viewport), 1, {
      x: root.x + root.width / 2,
      y: root.y + root.height / 2
    });
    now.stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    return view.zoom;
  }
  private paintStatus(now: Drawing, cards: readonly GrowthCard[], ended: boolean): void {
    const done = cards.filter(card => !card.writing).length;
    const text = ended
      ? t("ui.map_growing_done_0", done)
      : now.branch
        ? t("ui.map_growing_0_1", done, now.branch.title)
        : t("ui.map_growing_first");
    if (now.statusText.textContent !== text) now.statusText.setText(text);
    now.ending.toggleClass("is-off", !ended);
  }
}

/** The line a real card would get: a balanced map's left half is drawn like a map that grows left. */
function linePath(a: GrowthBox, b: GrowthBox, direction: LayoutKind, depth: number): string {
  if (direction === "balanced")
    return treeEdgePathData(a, b, b.x + b.width / 2 < a.x + a.width / 2 ? "left" : "right", depth);
  if (direction === "right") return edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2);
  return treeEdgePathData(a, b, direction, depth);
}
