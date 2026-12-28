// The whole map of 逐層看: where its first three levels stand. Positions for the screen only; nothing here is written to a map.
import { arrangeMap, type LayoutKind } from "../../../map-layout";
import type { LevelTree } from "./level-tree";

export interface LevelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** full: title and one sentence. slim: the same in a narrow, tall card. name: the title alone. */
export type LevelFace = "full" | "slim" | "name";
export interface WholeLayout {
  boxes: Map<string, LevelBox>;
  faces: Map<string, LevelFace>;
  /** Beside a first-level card: the names of what is in it, instead of a card for each (flow-layout.ts). */
  inside?: ReadonlyMap<string, LevelBox>;
  /** Small cards side by side in `inside`. */
  across?: number;
  /** Its long names stand on two lines. */
  fold?: boolean;
  /** Its names are a size smaller. */
  tight?: boolean;
  /** The most lines a conclusion gets here; none: all of it. */
  lines?: number;
  /** The same for the conclusion of the topic. */
  topicLines?: number;
  /** On a narrow screen: everything under each other. */
  stacked?: boolean;
  /** The topic says so much that it stands over its cards, not beside them. */
  above?: boolean;
  /** A topic without cards below it: a row like any other card, without a frame. */
  loose?: boolean;
  /** The names stand beside their card, not under it. */
  beside?: boolean;
  /** The number of cards stands beside the conclusion: beside it a title would have to break. */
  countBelow?: boolean;
  /** Title sizes in map units, by level. */
  fonts: readonly [number, number, number];
  /** The third level is put away: its titles would be too small to read. */
  folded: boolean;
  width: number;
  height: number;
  /** The zoom that shows it all, or the smallest one its titles can be read at. */
  zoom: number;
  /** Made for this very screen: where its first card stands from the top; null for a map that is centred. */
  top: number | null;
}
export interface WholeInput {
  tree: LevelTree;
  direction: LayoutKind;
  width: number;
  height: number;
  /** How tall the root card is at a width (its summary is shown whole). */
  rootHeight: (width: number) => number;
  /** Where a card stands on the map: a balanced map keeps the cards on their side. */
  at: (id: string) => { x: number; y: number };
  title: (id: string) => string;
  /** What says in the corner of a card how many cards are in it. */
  count?: (id: string) => string;
}
/** How tall a card is with everything it says, and how tall the names of what is in it are under it (0: nothing in it). */
export interface Heights {
  card: (id: string) => number;
  names: (id: string) => number;
}

/** Free screen above the map (the tree's name) and below it (the zoom buttons; the bar of picked cards, which is taller). */
export const LEVEL_TOP = 58;
export const LEVEL_FOOT = 96;
/** The tabs of a tree (plain-tab-bar.ts) stand right of it. */
export const BESIDE = 40;
/** A title smaller than this on the screen can't be read. */
const READABLE = 12;
const NAME_FONT = 16;
const SMALLEST = READABLE / NAME_FONT;
const CARD = 280;
/** The topic of a tree whose cards stand in one row. */
const TOPIC = 300;
/** Cards of one group never come closer than this once the space of the third level is closed. */
const CLOSED_GAP = 34;

export function wholeLayout(input: WholeInput): WholeLayout {
  if (input.direction === "right" || input.direction === "left") return rowsLayout(input);
  const all = arranged(input, 3);
  if (all.zoom >= SMALLEST) return all;
  return arranged(input, 2);
}

// ---- To the right and to the left: columns that use the height of the screen, so the words keep one size ----

interface Rows {
  /** Middle and height of each first-level card and each name. */
  rows: Map<string, { y: number; h: number }>;
  /** Second column of the names, for the branches that have one. */
  second: Set<string>;
  twoColumns: boolean;
  folded: boolean;
  bottom: number;
}
const FULL_CARD = 55;
const NAME_MIN = 17;

