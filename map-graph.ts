/** Graph basics shared by the plugin and the share viewer. No imports: the viewer bundle must stay small and browser-only. */
export interface MapNode {
  id: string;
  path: string;
  parentId: string | null;
  x: number;
  y: number;
  collapsed: boolean;
  /** Custom card width in canvas units; absent means the standard CARD_WIDTH. Only 200-560 values other than 280 are stored. */
  width?: number;
  /** Custom card height in canvas units; absent means "as tall as the content". Any value in 80-720 is stored (there is no default to compare against). */
  height?: number;
  /** This branch's own arrangement, instead of the map's; only right, left, down and up are stored (decision D9). */
  layout?: { direction: "right" | "left" | "down" | "up" };
  /**
   * This topic hangs after the attached text block with this id: it is drawn and laid out as the block's follower, but
   * `parentId` is still the real topic the block hangs on (never a text id; a text is not a node). Dropped on read when it
   * does not match an attached text of the same parent.
   */
  afterTextId?: string;
  /**
   * The kind of the tree this card is the root of: "analysis" marks a Bottom-up analysis tree, read only on a root (a
   * child inherits its root's kind through `treeKindOf`). "book" marks a book tree: it lays out top-down like a knowledge
   * tree (so `treeKindOf` still says "topdown") and only gets its own area and name (`isBookRoot`). Absent, or any other
   * value, is a Top-down mind map.
   */
  treeKind?: "analysis" | "book";
  /**
   * The AI's suggested cards of this card that are still open, by title (core/suggested-cards.ts); absent while the user has
   * added or dismissed none. Once set it only gets shorter: what a later research suggests is not offered again.
   */
  suggestionsLeft?: string[];
  aimKind?: AimNodeKind;
  aimQuestion?: {
    requestId: string;
    parentBranchId?: string | null;
    options: { id: string; label: string }[];
    allowMultiple: boolean;
    allowFreeText: boolean;
  };
  aimConvergesFromNodeIds?: string[];
  /** Explicitly removed follow-ups must not be recreated by crash recovery. */
  aimDismissedQuestionRequestIds?: string[];
}
/** The kind of the tree holding `id`: "analysis" when its root is marked so, else "topdown" (every old map). */
export function treeKindOf(nodes: readonly MapNode[], id: string): "analysis" | "topdown" {
  if (!nodes.some(node => node.treeKind === "analysis")) return "topdown";
  const byId = new Map(nodes.map(node => [node.id, node]));
  const seen = new Set<string>();
  let node = byId.get(id);
  while (node?.parentId && !seen.has(node.id)) {
    seen.add(node.id);
    node = byId.get(node.parentId);
  }
  return node && !node.parentId && node.treeKind === "analysis" ? "analysis" : "topdown";
}
/** True for the root of a book tree (a root card marked `treeKind: "book"`). */
export function isBookRoot(node: Pick<MapNode, "parentId" | "treeKind"> | undefined): boolean {
  return !!node && !node.parentId && node.treeKind === "book";
}
/** Every card of every analysis tree: "root" for the marked conclusion, "member" for the cards below it. One pass for a whole paint. */
export function analysisRoles(nodes: readonly MapNode[]): Map<string, "root" | "member"> {
  const roles = new Map<string, "root" | "member">();
  const roots = nodes.filter(node => !node.parentId && node.treeKind === "analysis");
  if (!roots.length) return roles;
  const kids = new Map<string, string[]>();
  for (const node of nodes) if (node.parentId) kids.set(node.parentId, [...(kids.get(node.parentId) ?? []), node.id]);
  const todo: string[] = [];
  for (const root of roots) {
    roles.set(root.id, "root");
    todo.push(root.id);
  }
  for (let id = todo.pop(); id !== undefined; id = todo.pop())
    for (const child of kids.get(id) ?? [])
      if (!roles.has(child)) {
        roles.set(child, "member");
        todo.push(child);
      }
  return roles;
}
export type AimNodeKind = "topic" | "question" | "answer" | "research" | "synthesis" | "conclusion";

/** The smallest zoom a map can have: only 「顯示全部」 goes this far, for a map of any size. */
export const SMALLEST_ZOOM = 0.001;
/** Standard card width and the range a user can resize it to, in canvas units. */
export const CARD_WIDTH = 280;
export const CARD_WIDTH_MIN = 200;
export const CARD_WIDTH_MAX = 560;
export const CARD_WIDTH_STEP = 40;

/** Rounds and clamps a width into the allowed range; undefined for anything that is not a finite number. */
export function clampCardWidth(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(CARD_WIDTH_MAX, Math.max(CARD_WIDTH_MIN, Math.round(value)));
}

/** The range a user can resize a card's height to, in canvas units. There is no standard height: absent means fit the content. */
export const CARD_HEIGHT_MIN = 80;
export const CARD_HEIGHT_MAX = 720;
export const CARD_HEIGHT_STEP = 40;

/** Rounds and clamps a height into the allowed range; undefined for anything that is not a finite number. */
export function clampCardHeight(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(CARD_HEIGHT_MAX, Math.max(CARD_HEIGHT_MIN, Math.round(value)));
}

