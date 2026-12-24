// What of the map's own drawing steps back while 逐層看 shows a tree: it stays in place and measured, only unseen. Everything that
// belongs to no such tree (a book tree, a picture, loose text) stays as it is.
import type { BoundaryItem, CanvasItem, SummaryItem } from "../canvas-items";
import type { MapCanvas } from "../map-canvas";

const HIDDEN = "is-in-levels";
/** The knowledge references drawn beside their cards (knowledge-ref-layer.ts). */
export interface RefCards {
  refCardEls: ReadonlyMap<string, { el: HTMLElement; parentId: string }>;
  refConnectorEls: ReadonlyMap<string, SVGElement>;
}

export function hideOriginalCards(canvas: MapCanvas, holds: (id: string) => boolean): void {
  for (const [id, card] of canvas.cardEls) card.toggleClass(HIDDEN, holds(id));
}
export function hideOriginals(
  canvas: MapCanvas,
  items: readonly CanvasItem[],
  holds: (id: string) => boolean,
  lines: { spineEls: ReadonlyMap<string, SVGElement>; refs: RefCards }
): void {
  const { stageEl, edgesEl } = canvas;
  if (!stageEl || !edgesEl) return;
  hideOriginalCards(canvas, holds);
  for (const [id, text] of canvas.textEls) text.toggleClass(HIDDEN, holds(id));
  for (const [id, zone] of canvas.zoneEls) zone.rect.parentElement?.toggleClass("is-levels", holds(id));
  const members = new Map<string, readonly string[]>();
  for (const item of items)
    if (item.kind === "boundary" || item.kind === "summary") {
      const { id, members: of } = item as BoundaryItem | SummaryItem;
      members.set(id, of);
    }
  for (const el of Array.from(stageEl.querySelectorAll<HTMLElement>("[data-item-id]")))
    if (members.has(el.dataset.itemId!)) el.toggleClass(HIDDEN, members.get(el.dataset.itemId!)!.some(holds));
  // A line is kept only when all it joins is kept: the rest (relations, brackets) belongs to the cards that stepped back.
  const kept = new Set<Element>();
  for (const [key, line] of canvas.edgeEls) if (!key.split("\u0000").some(holds)) kept.add(line);
  for (const [id, line] of canvas.partLineEls) if (!holds(id)) kept.add(line.path);
  for (const [id, line] of lines.spineEls) if (!holds(id)) kept.add(line);
  for (const [id, { el, parentId }] of lines.refs.refCardEls) {
    el.toggleClass(HIDDEN, holds(parentId));
    const line = lines.refs.refConnectorEls.get(id);
    if (line && !holds(parentId)) kept.add(line);
  }
  for (const line of Array.from(edgesEl.children))
    (line as SVGElement).classList.toggle(HIDDEN, line.tagName !== "defs" && !kept.has(line));
}
