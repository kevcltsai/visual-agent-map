// Which text blocks are drawn, where and with which classes: one description for the map and the exported page.
// It touches no DOM and no Obsidian. `text-node-layer.ts` turns it into the map's elements, `sharing/viewer/main.ts` into the page's.
// The line to the topic above is one of the tree lines (`tree-lines.ts`).

export interface BlockText {
  text: string;
  x: number;
  y: number;
  /** A width set by hand; without one the block is as wide as its text (CSS max-content, capped). */
  width?: number;
}
export interface TextBlock<T> {
  source: T;
  /** On the map's canvas, with no topic above. */
  free: boolean;
  classes: string;
  left: string;
  top: string;
  width: string | null;
  /** How much larger its words can be drawn on a map zoomed out ({@link roomToGrow}). */
  grow: number;
}

/** The widest a block without a width of its own gets, and what its border and padding take of that (styles.css). */
const [WIDEST, EDGES] = [300, 14];
/** The most a card title grows (styles.css), and the height of a line at its own size. */
const [MOST, LINE] = [2.2, 20];
/**
 * How many times larger words can be drawn on a map zoomed out (`--vam-grow` in styles.css) in the `width` they have: one or two short
 * lines as far as they stay as many lines, longer ones not at all. So nothing is cut and no block grows by more than a line.
 * Words with `height` px of free room (a bracket's, beside the cards it goes around) may take more lines.
 */
export function roomToGrow(text: string, width = WIDEST, height = 0): number {
  if (width <= EDGES) return 1;
  // A letter of a full-width script is as wide as the type is high (13 px), any other at most two thirds of it.
  const long = text
    .split("\n")
    .map(line => Array.from(line).reduce((sum, letter) => sum + (letter > "\u2e7f" ? 13 : 8.5), 0));
  for (let grow = MOST; grow > 1; grow -= 0.1) {
    const lines = long.reduce((sum, line) => sum + Math.max(1, Math.ceil((line * grow) / (width - EDGES))), 0);
    if (lines * grow * LINE <= height) return Math.round(grow * 10) / 10;
  }
  return long.length > 2 ? 1 : Math.max(1, Math.round((10 * (width - EDGES)) / Math.max(13, ...long)) / 10);
}

/** The room words have beside a bracket (styles.css): on the left or right, all the height of the cards it goes around. */
export const setBracketRoom = (
  el: HTMLElement,
  text: string,
  drawn: { side: string; extent: { h: number } }
): HTMLElement => setRoom(el, text, 200, drawn.side === "left" || drawn.side === "right" ? drawn.extent.h : 0);

/** Tells styles.css how much larger the words of this element can be drawn. */
export function setRoom<T extends HTMLElement>(el: T, text: string, width: number, height?: number): T {
  el.style.setProperty("--vam-grow", String(roomToGrow(text, width, height)));
  return el;
}

export function textBlocks<T extends BlockText>(
  texts: readonly T[],
  /** The topic a block hangs under: null for a free block, undefined when its topic is gone. */
  under: (text: T) => { id: string; collapsed?: boolean } | null | undefined,
  hasCard: (id: string) => boolean
): TextBlock<T>[] {
  return texts.flatMap(source => {
    const topic = under(source);
    if (topic === undefined || (topic && (topic.collapsed || !hasCard(topic.id)))) return [];
    const free = !topic;
    const width = source.width === undefined ? null : `${source.width}px`;
    const classes = ["vam-text-node", free ? "is-free" : "", width === null ? "" : "has-width"]
      .filter(Boolean)
      .join(" ");
    return [
      {
        source,
        free,
        classes,
        left: `${source.x}px`,
        top: `${source.y}px`,
        width,
        grow: roomToGrow(source.text, source.width)
      }
    ];
  });
}
