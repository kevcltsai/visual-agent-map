// Folding and unfolding one branch, as on a map that is not tidied at every fold (experiences/visual-map/layout-controls.ts toggleCollapsed).
import type { MapNode } from "../../../map-graph";
import { cardsOverlapAny, resolveLayout, type MapLayout } from "../../../map-layout";
import { ringImagesInTheWay, ringTreeIds } from "../../../map-layout-text";
import { pushAffected } from "../../../layouts/push";
import type { CanvasItem } from "../../visual-map/canvas-items";
import { carryFoldedBranches } from "../../visual-map/folded-branch";
import { pushHintsFor } from "../../visual-map/push-hints";

/** What is drawn now: the cards, the brackets beside them and the zoom they are measured at. */
export interface Drawn {
  cards: Map<string, HTMLElement>;
  bracketLayer: HTMLElement;
  view: { zoom: number };
}

/** The sizes on screen a push reads. */
export function drawnHints(nodes: MapNode[], items: CanvasItem[], { cards, bracketLayer, view }: Drawn) {
  const brackets = new Map<string, HTMLElement>();
  for (const el of Array.from(bracketLayer.querySelectorAll<HTMLElement>(".vam-summary")))
    brackets.set(el.dataset.id ?? "", el);
  return pushHintsFor({ nodes, canvasItems: items, viewport: view }, cards, brackets);
}

/** These arrangements place every card at every fold. */
export const placesWhole = ({ direction }: MapLayout): boolean =>
  direction === "radial" || direction === "timeline" || direction === "fishbone";

/** The hidden branch of a folded card goes where its card went (`before`: where the cards stood), so that it comes back beside it. */
export function carryFolded(before: readonly MapNode[], nodes: MapNode[], items: CanvasItem[]): void {
  const carried = carryFoldedBranches(before, nodes, items, ringTreeIds(before, items));
  carried?.nodes.forEach(({ x, y }, i) => Object.assign(nodes[i], { x, y }));
}

/** After covers were sized: the cards that may have grown. */
export const withCover = (cards: ReadonlyMap<string, HTMLElement>): Set<string> =>
  new Set([...cards].filter(([, card]) => card.querySelector(".vam-card-cover")).map(([id]) => id));

/**
 * The revealed cards stand where the map keeps them, and only what they cover is pushed on; a fold reveals none and moves nothing.
 * False when a card is still covered: the whole map has to be arranged.
 */
export function pushRevealed(
  nodes: MapNode[],
  items: CanvasItem[],
  revealed: ReadonlySet<string>,
  layout: MapLayout,
  heightOf: (id: string) => number | undefined,
  drawn: Drawn
): boolean {
  if (!revealed.size) return true;
  const fixed = ringTreeIds(nodes, items);
  const hints = drawnHints(nodes, items, drawn);
  const out = pushAffected(nodes, revealed, {
    fixed,
    boxOf: hints.boxOf,
    heightOf,
    decorations: hints.decorations ?? [],
    layout: { direction: layout.direction, gap: resolveLayout(layout).gap },
    settleMoving: true,
    room: 0
  });
  const before = nodes.map(node => ({ ...node }));
  out.nodes.forEach(({ x, y }, i) => Object.assign(nodes[i], { x, y }));
  carryFolded(before, nodes, items);
  return !cardsOverlapAny(nodes, revealed, heightOf);
}

/** Whether a drawn card stands on another card or on a ring's picture: the map's one conditional second pass. */
export function drawnCovered(
  nodes: MapNode[],
  items: CanvasItem[],
  drawn: ReadonlySet<string>,
  heightOf: (id: string) => number | undefined,
  widthOf: (id: string) => number | undefined
): boolean {
  if (cardsOverlapAny(nodes, drawn, heightOf)) return true;
  const images = new Set(items.filter(item => item.kind !== "text").map(item => String(item.id)));
  return ringImagesInTheWay(nodes, items, heightOf, widthOf, { cards: drawn, images }).size > 0;
}

/** Remembers where everything stands and gives back what puts it there again. */
export function rememberPlaces(...lists: (readonly object[])[]): () => void {
  const kept = lists.flatMap(list => list.map(item => [item, { ...item }] as const));
  return () => kept.forEach(([item, was]) => Object.assign(item, was));
}
