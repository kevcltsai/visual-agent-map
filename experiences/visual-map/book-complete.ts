import { bookKindOf } from "../../core/book-pipeline/book-kind";
import { bookAutoTokenLimit, bookCallCap } from "../../core/book-pipeline/estimate";
import type { BookPipelineData } from "../../core/book-pipeline/model";
import type { SimulatedStructure, StructureNode, StructureOp } from "../../core/book-pipeline/structure-edit";
import {
  GLOBAL_SPARE_CARDS,
  type GlobalPlanResult,
  type GlobalPlanSpare
} from "../../core/steps/book-pipeline/global-plan";
import { noteLanguageOf, type ContentLanguage } from "../../i18n";
import { clone, setTopicRelations, type MapDocument } from "../../map-model";
import { sameMapSources } from "./chapter-ref-sources";
import { readingOrder } from "./presentation-order";
import { summaryText } from "./run-place";
import type { PipelineCard } from "./book-run-types";

/** What makes one complete book of whatever cards there are: the cards left out, the closing chapter, the links and the room. */

/** The ref of the closing chapter the program adds itself. */
const CLOSING_REF = "vam-closing";
const CLOSING: Record<string, { title: string; summary: string }> = {
  "zh-TW": { title: "結語", summary: "收束全書，說出讀者讀完可以帶走什麼。" },
  "zh-CN": { title: "结语", summary: "收束全书，说出读者读完可以带走什么。" },
  en: { title: "Closing", summary: "Draws the book together and says what the reader takes away." }
};

/**
 * The research cards of the book's topic tree that no chapter is built on, in reading order: what the owner left out when they picked
 * cards by hand (a book of the whole tree has none). The topic's own root is not one. An AI-locked or unreadable card is skipped.
 */
export async function spareCards(
  map: MapDocument,
  order: readonly string[],
  rootId: string,
  readCard: (path: string) => Promise<PipelineCard>
): Promise<GlobalPlanSpare[]> {
  const topic = map.topicRelations?.find(link => link.kind === "derives_from" && link.from === rootId)?.to;
  const parentOf = new Map(map.nodes.map(node => [node.id, node.parentId]));
  const topOf = (id: string): string => {
    const seen = new Set<string>();
    let at = id;
    for (let up = parentOf.get(at); up && !seen.has(up); up = parentOf.get(at)) {
      seen.add(at);
      at = up;
    }
    return at;
  };
  if (!topic || !parentOf.has(topic)) return [];
  const top = topOf(topic);
  const used = new Set(order.flatMap(id => (id === rootId ? [] : sameMapSources(map, id, Number.POSITIVE_INFINITY))));
  const tree = map.nodes.filter(node => node.id !== top && topOf(node.id) === top);
  const pathOf = new Map(tree.map(node => [node.id, node.path]));
  const out: GlobalPlanSpare[] = [];
  for (const id of readingOrder(tree, { includeHidden: true })) {
    if (out.length >= GLOBAL_SPARE_CARDS) break;
    const path = pathOf.get(id);
    if (!path || used.has(path)) continue;
    const card = await readCard(path).catch(() => undefined);
    if (card && !card.aiLocked) out.push({ id, title: card.title, summary: summaryText(card.summary) });
  }
  return out;
}

/** The op that adds a closing chapter, when the book as planned (`sim`, else the cards as they are) has none; undefined otherwise. */
export function closingOp(
  result: Pick<GlobalPlanResult, "cards">,
  sim: SimulatedStructure | undefined,
  baseNodes: readonly StructureNode[],
  rootId: string,
  language: ContentLanguage
): StructureOp | undefined {
  const nodes = sim?.result ?? baseNodes;
  const closers = new Set([
    ...result.cards.flatMap(card => (card.role === "closing" ? [card.id] : [])),
    ...(sim?.applied ?? []).flatMap(({ op }) => (op.kind === "add" && op.role ? [op.ref] : []))
  ]);
  const chapters = nodes.filter(node => node.parentId === rootId);
  if (!chapters.length || nodes.some(node => closers.has(node.id))) return undefined;
  const last = chapters[chapters.length - 1].id;
  const text = CLOSING[noteLanguageOf(language)] ?? CLOSING.en;
  return {
    id: "closing",
    kind: "add",
    ...text,
    parent: rootId,
    after: last,
    ref: CLOSING_REF,
    role: "closing",
    reason: ""
  };
}

/** Links each added chapter to the research cards it is built on. Only a card outside the book (`research`) can be one. */
export function linkAdded(
  map: MapDocument,
  added: readonly { id: string; from?: readonly string[] }[],
  research: ReadonlySet<string>
): void {
  const links = added.flatMap(({ id, from }) =>
    (from ?? []).filter(card => research.has(card)).map(to => ({ kind: "derives_from" as const, from: id, to }))
  );
  if (links.length) setTopicRelations(map, [...clone(map.topicRelations ?? []), ...links]);
}

/** Takes the links of cards that leave the map away with them. */
export function unlink(map: MapDocument, gone: ReadonlySet<string>): void {
  if (map.topicRelations?.some(link => gone.has(link.from) || gone.has(link.to)))
    setTopicRelations(
      map,
      map.topicRelations.filter(link => !gone.has(link.from) && !gone.has(link.to))
    );
}

/**
 * A book that got longer: the call cap is raised to the new size and an automatic token limit with it (`tokenAuto`); the owner's own
 * limit is never changed, whatever its value, and nothing is lowered. Only for a run with a length plan.
 */
export function roomForCards(
  state: BookPipelineData,
  maxAutoCalls: number | undefined,
  cards: number
): BookPipelineData {
  if (!state.lengthPlan) return state;
  const budget = { ...state.budget };
  const kind = bookKindOf(state.kind);
  budget.limit = Math.max(budget.limit, budget.used + bookCallCap(cards, maxAutoCalls, kind));
  if (budget.tokenLimit !== undefined && budget.tokenAuto)
    budget.tokenLimit = Math.max(budget.tokenLimit, (budget.tokensUsed ?? 0) + bookAutoTokenLimit(cards, kind));
  return { ...state, budget };
}

/** Puts a new run on its map. One planned from a title alone makes that card the book's root: its chapters grow under it. */
export function putRun(map: MapDocument, state: BookPipelineData): void {
  map.bookPipeline = state;
  if (state.order.length !== 1) return;
  const root = map.nodes.find(node => node.id === state.order[0]);
  if (root) root.treeKind = "book";
}
