/**
 * Pure planning for "integrate the whole subtree" in the topic chat: how deep the subtree is, how many topics were researched,
 * how many AI calls each depth choice costs, the order a bottom-up integration runs in, and the budgeted outline of the topics
 * below the direct subtopics that the root's integration prompt carries. No view, no I/O.
 */
import { isPlaceholder } from "../../core/note-placeholder";
import { summaryLead } from "../../core/deep-summary";
import { researchBatchCalls, type ResearchCallBasis } from "../../core/research-calls";

/** What the plan needs of one map node and its note. `researched` is false for a note whose status is idea or error. */
export interface PlanNode {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  researched: boolean;
  /** The note holds only the overview of a newly expanded card (`research-overview`): only 全部研究 treats it as not yet researched. */
  overview?: boolean;
}

/** quick: the direct subtopics integrate their own subtopics, then the root; bottom-up: every parent from the deepest up; research-first: research the unresearched leaves, then bottom-up. */
export type IntegrationDepth = "quick" | "bottom-up" | "research-first";
export const INTEGRATION_DEPTHS: readonly IntegrationDepth[] = ["quick", "bottom-up", "research-first"];

export interface SubtreeStats {
  /** Levels below the root (a root with only direct subtopics has 1). */
  levels: number;
  /** Topics below the root. */
  topics: number;
  /** Of those, the ones researched (status other than idea or error). */
  researched: number;
  /** Nodes that have subtopics, the root included. */
  parents: number;
  /** Leaves (no subtopics) that were never researched. */
  unresearchedLeaves: number;
  /** Direct subtopics that have subtopics of their own. */
  directParents: number;
  /** Direct subtopics with no subtopics that were never researched (the quick choice researches each). */
  directUnresearchedLeaves: number;
}

/** Longest summary an outline line carries, in characters. */
export const OUTLINE_SUMMARY_CHARS = 60;
/** The outline's size limit, in characters; it is counted in the 32k context budget. */
export const OUTLINE_MAX_CHARS = 6000;
/** Written on an outline line whose topic was never researched; the prompt's outline rule names it. */
export const UNRESEARCHED_MARK = "[unresearched]";

const childrenIndex = (nodes: readonly PlanNode[]): Map<string, PlanNode[]> => {
  const index = new Map<string, PlanNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = index.get(node.parentId);
    if (list) list.push(node);
    else index.set(node.parentId, [node]);
  }
  return index;
};

/** One topic of the subtree below `rootId` with its depth (direct subtopics are 1), parents before children, siblings in map order. */
interface Walked {
  node: PlanNode;
  depth: number;
}
function walk(nodes: readonly PlanNode[], rootId: string): { items: Walked[]; index: Map<string, PlanNode[]> } {
  const index = childrenIndex(nodes);
  const items: Walked[] = [];
  const seen = new Set<string>([rootId]);
  const visit = (id: string, depth: number): void => {
    for (const child of index.get(id) ?? []) {
      // A cycle in a damaged map must not hang the plan.
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      items.push({ node: child, depth });
      visit(child.id, depth + 1);
    }
  };
  visit(rootId, 1);
  return { items, index };
}

export function subtreeStats(nodes: readonly PlanNode[], rootId: string): SubtreeStats {
  const { items, index } = walk(nodes, rootId);
  const hasChildren = (id: string): boolean => (index.get(id)?.length ?? 0) > 0;
  const reached = new Set(items.map(item => item.node.id));
  const childrenOf = (id: string): PlanNode[] => (index.get(id) ?? []).filter(child => reached.has(child.id));
  return {
    levels: items.reduce((deepest, item) => Math.max(deepest, item.depth), 0),
    topics: items.length,
    researched: items.filter(item => item.node.researched).length,
    parents: (childrenOf(rootId).length ? 1 : 0) + items.filter(item => childrenOf(item.node.id).length).length,
    unresearchedLeaves: items.filter(item => !hasChildren(item.node.id) && !item.node.researched).length,
    directParents: items.filter(item => item.depth === 1 && childrenOf(item.node.id).length).length,
    directUnresearchedLeaves: items.filter(
      item => item.depth === 1 && !hasChildren(item.node.id) && !item.node.researched
    ).length
  };
}