/**
 * The virtual tree for layout and reading order: a node whose `afterTextId` names a text in `texts` (text id -> the topic it
 * hangs on) with the same parent as the node gets that text as its parent. Everything else, and the whole list when nothing
 * qualifies, is returned as it is. The result is for reading only; its `parentId` must never be saved.
 */
export function withTextParents(nodes: MapNode[], texts: ReadonlyMap<string, string>): MapNode[] {
  if (!texts.size) return nodes;
  let changed = false;
  const out = nodes.map(node => {
    const textId = node.afterTextId;
    if (textId === undefined || texts.get(textId) !== node.parentId) return node;
    changed = true;
    return { ...node, parentId: textId };
  });
  return changed ? out : nodes;
}

export function parentIdsForNode(node: MapNode): string[] {
  const convergenceParents = node.aimKind === "question" ? [] : (node.aimConvergesFromNodeIds ?? []);
  return [...(node.parentId ? [node.parentId] : []), ...convergenceParents.filter(id => id !== node.parentId)];
}

/** Children of each parent id, in `nodes` order. One pass, so walking a branch never rescans the whole map. */
export function childIndex(nodes: readonly MapNode[]): Map<string, MapNode[]> {
  const index = new Map<string, MapNode[]>();
  for (const node of nodes) {
    const key = node.parentId ?? "";
    const list = index.get(key);
    if (list) list.push(node);
    else index.set(key, [node]);
  }
  return index;
}
export function walkDescendants(index: Map<string, MapNode[]>, id: string, found: Set<string>): void {
  const pending = [id];
  while (pending.length) {
    const parent = pending.pop()!;
    for (const node of index.get(parent) ?? []) {
      if (node.id !== id && !found.has(node.id)) {
        found.add(node.id);
        pending.push(node.id);
      }
    }
  }
}
/** How many topics sit under `id`, from a prebuilt child index. */
export function branchSize(index: Map<string, MapNode[]>, id: string): number {
  const found = new Set<string>();
  walkDescendants(index, id, found);
  return found.size;
}
/** Counts every branch once per tree snapshot; malformed duplicate ids and cycles keep the original distinct-id walk. */
export function branchSizeResolver(index: Map<string, MapNode[]>): (id: string) => number {
  const parentOf = new Map<string, string>();
  const remaining = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const [parent, children] of index) {
    for (const node of children) {
      if (!node.id || parentOf.has(node.id)) return id => branchSize(index, id);
      parentOf.set(node.id, parent);
      remaining.set(node.id, index.get(node.id)?.length ?? 0);
      counts.set(node.id, 0);
    }
  }
  const ready = [...remaining].filter(([, count]) => count === 0).map(([id]) => id);
  while (ready.length) {
    const id = ready.pop()!;
    const parent = parentOf.get(id)!;
    if (!remaining.has(parent)) continue;
    counts.set(parent, counts.get(parent)! + counts.get(id)! + 1);
    const left = remaining.get(parent)! - 1;
    remaining.set(parent, left);
    if (left === 0) ready.push(parent);
  }
  return id => (remaining.get(id) === 0 ? counts.get(id)! : branchSize(index, id));
}

export function descendants(nodes: MapNode[], id: string): Set<string> {
  const found = new Set<string>();
  walkDescendants(childIndex(nodes), id, found);
  return found;
}
/**
 * The nodes the canvas draws: everything not under a collapsed branch. `rootId` narrows the result to that node and its
 * branch (a view-only focus; the branch is drawn by its own collapsed flags, whatever its ancestors say), and `expand`
 * names collapsed branches to draw open for now. Both are optional; without them the result is what it always was.
 */
export function visibleNodes(nodes: MapNode[], options?: { rootId?: string; expand?: ReadonlySet<string> }): MapNode[] {
  const index = childIndex(nodes);
  let pool = nodes;
  if (options?.rootId && nodes.some(node => node.id === options.rootId)) {
    const branch = new Set([options.rootId]);
    walkDescendants(index, options.rootId, branch);
    pool = nodes.filter(node => branch.has(node.id));
  }
  const hidden = new Set<string>();
  for (const node of pool)
    if (node.collapsed && !options?.expand?.has(node.id) && !hidden.has(node.id))
      walkDescendants(index, node.id, hidden);
  return pool.filter(node => !hidden.has(node.id));
}
/**
 * Sets every branch's collapsed flag at once. `shownLevels` is how many levels below the roots stay visible:
 * 0 shows only the roots, 2 shows children and grandchildren, and `null` expands everything. Leaves are left alone.
 */
export function applyCollapseLevel(nodes: MapNode[], shownLevels: number | null): void {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const depthOf = (node: MapNode): number => {
    let depth = 0;
    const seen = new Set([node.id]);
    for (
      let parent = node.parentId;
      parent && byId.has(parent) && !seen.has(parent);
      parent = byId.get(parent)!.parentId
    ) {
      seen.add(parent);
      depth++;
    }
    return depth;
  };
  const parents = new Set(nodes.map(node => node.parentId).filter((id): id is string => !!id && byId.has(id)));
  for (const node of nodes) {
    if (!parents.has(node.id)) continue;
    node.collapsed = shownLevels === null ? false : depthOf(node) >= shownLevels;
  }
}
