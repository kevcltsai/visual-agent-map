// What a layout that only pushes cards apart reads from the screen; the exported page measures its cards the same way.
import type { PushBox, PushDecoration } from "../../layouts/push";
import { descendants, type MapNode } from "../../map-graph";
import type { PushHints } from "../../map-layout";
import { effectiveSummaryRange, type CanvasItem, type SummaryItem } from "./canvas-items";

/** The parts of a map this reads. */
interface Drawn {
  nodes: MapNode[];
  canvasItems?: CanvasItem[];
  viewport?: { zoom: number };
}

/**
 * What the push needs from the screen (A9): each drawn card's box including its cover and other children, and each summary
 * bracket's reach beyond its cards, all in canvas units (screen size divided by zoom). A card or bracket that is not drawn
 * is left out, so the layout falls back to the stored size. `whole`: a card's height in whole pixels, as it is seen and held.
 */
export function pushHintsFor(
  map: Drawn,
  cardEls: Map<string, HTMLElement> | undefined,
  summaryEls: Map<string, HTMLElement> | undefined,
  whole = false
): PushHints {
  const storedZoom = map.viewport?.zoom || 1;
  // The zoom the card is really drawn at: the stored one is behind while the zoom is still moving (a wheel, a step back from a zoom tier).
  const zoomOf = (el: HTMLElement, width: number): number =>
    el.offsetWidth > 0 && width > 0 ? width / el.offsetWidth : storedZoom;
  // A view built without its drawn cards (tests, a view not painted yet) measures nothing: the layout's own sizes apply.
  const cards: Map<string, HTMLElement> = cardEls ?? new Map<string, HTMLElement>();
  const brackets: Map<string, HTMLElement> = summaryEls ?? new Map<string, HTMLElement>();
  // The push asks for the same card many times; each card is measured once (one layout read per card).
  const seen = new Map<string, PushBox | undefined>();
  const boxOf = (id: string): PushBox | undefined => {
    if (!seen.has(id)) seen.set(id, measure(id));
    return seen.get(id);
  };
  const measure = (id: string): PushBox | undefined => {
    const card = cards.get(id);
    if (!card?.isConnected) return undefined;
    const own = card.getBoundingClientRect();
    if (!own.width || !own.height) return undefined;
    const zoom = zoomOf(card, own.width);
    let left = own.left,
      top = own.top,
      right = own.right,
      bottom = whole ? own.top + card.offsetHeight * zoom : own.bottom;
    for (const part of Array.from(card.querySelectorAll<HTMLElement>(".vam-card-cover"))) {
      const rect = part.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    return {
      dx: (left - own.left) / zoom,
      dy: (top - own.top) / zoom,
      w: (right - left) / zoom,
      h: (bottom - top) / zoom
    };
  };
  const decorations: PushDecoration[] = [];
  const summaries = (map.canvasItems ?? []).filter((item): item is SummaryItem => item.kind === "summary");
  for (const item of summaries) {
    const bracket = brackets.get(item.id);
    if (!bracket?.isConnected) continue;
    // Only the cards it stands over now. One that this change moved to another place is still named by it until the brackets are put
    // right: counted in, the bracket would reach across the map and push everything in between, on and on (B68).
    const withBranches = (ids: readonly string[]): Set<string> =>
      new Set(ids.flatMap(id => [id, ...descendants(map.nodes, id)]));
    const members = withBranches(effectiveSummaryRange(item, map.nodes));
    if (!members.size) continue;
    // Measured over the cards it was drawn around, where they still stand on the screen.
    const rects = [...withBranches([...item.members, ...members])]
      .map(id => cards.get(id)?.getBoundingClientRect())
      .filter((rect): rect is DOMRect => !!rect && rect.width > 0);
    // The brace's own box is a dot at the map's origin (its line overflows it): only the line itself says where it is drawn.
    const parts = Array.from(bracket.querySelectorAll(".vam-summary-brace path, .vam-summary-text"))
      .map(part => part.getBoundingClientRect())
      .filter(rect => rect.width > 0);
    if (!rects.length || !parts.length) continue;
    const union = (list: DOMRect[]) => ({
      l: Math.min(...list.map(rect => rect.left)),
      t: Math.min(...list.map(rect => rect.top)),
      r: Math.max(...list.map(rect => rect.right)),
      b: Math.max(...list.map(rect => rect.bottom))
    });
    const sample = [...members].map(id => cards.get(id)).find(el => el?.isConnected && el.offsetWidth > 0);
    const zoom = sample ? zoomOf(sample, sample.getBoundingClientRect().width) : storedZoom;
    const cardsBox = union(rects),
      drawn = union(parts);
    decorations.push({
      members: [...members],
      pad: {
        l: Math.max(0, cardsBox.l - drawn.l) / zoom,
        t: Math.max(0, cardsBox.t - drawn.t) / zoom,
        r: Math.max(0, drawn.r - cardsBox.r) / zoom,
        b: Math.max(0, drawn.b - cardsBox.b) / zoom
      }
    });
  }
  return { boxOf, decorations };
}
