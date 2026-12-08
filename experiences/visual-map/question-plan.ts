/**
 * Which cards an integration rests on, across trees: a card's own subtopics, the cards it derives from and the cards that support it
 * (same map). Pure: no view, no I/O. Used by the integration run, Research All and the map chat roll-up.
 */
import { buildSubtreeOutline, subtreeOutlineText, type PlanNode } from "./subtree-plan";

/** The part of a relation this module reads. */
export interface BasisLink {
  kind: string;
  from: string;
  to: string;
}

/** The note facts that make a card the final-question card of its map. */
export interface FinalQuestionNote {
  topicKind?: string;
  prompt: string;
  sourcePaths: readonly string[];
  aiCard?: boolean;
}

/**
 * A final-question card: type conclusion, a question text in `prompt`, not an AI card, no source files (a multi-select integration
 * card has them), and not on a picture-book map.
 */
export function isFinalQuestion(note: FinalQuestionNote | undefined, bookMap: boolean): boolean {
  return (
    !!note &&
    !bookMap &&
    !note.aiCard &&
    note.topicKind === "conclusion" &&
    note.prompt.trim() !== "" &&
    note.sourcePaths.length === 0
  );
}

/** Subtopics first, then the cards it derives from, then the cards that support it. No duplicates, never itself, missing cards ignored. */
export function basisIds(nodes: readonly PlanNode[], relations: readonly BasisLink[], id: string): string[] {
  const known = new Set(nodes.map(node => node.id));
  if (!known.has(id)) return [];
  const out: string[] = [];
  const add = (other: string): void => {
    if (other !== id && known.has(other) && !out.includes(other)) out.push(other);
  };
  for (const node of nodes) if (node.parentId === id) add(node.id);
  for (const link of relations) if (link.kind === "derives_from" && link.from === id) add(link.to);
  for (const link of relations) if (link.kind === "supports" && link.to === id) add(link.from);
  return out;
}

/** Everything the card rests on, directly or through other cards (never the card itself). */
export function supportOf(nodes: readonly PlanNode[], relations: readonly BasisLink[], id: string): string[] {
  const seen = new Set<string>([id]);
  const out: string[] = [];
  const queue = [id];
  while (queue.length) {
    for (const next of basisIds(nodes, relations, queue.shift()!)) {
      if (seen.has(next)) continue;
      seen.add(next);
      out.push(next);
      queue.push(next);
    }
  }
  return out;
}

/** Stable topological pass: a card follows the cards it rests on. No citations: the input order. A cycle: the first remaining id. */
export function orderByBasis(ids: readonly string[], basis: (id: string) => readonly string[]): string[] {
  const rest = [...ids];
  const out: string[] = [];
  while (rest.length) {
    const at = rest.findIndex(id => !basis(id).some(other => other !== id && rest.includes(other)));
    out.push(...rest.splice(at < 0 ? 0 : at, 1));
  }
  return out;
}

/** A final-question card with nothing linked to it rests on the root of every other tree (the model may have forgotten the links). */
export function withRootFallback(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[],
  questionId: string
): BasisLink[] {
  if (basisIds(nodes, relations, questionId).length) return [...relations];
  const roots = nodes.filter(node => node.parentId === null && node.id !== questionId);
  return [...relations, ...roots.map(root => ({ kind: "derives_from", from: questionId, to: root.id }))];
}

/**
 * The cards to integrate, bottom-up, the target last. A card is in when it has a researched (or already included) basis card and is
 * either not researched yet or rests on a changed or already included card. `changed`: cards whose text changed in this run.
 * `rewritable` (when given): a card that already has an answer is rewritten only if it is in this set; no answer is rewritten upward on its own.
 */
export function rollupOrder(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[],
  targetId: string,
  changed: ReadonlySet<string>,
  rewritable?: ReadonlySet<string>
): string[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const basis = (id: string): string[] => basisIds(nodes, relations, id);
  const kept = (id: string): boolean => !byId.get(id)?.researched || !rewritable || rewritable.has(id);
  const support = supportOf(nodes, relations, targetId);
  const included = new Set<string>();
  const out: string[] = [];
  for (const id of orderByBasis(support, basis)) {
    const parts = basis(id);
    if (!parts.length || !parts.some(part => byId.get(part)?.researched || included.has(part))) continue;
    if (!kept(id)) continue;
    if (byId.get(id)?.researched && !parts.some(part => changed.has(part) || included.has(part))) continue;
    included.add(id);
    out.push(id);
  }
  const top = basis(targetId);
  if (kept(targetId) && top.some(part => byId.get(part)?.researched || included.has(part))) out.push(targetId);
  return out;
}

/**
 * One outline of everything a card cites, as if each cited card were a subtopic of it, so a tree of two levels (a root and its
 * leaves) still lists its topics with the `[unresearched]` marks, and the one outline limit is shared. "" when the card cites nothing.
 */
export function citedOutlineText(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[],
  id: string,
  maxChars?: number
): string {
  const cited = new Set(basisIds(nodes, relations, id));
  const joined = nodes.map(node => (cited.has(node.id) && node.parentId !== id ? { ...node, parentId: id } : node));
  return subtreeOutlineText(buildSubtreeOutline(joined, id, maxChars));
}