/**
 * AI calls a depth choice costs: quick = direct subtopics with subtopics + unresearched direct subtopics without subtopics (each a researched card, no chart) + 1;
 * bottom-up = nodes with subtopics; research-first = unresearched leaves (researched cards, no chart) + nodes with subtopics; each + 1 for the root's chart step
 * (intermediate steps queue none). A researched card costs `researchBatchCalls` of one card (its plan, proofread, fix and picture search included); integration steps are not proofread.
 */
export function integrationCalls(
  stats: SubtreeStats,
  depth: IntegrationDepth,
  research: ResearchCallBasis = {}
): number {
  // The leaves are researched one after the other, each on its own.
  const leaf = researchBatchCalls([1], { ...research, diagrams: false });
  // An integration step is one writing call, which a style with section counts may follow with a repair call.
  const repair = research.countRepair ? 1 : 0;
  if (depth === "quick") return (stats.directParents + 1) * (1 + repair) + stats.directUnresearchedLeaves * leaf + 1;
  if (depth === "bottom-up") return stats.parents * (1 + repair) + 1;
  return stats.unresearchedLeaves * leaf + stats.parents * (1 + repair) + 1;
}

/** Ids of the nodes that integrate their own subtopics, in run order, the root last. Deeper nodes first; siblings in map order. */
export function bottomUpOrder(nodes: readonly PlanNode[], rootId: string): string[] {
  const { items, index } = walk(nodes, rootId);
  const reached = new Set(items.map(item => item.node.id));
  const parents = items.filter(item => (index.get(item.node.id) ?? []).some(child => reached.has(child.id)));
  // Stable: Array.prototype.sort keeps the walk order among equal depths.
  const ordered = [...parents].sort((left, right) => right.depth - left.depth).map(item => item.node.id);
  if ((index.get(rootId) ?? []).length) ordered.push(rootId);
  return ordered;
}

/** Direct subtopics that integrate their own subtopics first in the quick choice (map order); the root follows. */
export function quickOrder(nodes: readonly PlanNode[], rootId: string): string[] {
  const { items, index } = walk(nodes, rootId);
  return items.filter(item => item.depth === 1 && (index.get(item.node.id)?.length ?? 0) > 0).map(item => item.node.id);
}

/** Unresearched leaves, deepest first (the research-first choice researches them before integrating). */
export function unresearchedLeaves(nodes: readonly PlanNode[], rootId: string): string[] {
  const { items, index } = walk(nodes, rootId);
  return [...items]
    .filter(item => !(index.get(item.node.id)?.length ?? 0) && !item.node.researched)
    .sort((left, right) => right.depth - left.depth)
    .map(item => item.node.id);
}

export interface UnresearchedList {
  /** Unresearched topics anywhere below the root. */
  total: number;
  /** Titles of the unresearched topics at depth 1 and 2, in map order. */
  titles: string[];
  /** Unresearched topics deeper than depth 2 (written as one "the other K were not researched" line). */
  deeper: number;
}

export function unresearchedList(nodes: readonly PlanNode[], rootId: string): UnresearchedList {
  const { items } = walk(nodes, rootId);
  const open = items.filter(item => !item.node.researched);
  return {
    total: open.length,
    titles: open.filter(item => item.depth <= 2).map(item => item.node.title),
    deeper: open.filter(item => item.depth > 2).length
  };
}

export interface SubtreeOutline {
  /** The outline text: one line per topic below the direct subtopics' own lines, indented by depth. Empty when nothing is deeper than the direct subtopics. */
  text: string;
  /** Topics below the root, the direct subtopics included. */
  topics: number;
  unresearched: UnresearchedList;
}

const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();
const clip = (value: string, max: number): string => {
  const line = oneLine(value);
  return line.length > max ? `${Array.from(line).slice(0, max).join("")}…` : line;
};

/**
 * The outline of the subtree: each direct subtopic as a heading line (title only; its full text travels elsewhere), then every
 * deeper topic as an indented line with its title, about 60 characters of summary and the unresearched mark. Over `maxChars`
 * the summaries go first (deepest level up), then the deepest levels fold into "(+N subtopics)" on their parent; the titles of
 * depth 2 always stay.
 */
