// The lines of 閱讀模式, on the whole map and in the menu.
import type { LayoutKind } from "../../../map-layout";
import { edgePathData, fishboneSpinePathData, treeEdgePathData, type RelationBox } from "../relation-geometry";
import type { LevelTree } from "./level-tree";
import type { MenuLine } from "./menu-layout";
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
    if (line.on) path.addClass("is-on");
    if (line.arrow) path.setAttribute("marker-end", `url(#${headId})`);
    svg.appendChild(path);
  }
  parent.appendChild(svg);
}

const boxOf = ({ x, y, w, h }: LevelBox): RelationBox => ({ x, y, width: w, height: h });

/** Every card to the one above it, as its layout draws them. Names in two columns get one line, to the frame around them. */
export function wholeLines(tree: LevelTree, direction: LayoutKind, layout: WholeLayout): MenuLine[] {
  const lines: MenuLine[] = [];
  const add = (d: string): void => void (d && lines.push({ d, on: false }));
  const drawn = (id: string): string[] => tree.kids(id).filter(kid => layout.boxes.has(kid));
  if (direction === "fishbone")
    add(
      fishboneSpinePathData(
        boxOf(layout.boxes.get(tree.rootId)!),
        drawn(tree.rootId).map(id => boxOf(layout.boxes.get(id)!))
      )
    );
  for (const id of layout.boxes.keys()) {
    const from = layout.boxes.get(id)!;
    const kids = drawn(id).map(kid => layout.boxes.get(kid)!);
    if (new Set(kids.map(box => box.x)).size > 1 && (direction === "right" || direction === "left")) {
      const x = Math.min(...kids.map(box => box.x)) - 4,
        y = Math.min(...kids.map(box => box.y)) - 3;
      const w = Math.max(...kids.map(box => box.x + box.w)) + 4 - x,
        h = Math.max(...kids.map(box => box.y + box.h)) + 3 - y;
      add(`M ${x} ${y} h ${w} v ${h} h ${-w} z`);
      kids.splice(0, kids.length, { x, y, w, h });
    }
    for (const to of kids)
      add(
        direction === "right"
          ? edgePathData(from.x + from.w, from.y + from.h / 2, to.x, to.y + to.h / 2)
          : treeEdgePathData(boxOf(from), boxOf(to), direction, tree.depth(id) + 1)
      );
  }
  return lines;
}
