import { bookStructure, type BookStructure } from "../../core/book-pipeline/structure";
import { bookKindOf, type CardKindRule, type StoredBookKind } from "../../core/book-pipeline/book-kind";
import { effectiveOrder } from "../../core/book-pipeline/model";
import { parseCardPrompt, type NeighbourCard } from "../../core/book-pipeline/plan-text";
import type { MapDocument } from "../../map-model";
import { isPlaceholder } from "../../core/note-placeholder";
import { cardPlanPlaceOf, neighbourPosition } from "../../core/book-pipeline/plan-edit";
import { placeText, type CardPlanPlace } from "../../core/steps/book-pipeline/card-plan";
import { BookPipelineRunError } from "./book-pipeline-run-error";
import { bookReadingOrder } from "./presentation-order";
import { bookScopeNodes } from "../../core/book-tree";
import type { MapNode } from "../../map-graph";
import { type Drive, type PipelineCard } from "./book-run-types";

/**
 * The book's kind for a card that carries text (a section, or a chapter without sections), from the run's own copy; undefined = an
 * illustrated book or a guide card (the preface, a chapter that has sections): such a card is made exactly as it always was.
 * An atlas chapter with too few pictures to arrange (see {@link AtlasReservation.plain}) is an illustrated chapter here too.
 */
export function leafKindOf(drive: Drive, nodeId: string): StoredBookKind | undefined {
  const kind = structuralKindOf(drive, nodeId);
  return kind === "atlas" && drive.pictures.isShort(nodeId) ? undefined : kind;
}
/** The kind the book's structure gives a card (what the planner and the picture search are asked for), whatever its pictures turned out to be. */
export function structuralKindOf(drive: Drive, nodeId: string): StoredBookKind | undefined {
  const kind = bookKindOf(drive.store.state.kind);
  if (kind === "illustrated") return undefined;
  const structure = structureOf(drive, effectiveOrder(drive.store.state));
  const place = structure.placeOf(nodeId)?.kind;
  return place === "section" || (place === "chapter" && !structure.sectionsOf(nodeId).length) ? kind : undefined;
}
/** What the planner and the author are told: the card's own kind, or the opening-page rule for the guide cards of an atlas. */
export function ruleKindOf(
  drive: Drive,
  nodeId: string,
  kind: StoredBookKind | undefined
): { kind: CardKindRule } | undefined {
  if (kind) return { kind };
  return bookKindOf(drive.store.state.kind) === "atlas" && !structuralKindOf(drive, nodeId)
    ? { kind: "atlas-guide" }
    : undefined;
}
/** The book's structure of `order` (the cards the run works on) from the parents as the drive loaded them. */
export function structureOf(drive: Drive, order: readonly string[]): BookStructure {
  return bookStructure(order, id => drive.parents.get(id), drive.rootId);
}
/** The lines of a card's Prompt that name another card, with the card each names now (`undefined` = none): a section's chapter, the previous and the next. */
export function neighbourSides(
  structure: BookStructure,
  ownId: string
): { id: string | undefined; key: "parent" | "previous" | "next" }[] {
  const around = structure.neighboursOf(ownId);
  return [
    ...(structure.placeOf(ownId)?.kind === "section" ? [{ id: around.parent, key: "parent" as const }] : []),
    { id: around.previous, key: "previous" as const },
    { id: around.next, key: "next" as const }
  ];
}
/** What the line `key` of `ownId` says of `otherId` (a section's chapter line has the chapter number and no sentence). */
export function neighbourCardOf(
  structure: BookStructure,
  ownId: string,
  otherId: string,
  key: "parent" | "previous" | "next",
  neighbour: PipelineCard
): NeighbourCard {
  return {
    position: key === "parent" ? structure.placeOf(otherId)?.chapter : neighbourPosition(structure, ownId, otherId),
    title: neighbour.title,
    summary:
      key === "parent" ? "" : summaryText(parseCardPrompt(neighbour.prompt).covers ?? neighbour.summary ?? "").trim()
  };
}
/** A card's place as the plan steps write it (`preface`, `chapter 2`, `section 1 of 3 in chapter 2`). */
export function placeOf(drive: Drive, structure: BookStructure, id: string): string {
  return placeText(planPlaceOf(drive, structure, id));
}
export function planPlaceOf(_drive: Drive, structure: BookStructure, id: string): CardPlanPlace {
  return cardPlanPlaceOf(structure, id);
}
/** The id of the book's one root topic (the marked book tree's, when the map holds other trees too); anything else is refused. */
export function bookRootId(map: MapDocument): string {
  const roots = bookScopeNodes(map.nodes).filter(node => !node.parentId);
  if (roots.length !== 1) throw new BookPipelineRunError("root");
  return roots[0].id;
}
/** The run's cards in reading order. `alone`: a root without a chapter is a book too (its chapters are planned). */
export function orderOf(map: MapDocument, alone = false): string[] {
  const nodes = bookScopeNodes(map.nodes);
  // An empty map, or topics with nothing under any of them: there is no chapter yet, whatever the number of topics.
  if (!nodes.length || (!alone && !nodes.some(node => node.parentId))) throw new BookPipelineRunError("empty");
  const roots = nodes.filter(node => !node.parentId);
  if (roots.length !== 1) throw new BookPipelineRunError("root");
  const order = bookReadingOrder(map);
  // A root alone has no chapter to write.
  if (order.length < 2 && !alone) throw new BookPipelineRunError("empty");
  return order;
}
/**
 * The map's cards after a structure edit, depth first from the root. The in-book cards keep the edit's order; each card that is not in
 * the book (left out, ignored) goes after its nearest earlier sibling (same original parent, by `fullOrder`, the map's reading order
 * before the edit) that is already in that parent's list, else at the front. Cards whose parent is missing are dropped from the result,
 * so the caller's length check sees them.
 */
