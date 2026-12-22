import type { GrowingCards } from "../../core/growing-cards";
import { MAP_CHAT_NEW_PREFIX } from "../../core/steps/map-chat/step";
import { CARD_WIDTH, type MapNode } from "../../map-graph";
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
 * Room kept so a new card mostly takes a place that was waiting for it: most first maps have six first-level cards with two or three
 * under each. A map that needs more simply grows.
 */
export const GROWTH_BRANCHES = 6;
export const GROWTH_CHILDREN = 3;
/** The height kept for a card: a title and two lines of summary. A lower card stands in the middle of it, so finishing a card moves none. */
export const GROWTH_HEIGHT = 108;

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

/** The first-level card a card belongs to (itself, when it is one); undefined for the central card. */
function branchOf(byId: ReadonlyMap<string, GrowthCard>, id: string): GrowthCard | undefined {
  for (let card = byId.get(id); card?.parentId; card = byId.get(card.parentId))
    if (byId.get(card.parentId)?.parentId === null) return card;
  return undefined;
}

/** The first-level card whose branch is being written; undefined for the central card and between two cards. */
export function growthBranch(cards: readonly GrowthCard[]): GrowthCard | undefined {
  const writing = cards.find(card => card.writing);
  return writing && branchOf(new Map(cards.map(card => [card.id, card])), writing.id);
}

/**
 * The cards on screen when the whole map is too big to read: the first level, and only the branch `open` below it. `under` counts what
 * each closed first-level card holds.
 */
export function foldedGrowth(
  cards: readonly GrowthCard[],
  open: string | null
): { cards: GrowthCard[]; under: ReadonlyMap<string, number> } {
  const byId = new Map(cards.map(card => [card.id, card]));
  const under = new Map<string, number>();
  const shown = cards.filter(card => {
    const branch = branchOf(byId, card.id);
    if (!branch || branch.id === card.id || branch.id === open) return true;
    under.set(branch.id, (under.get(branch.id) ?? 0) + 1);
    return false;
  });
  return { cards: shown, under };
}

/** The place of every card, measured from the middle of the first card's side (which never moves). `open`: the branch being written. */
export function growthLayout(
  cards: readonly GrowthCard[],
  layout: MapLayout,
  heightOf: (id: string) => number | undefined,
  open: string | null = null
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
  const keep = (parentId: string, want: number): void => {
    for (let index = childrenOf(parentId).length; index < want; index++)
      nodes.push(node(`${parentId}/room-${index}`, parentId));
  };
  keep(root.id, GROWTH_BRANCHES);
  if (open && childrenOf(open).length) keep(open, GROWTH_CHILDREN);
  const height = (id: string): number => heightOf(id) ?? GROWTH_HEIGHT;
  const room = (id: string): number => Math.max(height(id), GROWTH_HEIGHT);
  const topOf = (id: string): number => placed.get(id)!.y + (room(id) - height(id)) / 2;
  const placed = new Map(arrangeMap(nodes, undefined, room, layout).map(item => [item.id, item]));
  const origin = { x: placed.get(root.id)!.x, y: placed.get(root.id)!.y + room(root.id) / 2 };
  return new Map(
    cards.map(card => {
      return [
        card.id,
        {
          x: placed.get(card.id)!.x - origin.x,
          y: topOf(card.id) - origin.y,
          width: CARD_WIDTH,
          height: height(card.id)
        }
      ];
    })
  );
}
