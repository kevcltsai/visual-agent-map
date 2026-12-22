import type { GrowingCards } from "../../core/growing-cards";
import { t } from "../../i18n";
import { CARD_WIDTH } from "../../map-graph";
import type { LayoutKind, MapLayout } from "../../map-layout";
import { growthBranch, growthCards, growthLayout, type GrowthBox, type GrowthCard } from "./growth-layout";
import { edgePathData, treeEdgePathData } from "./relation-geometry";
import { fitViewport, type CanvasInset } from "./viewport-inset";

export interface GrowingMapHost {
  layout(): MapLayout;
  insets(viewport: HTMLElement): CanvasInset;
}

/**
 * The first map while the AI writes it: every finished card stands in its place, and only the card being written moves. It is a
 * layer over the empty canvas, drawn only: no map node, nothing saved, searched, exported or undone. The real cards replace it
 * when the reply is in and checked. Titles are untrusted and go in as text.
 */
export class GrowingMap {
  private viewport: HTMLElement | null = null;
  private layer: HTMLElement | null = null;
  private stage: HTMLElement | null = null;
  private status: HTMLElement | null = null;
  private edges: HTMLElement | null = null;
  private branch = "";
  private readonly cards = new Map<string, HTMLElement>();

  constructor(private readonly host: GrowingMapHost) {}

  /** Draws what is written so far on `viewport`; false when there is no card to draw yet. */
  show(viewport: HTMLElement, growing: GrowingCards): boolean {
    const cards = growthCards(growing);
    if (!cards.length) {
      this.clear();
      return false;
    }
    if (this.viewport !== viewport) this.mount(viewport);
    this.paintCards(cards);
    const place = growthLayout(cards, this.host.layout(), id => this.cards.get(id)?.offsetHeight || undefined);
    for (const [id, box] of place) {
      const el = this.cards.get(id)!;
      el.style.left = `${box.x}px`;
      el.style.top = `${box.y}px`;
    }
    this.paintEdges(cards, place);
    this.fit(viewport, [...place.values()]);
    this.paintStatus(cards, growing.ended);
    return true;
  }
  clear(): void {
    if (!this.layer) return;
    this.layer.remove();
    this.viewport = this.layer = this.stage = this.status = this.edges = null;
    this.cards.clear();
    this.branch = "";
  }

  private mount(viewport: HTMLElement): void {
    this.clear();
    this.viewport = viewport;
    this.layer = viewport.createDiv("vam-growing");
    this.stage = this.layer.createDiv("vam-growing-stage");
    this.stage.setAttr("aria-hidden", "true");
    this.edges = this.stage.createDiv();
    this.status = this.layer.createDiv("vam-growing-status");
  }
  private paintCards(cards: readonly GrowthCard[]): void {
    const now = new Set(cards.map(card => card.id));
    for (const [id, el] of this.cards)
      if (!now.has(id)) {
        el.remove();
        this.cards.delete(id);
      }
    for (const card of cards) {
      let el = this.cards.get(card.id);
      if (!el) {
        el = this.stage!.createDiv("vam-growing-card");
        el.style.width = `${CARD_WIDTH}px`;
        this.cards.set(card.id, el);
      }
      const text = JSON.stringify([card.title, card.summary, card.writing]);
      if (el.dataset.text === text) continue;
      el.dataset.text = text;
      el.toggleClass("is-writing", card.writing);
      el.empty();
      el.createDiv({ cls: "vam-growing-title", text: card.title });
      if (card.summary) el.createDiv({ cls: "vam-growing-summary", text: card.summary });
      if (card.writing) el.createSpan("vam-growing-spinner");
    }
  }
  private paintEdges(cards: readonly GrowthCard[], place: ReadonlyMap<string, GrowthBox>): void {
    const { direction } = this.host.layout();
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
    this.edges!.empty();
    this.edges!.appendChild(svg);
  }
  private fit(viewport: HTMLElement, boxes: readonly GrowthBox[]): void {
    const bounds = {
      minX: Math.min(...boxes.map(box => box.x)),
      minY: Math.min(...boxes.map(box => box.y)),
      maxX: Math.max(...boxes.map(box => box.x + box.width)),
      maxY: Math.max(...boxes.map(box => box.y + box.height))
    };
    const size = { width: viewport.clientWidth, height: viewport.clientHeight };
    const root = boxes[0];
    const view = fitViewport(bounds, size, this.host.insets(viewport), 1, {
      x: root.x + root.width / 2,
      y: root.y + root.height / 2
    });
    this.stage!.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
  }
  private paintStatus(cards: readonly GrowthCard[], ended: boolean): void {
    const done = cards.filter(card => !card.writing).length;
    // Between two cards the last branch stays, so the line does not flicker.
    this.branch = growthBranch(cards) || this.branch;
    const text = ended
      ? t("ui.map_growing_done_0", done)
      : this.branch
        ? t("ui.map_growing_0_1", done, this.branch)
        : "";
    this.status!.toggleClass("is-empty", !text);
    if (this.status!.textContent !== text) this.status!.setText(text);
  }
}

/** The line a real card would get: a balanced map's left half is drawn like a map that grows left. */
function linePath(a: GrowthBox, b: GrowthBox, direction: LayoutKind, depth: number): string {
  if (direction === "balanced")
    return treeEdgePathData(a, b, b.x + b.width / 2 < a.x + a.width / 2 ? "left" : "right", depth);
  if (direction === "right") return edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2);
  return treeEdgePathData(a, b, direction, depth);
}