export function buildSubtreeOutline(
  nodes: readonly PlanNode[],
  rootId: string,
  maxChars = OUTLINE_MAX_CHARS
): SubtreeOutline {
  const { items } = walk(nodes, rootId);
  const deepest = items.reduce((max, item) => Math.max(max, item.depth), 0);
  const unresearched = unresearchedList(nodes, rootId);
  if (deepest < 2) return { text: "", topics: items.length, unresearched };
  // Descendants of each topic, for the fold marker.
  const below = new Map<string, number>();
  const index = childrenIndex(nodes);
  const count = (id: string, seen: Set<string>): number => {
    let sum = 0;
    for (const child of index.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      sum += 1 + count(child.id, seen);
    }
    return sum;
  };
  for (const item of items) below.set(item.node.id, count(item.node.id, new Set([rootId, item.node.id])));
  // summaryFrom: summaries are kept at depths below this one (depth > 1 only); foldFrom: topics at this depth or deeper are folded.
  const render = (summaryDepths: ReadonlySet<number>, foldFrom: number): string =>
    items
      .filter(item => item.depth < foldFrom)
      .map(item => {
        const { node, depth } = item;
        const folded = depth + 1 === foldFrom && below.get(node.id)! > 0 ? ` (+${below.get(node.id)} subtopics)` : "";
        const summary =
          depth >= 2 && summaryDepths.has(depth) && node.summary
            ? ` — ${clip(summaryLead(node.summary), OUTLINE_SUMMARY_CHARS)}`
            : "";
        const mark = !node.researched ? ` ${UNRESEARCHED_MARK}` : "";
        return `${"  ".repeat(depth - 1)}- ${oneLine(node.title)}${summary}${mark}${folded}`;
      })
      .join("\n");
  const summaryDepths = new Set<number>();
  for (let depth = 2; depth <= deepest; depth++) summaryDepths.add(depth);
  let foldFrom = deepest + 1;
  let text = render(summaryDepths, foldFrom);
  // Order: drop the deepest summaries, then the next, fold the deepest level, then the rest of the summaries, then fold upward.
  const steps: Array<() => void> = [];
  if (deepest >= 2) steps.push(() => summaryDepths.delete(deepest));
  if (deepest >= 3) steps.push(() => summaryDepths.delete(deepest - 1));
  if (deepest >= 3) steps.push(() => (foldFrom = deepest));
  for (let depth = deepest - 2; depth >= 2; depth--) steps.push(() => summaryDepths.delete(depth));
  for (let depth = deepest - 1; depth >= 3; depth--) steps.push(() => (foldFrom = depth));
  for (const step of steps) {
    if (text.length <= maxChars) break;
    step();
    text = render(summaryDepths, foldFrom);
  }
  return { text, topics: items.length, unresearched };
}

/** Most unresearched titles the closing list names; the rest count in the "deeper" line (decision 5: the note stays readable). */
export const UNRESEARCHED_TITLES_MAX = 60;

/** The text of `TaskContext.subtreeOutline`: the outline lines, then the unresearched list the note's open questions are built from. Empty when there is no outline. */
export function subtreeOutlineText(outline: SubtreeOutline): string {
  if (!outline.text) return "";
  const { total, titles, deeper } = outline.unresearched;
  if (!total) return outline.text;
  const named = titles.slice(0, UNRESEARCHED_TITLES_MAX);
  const rest = deeper + (titles.length - named.length);
  return [
    outline.text,
    `Unresearched topics: ${total} of ${outline.topics}.${named.length ? ` ${named.map(oneLine).join("; ")}.` : ""}${rest ? ` The other ${rest} unresearched topics are deeper down and are not listed.` : ""}`
  ].join("\n\n");
}

/** The whole-tree block of a card's research prompt: its size limit and the longest title, in characters. */
export const CARD_TREE_MAX_CHARS = 6000;
export const CARD_TREE_TITLE_CHARS = 60;

