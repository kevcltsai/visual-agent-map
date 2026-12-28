import type { MapNode } from "../../../map-graph";
import { bracketShape, freeBracketShape, type BracketRect } from "../../visual-map/summary-bracket-geometry";
import { summaryBracket } from "../../visual-map/summary-brackets";
import { bracketsOfTrees } from "../../visual-map/summary-text-box";
import { setBracketRoom } from "../../visual-map/text-blocks";
import type { Make } from "./legend";
import type { readSummaries } from "./text-data";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The described brackets as the page's elements (`summaries.ts` makes the map's), from the cards as laid out now. */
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
  const rectOfCard = (id: string): BracketRect | null => {
    const card = cards.get(id);
    return card ? rectOf(card) : null;
  };
  for (const summary of summaries) {
    const brace = summaryBracket(summary.members, summary.text, kids, cards.keys(), rectOfCard, (run, others) => ({
      ok: true,
      ...(summary.side === "free" ? freeBracketShape(run.all, others, run.own) : bracketShape(summary.side, run.all))
    }));
    if (!brace?.ok) continue;
    const el = make("div", `vam-summary is-side-${brace.side}`);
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
    label.style.left = `${brace.label.x}px`;
    label.style.top = `${brace.label.y}px`;
    setBracketRoom(label, summary.text, brace);
    el.append(label);
    layer.append(el);
  }
}

/** Where the words of the drawn brackets stand, by tree (zoneRects): so the brackets are drawn before the areas. */
export function bracketWords(layer: HTMLElement, summaries: ReturnType<typeof readSummaries>) {
  const cardOf = new Map(summaries.map(summary => [summary.id, summary.members[0]]));
  return bracketsOfTrees(Array.from(layer.querySelectorAll<HTMLElement>(".vam-summary")), id => cardOf.get(id));
}