/** The heights: every name gets a row; when they get too low the names stand in two columns, and after that they are put away. `namesFit`: the screen is wide enough for that many columns. */
export function levelRows(
  tree: LevelTree,
  height: number,
  namesFit: (columns: 1 | 2) => boolean = () => true,
  least: (id: string) => number = () => FULL_CARD
): Rows {
  const branches = tree.kids(tree.rootId);
  const room = height - LEVEL_TOP - LEVEL_FOOT;
  const gap = 8;
  const fit = (count: (id: string) => number, max: number): number => {
    const total = (row: number): number =>
      branches.reduce((sum, id) => sum + Math.max(count(id) * row, least(id)), 0) + gap * (branches.length - 1);
    let row = max;
    while (row > 8 && total(row) > room) row -= 0.5;
    return total(row) <= room ? row : 0;
  };
  const kids = (id: string): number => tree.kids(id).length;
  const one = namesFit(1) ? fit(kids, 30) : 0;
  const halves = (id: string): number => Math.ceil(kids(id) / 2);
  const two = one >= 24 || !namesFit(2) ? 0 : fit(halves, 28);
  const twoColumns = one < 24 && two >= NAME_MIN;
  const folded = one < 24 && !twoColumns && branches.some(id => kids(id) > 0);
  const row = twoColumns ? two : one;
  const count = folded ? () => 0 : twoColumns ? halves : kids;
  const taken = branches.reduce((sum, id) => sum + Math.max(count(id) * row, least(id)), 0);
  // Few cards: they get some of the room that is left, first as height and then between them.
  const spare = Math.max(0, Math.min(41, (room - taken) / Math.max(1, branches.length) - gap));
  const block = (id: string): number => Math.max(count(id) * row, least(id) + Math.min(spare, 29));
  const between = gap + Math.max(0, spare - 29);
  const total = branches.reduce((sum, id) => sum + block(id), 0) + between * Math.max(0, branches.length - 1);
  const rows = new Map<string, { y: number; h: number }>();
  const second = new Set<string>();
  let top = LEVEL_TOP + Math.max(0, (room - total) / 2);
  for (const id of branches) {
    const tall = block(id);
    rows.set(id, { y: top + tall / 2, h: Math.min(tall - 3.5, Math.max(80, least(id) - 3.5)) });
    if (!folded) {
      const names = tree.kids(id);
      const inColumn = twoColumns ? Math.max(1, count(id)) : names.length;
      const start = top + (tall - Math.min(names.length, inColumn) * row) / 2;
      names.forEach((name, i) => {
        rows.set(name, { y: start + row * ((i % inColumn) + 0.5), h: row - (row < 20 ? 1 : 3.5) });
        if (twoColumns && i >= inColumn) second.add(name);
      });
    }
    top += tall + between;
  }
  return { rows, second, twoColumns, folded, bottom: Math.max(top - between, LEVEL_TOP) };
}

/** Topic, gap, first level, gap, names; and how much they shrink to fit. `wanted`: the column that shows every name whole. */
function columnsFor(
  width: number,
  twoColumns: boolean,
  names: boolean,
  wanted: number
): { parts: number[]; scale: number } {
  const parts = twoColumns ? [200, 34, 386, 34, 330] : width > 1210 ? [290, 60, 420, 60, 210] : [210, 36, 380, 36, 190];
  if (!names) parts.splice(3, 2, 0, 0);
  const spare = width - 60 - parts.reduce((sum, part) => sum + part, 0);
  // Room left over goes to the names first, and more of it where they are long; half of it is for the conclusions then.
  const more = names && spare > 0 ? Math.min(spare, Math.max(130, Math.min(wanted - parts[4], spare / 2))) : 0;
  parts[4] += more;
  // Then to the first level, whose conclusions are cut otherwise, and some to the topic.
  const left = Math.max(0, spare - more);
  parts[2] += Math.min(left * 0.8, 340);
  parts[0] += Math.min(left * 0.2, 90);
  return { parts, scale: Math.min(1, 1 + spare / (width - 60 - spare)) };
}
/** The names column does not grow for a name longer than this (about 18 Chinese characters): that one ends in an ellipsis. */
const MAX_NAME = 240;
/** Where not even this much of a name fits (12 Chinese characters) the conclusions need the room: the third level is put away. */
const LEAST_NAME = 162;
/** The sides of a name's card, and how much of the column each of two names side by side gets. */
const NAME_SIDES = 24;
const HALF = 0.48;
/** About how wide a text is: a Chinese character is as wide as it is tall, a Latin one a little over half. */
export const textWidth = (text: string, size: number): number =>
  [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e7f ? size : size * 0.58), 0);

