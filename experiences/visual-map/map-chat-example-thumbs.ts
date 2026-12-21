/**
 * The opening screen's example thumbnails: one small picture of the result each example builds, drawn from fixed shapes with
 * no words so every language shares them. A thumbnail is a list of SVG shapes (tag + attributes) that the panel turns into
 * elements, so no markup is parsed.
 */
export type MapChatExampleThumb = "image" | "book" | "atomic" | "bottomup";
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
const linkDown = (x1: number, y1: number, x2: number, y2: number): ThumbShape =>
  path("vam-thumb-link", "M", x1, y1, "C", x1, (y1 + y2) / 2, x2, (y1 + y2) / 2, x2, y2);
/** A small filled arrowhead pointing up at (x, y): shows the flow runs upward. */
const arrowHead = (x: number, y: number): ThumbShape =>
  path("vam-thumb-arrow", "M", x - 3.2, y + 5, "L", x, y, "L", x + 3.2, y + 5, "Z");

function image(): ThumbShape[] {
  // A picture (a landscape: sun and hills, the same glyph as a photo placeholder) with three marked points, each linked to a card.
  const anchors: [number, number][] = [
    [26, 34],
    [48, 50],
    [30, 66]
  ];
  const rows = [8, 36, 64];
  return [
    rect("vam-thumb-card", 6, 8, 70, 80, 4),
    rect("vam-thumb-photo", 10, 12, 62, 72, 3),
    circle("vam-thumb-photo-ink", 56, 26, 6),
    path(
      "vam-thumb-photo-ink",
      "M",
      10,
      84,
      "L",
      10,
      62,
      "L",
      28,
      40,
      "L",
      42,
      56,
      "L",
      54,
      46,
      "L",
      72,
      66,
      "L",
      72,
      84,
      "Z"
    ),
    ...anchors.map(([x, y]) => circle("vam-thumb-anchor", x, y, 3.8)),
    ...anchors.map(([x, y], i) => link(x, y, 100, rows[i] + 10)),
    ...rows.flatMap(y => card(100, y, 54, 20))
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

function atomic(): ThumbShape[] {
  // One topic splitting level by level, left to right, into many small leaf cards.
  const leafYs = [6, 21, 36, 51, 66, 81];
  const mids = [20, 44, 68];
  const out: ThumbShape[] = [];
  mids.forEach((y, i) => {
    out.push(link(52, 48, 62, y + 8));
    [0, 1].forEach(j => out.push(link(92, y + 8, 112, leafYs[i * 2 + j] + 5)));
  });
  out.push(...card(4, 36, 48, 24));
  mids.forEach(y => out.push(...card(62, y, 30, 16)));
  leafYs.forEach(y => out.push(rect("vam-thumb-card is-atom", 112, y, 44, 10, 2)));
  return out;
}

function bottomup(): ThumbShape[] {
  // Many small facts at the bottom, each pointing up into a group, the groups pointing up into one conclusion on top.
  const facts = [8, 34, 60, 86, 112, 138];
  const groups = [20, 72, 124];
  const out: ThumbShape[] = [];
  groups.forEach((gx, i) => {
    out.push(linkDown(facts[i * 2] + 10, 74, gx + 8, 56), linkDown(facts[i * 2 + 1] + 10, 74, gx + 16, 56));
    out.push(linkDown(gx + 12, 40, 80 + (i - 1) * 14, 28));
  });
  out.push(...card(50, 4, 60, 24, "is-top"));
  groups.forEach(gx => out.push(...card(gx - 6, 40, 36, 16)));
  facts.forEach(x => out.push(rect("vam-thumb-card is-leaf", x, 74, 20, 14, 2)));
  groups.forEach((gx, i) => out.push(arrowHead(gx + 8, 57), arrowHead(gx + 16, 57), arrowHead(80 + (i - 1) * 14, 29)));
  return out;
}

const SHAPES: Record<MapChatExampleThumb, () => ThumbShape[]> = { image, book, atomic, bottomup };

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
