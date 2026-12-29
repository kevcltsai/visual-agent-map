import { t } from "../../i18n";
import type { ResearchDepth, ResearchPickCard, ResearchPickTree } from "./research-pick";

/** One group of cards 全部研究's window offers whole, with one press. */
export interface ResearchScope {
  label: string;
  /** Its cards, in the map's order; some of them a depth leaves as they are (`scopeCards`). */
  cards: readonly ResearchPickCard[];
  /** The cards of the row above once more, with those that may be the user's, which 完整研究 leaves out there. */
  ownToo?: boolean;
  /** The heading over it, where the window has more than the whole map to offer. */
  head?: string;
  /** Rows of one group share this number: two groups can have the same name. */
  pair?: number;
  /** It may be chosen before the user presses anything: never a group that does researched cards again without being asked to. */
  first: boolean;
  /** Its name says that it does researched cards again. */
  again: boolean;
  /** 完整研究 may also replace a text of the user's: only in a row the user presses for it; the sentence below says how many. */
  own: boolean;
}

/** The cards of a group this depth can write, whether or not its row is offered. */
export function possibleCards(scope: ResearchScope, depth: ResearchDepth): ResearchPickCard[] {
  return scope.cards.filter(card => (depth === "quick" ? !card.fullOnly : scope.own || !card.own));
}

/** The cards of a group this depth writes: quick never over a full text, full never over the user's own unless the row says so. */
export function scopeCards(scope: ResearchScope, depth: ResearchDepth): ResearchPickCard[] {
  const taken = possibleCards(scope, depth);
  // 「全部，已研究過的會重寫」 that would write none of them again is the row above it: nothing to choose.
  return scope.again && !taken.some(card => card.written) ? [] : taken;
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
 * trees), its branch. Each but the first is a heading with up to two rows: the cards nobody researched, and all of them.
 * One group is chosen at first: the cards the user selected; the tree of the selected card, as the window has always done; else the whole
 * map. With nothing left there, none is.
 */
export function researchScopes(
  trees: readonly ResearchPickTree[],
  { selected, tree: asked }: { selected: readonly string[]; tree?: string }
): ResearchScope[] {
  const cards = trees.flatMap(tree => tree.cards);
  const listed = new Map(cards.map(card => [card.id, card]));
  const chosen = asked ? [] : selected.filter(id => listed.has(id));
  const one = chosen.length === 1 ? listed.get(chosen[0]) : undefined;
  const tree =
    trees.length > 1 ? trees.find(item => item.rootId === asked || (one && item.cards.includes(one))) : undefined;
  const found: ResearchScope[] = [];
  const same = (a: readonly ResearchPickCard[], b: readonly ResearchPickCard[]): boolean =>
    a.length === b.length && a.every((card, i) => b[i] === card);
  const paired: Array<readonly ResearchPickCard[]> = [];
  /** The cards of a group nobody researched, then all of them, which writes the researched ones again. A group stands there once. */
  const pair = (head: string, group: readonly ResearchPickCard[], first: boolean, always = false): void => {
    if (paired.some(other => same(other, group))) return;
    paired.push(group);
    const left = group.filter(card => !card.written);
    const add = (label: string, cards: readonly ResearchPickCard[], extra: Partial<ResearchScope> = {}): void => {
      // The cards selected on the map have their own rows already.
      if (chosen.length > 1 && same(found[0].cards, cards)) return;
      found.push({ head, pair: paired.length, label, cards, first: false, again: false, own: false, ...extra });
    };
    if (left.length || always) add(t("ui.research_pick_new"), left, { first: first && left.length > 0 });
    if (left.length < group.length) add(t("ui.research_pick_again"), group, { again: true, own: true });
    else if (left.some(card => card.own)) add(t("ui.research_pick_all_own"), group, { own: true, ownToo: true });
  };
  if (chosen.length > 1) {
    const ids = new Set(chosen);
    const picked = { cards: cards.filter(card => ids.has(card.id)), again: false };
    found.push(
      { ...picked, label: t("ui.research_pick_selected"), first: true, own: false },
      { ...picked, label: t("ui.research_pick_selected_own"), first: false, own: true, ownToo: true }
    );
    const below = under(cards, ids);
    if (below.length > ids.size) pair(t("ui.research_pick_selected_below"), below, false);
  }
  pair(t("ui.research_pick_whole"), cards, chosen.length < 2 && !tree, true);
  if (tree) pair(t("ui.research_pick_branch_0", tree.title), tree.cards, true);
  if (one) {
    const below = under(cards, [one.id]);
    if (below.length > 1 && below.length < cards.length) pair(t("ui.research_pick_branch_0", one.title), below, false);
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