/** The room a card of the first level keeps on its sides, and above, below and between its two texts. */
const CARD_SIDES = 30;
const CARD_AROUND = 16;
const TITLE_FONT = 16;
const TITLE_LINE = 21.6;
const SAID_LINE = 19.6;
/** Room for the number of cards in the corner of a card. */
export const countRoom = (text: string): number => Math.max(34, textWidth(text, 14) + 8);
/** On how many lines a title stands: Latin words stay whole, Chinese breaks anywhere. Bold letters are a little wider. */
export function titleLines(text: string, size: number, room: number): number {
  let lines = 1,
    used = 0;
  for (const part of text.match(/[^\s\u2e80-\uffff]+\s*|[\u2e80-\uffff]\s*|\s+/g) ?? []) {
    const wide = textWidth(part.trimEnd(), size) * 1.05;
    if (used && used + wide > room) {
      lines++;
      used = 0;
    }
    used += textWidth(part, size) * 1.05;
  }
  return lines;
}

function rowsLayout(input: WholeInput): WholeLayout {
  const made = rowsAt(input, input.width);
  // A narrow screen: taller cards are drawn smaller to fit its height, and then there is width left over. The columns get it.
  if (made.zoom >= 1 || input.width >= NARROW) return made;
  const wider = rowsAt(input, input.width / made.zoom);
  return { ...wider, zoom: Math.max(SMALLEST, Math.min(wider.zoom, (input.width - 24) / (wider.width + 24))) };
}
/** A phone: here the columns are narrower than a title, and titles stand on more than one line. */
const NARROW = 600;

function rowsAt({ tree, direction, height, rootHeight, title, count }: WholeInput, width: number): WholeLayout {
  // The screen and the number of cards decide how many levels show. A name longer than LEAST_NAME counts as one of that length: it
  // is cut, alone (its card says it whole when pointed at), and never puts the third level away. Where all are shorter, less will do.
  const longest = Math.max(
    0,
    ...tree
      .kids(tree.rootId)
      .flatMap(id => tree.kids(id))
      .map(id => Math.min(MAX_NAME, textWidth(title(id), 13.5) + (tree.kids(id).length ? 48 : 0)))
  );
  const share = (two: boolean): number => (two ? HALF : 1);
  const columns = (two: boolean, names: boolean): ReturnType<typeof columnsFor> =>
    columnsFor(width, two, names, (longest + NAME_SIDES) / share(two));
  const namesFit = (count: 1 | 2): boolean => {
    const { parts, scale } = columns(count === 2, true);
    return parts[4] * scale * share(count === 2) >= Math.min(longest, LEAST_NAME) + NAME_SIDES;
  };
  const branches = tree.kids(tree.rootId);
  let made = levelRows(tree, height, namesFit);
  // How wide the first level gets with these rows, and how tall its titles make it there.
  const shows = !made.folded && branches.some(id => tree.kids(id).length > 0);
  const first0 = columns(made.twoColumns, shows);
  const inCard = first0.parts[2] * first0.scale - CARD_SIDES;
  const room = (id: string): number => (tree.kids(id).length && count ? countRoom(count(id)) : 0);
  const countBelow = branches.some(id => !shows && titleLines(title(id), TITLE_FONT, inCard - room(id)) > 1);
  const least = (id: string): number =>
    Math.max(
      FULL_CARD,
      CARD_AROUND + titleLines(title(id), TITLE_FONT, inCard - (countBelow ? 0 : room(id))) * TITLE_LINE + SAID_LINE
    );
  if (countBelow) made = levelRows(tree, height, () => false, least);
  const { rows, second, twoColumns, folded, bottom } = made;
  const names = !folded && branches.some(id => tree.kids(id).length > 0);
  const { parts, scale } = columns(twoColumns, names);
  const [rootW, gap1, branchW, gap2, nameW] = parts.map(part => part * scale);
  const x = [0, rootW + gap1, rootW + gap1 + branchW + gap2];
  const boxes = new Map<string, LevelBox>();
  const faces = new Map<string, LevelFace>();
  const put = (id: string, left: number, w: number, y: number, h: number, face: LevelFace): void => {
    boxes.set(id, { x: left, y: y - h / 2, w, h });
    faces.set(id, face);
  };
  const first = rows.get(branches[0])?.y ?? height / 2,
    last = rows.get(branches[branches.length - 1])?.y ?? first;
  put(tree.rootId, x[0], rootW, (first + last) / 2, rootHeight(rootW), "full");
  for (const id of branches) {
    const row = rows.get(id)!;
    put(id, x[1], branchW, row.y, row.h, "full");
    for (const name of names ? tree.kids(id) : []) {
      const at = rows.get(name)!;
      const left = second.has(name) ? x[2] + nameW * (1 - HALF) : x[2];
      put(name, left, nameW * share(twoColumns), at.y, at.h, "name");
    }
  }
  const total = names ? x[2] + nameW : x[1] + branchW;
  if (direction === "left")
    for (const [id, box] of boxes) {
      // Mirrored, but two columns of names are still read from the left one.
      const pair = twoColumns && faces.get(id) === "name" ? nameW - 2 * (box.x - x[2]) - box.w : 0;
      box.x = total - box.x - box.w - pair;
    }
  const row = [...rows].find(([id]) => tree.depth(id) === 2)?.[1].h ?? 30;
  const laid = close(
    { boxes, faces, fonts: [20, TITLE_FONT, row < 20 ? 12 : 13.5], folded },
    width,
    height,
    SMALLEST,
    bottom <= height - LEVEL_FOOT + 1
  );
  return countBelow ? { ...laid, countBelow } : laid;
}

