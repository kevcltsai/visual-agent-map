import { t } from "../../i18n";
import type { ResearchDepth, ResearchPickCard, ResearchPickTree } from "./research-pick";

/** One group of cards 全部研究's window offers whole, with one press. */
export interface ResearchScope {
  label: string;
  /** Its cards, in the map's order; some of them a depth leaves as they are (`scopeCards`). */
  cards: readonly ResearchPickCard[];
  /** It may be chosen before the user presses anything: never a group that does researched cards again without being asked to. */
  first: boolean;
  /** Its name says that it does researched cards again. */
  again: boolean;
  /** 完整研究 may also replace a text of the user's: only in the window 全部重新研究 opens, which says how many. */
  own: boolean;
}

/** The cards of a group this depth writes: quick never over a full text, full never over the user's own unless 全部重新研究 was asked for. */
export function scopeCards(scope: ResearchScope, depth: ResearchDepth): ResearchPickCard[] {
  return scope.cards.filter(card => (depth === "quick" ? !card.fullOnly : scope.own || !card.own));
}

/** The group that is chosen when the window opens, if this depth can do something for it. */
export function firstScope(scopes: readonly ResearchScope[], depth: ResearchDepth): ResearchScope | undefined {
  return scopes.find(scope => scope.first && scopeCards(scope, depth).length);
}

/** The cards with one of `ids` above them, or one of them. A card comes after the one above it. */
function under(cards: readonly ResearchPickCard[], ids: Iterable<string>): ResearchPickCard[] {
  const inside = new Set(ids);
  return cards.filter(card => {
    if (card.parentId && inside.has(card.parentId)) inside.add(card.id);
    return inside.has(card.id);
  });
}

/**
 * The groups, in a fixed order: the cards selected on the map, their branches, the whole map, the tree of the one selected card (with several
 * trees), its branch. Every group but the first takes the cards with no text yet; when it has none left, it does all of its cards again and says so.
 * One group is chosen at first: the cards the user selected; the tree of the selected card, as the window has always done; else the whole
 * map. With nothing left there, none is.
 */
export function researchScopes(
  trees: readonly ResearchPickTree[],
  { selected, tree: asked, all }: { selected: readonly string[]; tree?: string; all: boolean }
): ResearchScope[] {
  const cards = trees.flatMap(tree => tree.cards);
  const listed = new Map(cards.map(card => [card.id, card]));
  const chosen = asked ? [] : selected.filter(id => listed.has(id));
  const one = chosen.length === 1 ? listed.get(chosen[0]) : undefined;
  const tree =
    trees.length > 1 ? trees.find(item => item.rootId === asked || (one && item.cards.includes(one))) : undefined;
  const found: ResearchScope[] = [];
  const add = (label: string, group: readonly ResearchPickCard[], first: boolean, again = false): void => {
    const same = (other: ResearchScope): boolean =>
      other.cards.length === group.length && group.every((card, i) => other.cards[i] === card);
    if (group.length && !found.some(same)) found.push({ label, cards: group, first, again, own: all });
  };
  const rest = (group: readonly ResearchPickCard[], fresh: string, again: string, first: boolean): void => {
    const left = all ? [] : group.filter(card => !card.written);
    add(left.length ? fresh : again, left.length ? left : group, first && (all || left.length > 0), !left.length);
  };
  const branch = (title: string, group: readonly ResearchPickCard[], first: boolean): void =>
    rest(group, t("ui.research_pick_new_in_0", title), t("ui.research_pick_again_in_0", title), first);
  if (chosen.length > 1) {
    const ids = new Set(chosen);
    add(
      t("ui.research_pick_selected"),
      cards.filter(card => ids.has(card.id)),
      !all
    );
    const below = under(cards, ids);
    if (below.length > ids.size)
      rest(below, t("ui.research_pick_new_in_selected"), t("ui.research_pick_again_in_selected"), false);
  }
  // A tree the window was opened for, or that holds the selected card, comes before the whole map as the first choice.
  rest(cards, t("ui.research_pick_new"), t("ui.research_pick_again"), all ? !asked : chosen.length < 2 && !tree);
  if (tree) branch(tree.title, tree.cards, !all || !!asked);
  if (one) {
    const below = under(cards, [one.id]);
    if (below.length > 1) branch(one.title, below, false);
  }
  return found;
}

/** A row of the list: a card with its branch below it. A tree whose first card is locked for the AI has no card of its own. */
export interface ChoiceNode {
  id: string;
  title: string;
  card?: ResearchPickCard;
  below: ChoiceNode[];
  /** The card itself and every card below it. */
  cards: ResearchPickCard[];
}

export function choiceForest(tree: ResearchPickTree): ChoiceNode[] {
  const nodes = new Map<string, ChoiceNode>();
  const top: ChoiceNode = { id: tree.rootId, title: tree.title, below: [], cards: [...tree.cards] };
  for (const card of tree.cards) {
    const node: ChoiceNode = { id: card.id, title: card.title, card, below: [], cards: [] };
    nodes.set(card.id, node);
    ((card.parentId && nodes.get(card.parentId)) || top).below.push(node);
    for (let up: string | undefined = card.id; up; up = nodes.get(up)?.card?.parentId) nodes.get(up)?.cards.push(card);
  }
  return top.below.length === 1 ? top.below : [top];
}
