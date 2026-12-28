// Where a press leads in 「閱讀」: to a group (a card with the conclusions of the cards below it, unfolded where they stand) or to the text
// of one card, which is a page of its own. It decides and remembers; level-view.ts draws.
import type { LevelTree } from "./level-tree";

/** The page a card is read on. */
export interface ReadingPlace {
  page: string;
  show: "kids" | "text";
  /** Unfolded on that page, so that the card is there to see. */
  unfold: readonly string[];
  /** Says there that nothing is written on the card yet. */
  asks: boolean;
}
export interface Wanted {
  /** Its text itself was asked for. */
  text?: boolean;
  /** Pressed on the whole map or in the menu: its group comes first, never a text. */
  group?: boolean;
  /** It has a text of its own. */
  own: boolean;
}

/** How a card is opened. */
export interface Opening {
  /** At its top, wherever it was left. */
  fresh?: boolean;
  /** Going back: exactly as it was left. */
  back?: boolean;
  /** At this part of its text. */
  part?: string;
  /** Its text, not the cards below it. */
  text?: boolean;
  /** From the whole map or the menu: the group it stands in. */
  group?: boolean;
  /** Exactly this page. */
  to?: ReadingPlace;
  /** The text whose link leads here. */
  link?: string;
}

export class ReadingWay {
  /** The cards whose cards below show in their group. Kept while the map is open, written nowhere. */
  readonly unfolded = new Set<string>();
  /** The cards that say where they stand that nothing is written yet. */
  readonly asked = new Set<string>();
  /** The group each text was opened from. */
  private readonly from = new Map<string, string>();
  /** `onePage`: the first-level cards have no page of their own, so everything unfolds on the page of the topic (a picture and its parts). */
  constructor(private readonly onePage = false) {}

  clear(): void {
    this.unfolded.clear();
    this.asked.clear();
    this.from.clear();
  }
  toggle(set: "unfolded" | "asked", id: string): boolean {
    if (this[set].delete(id)) return false;
    this[set].add(id);
    return true;
  }
  /** Groups are the topic and the first-level cards with cards below; every other card is read inside one of them. */
  groupOf(tree: LevelTree, id: string): ReadingPlace {
    const [root, first = root, ...rest] = [...tree.above(id), id];
    if (this.onePage && id !== root) rest.unshift(first);
    const page = !this.onePage && tree.kids(first).length ? first : root;
    return { page, show: "kids", unfold: rest.filter(each => tree.kids(each).length), asks: false };
  }
  to(tree: LevelTree, id: string, { text, group, own }: Wanted): ReadingPlace {
    const leaf = !tree.kids(id).length;
    const alone = leaf && !tree.parent(id);
    if (alone || (own && (text || (leaf && !group)))) return { page: id, show: "text", unfold: [], asks: false };
    return { ...this.groupOf(tree, id), asks: leaf && !own && !group };
  }
  /** A text was opened: from this group, or (null) from elsewhere. */
  cameFrom(id: string, group: string | null): void {
    if (group) this.from.set(id, group);
    else this.from.delete(id);
  }
  /** Where the text of a card leads back to: the group it was opened from while it still stands there; null for a topic alone. */
  back(tree: LevelTree, id: string): ReadingPlace | null {
    const from = this.from.get(id);
    const path = [...tree.above(id), id];
    // It may stand deeper than what is unfolded there (「從底下第一張開始讀」): then it is unfolded down to it.
    if (from && tree.kids(from).length && path.includes(from))
      return { page: from, show: "kids", unfold: path.slice(path.indexOf(from) + 1, -1), asks: false };
    const { page } = this.groupOf(tree, id);
    return tree.kids(page).length ? this.groupOf(tree, id) : null;
  }
  /** The card stands on the page of this group now, or is that group. */
  sees(tree: LevelTree, group: string, id: string): boolean {
    const path = [...tree.above(id), id];
    const at = path.indexOf(group);
    return at >= 0 && path.slice(at + 1, -1).every(each => this.unfolded.has(each));
  }
  /** Every card drawn on the page of a group. */
  drawnIn(tree: LevelTree, group: string): string[] {
    return tree.kids(group).flatMap(kid => [kid, ...(this.unfolded.has(kid) ? this.drawnIn(tree, kid) : [])]);
  }
  /** The first card below with something to read. */
  firstText(tree: LevelTree, group: string, reads: (id: string) => boolean): string | null {
    for (const kid of tree.reads(group)) {
      const found = reads(kid) ? kid : this.firstText(tree, kid, reads);
      if (found) return found;
    }
    return null;
  }
  /** The next group (or the one before) beside this one. */
  nextGroup(tree: LevelTree, group: string, by: 1 | -1): string | null {
    const beside = tree.reads(tree.parent(group) ?? group);
    if (!tree.parent(group)) return null;
    const at = beside.indexOf(group);
    const rest = by === 1 ? beside.slice(at + 1) : beside.slice(0, Math.max(0, at)).reverse();
    return rest.find(id => tree.there(id).length) ?? null;
  }
  /** Where reading goes on: from a group to the first text in it and to the next group; from a text only to `loose`, the next topic alone. */
  goesOn(
    tree: LevelTree,
    id: string,
    reads: (id: string) => boolean,
    loose: string | null
  ): Array<{ id: string; kind: "next" | "below" | "block" }> {
    // Topics without cards are read one after the other, like the cards of a group.
    if (!tree.kids(id).length) return loose ? [{ id: loose, kind: "next" }] : [];
    const text = this.firstText(tree, id, reads);
    const group = this.nextGroup(tree, id, 1);
    return [
      ...(text ? [{ id: text, kind: "below" as const }] : []),
      ...(group ? [{ id: group, kind: "block" as const }] : [])
    ];
  }
}