// ---- The other six: the map's own arrangement of the levels that are shown ----

/** The smallest a map in the look of flow-layout.ts gets: its conclusions can still be read. */
const SMALLEST_SAID = 0.88;
/** Between a card and the names under it. */
const UNDER = 8;
/**
 * The other six with whole conclusions: every card where its layout puts it, as tall as its words, and the names of what is in it right
 * under it. `measure` is asked once, with the widths of the cards and of the topic.
 */
export function saidLayout(
  input: Omit<WholeInput, "rootHeight" | "title">,
  measure: (card: number, topic: number) => Heights
): WholeLayout {
  const { tree, direction, width, height, at } = input;
  const shown = [tree.rootId, ...tree.kids(tree.rootId)];
  const inLine = direction === "down" || direction === "up" || direction === "timeline";
  const place = (tall: (id: string) => number): Map<string, { x: number; y: number }> =>
    new Map(
      arrangeMap(
        shown.map(id => ({ id, parentId: tree.parent(id), path: id, ...at(id), collapsed: false })),
        undefined,
        tall,
        direction
      ).map(node => [node.id, { x: node.x, y: node.y }])
    );
  // Where a card stands from side to side does not depend on how tall it is.
  const xs = [...place(() => 120).values()].map(point => point.x);
  const span = Math.max(...xs) - Math.min(...xs);
  const squeeze = inLine ? Math.max(0.8, Math.min(1, (width - 140 - TOPIC) / Math.max(1, span))) : 1;
  const cardW = CARD * squeeze;
  const topicW = inLine ? TOPIC : CARD;
  // A balanced map gives the room beside it to its conclusions.
  const more = direction === "balanced" ? Math.max(0, Math.min(200, (width - 108 - span - CARD) / 2)) : 0;
  const said = measure(cardW + more, topicW);
  const under = (id: string): number => (id === tree.rootId ? 0 : said.names(id) && said.names(id) + UNDER);
  const tall = (id: string): number => said.card(id) + under(id);
  const points = place(tall);
  const timeline = direction === "timeline";
  for (const [id, point] of points) {
    point.x *= squeeze;
    if (!timeline) continue;
    // The cards stand on the axis, their names under it.
    point.y = -said.card(id) / 2;
    if (id !== tree.rootId) point.x += topicW - cardW;
  }
  if (direction === "radial" || direction === "fishbone")
    closeUp(tree.rootId, points, cardW, tall, direction === "fishbone");
  const rootX = points.get(tree.rootId)!.x;
  const boxes = new Map<string, LevelBox>();
  const inside = new Map<string, LevelBox>();
  for (const [id, point] of points) {
    const root = id === tree.rootId;
    const w = root ? topicW : cardW + more;
    const x = root ? point.x - (timeline ? 0 : (topicW - cardW) / 2) : point.x - (point.x < rootX ? more : 0);
    boxes.set(id, { x, y: point.y, w, h: said.card(id) });
    if (under(id)) inside.set(id, { x: x + 10, y: point.y + said.card(id) + UNDER, w: w - 10, h: said.names(id) });
  }
  const faces = new Map<string, LevelFace>(shown.map(id => [id, "full"]));
  const made = { boxes, faces, inside, fonts: [20, 15.5, 13] as const, folded: false };
  return close(made, width, height, SMALLEST_SAID);
}

