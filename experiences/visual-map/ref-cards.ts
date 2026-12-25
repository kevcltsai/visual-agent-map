// What a reference to a card of another map looks like and where it stands: one description for the map and the exported page.
// It touches no DOM and no Obsidian. `knowledge-ref-layer.ts` turns it into the map's element, `sharing/viewer/map-look.ts` into the page's.
// Which references are drawn stays with each side, and so does the line to one (`tree-lines.ts`).

export interface RefShown {
  /** "reading" (the map only) until the original was read. */
  state: "reading" | "unavailable" | "ready";
  /** A branch that became a map of its own. */
  split: boolean;
  /** Where it comes from; null writes no line for it. */
  source: string | null;
  title: string;
  /** The summary line of a split-off branch (the map only). */
  line?: string;
}
export interface RefCardPart {
  cls: string;
  text: string;
  /** Written in its own direction: it comes from another note. */
  auto?: boolean;
}

export function refCardLook(ref: RefShown): { classes: string; parts: RefCardPart[] } {
  const state = { reading: "is-reading", unavailable: "is-unavailable", ready: "" }[ref.state];
  return {
    classes: ["vam-knowledge-ref", ref.split ? "is-split" : "", state].filter(Boolean).join(" "),
    parts: [
      ...(ref.source === null ? [] : [{ cls: "vam-knowledge-ref-source", text: ref.source }]),
      { cls: "vam-knowledge-ref-title", text: ref.title },
      ...(ref.line === undefined ? [] : [{ cls: "vam-knowledge-ref-line", text: ref.line, auto: true }])
    ]
  };
}

/** A reference hangs at an offset from the card it is under. */
export const refPlace = (under: { x: number; y: number }, dx: number, dy: number): { left: string; top: string } => ({
  left: `${under.x + dx}px`,
  top: `${under.y + dy}px`
});
