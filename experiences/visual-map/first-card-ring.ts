/**
 * The purple ring around the first card of a new map (beginner tips, step 1a). It is independent of the tip's sentence: to take
 * the ring out, delete this file, its call in card-body.ts, `ringedCardId` and the `.vam-first-card-ring` rules, and change the
 * sentence `ui.guide_first_card`, which names the ring.
 */
const RING = "vam-first-card-ring";
/** Draws the ring on a card that has none yet. */
export function paintFirstCardRing(card: HTMLElement): void {
  if (!card.querySelector(`.${RING}`)) card.createSpan({ cls: RING, attr: { "aria-hidden": "true" } });
}
export function removeFirstCardRing(viewEl: HTMLElement): void {
  viewEl.querySelectorAll(`.${RING}`).forEach(ring => ring.remove());
}