function arranged({ tree, direction, width, height, rootHeight, at }: WholeInput, levels: 2 | 3): WholeLayout {
  const shown = tree.ids().filter(id => tree.depth(id) < levels);
  const inLine = direction === "down" || direction === "up" || direction === "timeline";
  const slim = levels === 2 && inLine;
  const timeline = direction === "timeline";
  const place = (heights: readonly number[]): Map<string, { x: number; y: number }> =>
    new Map(
      arrangeMap(
        shown.map(id => ({ id, parentId: tree.parent(id), path: id, ...at(id), collapsed: false })),
        undefined,
        id => heights[tree.depth(id)],
        direction
      ).map(node => [node.id, { x: node.x, y: node.y }])
    );
  // Cards in one line leave the height unused: they get narrower and taller, the words keep their size.
  let squeeze = 1;
  if (slim) {
    const xs = [...place([150, 84, 42]).values()].map(point => point.x);
    const span = Math.max(...xs) - Math.min(...xs);
    // On a timeline the topic stands in the row itself, wider than the cards after it.
    squeeze = Math.max(0.42, Math.min(1, timeline ? (width - 140 - TOPIC) / span : (width - 140) / (span + CARD)));
  }
  const cardW = CARD * squeeze;
  const rootW = slim ? TOPIC : cardW;
  const heights = slim
    ? [
        rootW > cardW ? Math.max(120, rootHeight(rootW)) : Math.max(150, rootHeight(cardW)),
        squeeze < 0.6 ? 172 : 130,
        42
      ]
    : [Math.max(110, rootHeight(cardW)), 84, 42];
  const points = place(heights);
  const tall = (id: string): number => heights[tree.depth(id)];
  for (const point of points.values()) point.x *= squeeze;
  if (timeline && levels === 2)
    for (const [id, point] of points) {
      point.y = -tall(id) / 2;
      if (id !== tree.rootId) point.x += rootW - cardW;
    }
  if (levels === 2 && (direction === "radial" || direction === "fishbone"))
    closeUp(tree.rootId, points, cardW, tall, direction === "fishbone");
  const boxes = new Map<string, LevelBox>();
  const faces = new Map<string, LevelFace>();
  for (const [id, point] of points) {
    const root = id === tree.rootId;
    const w = root ? rootW : cardW;
    boxes.set(id, { x: point.x - (root && !timeline ? (rootW - cardW) / 2 : 0), y: point.y, w, h: tall(id) });
    faces.set(id, tree.depth(id) === 2 ? "name" : slim && !(root && rootW > cardW) ? "slim" : "full");
  }
  if (direction === "balanced") widen(tree, boxes, width);
  const fonts = [slim ? 18 : 20, 16, NAME_FONT] as const;
  return close(
    { boxes, faces, fonts, folded: levels === 2 && hasThird(tree) },
    width,
    height,
    levels === 2 ? SMALLEST : 0
  );
}
/** Room beside a balanced map goes to the conclusions of its first level, on both sides alike. */
function widen(tree: LevelTree, boxes: Map<string, LevelBox>, width: number): void {
  const list = [...boxes.values()];
  const used = Math.max(...list.map(box => box.x + box.w)) - Math.min(...list.map(box => box.x));
  const more = Math.min(240, (width - 60 - 48 - used) / 2);
  const root = boxes.get(tree.rootId)!;
  if (more <= 0) return;
  for (const [id, box] of boxes) {
    if (id === tree.rootId) continue;
    const left = box.x < root.x;
    const first = tree.depth(id) === 1;
    if (left) box.x -= more;
    else if (!first) box.x += more;
    if (first) box.w += more;
  }
}
const hasThird = (tree: LevelTree): boolean => tree.kids(tree.rootId).some(id => tree.kids(id).length > 0);

