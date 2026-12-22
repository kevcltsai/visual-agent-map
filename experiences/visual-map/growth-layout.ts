import type { GrowingCards } from "../../core/growing-cards";
import { MAP_CHAT_NEW_PREFIX } from "../../core/steps/map-chat/step";
import { CARD_HEIGHT_MIN, CARD_WIDTH, type MapNode } from "../../map-graph";
import { arrangeMap, type MapLayout } from "../../map-layout";

/**
 * Where the cards of a first map stand while the AI is still writing them. Pure: it uses the map's own arrangement, so it works for
 * every direction a map can have. Nothing here is a map node; the real cards are made from the checked reply at the end.
 */
export interface GrowthCard {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  /** Not finished: the title may be cut or empty. At most one, always the last. */
  writing: boolean;
}
export interface GrowthBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Room kept from the start, so a new card mostly takes a place that was waiting for it and the others stand still: most first maps
 * have six first-level cards with two or three under each. A map that needs more simply grows; the final layout closes unused room.
 */
export const GROWTH_BRANCHES = 6;
export const GROWTH_CHILDREN = 3;

/** The cards to draw in writing order. The one being written has the id it keeps when done; a card under an unknown parent is left out. */
export function growthCards(growing: GrowingCards): GrowthCard[] {
  const ids = new Map<string, string>();
  const parentOf = (parentId: string): string | null | undefined => (parentId ? ids.get(parentId) : null);
  const out: GrowthCard[] = [];
  growing.cards.forEach((card, index) => {
    const parentId = parentOf(card.parentId);
    if (parentId === undefined) return;
    const id = `growing-${index}`;
    if (card.ref) ids.set(`${MAP_CHAT_NEW_PREFIX}${card.ref}`, id);
    out.push({ id, parentId, title: card.title, summary: card.summary, writing: false });
  });
  const parentId = growing.writing ? parentOf(growing.writing.parentId) : undefined;
  if (growing.writing && parentId !== undefined)
    out.push({
      id: `growing-${growing.cards.length}`,
      parentId,
      title: growing.writing.title,
      summary: "",
      writing: true
    });
  return out;
}

/** The title of the first-level branch the unfinished card belongs to; "" for the central card and between two cards. */
export function growthBranch(cards: readonly GrowthCard[]): string {
  const byId = new Map(cards.map(card => [card.id, card]));
  let card = cards.find(item => item.writing);
  for (let parent = card?.parentId; parent; parent = card?.parentId) {
    const above = byId.get(parent)!;
    if (above.parentId === null) return card!.title;
    card = above;
  }
  return "";
}

/** The place of every card, measured from the first card (which never moves). */
export function growthLayout(
  cards: readonly GrowthCard[],
  layout: MapLayout,
  heightOf: (id: string) => number | undefined
): Map<string, GrowthBox> {
  const root = cards[0];
  if (!root) return new Map();
  const node = (id: string, parentId: string | null): MapNode => ({
    id,
    parentId,
    path: "",
    x: 0,
    y: 0,
    collapsed: false
  });
  const childrenOf = (id: string): string[] => cards.filter(card => card.parentId === id).map(card => card.id);
  const nodes = cards.map(card => node(card.id, card.parentId));
  const keep = (parentId: string, have: number, want: number): string[] =>
    Array.from({ length: Math.max(0, want - have) }, (_, index) => {
      const id = `${parentId}/room-${index}`;
      nodes.push(node(id, parentId));
      return id;
    });
  const branches = childrenOf(root.id);
  for (const id of [...branches, ...keep(root.id, branches.length, GROWTH_BRANCHES)])
    keep(id, childrenOf(id).length, GROWTH_CHILDREN);
  const height = (id: string): number => heightOf(id) ?? CARD_HEIGHT_MIN;
  const placed = new Map(arrangeMap(nodes, undefined, height, layout).map(item => [item.id, item]));
  const origin = placed.get(root.id)!;
  return new Map(
    cards.map(card => {
      const at = placed.get(card.id)!;
      return [card.id, { x: at.x - origin.x, y: at.y - origin.y, width: CARD_WIDTH, height: height(card.id) }];
    })
  );
}
