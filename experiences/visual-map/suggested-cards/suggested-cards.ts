// The AI's suggested cards, as the user deals with them: which are open, adding them as cards with only a title, dismissing them.
// Nothing here calls an AI. What is dealt with is kept on the card in Map.md, so one undo step covers it with the cards it made.
import { withoutBookTrees } from "../../../core/book-tree";
import { openSuggestions, withoutSuggestions } from "../../../core/suggested-cards";
import { sanitizeGeneratedTitle } from "../../../core/title-safety";
import type VisualAgentMapPlugin from "../../../main";
import { DEFAULT_CARD_HEIGHT, LAYOUT_GAP } from "../../../map-layout";
import type { MapDocument, MapNode } from "../../../map-model";
import { isManagedMapPath, type NewNoteInitial } from "../../../repository";
import type { MapLayout } from "../map-layout";
import type { MapQueue } from "../map-queue";
import type { MapWrite } from "../map-write";
import type { MapSession } from "../session/map-session";
import type { PendingCard } from "../session/staged-edit";

/** Suggestions of one card, by title. */
export interface CardSuggestions {
  id: string;
  titles: readonly string[];
}
export interface SuggestedCardsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapQueue(): MapQueue;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
}

/**
 * Off since 2026-12-24: the owner found the map too noisy with them. While off the map offers none anywhere (the selected card, 逐層看,
 * the ⋮ menu) and a note shows its section 可以接著研究 in full. What was added or dismissed before stays in Map.md.
 */
const SHOWN = false;

export class SuggestedCards {
  /** Whether suggestions are offered; the one switch for all of it. */
  shown: boolean = SHOWN;
  constructor(private readonly host: SuggestedCardsHost) {}

  /** The cards that can have suggestions: researched ones, except in a picture book, whose cards are chapters. */
  private cards(): MapNode[] {
    const { map, path } = this.host.session();
    if (!this.shown || !map || map.aim || !isManagedMapPath(this.host.plugin().settings, path)) return [];
    return withoutBookTrees(map.nodes);
  }
  private openOf(node: MapNode): string[] {
    const note = this.host.session().notes.get(node.id);
    return note?.status === "completed" ? openSuggestions(node, note.detail) : [];
  }
  /** What the AI suggested for this card and the user has not dealt with. */
  of(id: string): string[] {
    if (this.host.session().notes.get(id)?.status !== "completed") return [];
    const node = this.cards().find(item => item.id === id);
    return node ? this.openOf(node) : [];
  }
  /** Every card of the map with open suggestions, in the map's order. */
  all(): CardSuggestions[] {
    return this.cards().flatMap(node => {
      const titles = this.openOf(node);
      return titles.length ? [{ id: node.id, titles }] : [];
    });
  }
  /** A card's text without the suggestions that are offered beside it. */
  textWithout(id: string, detail: string): string {
    const covered = this.host.session().notes.get(id)?.status === "completed" && this.cards().some(n => n.id === id);
    return covered ? withoutSuggestions(detail) : detail;
  }

  /** Puts the chosen suggestions on the map as cards with only a title, in one step. */
  add(chosen: readonly CardSuggestions[]): void {
    this.settle(chosen, true);
  }
  dismiss(chosen: readonly CardSuggestions[]): void {
    this.settle(chosen, false);
  }
  private settle(chosen: readonly CardSuggestions[], add: boolean): void {
    this.host.mapQueue().enqueueMapSession(async () => {
      // A second press, or an undo in between, finds what is still open now.
      const open = new Map(this.all().map(({ id, titles }) => [id, titles]));
      const groups = chosen.flatMap(({ id, titles }) => {
        const still = titles.filter(title => open.get(id)?.includes(title));
        return still.length ? [{ id, titles: still, left: open.get(id)!.filter(title => !still.includes(title)) }] : [];
      });
      if (!groups.length) return;
      const cards = add ? await this.newCards(groups) : new Map<string, PendingCard[]>();
      await this.host.mapWrite().mapChangeSnapshots(
        map => {
          for (const { id, left } of groups) {
            const owner = map.nodes.find(node => node.id === id);
            // Gone from the map being written: a card made for it would hang nowhere.
            if (!owner) throw new Error("changed-target");
            owner.suggestionsLeft = left;
            const made = cards.get(id);
            if (made)
              this.hang(
                map,
                owner,
                made.map(card => card.node)
              );
          }
        },
        add,
        [],
        undefined,
        undefined,
        [...cards.values()].flat()
      );
    });
  }

  /** The new cards of each owner, shown by their titles; their notes are made by the step that lists them. */
  private async newCards(groups: readonly CardSuggestions[]): Promise<Map<string, PendingCard[]>> {
    const { map, path, notes, staging } = this.host.session();
    const plugin = this.host.plugin();
    const { model } = plugin.currentModelChoice();
    // As every new topic: the web is available, and nothing runs until the user asks for it.
    const initial: NewNoteInitial = { researchMode: "research" };
    const taken = new Set(staging?.cards.map(card => card.node.path));
    const result = new Map<string, PendingCard[]>();
    for (const { id, titles } of groups) {
      const cards: PendingCard[] = [];
      for (const said of titles) {
        const title = sanitizeGeneratedTitle(said).trim() || said;
        const { node, content } = plugin.repo.previewNote(title, model, map!, path, "inherited", initial, taken);
        taken.add(node.path);
        node.parentId = id;
        notes.set(node.id, await plugin.repo.noteFromContent(node.path, content, map!));
        cards.push({ node, title, model, modelSource: "inherited", initial });
      }
      result.set(id, cards);
    }
    return result;
  }

  /** The new cards go under the ones the owner has, in the order suggested. */
  private hang(map: MapDocument, owner: MapNode, made: readonly MapNode[]): void {
    const layout = this.host.mapLayout();
    const siblings = map.nodes.filter(node => node.parentId === owner.id && !node.afterTextId);
    const bottom = siblings.length
      ? Math.max(...siblings.map(node => node.y + (layout.cardHeightOf(node.id) ?? DEFAULT_CARD_HEIGHT))) + LAYOUT_GAP
      : undefined;
    owner.collapsed = false;
    made.forEach((node, at) => {
      node.x = owner.x + 340;
      node.y = (bottom ?? owner.y) + at;
      map.nodes.push(node);
    });
    layout.arrangeBranch(map, owner.id, new Set(made.map(node => node.id)), bottom, undefined, true);
  }
}