const CARD_TREE_TEXT = {
  zh: { mark: "← 這張卡", more: (count: number) => `另有 ${count} 張` },
  en: { mark: "← this card", more: (count: number) => `${count} more` }
} as const;

export interface CardTree {
  /** One indented line per card: `- [n3] title`, the card being written marked; a folded part reads "N more". */
  text: string;
  /** Short ref (n1, n2…) to node id, for the cards the text shows; a reply that names another ref is not about this map. */
  refs: Record<string, string>;
  /** What the parent, the subtopics and the siblings say now, one line each; absent when none of them has a summary. */
  near?: string;
  /** What other cards say about the concepts this one names ({@link conceptCards}); absent when it names none. */
  concepts?: string;
}

/** The near cards' block and the longest summary in it, in characters: it goes into every look-up of the card. */
export const NEAR_CARDS_MAX_CHARS = 1000;
export const NEAR_SUMMARY_CHARS = 120;

/**
 * The summaries of the cards next to `cardId`: its subtopics first (they answer parts of its question), then the parent, then the
 * siblings in the order given. A card that does not fit is left out whole. Untrusted single-line data.
 */
function nearCards(
  card: PlanNode,
  children: readonly PlanNode[],
  parent: PlanNode | undefined,
  siblings: readonly PlanNode[]
): string {
  let text = "";
  for (const node of [...children, ...(parent ? [parent] : []), ...siblings]) {
    if (node.id === card.id || !node.summary.trim()) continue;
    const line = `- ${clip(node.title, CARD_TREE_TITLE_CHARS)}: ${clip(summaryLead(node.summary), NEAR_SUMMARY_CHARS)}`;
    const next = text ? `${text}\n${line}` : line;
    if (next.length <= NEAR_CARDS_MAX_CHARS) text = next;
  }
  return text;
}

/** How many concept cards a research takes along; their summaries are cut like those of the near cards. */
// Cut: inside, only reference for the AI; the cards themselves stay as they are
export const CONCEPT_CARDS_MAX = 5;

