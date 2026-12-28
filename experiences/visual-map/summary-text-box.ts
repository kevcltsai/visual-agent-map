// Where the words of a drawn summary bracket stand on the stage. For the map and the exported page alike.
import { summaryTextBox, type BracketRect } from "./summary-bracket-geometry";

/** The side's CSS transform is applied by hand: reading the place on screen would need the camera taken out again. */
export function bracketTextBox(el: HTMLElement): BracketRect | null {
  const text = el.querySelector<HTMLElement>(".vam-summary-text");
  const side = (["right", "left", "down", "up"] as const).find(each => el.classList.contains(`is-side-${each}`));
  if (!text || !side) return null;
  const label = { x: parseFloat(text.style.left), y: parseFloat(text.style.top) };
  if (!Number.isFinite(label.x) || !Number.isFinite(label.y)) return null;
  return summaryTextBox(side, label, text.offsetWidth, text.offsetHeight);
}

/** Those boxes by the tree they belong to: a tree's area takes them in, so what stands beside the area (its bookmarks) covers no words. */
export function bracketsOfTrees(
  brackets: Iterable<HTMLElement>,
  /** A card of the bracket's tree. */
  cardOf: (bracketId: string) => string | undefined
): (ids: readonly string[]) => BracketRect[] {
  const boxes = Array.from(brackets, el => ({ card: cardOf(el.dataset.itemId ?? ""), box: bracketTextBox(el) }));
  return ids => {
    const own = new Set(boxes.length ? ids : []);
    return boxes.flatMap(({ card, box }) => (box && card !== undefined && own.has(card) ? [box] : []));
  };
}
