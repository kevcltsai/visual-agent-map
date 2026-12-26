// One tree as 逐層看 walks it: who is under whom, in the order the map shows. Pure, no DOM and no layout.
import type { MapNode } from "../../../map-graph";
import type { LayoutKind } from "../../../map-layout";
import { sideFromOffset } from "../../../layouts/balanced";
import { bySiblingAxis } from "../presentation-order";
import { isSplitRef } from "../branch-split/split-ref";
import { isPlanned } from "./planned-cards";

/** A text block hung on a card: read as a card without anything under it. */
export interface LevelText {
  id: string;
  parentId: string;
  x: number;
  y: number;
}

export class LevelTree {
  private readonly parents = new Map<string, string | null>();
  private readonly children = new Map<string, string[]>();
  constructor(
    readonly rootId: string,
    nodes: readonly MapNode[],
    texts: readonly LevelText[],
    direction: LayoutKind
  ) {
    const under = new Map<string, Array<{ id: string; x: number; y: number }>>();
    for (const item of [...nodes, ...texts]) {
      if (!item.parentId) continue;
      const list = under.get(item.parentId);
      if (list) list.push(item);
      else under.set(item.parentId, [item]);
    }
    const root = nodes.find(node => node.id === rootId);
    this.parents.set(rootId, null);
    const queue = [rootId];
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const kids = (under.get(id) ?? []).filter(kid => !this.parents.has(kid.id));
      const sorted = id === rootId ? firstLevel(kids, root?.x ?? 0, direction) : below(kids, direction);
      for (const kid of sorted) this.parents.set(kid.id, id);
      this.children.set(
        id,
        sorted.map(kid => kid.id)
      );
      queue.push(...this.children.get(id)!);
    }
  }
  /** The same tree without what hangs under its first level. */
  top(): LevelTree {
    const top = new LevelTree(this.rootId, [], [], "right");
    for (const kid of this.kids(this.rootId)) top.parents.set(kid, this.rootId);
    top.children.set(this.rootId, [...this.kids(this.rootId)]);
    return top;
  }
  has(id: string): boolean {
    return this.parents.has(id);
  }
  ids(): string[] {
    return [...this.parents.keys()];
  }
  parent(id: string): string | null {
    return this.parents.get(id) ?? null;
  }
  kids(id: string): readonly string[] {
    return this.children.get(id) ?? [];
  }
  /** The cards above `id`, the root first. */
  above(id: string): string[] {
    const path: string[] = [];
    for (let up = this.parent(id); up; up = this.parent(up)) path.unshift(up);
    return path;
  }
  depth(id: string): number {
    return this.above(id).length;
  }
  /** Every card under `id`, at any depth. */
  under(id: string): string[] {
    return this.kids(id).flatMap(kid => [kid, ...this.under(kid)]);
  }
  /** The cards directly below that the map has now, without those a chat plan would only make. */
  there(id: string): readonly string[] {
    return this.kids(id).filter(kid => !isPlanned(kid));
  }
  /** The cards directly below that are read here. A branch that is a map of its own is read there: going on passes it by. */
  reads(id: string): readonly string[] {
    return this.there(id).filter(kid => !isSplitRef(kid));
  }
  /**
   * The next card to read: the one after `id` in its group, after the last one the card that follows the group's parent. Null after
   * the last group: reading stops there. Back goes to the card before, from the first one to the parent.
   */
  step(id: string, by: 1 | -1): string | null {
    const parent = this.parent(id);
    if (!parent) return by === 1 ? (this.reads(id)[0] ?? null) : null;
    const group = this.reads(parent);
    const next = group[group.indexOf(id) + by];
    if (next) return next;
    if (by === -1) return parent === this.rootId ? null : parent;
    return parent === this.rootId ? null : this.step(parent, 1);
  }
  /** Where an arrow key leads on the whole map: along the level, to the card above, to the first below. Undefined: not a key for that. */
  beside(id: string, key: string, direction: LayoutKind): string | null | undefined {
    if (key === "ArrowDown") return this.step(id, 1);
    if (key === "ArrowUp") return this.step(id, -1);
    const [out, into] = direction === "left" ? ["ArrowRight", "ArrowLeft"] : ["ArrowLeft", "ArrowRight"];
    if (key === out) return this.parent(id);
    return key === into ? this.there(id)[0] : undefined;
  }
}

type Placed = { id: string; x: number; y: number };

/** A balanced map reads its right half first; where the place of a first-level card is its meaning (timeline, fishbone, radial), the stored order counts. */
function firstLevel(kids: Placed[], rootX: number, direction: LayoutKind): Placed[] {
  if (direction === "timeline" || direction === "fishbone" || direction === "radial") return kids;
  if (direction !== "balanced") return below(kids, direction);
  const left = (kid: Placed): boolean =>
    (sideFromOffset(kid.x - rootX) ?? (kid.x < rootX ? "left" : "right")) === "left";
  const byY = bySiblingAxis("y");
  return [...kids.filter(kid => !left(kid)).sort(byY), ...kids.filter(left).sort(byY)];
}
function below(kids: Placed[], direction: LayoutKind): Placed[] {
  if (direction === "radial") return kids;
  return [...kids].sort(bySiblingAxis(direction === "down" || direction === "up" ? "x" : "y"));
}