/** The name a card's title gives before its colon or bracket: 「外部觀點：先看同類的結果」 is 外部觀點. */
const conceptName = (title: string): string => title.split(/[：:（(｜|—]/)[0].trim();

/**
 * What the map already says about the concepts `cardId` names: the cards whose name stands in its title or summary, in the order they
 * are named. Not the cards above it (their summaries go along anyway) nor a name inside a longer one that is there too. Untrusted
 * single-line data.
 */
export function conceptCards(nodes: readonly PlanNode[], cardId: string): string {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const card = byId.get(cardId);
  if (!card) return "";
  const above = new Set<string>();
  for (let id: string | null = cardId; id && !above.has(id); id = byId.get(id)?.parentId ?? null) above.add(id);
  const text = `${card.title}\n${card.summary}`.toLocaleLowerCase();
  const word = /[\p{L}\p{N}]/u;
  const at = (name: string): number => {
    // A Latin name counts as a word of its own only; Chinese has no space to tell by.
    for (let from = text.indexOf(name); from >= 0; from = text.indexOf(name, from + 1))
      if (
        !/^[\p{Script=Latin}\p{N}]/u.test(name) ||
        (!word.test(text[from - 1] ?? "") && !word.test(text[from + name.length] ?? ""))
      )
        return from;
    return -1;
  };
  const named = nodes.flatMap(node => {
    const name = conceptName(node.title).toLocaleLowerCase();
    if (above.has(node.id) || name.length < 2 || !node.summary.trim() || isPlaceholder(node.summary)) return [];
    const from = at(name);
    return from < 0 ? [] : [{ node, name, from }];
  });
  const seen = new Set<string>();
  return (
    named
      .filter(({ name }) => !named.some(other => other.name !== name && other.name.includes(name)))
      .sort((a, b) => a.from - b.from)
      .filter(({ name }) => !seen.has(name) && !!seen.add(name))
      // Cut: inside, only reference for the AI; the cards themselves stay as they are
      .slice(0, CONCEPT_CARDS_MAX)
      .map(
        ({ node }) =>
          `- ${clip(node.title, CARD_TREE_TITLE_CHARS)}: ${clip(summaryLead(node.summary), NEAR_SUMMARY_CHARS)}`
      )
      .join("\n")
  );
}

/**
 * The map tree a card's research prompt carries, within `maxChars` (titles clipped; titles are untrusted single-line data).
 * Filled in order: the path from the root to the card, its siblings and its direct subtopics; the root's direct subtopics;
 * then the rest, nearest to the card first, in map order. Over the limit the fill stops and the folded parts are counted.
 * When the first group alone does not fit: the path, the nearest siblings and a count. Null for a one-card map or a card
 * that is not in `nodes`.
 */
export function buildCardTree(
  nodes: readonly PlanNode[],
  cardId: string,
  instruction: "zh" | "en" = "zh",
  maxChars = CARD_TREE_MAX_CHARS
): CardTree | null {
  const byId = new Map(nodes.map((node, order) => [node.id, { node, order }]));
  if (!byId.has(cardId)) return null;
  const index = childrenIndex(nodes);
  const path: PlanNode[] = [];
  for (let id: string | null = cardId, seen = new Set<string>(); id && !seen.has(id);) {
    seen.add(id);
    const found = byId.get(id);
    if (!found) break;
    path.unshift(found.node);
    id = found.node.parentId;
  }
  const rootId = path[0].id;
  // Distance from the card along parent and child links, one pass; a cycle in a damaged map ends at the visited set.
  const distance = new Map<string, number>([[cardId, 0]]);
  for (const queue = [cardId]; queue.length;) {
    const id = queue.shift()!;
    const parent = byId.get(id)!.node.parentId;
    for (const next of [...(parent && byId.has(parent) ? [parent] : []), ...(index.get(id) ?? []).map(n => n.id)])
      if (!distance.has(next)) {
        distance.set(next, distance.get(id)! + 1);
        queue.push(next);
      }
  }
  if (distance.size < 2) return null;
  const order = (id: string): number => byId.get(id)!.order;
  const siblings = (index.get(path.length > 1 ? path[path.length - 2].id : "") ?? []).filter(n => n.id !== cardId);
  siblings.sort((a, b) => Math.abs(order(a.id) - order(cardId)) - Math.abs(order(b.id) - order(cardId)));
  const first = [...path.map(n => n.id), ...siblings.map(n => n.id), ...(index.get(cardId) ?? []).map(n => n.id)];
  const rest = [...(index.get(rootId) ?? []).map(n => n.id)];
  rest.push(...[...distance.keys()].sort((a, b) => distance.get(a)! - distance.get(b)! || order(a) - order(b)));
  const near = nearCards(byId.get(cardId)!.node, index.get(cardId) ?? [], path.at(-2), siblings);
  const concepts = conceptCards(nodes, cardId);
  const text = CARD_TREE_TEXT[instruction];
  const render = (shown: ReadonlySet<string>): CardTree => {
    const lines: string[] = [];
    const refs: Record<string, string> = {};
    const seen = new Set<string>();
    let count = 0;
    const visit = (id: string, depth: number): void => {
      seen.add(id);
      const kids = (index.get(id) ?? []).filter(child => !seen.has(child.id));
      const ref = `n${++count}`;
      refs[ref] = id;
      const title = clip(byId.get(id)!.node.title, CARD_TREE_TITLE_CHARS);
      lines.push(`${"  ".repeat(depth)}- [${ref}] ${title}${id === cardId ? `\u3000${text.mark}` : ""}`);
      let hidden = 0;
      for (const child of kids) {
        if (shown.has(child.id)) visit(child.id, depth + 1);
        else hidden++;
      }
      if (hidden) lines.push(`${"  ".repeat(depth + 1)}- ${text.more(hidden)}`);
    };
    visit(rootId, 0);
    return { text: lines.join("\n"), refs, ...(near ? { near } : {}), ...(concepts ? { concepts } : {}) };
  };
  // Parents come before children in every list, so any prefix is a connected tree.
  const fill = (ids: readonly string[], required: number): CardTree => {
    const shown = new Set<string>(ids.slice(0, required));
    let best = render(shown);
    for (const id of ids.slice(required)) {
      if (shown.has(id)) continue;
      shown.add(id);
      const next = render(shown);
      if (next.text.length > maxChars) break;
      best = next;
    }
    return best;
  };
  const all = render(new Set(distance.keys()));
  if (all.text.length <= maxChars) return all;
  const groupOne = render(new Set(first));
  if (groupOne.text.length > maxChars) return fill([...path.map(n => n.id), ...siblings.map(n => n.id)], path.length);
  return fill([...first, ...rest], first.length);
}

/** The longest summary a knowledge outline line carries, in characters. */
export const KNOWLEDGE_SUMMARY_CHARS = 200;

/** Unresearched cards of the tree under `rootId`, the root included, shallow first (siblings in map order): the cards 全部研究 writes in a knowledge tree. A root with no subtopics has no tree: none. */
export function knowledgeCards(nodes: readonly PlanNode[], rootId: string): string[] {
  const { items } = walk(nodes, rootId);
  if (!items.length) return [];
  const root = nodes.find(node => node.id === rootId);
  const ordered = [...items].sort((left, right) => left.depth - right.depth).map(item => item.node);
  return [...(root ? [root] : []), ...ordered].filter(node => !node.researched || node.overview).map(node => node.id);
}

/**
 * The outline of the whole tree `cardId` is in, one line per card (title and summary), the card marked, within `maxChars`. Over the
 * limit the summaries go first, then the lines, the cards farthest from this one first. Titles and summaries are untrusted single-line data.
 */
export function buildKnowledgeOutline(
  nodes: readonly PlanNode[],
  cardId: string,
  instruction: "zh" | "en" = "zh",
  maxChars = CARD_TREE_MAX_CHARS
): string {
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (!byId.has(cardId)) return "";
  let rootId = cardId;
  for (const seen = new Set<string>(); !seen.has(rootId);) {
    seen.add(rootId);
    const parent = byId.get(rootId)!.parentId;
    if (!parent || !byId.has(parent)) break;
    rootId = parent;
  }
  const { items } = walk(nodes, rootId);
  const lines = [{ node: byId.get(rootId)!, depth: 0 }, ...items.map(item => ({ node: item.node, depth: item.depth }))];
  const index = childrenIndex(nodes);
  const distance = new Map<string, number>([[cardId, 0]]);
  for (const queue = [cardId]; queue.length;) {
    const id = queue.shift()!;
    const parent = byId.get(id)!.parentId;
    for (const next of [...(parent && byId.has(parent) ? [parent] : []), ...(index.get(id) ?? []).map(n => n.id)])
      if (!distance.has(next)) {
        distance.set(next, distance.get(id)! + 1);
        queue.push(next);
      }
  }
  const far = (id: string): number => distance.get(id) ?? Number.MAX_SAFE_INTEGER;
  const farthest = [...lines].sort((a, b) => far(b.node.id) - far(a.node.id)).map(line => line.node.id);
  // Every line in both lengths, worked out once: a big map drops hundreds of summaries, one at a time, until the rest fits.
  const parts = new Map(
    lines.map(({ node, depth }) => {
      const head = `${"  ".repeat(depth)}- ${clip(node.title, CARD_TREE_TITLE_CHARS)}`;
      const mark = node.id === cardId ? `\u3000${CARD_TREE_TEXT[instruction].mark}` : "";
      const summary = node.summary ? ` — ${clip(summaryLead(node.summary), KNOWLEDGE_SUMMARY_CHARS)}` : "";
      return [node.id, { head, summary, mark }];
    })
  );
  const width = ({ head, summary, mark }: { head: string; summary: string; mark: string }): number =>
    head.length + summary.length + mark.length + 1;
  let length = -1; // The last line has no line break after it.
  for (const part of parts.values()) length += width(part);
  for (const id of farthest) {
    if (length <= maxChars) break;
    const part = parts.get(id)!;
    length -= part.summary.length;
    part.summary = "";
  }
  for (const id of farthest) {
    if (length <= maxChars || id === cardId) break;
    length -= width(parts.get(id)!);
    parts.delete(id);
  }
  return [...parts.values()].map(({ head, summary, mark }) => head + summary + mark).join("\n");
}
