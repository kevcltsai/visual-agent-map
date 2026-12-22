import { PartialItems, partialStringFields } from "../ai/partial-structured";

/** A card the AI has finished writing, before the reply as a whole is read and checked. For showing only. */
export interface GrowingCard {
  /** "" = the card names itself nothing, so no later card can hang under it. */
  ref: string;
  /** "" = a first card; otherwise a card on the map or `new:<ref>`. */
  parentId: string;
  title: string;
  summary: string;
}
export interface GrowingCards {
  /** The titles the AI listed before it wrote any card: the first card, then its first level. Shown only; no card is made from them. */
  titles: readonly string[];
  cards: readonly GrowingCard[];
  /** The card being written now, once its parent is known; the title may be cut. Null between two cards. */
  writing: { parentId: string; title: string } | null;
  /** Every finished action as the AI wrote it; they still have to be checked. */
  actions: readonly unknown[];
  /** Every action is written; the reply itself is not over yet. */
  ended: boolean;
}

const ADD_CHILD = "add_child";
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Follows the `actions` of a chat reply while it is written, and gives the new cards in the order the AI writes them. */
export class GrowingCardReader {
  private readonly titles = new PartialItems("firstLevel");
  private readonly actions = new PartialItems("actions");

  read(json: string): GrowingCards {
    const { items, open, ended } = this.actions.read(json);
    // The cards are for another, new map, which waits for the user's yes: nothing of it is shown on this one.
    if (items.some(item => (item as { kind?: unknown } | null)?.kind === "create_map"))
      return { titles: [], cards: [], actions: items, ended, writing: null };
    const cards = items.flatMap((item): GrowingCard[] => {
      const action = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const title = text(action.title);
      if (action.kind !== ADD_CHILD || !title) return [];
      return [{ ref: text(action.ref), parentId: text(action.parentId), title, summary: text(action.summary) }];
    });
    const { kind, parentId, title } = partialStringFields(open, ["kind", "parentId", "title"] as const);
    const known = kind?.complete && kind.value === ADD_CHILD && parentId?.complete;
    return {
      titles: this.titles.read(json).items.map(text).filter(Boolean),
      cards,
      actions: items,
      ended,
      writing: known ? { parentId: text(parentId.value), title: text(title?.value) } : null
    };
  }
}
