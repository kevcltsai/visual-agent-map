import { walkDescendants, type MapNode } from "../../../map-graph";
import { avoidBracketObstacles, bracketShape, type BracketRect } from "../../visual-map/summary-bracket-geometry";
import { wrapText } from "../../visual-map/wrap-text";
import type { Make } from "./legend";
import type { readSummaries } from "./text-data";

const SVG_NS = "http://www.w3.org/2000/svg";

/** One bracket per drawn run, from the cards as laid out now: the brace follows the outer edge of the run and everything shown under it. */
export function drawBrackets(
  layer: HTMLElement,
  summaries: ReturnType<typeof readSummaries>,
  drawn: {
    doc: Document;
    make: Make;
    cards: ReadonlyMap<string, HTMLElement>;
    kids: Map<string, MapNode[]>;
    rectOf: (el: HTMLElement) => BracketRect;
  }
): void {
  const { doc, make, cards, kids, rectOf } = drawn;
  layer.replaceChildren();
  for (const summary of summaries) {
    const rects: BracketRect[] = [];
    const members = new Set<string>();
    for (const id of summary.members) {
      const below = new Set<string>();
      walkDescendants(kids, id, below);
      for (const each of [id, ...below]) {
        const card = cards.get(each);
        members.add(each);
        if (card) rects.push(rectOf(card));
      }
    }
    if (!rects.length) continue;
    const brace = bracketShape(summary.side, rects);
    // The words step outward past the cards that are not part of the run, as in the map (summaries.ts).
    const lines = wrapText(summary.text, 200 - 12).length || 1;
    const others = [...cards].filter(([id]) => !members.has(id)).map(([, el]) => rectOf(el));
    const at = avoidBracketObstacles(summary.side, brace.label, { w: 200, h: lines * 18 + 4 }, others);
    const el = make("div", `vam-summary is-side-${summary.side}`);
    el.dataset.id = summary.id;
    el.dataset.itemId = summary.id;
    el.setAttribute("role", "note");
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "vam-summary-brace");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", brace.path);
    path.setAttribute("fill", "none");
    svg.append(path);
    el.append(svg);
    const label = make("div", "vam-summary-text");
    label.textContent = summary.text;
    label.style.left = `${at.x}px`;
    label.style.top = `${at.y}px`;
    el.append(label);
    layer.append(el);
  }
}
