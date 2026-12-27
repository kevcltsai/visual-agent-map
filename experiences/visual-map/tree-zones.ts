// Pure rules for the tinted area behind each tree (question tree / knowledge tree). The view draws what this returns.
import { boundaryBounds, type Rect } from "./canvas-items";

/** The kinds of tree that get an area: a question tree, a knowledge tree and a book tree. */
export type ZoneKind = "issue" | "knowledge" | "book";

/** A card of the map, as far as the zones care. */
export interface ZoneNode {
  id: string;
  parentId?: string | null;
  treeKind?: unknown;
}
/** One tree that gets an area: its root, its kind and every card in it. */
export interface ZoneTree {
  rootId: string;
  kind: ZoneKind;
  ids: string[];
}
/** The area behind a tree. */
export interface Zone {
  rootId: string;
  kind: ZoneKind;
  rect: Rect;
}

/** The name each kind of tree shows on its area. */
export const TREE_KIND_KEY = {
  issue: "ui.tree_kind_analysis",
  knowledge: "ui.tree_kind_topdown",
  book: "ui.tree_kind_book"
} as const;

/**
 * Whether a map names its trees: never an AIM map, and not a map that is one whole book (an older book without a tree of its own).
 * A book tree keeps the names of all trees while its book is made and after: that is when they have to be told apart.
 */
export function treesNamed(map: { aim?: unknown; nodes: readonly ZoneNode[] } | null, hasBook: boolean): boolean {
  if (!map || map.aim) return false;
  return !hasBook || map.nodes.some(node => !node.parentId && node.treeKind === "book");
}

/** Space around the cards, and the extra space above them for the name. */
export const ZONE_PAD = 16;
export const ZONE_TITLE = 32;

/**
 * Which trees get an area. A root marked `analysis` always does (a question tree, even alone), and so does one marked `book`
 * (a book tree); an unmarked root only when it has cards below it (a knowledge tree). A root in `skipRoots` (a picture's topic) never does.
 */
export function zoneTrees(nodes: readonly ZoneNode[], skipRoots: ReadonlySet<string> = new Set()): ZoneTree[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rootOf = new Map<string, string>();
  const find = (id: string): string | null => {
    const seen = new Set<string>();
    let node = byId.get(id);
    while (node?.parentId && !seen.has(node.id)) {
      seen.add(node.id);
      const up = byId.get(node.parentId);
      if (!up) return null;
      node = up;
    }
    return node && !node.parentId ? node.id : null;
  };
  const trees = new Map<string, string[]>();
  for (const node of nodes) {
    const root = rootOf.get(node.id) ?? find(node.id);
    if (root === null) continue;
    rootOf.set(node.id, root);
    const list = trees.get(root);
    if (list) list.push(node.id);
    else trees.set(root, [node.id]);
  }
  const result: ZoneTree[] = [];
  for (const [rootId, ids] of trees) {
    if (skipRoots.has(rootId)) continue;
    const mark = byId.get(rootId)?.treeKind;
    const kind: ZoneKind = mark === "analysis" ? "issue" : mark === "book" ? "book" : "knowledge";
    if (kind === "knowledge" && ids.length < 2) continue;
    result.push({ rootId, kind, ids });
  }
  return result;
}

/**
 * The area of each tree: the box around the cards that have a rect now (a folded-away card has none), `ZONE_PAD` around,
 * `ZONE_TITLE` more above for the name. `others` are the rects of every other card; the padding stops short of them.
 * `brackets`: where the words of the tree's summary brackets stand, which belong to it too.
 */
export function zoneRects(
  trees: readonly ZoneTree[],
  rectOf: (id: string) => Rect | null | undefined,
  others: (ids: readonly string[]) => readonly Rect[] = () => [],
  brackets: (ids: readonly string[]) => readonly Rect[] = () => []
): Zone[] {
  const zones: Zone[] = [];
  for (const tree of trees) {
    const box = boundaryBounds(tree.ids, rectOf, ZONE_PAD, others(tree.ids));
    if (!box) continue;
    const words = brackets(tree.ids);
    const left = Math.min(box.x, ...words.map(each => each.x));
    const top = Math.min(box.y, ...words.map(each => each.y));
    const right = Math.max(box.x + box.w, ...words.map(each => each.x + each.w));
    const bottom = Math.max(box.y + box.h, ...words.map(each => each.y + each.h));
    zones.push({
      rootId: tree.rootId,
      kind: tree.kind,
      rect: { x: left, y: top - ZONE_TITLE, w: right - left, h: bottom - top + ZONE_TITLE }
    });
  }
  return zones;
}

/** The rects of every card that is not one of `ids`: the neighbours a tree's area keeps its padding off. */
export function zoneNeighbours(rects: ReadonlyMap<string, Rect>, ids: readonly string[]): Rect[] {
  const own = new Set(ids);
  const out: Rect[] = [];
  for (const [id, rect] of rects) if (!own.has(id)) out.push(rect);
  return out;
}
