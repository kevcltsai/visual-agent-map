// The lines of 逐層看, on the whole map and in the menu.
import type { LayoutKind } from "../../../map-layout";
import { fishboneSpinePathData, treeEdgePathData, type RelationBox } from "../relation-geometry";
import type { LevelTree } from "./level-tree";
import type { MenuLine } from "./menu-layout";
import { smallHeight } from "./flow-layout";
import { trunkPath } from "./trunk";
import type { LevelBox, WholeLayout } from "./whole-layout";

/** Numbers the arrow heads: every drawing on the page needs its own id. */
let heads = 0;

export function drawLevelLines(parent: HTMLElement, lines: readonly MenuLine[]): void {
  const svg = createSvg("svg");
  svg.addClass("vam-level-lines");
  svg.setAttribute("aria-hidden", "true");
  const headId = `vam-level-head-${++heads}`;
  if (lines.some(line => line.arrow)) {
    const marker = createSvg("marker");
    for (const [name, value] of Object.entries({
      id: headId,
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "7",
      markerHeight: "7",
      orient: "auto"
    }))
      marker.setAttribute(name, value);
    const tip = createSvg("path");
    tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    marker.appendChild(tip);
    svg.appendChild(marker);
  }
  for (const line of lines) {
    const path = createSvg("path");
    path.setAttribute("d", line.d);
    path.addClass("vam-level-line-path");
    if (line.arrow) path.setAttribute("marker-end", `url(#${headId})`);
    svg.appendChild(path);
  }
  parent.appendChild(svg);
}

const boxOf = ({ x, y, w, h }: LevelBox): RelationBox => ({ x, y, width: w, height: h });

const middle = (box: LevelBox): number => box.y + box.h / 2;
const centre = (box: LevelBox): number => box.x + box.w / 2;

/** The line to a card that stands above its topic starts under the names of what is in it, not across them. */
function withNames(layout: WholeLayout, id: string, topic: LevelBox): LevelBox {
  const box = layout.boxes.get(id)!,
    names = layout.inside?.get(id);
  return names && names.y + names.h <= middle(topic) ? { ...box, h: names.y + names.h - box.y } : box;
}

/** From a card to those in it, by the layout: a trunk on every side that has cards; a timeline, a fishbone and a radial map keep their shape. */
function linesTo(from: LevelBox, kids: readonly LevelBox[], direction: LayoutKind, depth: number): string[] {
  if (direction === "timeline" && depth === 1) {
    // Its cards stand on the axis: one line behind all of them.
    const end = Math.max(...kids.map(box => box.x));
    return [`M ${from.x + from.w} ${middle(from)} H ${end}`];
  }
  if (direction === "radial" || (direction === "fishbone" && depth < 3))
    return kids.map(box => treeEdgePathData(boxOf(from), boxOf(box), direction, depth));
  if (direction === "down" || direction === "up" || direction === "timeline") {
    const above = kids.filter(box => box.y + box.h <= from.y);
    const below = kids.filter(box => !above.includes(box));
    return [
      trunkPath(
        { x: centre(from), y: from.y },
        above.map(box => ({ x: centre(box), y: box.y + box.h })),
        "y"
      ),
      trunkPath(
        { x: centre(from), y: from.y + from.h },
        below.map(box => ({ x: centre(box), y: box.y })),
        "y"
      )
    ];
  }
  const left = kids.filter(box => box.x < from.x);
  const right = kids.filter(box => !left.includes(box));
  return [
    trunkPath(
      { x: from.x, y: middle(from) },
      left.map(box => ({ x: box.x + box.w, y: middle(box) })),
      "x"
    ),
    trunkPath(
      { x: from.x + from.w, y: middle(from) },
      right.map(box => ({ x: box.x, y: middle(box) })),
      "x"
    )
  ];
}

/** Every card to the one above it, as its layout draws them. Names in two columns get one line, to the frame around them. */
export function wholeLines(tree: LevelTree, direction: LayoutKind, layout: WholeLayout): MenuLine[] {
  const lines: MenuLine[] = [];
  const add = (d: string): void => void (d && lines.push({ d }));
  const root = layout.boxes.get(tree.rootId)!;
  const drawn = (id: string): string[] => tree.kids(id).filter(kid => layout.boxes.has(kid));
  // Under its card a line would say nothing the place of the names does not say.
  for (const [id, { x, w, y, h }] of (layout.beside && layout.inside) || []) {
    const card = layout.boxes.get(id)!;
    const right = x > card.x;
    const from = right ? card.x + card.w + 5 : card.x;
    const cards = tree.kids(id).length;
    const to = right ? x - (cards ? 8 : 5) : x + w + (cards ? 14 : 5);
    add(`M ${from} ${y + h / 2} H ${to}`);
    // A group of small cards: a line as tall as the group says which card they belong to.
    if (cards && h > smallHeight(2)) add(`M ${to} ${y} v ${h}`);
  }
  if (layout.stacked || layout.above) {
    // One line down the left side, a branch to each card.
    const kids = drawn(tree.rootId).map(id => layout.boxes.get(id)!);
    if (!kids.length) return lines;
    const x = root.x + 8;
    const last = kids[kids.length - 1];
    add(`M ${x} ${root.y + root.h} V ${last.y + 12}`);
    for (const { x: end, y } of kids) add(`M ${x} ${y + 12} Q ${x} ${y + 20} ${end} ${y + 20}`);
    return lines;
  }
  if (direction === "fishbone")
    add(
      fishboneSpinePathData(
        boxOf(root),
        drawn(tree.rootId).map(id => boxOf(layout.boxes.get(id)!))
      )
    );
  const beside = direction === "right" || direction === "left";
  // Here the line may reach a card at its lower edge.
  const fromBelow = direction === "up" || direction === "radial" || direction === "fishbone";
  for (const id of layout.boxes.keys()) {
    const from = layout.boxes.get(id)!;
    const kids = drawn(id).map(kid => (fromBelow ? withNames(layout, kid, root) : layout.boxes.get(kid)!));
    if (!kids.length) continue;
    if (new Set(kids.map(box => box.x)).size > 1 && beside) {
      const x = Math.min(...kids.map(box => box.x)) - 4,
        y = Math.min(...kids.map(box => box.y)) - 3;
      const w = Math.max(...kids.map(box => box.x + box.w)) + 4 - x,
        h = Math.max(...kids.map(box => box.y + box.h)) + 3 - y;
      add(`M ${x} ${y} h ${w} v ${h} h ${-w} z`);
      kids.splice(0, kids.length, { x, y, w, h });
    }
    linesTo(from, kids, direction, tree.depth(id) + 1).forEach(add);
  }
  return lines;
}
/** The cards of a plan that AI proposes come and go on the map without changing it. */
export const isGhost = (record: MutationRecord): boolean =>
  [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(
    node => node.nodeType === 1 && (node as Element).classList.contains("vam-plan-ghosts")
  );
