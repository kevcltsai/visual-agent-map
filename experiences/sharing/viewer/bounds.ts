// The camera of the page, and what "show all" shows: everything that is drawn, measured on the screen.
import { CARD_WIDTH } from "../../../map-graph";
import { bottomInsetFromRects, fitViewport, NAME_ROOM, type MapViewport } from "../../visual-map/viewport-inset";
import { SWITCH_MIN_ZOOM, TOOLS_MIN_ZOOM } from "../../visual-map/zoom-tier";
import type { ViewerText } from "./text-data";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Drawn {
  cards: ReadonlyMap<string, HTMLElement>;
  images: ReadonlyMap<string, HTMLElement>;
  frames: readonly Box[];
  texts: readonly ViewerText[];
  textEls: ReadonlyMap<string, HTMLElement>;
  summaryLayer: HTMLElement;
  /** 「閱讀」: what it draws, and the cards that stepped back for it. */
  levels: { boxes(): readonly Box[]; holds(id: string): boolean } | null;
}

/** Puts the camera on the stage, and on the page what the stylesheet decides by the zoom. */
export function applyCamera(
  viewport: HTMLElement,
  stage: HTMLElement,
  { x, y, zoom }: { x: number; y: number; zoom: number },
  hasNamedLines: boolean
): void {
  viewport.classList.toggle("is-zoomed-out", zoom < TOOLS_MIN_ZOOM);
  viewport.classList.toggle("is-zoomed-far", zoom < SWITCH_MIN_ZOOM);
  stage.style.setProperty("--vam-zoom", String(Math.min(zoom, 1)));
  stage.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  // Only a file that has named lines carries the attribute: a plain file keeps its page unchanged.
  if (hasNamedLines && zoom < 0.6) stage.setAttribute("data-relation-labels", "hidden");
  else stage.removeAttribute("data-relation-labels");
}

/** The camera that shows everything; null when nothing is drawn. `least`: 「顯示全部」 was pressed, so it goes that far and keeps off the buttons (`bar`). */
export function wholeCamera(drawn: Drawn, canvas: HTMLElement, bar: HTMLElement, least?: number): MapViewport | null {
  const bounds = drawnBounds(drawn);
  const size = { width: canvas.clientWidth, height: canvas.clientHeight };
  const bottom = least ? bottomInsetFromRects(canvas.getBoundingClientRect().bottom, bar.getBoundingClientRect()) : 0;
  const top = least && drawn.levels ? NAME_ROOM : 0;
  return bounds && fitViewport(bounds, size, { top, right: 0, bottom, left: 0 }, undefined, undefined, least);
}
/** Null when nothing is drawn. */
function drawnBounds(drawn: Drawn): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const { cards, images, texts, textEls, summaryLayer, levels } = drawn;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const add = (x: number, y: number, w: number, h: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const { x, y, w, h } of levels?.boxes() ?? []) add(x, y, w, h);
  for (const [id, card] of cards)
    if (!levels?.holds(id)) add(card.offsetLeft, card.offsetTop, card.offsetWidth || CARD_WIDTH, card.offsetHeight);
  // Annotated pictures count, with the bar above each one.
  for (const el of images.values()) {
    const bar = el.querySelector<HTMLElement>(".vam-annotated-bar");
    const above = bar ? bar.offsetHeight + 8 : 0;
    add(el.offsetLeft, el.offsetTop - above, el.offsetWidth, el.offsetHeight + above);
  }
  if (!levels) for (const { x, y, w, h } of drawn.frames) add(x, y, w, h);
  // Free text blocks count too (canvas-text-node decision #8); attached ones follow their topic.
  for (const text of texts) {
    const el = text.parentId ? undefined : textEls.get(text.id);
    if (el) add(el.offsetLeft, el.offsetTop, el.offsetWidth || 300, el.offsetHeight || 60);
  }
  // Bracket text sits beyond the brace tip (summary-bracket decision #9); the side's CSS transform is applied by hand.
  for (const el of levels ? [] : Array.from(summaryLayer.querySelectorAll<HTMLElement>(".vam-summary"))) {
    const text = el.querySelector<HTMLElement>(".vam-summary-text");
    if (!text) continue;
    const x = parseFloat(text.style.left),
      y = parseFloat(text.style.top),
      w = text.offsetWidth,
      h = text.offsetHeight;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const left = el.classList.contains("is-side-left")
      ? x - w
      : el.classList.contains("is-side-down") || el.classList.contains("is-side-up")
        ? x - w / 2
        : x;
    const top = el.classList.contains("is-side-up") ? y - h : el.classList.contains("is-side-down") ? y : y - h / 2;
    add(left, top, w, h);
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}
