// What a card says about its look apart from its text: one description for the map and the exported page.
// It touches no DOM and no Obsidian. `card-marks.ts` and `card-fit.ts` write it into the map's card, `sharing/viewer/main.ts` into the page's.

/** The `data-topic-style-*` attributes of the chosen styles (only listed words ever become one); undefined takes it off. */
export function styleData(styles: readonly string[]): {
  topicStyleBold: "true" | undefined;
  topicStyleBorder: "thick" | undefined;
  topicStyleSize: "small" | "large" | undefined;
} {
  return {
    topicStyleBold: styles.includes("bold") ? "true" : undefined,
    topicStyleBorder: styles.includes("border-thick") ? "thick" : undefined,
    topicStyleSize: styles.includes("text-small") ? "small" : styles.includes("text-large") ? "large" : undefined
  };
}

/** The fade and the ellipsis of a fixed-height card: real elements (the card's ::after is the running scan line), not read out. */
export const CLIP_PARTS: readonly { cls: string; text?: string }[] = [
  { cls: "vam-card-fade" },
  { cls: "vam-card-more", text: "…" }
];
