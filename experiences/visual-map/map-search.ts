import { foldSearchText, foldSearchTextCached } from "../../i18n/han-fold";
import type { MapNode } from "../../map-graph";

export { foldSearchText } from "../../i18n/han-fold";

/** What a topic offers to a search: its title and its body (summary and Detail). */
export interface SearchText {
  title: string;
  body: string;
}

export interface MapMatches {
  matches: string[];
  /** Matches whose title does not contain the query: only the summary or Detail does. */
  bodyOnly: ReadonlySet<string>;
  /** How many of them, at the start, have the query as their whole title. */
  exact: number;
}

/** Ids whose title, summary or Detail contains the query (literal substring, folded): first the cards of exactly that name, then the rest, both in `order`. A blank query matches nothing. */
export function searchMatches(order: string[], textOf: (id: string) => SearchText, query: string): MapMatches {
  const needle = foldSearchText(query.trim());
  const matches: string[] = [];
  const exact: string[] = [];
  const bodyOnly = new Set<string>();
  if (!needle) return { matches, bodyOnly, exact: 0 };
  for (const id of order) {
    const text = textOf(id);
    const title = foldSearchTextCached(text.title);
    if (title.trim() === needle) exact.push(id);
    else if (title.includes(needle)) matches.push(id);
    else if (foldSearchTextCached(text.body).includes(needle)) {
      matches.push(id);
      bodyOnly.add(id);
    }
  }
  return { matches: [...exact, ...matches], bodyOnly, exact: exact.length };
}

export function findMatches(order: string[], textOf: (id: string) => SearchText, query: string): string[] {
  return searchMatches(order, textOf, query).matches;
}

export interface MapMatchStep {
  id: string;
  /** 0-based position within `matches`. */
  index: number;
  total: number;
}

/**
 * Cycles through `matches`. When `currentId` is not a match, moves from its place in `order` in the `delta` direction; with cards of
 * exactly the searched name (`exact`), forward starts at the first of them.
 */
export function nextMatch(
  order: string[],
  matches: string[],
  currentId: string | null,
  delta: 1 | -1,
  exact = 0
): MapMatchStep | null {
  const total = matches.length;
  if (total === 0) return null;
  const at = (index: number): MapMatchStep => ({ id: matches[index], index, total });
  const inMatches = currentId === null ? -1 : matches.indexOf(currentId);
  if (inMatches >= 0) return at((inMatches + delta + total) % total);
  if (exact && delta === 1) return at(0);
  const position = currentId === null ? -1 : order.indexOf(currentId);
  if (position < 0) return at(delta === 1 ? 0 : total - 1);
  const rank = new Map(order.map((id, i) => [id, i] as const));
  const ranks = matches.map(id => rank.get(id) ?? -1);
  if (delta === 1) {
    const found = ranks.findIndex(r => r > position);
    return at(found >= 0 ? found : 0);
  }
  for (let i = total - 1; i >= 0; i--) if (ranks[i] < position) return at(i);
  return at(total - 1);
}

/** Collapsed ancestors of `id`, root first. Stops at a missing parent or a cycle; an unknown `id` gives []. */
export function collapsedAncestors(nodes: readonly MapNode[], id: string): string[] {
  const byId = new Map(nodes.map(node => [node.id, node] as const));
  const start = byId.get(id);
  if (!start) return [];
  const seen = new Set<string>([id]);
  const result: string[] = [];
  let parentId = start.parentId;
  while (parentId !== null && !seen.has(parentId)) {
    const parent = byId.get(parentId);
    if (!parent) break;
    seen.add(parentId);
    if (parent.collapsed === true) result.unshift(parent.id);
    parentId = parent.parentId;
  }
  return result;
}
