import type { MapNode } from "../../../map-graph";
import { textBlocks } from "../../visual-map/text-blocks";
import type { Make } from "./legend";
import type { readTexts } from "./text-data";

/** The described text blocks as the page's elements (`text-node-layer.ts` makes the map's); `textEls` is refilled with them. */
export function drawTextBlocks(
  layer: HTMLElement,
  texts: ReturnType<typeof readTexts>,
  drawn: {
    make: Make;
    byId: ReadonlyMap<string, MapNode>;
    cards: ReadonlyMap<string, unknown>;
    textEls: Map<string, HTMLElement>;
  }
): void {
  const { make, byId, cards, textEls } = drawn;
  for (const el of textEls.values()) el.remove();
  textEls.clear();
  const placed = texts.map(text => {
    const parent = text.parentId ? byId.get(text.parentId) : undefined;
    const under = text.parentId ? parent : null;
    return { ...text, under, x: (parent?.x ?? 0) + text.dx, y: (parent?.y ?? 0) + text.dy };
  });
  for (const block of textBlocks(
    placed,
    text => text.under,
    id => cards.has(id)
  )) {
    const el = make("div", block.classes);
    el.setAttribute("role", "note");
    if (block.width !== null) el.style.width = block.width;
    el.style.setProperty("--vam-grow", String(block.grow));
    el.append(make("div", "vam-text-node-body", block.source.text));
    el.style.left = block.left;
    el.style.top = block.top;
    layer.append(el);
    textEls.set(block.source.id, el);
  }
}
