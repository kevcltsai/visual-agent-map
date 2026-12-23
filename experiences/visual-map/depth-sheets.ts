import type { CardDepth } from "../../core/card-depth";

export const SHEETS = "vam-depth-sheets";
export const SHAPE = "vam-depth-shape";

/**
 * Draws `depth` sheets of paper under a card, and takes away the ones it had. The map and the exported HTML both draw them here;
 * `first` puts an element at the front of the card (each has its own way to).
 */
export function drawSheets(card: HTMLElement, depth: CardDepth, first: (cls: string) => HTMLElement): void {
  if (card.dataset.depth)
    for (const old of Array.from(card.querySelectorAll(`:scope > .${SHEETS}, :scope > .${SHAPE}`))) old.remove();
  if (depth) card.dataset.depth = String(depth);
  else delete card.dataset.depth;
  if (!depth) return;
  // A type drawn as a shape has no frame of its own: its sheets are the same shape again.
  const shape = card.querySelector<SVGElement>(":scope > .vam-kind-shape");
  if (shape) {
    for (let sheet = depth; sheet > 0; sheet--) {
      const copy = shape.cloneNode(true) as SVGElement;
      copy.setAttribute("class", `${SHAPE} is-sheet-${sheet}`);
      card.insertBefore(copy, shape);
    }
    return;
  }
  const sheets = first(SHEETS);
  card.querySelector(":scope > .vam-done-glow")?.after(sheets);
}