/** Pulls the cards towards the root until two of them would come too close: the place of the third level is not left empty. */
function closeUp(
  rootId: string,
  points: Map<string, { x: number; y: number }>,
  width: number,
  tall: (id: string) => number,
  fishbone: boolean
): void {
  const root = points.get(rootId);
  if (!root) return;
  const rootMiddle = root.y + tall(rootId) / 2;
  const cards = [...points].map(([id, point]) => ({
    id,
    dx: point.x - root.x,
    dy: point.y + tall(id) / 2 - rootMiddle,
    h: tall(id)
  }));
  const free = (sx: number, sy: number): boolean =>
    cards.every(
      (a, i) =>
        cards.every(
          (b, j) =>
            j <= i ||
            Math.abs(a.dx - b.dx) * sx >= width + CLOSED_GAP ||
            Math.abs(a.dy - b.dy) * sy >= (a.h + b.h) / 2 + CLOSED_GAP
        ) &&
        // A bone joins the spine left of the head.
        (!fishbone || a.id === rootId || a.dx * sx + width / 2 + (Math.abs(a.dy) * sy - a.h / 2) * 0.6 < -20)
    );
  let sx = 1,
    sy = 1;
  while (sy > 0.3 && free(sx, sy - 0.04)) sy -= 0.04;
  while (sx > 0.3 && free(sx - 0.04, sy)) sx -= 0.04;
  for (const card of cards)
    points.set(card.id, { x: root.x + card.dx * sx, y: rootMiddle + card.dy * sy - card.h / 2 });
}

/** Moves the boxes to start at 0, 0 and works out the zoom, never below `least`. `asIs`: they were made for this very screen. */
function close(
  made: Pick<WholeLayout, "boxes" | "faces" | "fonts" | "folded" | "inside">,
  width: number,
  height: number,
  least: number,
  asIs = false
): WholeLayout {
  const list = [...made.boxes.values(), ...(made.inside?.values() ?? [])];
  const left = Math.min(...list.map(box => box.x)),
    top = Math.min(...list.map(box => box.y));
  for (const box of list) {
    box.x -= left;
    box.y -= top;
  }
  const w = Math.max(...list.map(box => box.x + box.w)),
    h = Math.max(...list.map(box => box.y + box.h));
  const fits = Math.min(1, (width - 60) / (w + 48), (height - LEVEL_TOP - LEVEL_FOOT) / h);
  return { ...made, width: w, height: h, zoom: asIs ? 1 : Math.max(fits, least), top: asIs ? top : null };
}

/** Where one line has no room for all of a long name: the word before its colon, which most long ones start with. */
export const shortName = (title: string): string =>
  textWidth(title, 1) > 12 ? (/^(.{2,}?)(?:：|:\s)/.exec(title)?.[1] ?? title) : title;
/** The card itself where it is drawn, else the nearest one above it that is. */
export function lastShown(tree: LevelTree, layout: WholeLayout, id: string): string {
  let shown = id;
  while (!layout.boxes.has(shown)) shown = tree.parent(shown) ?? tree.rootId;
  return shown;
}
