/**
 * The opening screen's example thumbnails: one small picture of the result each example builds, drawn from fixed shapes with
 * no words so every language shares them. A thumbnail is a list of SVG shapes (tag + attributes) that the panel turns into
 * elements, so no markup is parsed.
 */
export type MapChatExampleThumb =
  "learn" | "compare" | "plan" | "image" | "atomic" | "book" | "question" | "picture" | "outline" | "file";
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

function question(): ThumbShape[] {
  // One question on top; what has to be known first stands under it and leads up to it.
  return [
    ...[30, 80, 130].map(x => path("vam-thumb-link", "M", 80, 28, "C", 80, 44, x, 44, x, 60)),
    ...card(52, 6, 56, 24, "is-top"),
    ...[10, 60, 110].flatMap(x => card(x, 62, 40, 24)),
    ...[30, 80, 130].map(x => path("vam-thumb-arrow", "M", x - 4, 60, "L", x, 53, "L", x + 4, 60, "Z"))
  ];
}

function picture(): ThumbShape[] {
  // The user's own photo, with an arrow going in.
  return [
    rect("vam-thumb-card", 40, 8, 80, 80, 4),
    rect("vam-thumb-photo", 45, 13, 70, 70, 3),
    path(
      "vam-thumb-photo-ink",
      "M",
      45,
      83,
      "V",
      64,
      "L",
      64,
      42,
      "L",
      78,
      58,
      "L",
      92,
      46,
      "L",
      115,
      68,
      "V",
      83,
      "Z"
    ),
    path("vam-thumb-arrow", "M", 80, 14, "L", 92, 28, "H", 84, "V", 42, "H", 76, "V", 28, "H", 68, "Z")
  ];
}

function outline(): ThumbShape[] {
  // A page of headings, each level further in.
  const rows = [
    [40, 18, 100],
    [52, 32, 112],
    [52, 44, 104],
    [40, 58, 96],
    [52, 70, 116],
    [52, 81, 100]
  ];
  return [
    rect("vam-thumb-card", 30, 6, 100, 84, 4),
    ...rows.flatMap(([x, y, end]) => [
      circle("vam-thumb-anchor", x, y, 2.6),
      line("vam-thumb-text", x + 8, y, end + 8, y)
    ])
  ];
}

function file(): ThumbShape[] {
  // A file on the left becomes a map on the right.
  return [
    path("vam-thumb-card", "M", 14, 18, "h", 34, "l", 12, 12, "v", 48, "h", -46, "z"),
    path("vam-thumb-link", "M", 48, 18, "v", 12, "h", 12),
    ...[42, 52, 62].map(y => line("vam-thumb-text", 22, y, 50, y)),
    path("vam-thumb-arrow", "M", 70, 42, "L", 82, 49, "L", 70, 56, "Z"),
    link(116, 49, 124, 22),
    link(116, 49, 124, 76),
    ...card(90, 37, 28, 24, "is-top"),
    ...[12, 66].flatMap(y => card(124, y, 32, 20))
  ];
}

const SHAPES: Record<MapChatExampleThumb, () => ThumbShape[]> = {
  learn,
  compare,
  plan,
  image,
  atomic,
  book,
  question,
  picture,
  outline,
  file
};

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
