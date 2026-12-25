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
    return [{ source, free, classes, left: `${source.x}px`, top: `${source.y}px`, width }];
  });
}