export function placeLeftOut(
  inBook: readonly MapNode[],
  rest: readonly MapNode[],
  fullOrder: readonly string[],
  parentBefore: ReadonlyMap<string, string | null>
): MapNode[] {
  const children = new Map<string | null, MapNode[]>();
  const add = (node: MapNode, at?: number): void => {
    const list = children.get(node.parentId) ?? [];
    if (at === undefined) list.push(node);
    else list.splice(at, 0, node);
    children.set(node.parentId, list);
  };
  for (const node of inBook) add(node);
  const index = new Map(fullOrder.map((id, i) => [id, i]));
  const restSorted = [...rest].sort((a, b) => (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0));
  for (const node of restSorted) {
    const list = children.get(node.parentId) ?? [];
    let at = 0;
    for (let i = (index.get(node.id) ?? 0) - 1; i >= 0; i--) {
      const id = fullOrder[i];
      if (parentBefore.get(id) !== node.parentId) continue;
      const found = list.findIndex(item => item.id === id);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    add(node, at);
  }
  const out: MapNode[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null): void => {
    for (const node of children.get(parent) ?? []) {
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      out.push(node);
      walk(node.id);
    }
  };
  walk(null);
  return out;
}
/**
 * The cards of a map that are not in the book: the research trees standing beside a marked book tree. A structure edit only reads and
 * moves the book's own cards; these are kept as they are and put back after the book's cards (before them when the map listed a
 * research tree first), so the edit neither fails on them nor drops them. Empty for a map with no book tree beside others.
 */
export function researchBesideBook(map: MapDocument): { research: MapNode[]; ids: Set<string> } {
  const inBook = new Set(bookScopeNodes(map.nodes).map(node => node.id));
  const research = map.nodes.filter(node => !inBook.has(node.id));
  return { research, ids: new Set(research.map(node => node.id)) };
}
/** `bookCards` (a structure edit's result) with the untouched research trees put back where the map had them. */
export function withResearchBack(bookCards: MapNode[], research: MapNode[], map: MapDocument): MapNode[] {
  if (!research.length) return bookCards;
  return research.some(node => node.id === map.nodes[0]?.id)
    ? [...research, ...bookCards]
    : [...bookCards, ...research];
}
/** A card's summary as a neighbour description: the "no conclusion yet" placeholder says nothing, so it is blank. */
export const summaryText = (summary: string): string => (isPlaceholder(summary.trim()) ? "" : summary);
