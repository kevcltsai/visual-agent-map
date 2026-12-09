import { descendants, type MapDocument } from "../../map-model";
import type { PushHints } from "../../map-layout";
import type { PushBox, PushDecoration } from "../../layouts/push";
import type { SummaryItem } from "./canvas-items";

/**
 * Measures the rendered cards and summary brackets for collision-aware layout.
 * Measurements are returned in canvas units so the layout stays independent of zoom.
 */
export function pushHintsFor(
  map: MapDocument,
  cardEls: Map<string, HTMLElement> | undefined,
  summaryEls: Map<string, HTMLElement> | undefined
): PushHints {
  const zoom = map.viewport?.zoom || 1;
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
    let left = own.left,
      top = own.top,
      right = own.right,
      bottom = own.bottom;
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
    const members = new Set<string>();
    for (const id of item.members) {
      members.add(id);
      for (const below of descendants(map.nodes, id)) members.add(below);
    }
    const rects = [...members]
      .map(id => {
        const card = cards.get(id);
        return card?.isConnected ? card.getBoundingClientRect() : undefined;
      })
      .filter((rect): rect is DOMRect => !!rect && rect.width > 0 && rect.height > 0);
    const parts = Array.from(bracket.children)
      .map(child => child.getBoundingClientRect())
      .filter(rect => rect.width > 0);
    if (!rects.length || !parts.length) continue;
    const union = (list: DOMRect[]) => ({
      l: Math.min(...list.map(rect => rect.left)),
      t: Math.min(...list.map(rect => rect.top)),
      r: Math.max(...list.map(rect => rect.right)),
      b: Math.max(...list.map(rect => rect.bottom))
    });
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
