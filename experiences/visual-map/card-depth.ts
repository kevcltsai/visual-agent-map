import { cardDepth, type CardDepth } from "../../core/card-depth";
import type { Note } from "../../repository";

const SHEETS = "vam-depth-sheets";
const SHAPE = "vam-depth-shape";

/**
 * How much there is to read in a card, as sheets of paper under it: none, one or two (core/card-depth.ts). The card itself, its
 * fill and its 可信度 frame stay as they are. Safe to call again: the sheets are replaced.
 */
export function paintCardDepth(card: HTMLElement, note: Note | undefined): CardDepth {
  const depth = cardDepth(note);
  if (depth) card.dataset.depth = String(depth);
  else delete card.dataset.depth;
  for (const old of Array.from(card.querySelectorAll(`:scope > .${SHEETS}, :scope > .${SHAPE}`))) old.remove();
  if (!depth) return depth;
  // A type drawn as a shape has no frame of its own: its sheets are the same shape again.
  const shape = card.querySelector<SVGElement>(":scope > .vam-kind-shape");
  if (shape) {
    for (let sheet = depth; sheet > 0; sheet--) {
      const copy = shape.cloneNode(true) as SVGElement;
      copy.setAttribute("class", `${SHAPE} is-sheet-${sheet}`);
      card.insertBefore(copy, shape);
    }
    return depth;
  }
  const sheets = card.createDiv({ cls: SHEETS, attr: { "aria-hidden": "true" } });
  const glow = card.querySelector(":scope > .vam-done-glow");
  card.insertBefore(sheets, glow ? glow.nextSibling : card.firstChild);
  return depth;
}

/**
 * The light around a just finished card, behind the card and its sheets: their whole outline in one piece, so it follows the steps
 * of the sheets. Where the card is a shape, the outline is that shape and its sheets again.
 */
export function paintGlow(card: HTMLElement): void {
  const glow = card.createDiv({ cls: "vam-done-glow", attr: { "aria-hidden": "true" } });
  const shape = card.querySelector<SVGElement>(":scope > .vam-kind-shape");
  if (shape) {
    glow.addClass("is-shape");
    for (let sheet = Number(card.dataset.depth ?? 0); sheet >= 0; sheet--) {
      const copy = shape.cloneNode(true) as SVGElement;
      copy.setAttribute("class", sheet ? `${SHAPE} is-sheet-${sheet}` : SHAPE);
      glow.appendChild(copy);
    }
  }
  card.insertBefore(glow, card.firstChild);
}
