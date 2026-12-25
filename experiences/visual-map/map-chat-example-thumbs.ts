/**
 * The opening screen's example thumbnails: one small picture of the result each example builds, drawn from fixed shapes with
 * no words so every language shares them. A thumbnail is a list of SVG shapes (tag + attributes) that the panel turns into
 * elements, so no markup is parsed.
 */
export type MapChatExampleThumb = "learn" | "compare" | "plan" | "book";
export interface ThumbShape {
  tag: "rect" | "line" | "path" | "circle";
  attrs: Record<string, string | number>;
}

export const MAP_CHAT_THUMB_WIDTH = 160;
export const MAP_CHAT_THUMB_HEIGHT = 96;

const rect = (cls: string, x: number, y: number, width: number, height: number, rx: number): ThumbShape => ({
  tag: "rect",
  attrs: { class: cls, x, y, width, height, rx }
});
const line = (cls: string, x1: number, y1: number, x2: number, y2: number): ThumbShape => ({
  tag: "line",
  attrs: { class: cls, x1, y1, x2, y2 }
});
/** A path from its parts, e.g. ("M", 10, 84, "L", 10, 62): short pieces, joined. */
const path = (cls: string, ...parts: (string | number)[]): ThumbShape => ({
  tag: "path",
  attrs: { class: cls, d: parts.join(" ") }
});
const circle = (cls: string, cx: number, cy: number, r: number): ThumbShape => ({
  tag: "circle",
  attrs: { class: cls, cx, cy, r }
});

/** A card: rounded box with two grey lines, like a card on the map. */
const card = (x: number, y: number, w: number, h: number, cls = ""): ThumbShape[] => [
  rect(`vam-thumb-card ${cls}`.trim(), x, y, w, h, 3),
  line("vam-thumb-text", x + 4, y + h * 0.38, x + w - 4, y + h * 0.38),
  ...(h >= 14 ? [line("vam-thumb-text", x + 4, y + h * 0.68, x + w * 0.6, y + h * 0.68)] : [])
];
const link = (x1: number, y1: number, x2: number, y2: number): ThumbShape =>
  path("vam-thumb-link", "M", x1, y1, "C", (x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2);

function learn(): ThumbShape[] {
  // One subject on the left, its parts on the right in the order to take them: an arrow leads from each to the next.
  const rows = [6, 37, 68];
  return [
    ...rows.map(y => link(56, 48, 78, y + 11)),
    ...card(6, 34, 50, 28, "is-top"),
    ...rows.flatMap(y => card(78, y, 70, 22)),
    ...[28, 59].flatMap(y => [
      line("vam-thumb-link", 113, y, 113, y + 6),
      path("vam-thumb-arrow", "M", 109.8, y + 4, "L", 113, y + 9, "L", 116.2, y + 4, "Z")
    ])
  ];
}

function compare(): ThumbShape[] {
  // Two choices side by side at the top, the same three points under each.
  const rows = [36, 56, 76];
  return [18, 90].flatMap((x, i) => [
    line("vam-thumb-link", x + 26, 26, x + 26, 76),
    ...card(x, 4, 52, 22, "is-top"),
    ...rows.map(y => rect("vam-thumb-card is-leaf", x, y, 52, 14, 2)),
    ...rows.map((y, j) => line("vam-thumb-text", x + 5, y + 7, x + [40, 26, 34][(j + i) % 3], y + 7))
  ]);
}

function plan(): ThumbShape[] {
  // One thing to do on the left, what it takes on the right: a list of cards, each with a box to tick.
  const rows = [6, 29, 52, 75];
  return [
    ...rows.map(y => link(56, 48, 78, y + 8)),
    ...card(6, 34, 50, 28, "is-top"),
    ...rows.flatMap((y, i) => [
      rect("vam-thumb-card", 78, y, 72, 16, 3),
      rect(i ? "vam-thumb-card" : "vam-thumb-card is-atom", 83, y + 4, 8, 8, 1.5),
      line("vam-thumb-text", 97, y + 8, [140, 128, 136, 122][i], y + 8)
    ])
  ];
}

function book(): ThumbShape[] {
  // An open book: a picture and text on the left page, text and a picture on the right.
  return [
    path(
      "vam-thumb-card",
      "M",
      10,
      14,
      "Q",
      45,
      6,
      80,
      16,
      "Q",
      115,
      6,
      150,
      14,
      "L",
      150,
      84,
      "Q",
      115,
      76,
      80,
      86,
      "Q",
      45,
      76,
      10,
      84,
      "Z"
    ),
    line("vam-thumb-fold", 80, 16, 80, 86),
    rect("vam-thumb-photo", 20, 24, 48, 30, 2),
    path("vam-thumb-photo-ink", "M", 22, 52, "L", 36, 38, "L", 46, 47, "L", 54, 40, "L", 66, 52, "Z"),
    ...[62, 68, 74].map((y, i) => line("vam-thumb-text", 20, y, i === 2 ? 48 : 68, y)),
    ...[26, 32, 38].map(y => line("vam-thumb-text", 92, y, 140, y)),
    rect("vam-thumb-photo", 92, 46, 48, 28, 2),
    circle("vam-thumb-photo-ink", 104, 56, 4),
    path("vam-thumb-photo-ink", "M", 94, 72, "L", 108, 60, "L", 118, 68, "L", 126, 62, "L", 138, 72, "Z")
  ];
}

const SHAPES: Record<MapChatExampleThumb, () => ThumbShape[]> = { learn, compare, plan, book };

/** The shapes of one thumbnail (fixed, wordless). */
export function mapChatExampleThumbShapes(kind: MapChatExampleThumb): ThumbShape[] {
  return SHAPES[kind]();
}

/** Draws one thumbnail into `parent` (the panel's picture slot). */
export function drawMapChatExampleThumb(parent: HTMLElement, kind: MapChatExampleThumb): void {
  const svg = createSvg("svg");
  svg.setAttribute("viewBox", `0 0 ${MAP_CHAT_THUMB_WIDTH} ${MAP_CHAT_THUMB_HEIGHT}`);
  svg.setAttribute("width", String(MAP_CHAT_THUMB_WIDTH));
  svg.setAttribute("height", String(MAP_CHAT_THUMB_HEIGHT));
  svg.setAttribute("focusable", "false");
  for (const shape of mapChatExampleThumbShapes(kind)) {
    const part = createSvg(shape.tag);
    for (const [name, value] of Object.entries(shape.attrs)) part.setAttribute(name, String(value));
    svg.appendChild(part);
  }
  parent.appendChild(svg);
}
