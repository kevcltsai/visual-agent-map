import { HYPOTHESIS_LEANINGS, HYPOTHESIS_STRENGTHS } from "../../../note-values";
import { zoneNeighbours, zoneRects, ZONE_PAD, type zoneTrees } from "../../visual-map/tree-zones";
import type { ShareNodePayload, SharePayload } from "../share-format";
import type { ShareViewerUi } from "../share-viewer-ui";
import type { ViewerKind } from "./topic-shapes";
import type { Make } from "./legend";

const SVG_NS = "http://www.w3.org/2000/svg";
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Zoomed out below 60% the map shows the titles alone, larger, laid over each card: a card then keeps the height it has with its
 * text (card-fit.ts holdDetailHeights). Safe to call again.
 */
export function holdHeights(viewport: HTMLElement, cards: readonly HTMLElement[], overview: boolean): void {
  viewport.classList.remove("is-zoom-overview");
  for (const card of cards) {
    if (!card.dataset.detailHold) continue;
    card.style.removeProperty("height");
    card.style.removeProperty("--vam-held-height");
    delete card.dataset.detailHold;
  }
  if (!overview) return;
  const heights = cards.map(card => (card.style.height ? 0 : card.offsetHeight));
  cards.forEach((card, index) => {
    if (!heights[index]) return;
    card.style.height = `${heights[index]}px`;
    card.style.setProperty("--vam-held-height", `${heights[index]}px`);
    card.dataset.detailHold = "1";
  });
  viewport.classList.add("is-zoom-overview");
}

/**
 * The part of the map that was on screen when the file was made, at the size it had there: the same middle, zoomed out as far as a
 * smaller window needs to show as much. On a phone it keeps the size, or nothing could be read. Null when the file does not say, or
 * when nothing of the file is there (one tree of several was shared).
 */
export function openPosition(
  saved: Partial<SharePayload["viewport"]> | undefined,
  size: { width: number; height: number },
  drawn: readonly Box[],
  narrow: boolean,
  zooms: { min: number; max: number }
): { x: number; y: number; zoom: number } | null {
  const [x, y, zoom, width, height] = [saved?.x, saved?.y, saved?.zoom, saved?.width, saved?.height].map(value =>
    typeof value === "number" ? value : NaN
  );
  if (![x, y, zoom, width, height].every(Number.isFinite) || zoom <= 0 || width <= 0 || height <= 0) return null;
  const middle = { x: (width / 2 - x) / zoom, y: (height / 2 - y) / zoom };
  const room = narrow ? 1 : Math.min(1, size.width / width, size.height / height);
  const scale = Math.min(zooms.max, Math.max(zooms.min, zoom * room));
  const at = { x: size.width / 2 - middle.x * scale, y: size.height / 2 - middle.y * scale, zoom: scale };
  const seen = drawn.some(box => {
    const left = at.x + box.x * scale;
    const top = at.y + box.y * scale;
    return left < size.width && top < size.height && left + box.w * scale > 0 && top + box.h * scale > 0;
  });
  return seen ? at : null;
}

/** The named areas behind the trees, by the map's own rules (tree-zones.ts). */
export function treeAreaShapes(
  doc: Document,
  trees: ReturnType<typeof zoneTrees>,
  rects: ReadonlyMap<string, Box>,
  names: ShareViewerUi["treeKindNames"]
): SVGElement[] {
  const zones = zoneRects(
    trees,
    id => rects.get(id),
    ids => zoneNeighbours(rects, ids)
  );
  return zones.map(({ kind, rect }) => {
    const group = doc.createElementNS(SVG_NS, "g");
    group.setAttribute("class", `vam-tree-zone is-${kind}`);
    const box = doc.createElementNS(SVG_NS, "rect");
    const place = { rx: 18, x: rect.x, y: rect.y, width: rect.w, height: rect.h };
    for (const [name, value] of Object.entries(place)) box.setAttribute(name, String(value));
    const label = doc.createElementNS(SVG_NS, "text");
    label.setAttribute("x", String(rect.x + ZONE_PAD));
    label.setAttribute("y", String(rect.y + 6));
    label.textContent = names[kind];
    group.append(box, label);
    return group;
  });
}

/** Makes a part of a card that is only drawn, and stands before everything else in it. */
export const firstIn =
  (card: HTMLElement, make: Make) =>
  (cls: string): HTMLElement => {
    const el = make("div", cls);
    el.setAttribute("aria-hidden", "true");
    card.prepend(el);
    return el;
  };

/** The type of a card, named in its header; a hypothesis also says what it leans to and how strongly. */
export function kindTag(make: Make, ui: ShareViewerUi, item: ShareNodePayload, kind: ViewerKind): HTMLElement {
  const leaning = HYPOTHESIS_LEANINGS.find(id => id === item.leaning);
  const strength = HYPOTHESIS_STRENGTHS.find(id => id === item.strength);
  if (kind !== "hypothesis" || !leaning || !strength)
    return make("span", "vam-hypothesis-tag vam-kind-tag", ui.kindNames[kind]);
  const text =
    leaning === "undecided" && strength === "none"
      ? ui.hypothesisUndecided
      : ui.hypothesisTag.replace("{0}", ui.leaningNames[leaning]).replace("{1}", ui.strengthNames[strength]);
  const tag = make("span", "vam-hypothesis-tag", text);
  tag.dataset.strength = strength;
  tag.dataset.leaning = leaning;
  return tag;
}
