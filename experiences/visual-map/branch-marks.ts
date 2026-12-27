/**
 * The summary brackets, frames and text blocks that belong to a branch, so a copy or a cut takes them along with the words the
 * user wrote on them. A mark is a canvas item whose ids name cards of the branch; `renameMark` turns those ids into others (the
 * short ids of the clipboard, the new cards of a paste). Pure functions, no DOM.
 */
import { isRecord } from "../../core/is-record";
import type { MapDocument, MapNode } from "../../map-model";
import {
  effectiveSummaryRange,
  isTextItem,
  sanitizeCanvasItems,
  treeTextNodes,
  type BoundaryItem,
  type CanvasItem,
  type Rect,
  type SummaryItem,
  type TextItem
} from "./canvas-items";
import { findFreeOffset } from "./image-ring";

export interface BranchMark {
  /** A bracket whose `parentId` is {@link TOP} stands over top cards of the branch. The x and y of a text count from card `at`. */
  item: SummaryItem | BoundaryItem | TextItem;
  /** Text only: the card its place is measured from. */
  at?: string;
  /** Text only: the cards that follow it (their `afterTextId`). */
  followers?: string[];
}
/** Stands for the card above the branch, which does not come along; the card pasted under takes its place. No card has this id. */
export const TOP = "top";

const summary = (item: CanvasItem): item is SummaryItem => item.kind === "summary";
const boundary = (item: CanvasItem): item is BoundaryItem => item.kind === "boundary";

/**
 * What goes with the cards `ids` of `map`: a bracket or a frame when every card it holds goes, a text block with the card it
 * hangs on, a free text when every card it is linked to goes. Anything that also holds a staying card stays where it is.
 */
export function marksOfBranch(
  map: { nodes: readonly MapNode[]; canvasItems?: readonly CanvasItem[] },
  ids: ReadonlySet<string>
): BranchMark[] {
  const items = map.canvasItems ?? [];
  if (!items.length) return [];
  const byId = new Map(map.nodes.map(node => [node.id, node]));
  const hanging = new Set(treeTextNodes(items, [...byId.keys()]).attached.map(text => text.id));
  /** The cards that still exist, when there are any and all of them go; else null. */
  const allGo = (cards: readonly string[]): string[] | null => {
    const alive = cards.filter(id => byId.has(id));
    return alive.length && alive.every(id => ids.has(id)) ? alive : null;
  };
  return items.flatMap((item): BranchMark[] => {
    if (summary(item)) {
      const members = allGo(item.members.filter(id => byId.get(id)?.parentId === item.parentId));
      return members ? [{ item: { ...item, members, parentId: ids.has(item.parentId) ? item.parentId : TOP } }] : [];
    }
    if (boundary(item)) {
      const members = allGo(item.members);
      return members ? [{ item: { ...item, members } }] : [];
    }
    if (!isTextItem(item)) return [];
    const { links, parentId, ...rest } = item;
    const going = (links ?? []).filter(id => ids.has(id));
    const hangs = hanging.has(item.id);
    const at = hangs ? (ids.has(parentId!) ? parentId! : undefined) : allGo(links ?? [])?.[0];
    if (at === undefined) return [];
    const card = byId.get(at)!;
    const followers = map.nodes.filter(node => node.afterTextId === item.id && ids.has(node.id)).map(node => node.id);
    return [
      {
        item: {
          ...rest,
          x: item.x - card.x,
          y: item.y - card.y,
          ...(hangs ? { parentId } : {}),
          ...(going.length ? { links: going } : {})
        },
        at,
        ...(followers.length ? { followers } : {})
      }
    ];
  });
}

/** The mark with every card id replaced; null when a card it needs has no new id. */
export function renameMark(mark: BranchMark, idOf: (id: string) => string | undefined): BranchMark | null {
  const all = (ids: readonly string[]): string[] => ids.flatMap(id => idOf(id) ?? []);
  const { item } = mark;
  if (isTextItem(item)) {
    const { parentId, links, ...rest } = item;
    const at = idOf(mark.at ?? ""),
      parent = parentId === undefined ? undefined : idOf(parentId),
      linked = all(links ?? []),
      followers = all(mark.followers ?? []);
    if (at === undefined || (parentId !== undefined && parent === undefined)) return null;
    return {
      item: { ...rest, ...(parent ? { parentId: parent } : {}), ...(linked.length ? { links: linked } : {}) },
      at,
      ...(followers.length ? { followers } : {})
    };
  }
  const members = all(item.members);
  if (members.length !== item.members.length) return null;
  if (boundary(item)) return { item: { ...item, members } };
  const parentId = item.parentId === TOP ? TOP : idOf(item.parentId);
  return parentId === undefined ? null : { item: { ...item, members, parentId } };
}

/** Reads marks out of the clipboard, which anyone can write: known kinds and fields only, about the cards `ids`; a bad one is dropped alone. */
export function readMarks(raw: unknown, ids: ReadonlySet<string>): BranchMark[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry: unknown): BranchMark[] => {
    if (!isRecord(entry)) return [];
    const [item] = sanitizeCanvasItems([entry.item]);
    if (!item || !(summary(item) || boundary(item) || isTextItem(item))) return [];
    const followers = Array.isArray(entry.followers)
      ? (entry.followers as unknown[]).filter((id): id is string => typeof id === "string")
      : [];
    const mark = renameMark(
      { item, ...(isTextItem(item) ? { at: typeof entry.at === "string" ? entry.at : "", followers } : {}) },
      id => (ids.has(id) ? id : undefined)
    );
    return mark ? [mark] : [];
  });
}

type SizeOf = (text: TextItem) => { w: number; h: number };
export interface PlacedMarks {
  items: CanvasItem[];
  /** The marks that cannot stand on the new cards: a bracket over top cards that became top-level trees. */
  left: SummaryItem[];
  /** Puts the free texts beside their cards again, on none of the `boxes`; call it once the new cards have their final place. */
  settle(map: Pick<MapDocument, "nodes" | "canvasItems">, boxes: () => readonly Rect[], sizeOf: SizeOf): void;
}
/** Makes new canvas items of `marks` for the new `cards` (`idOf` gives the new id of a card), pasted under `targetId` (null = as trees). */
export function placeMarks(
  marks: readonly BranchMark[],
  idOf: ReadonlyMap<string, string>,
  cards: readonly MapNode[],
  targetId: string | null
): PlacedMarks {
  const byId = new Map(cards.map(card => [card.id, card]));
  const items: CanvasItem[] = [],
    left: SummaryItem[] = [],
    free = new Map<string, { card: string; dx: number; dy: number }>();
  const fresh = (prefix: string): string => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  for (const old of marks) {
    const mark = renameMark(old, id => idOf.get(id));
    if (!mark) continue;
    const { item } = mark;
    if (isTextItem(item)) {
      const card = byId.get(mark.at!);
      if (!card) continue;
      const id = fresh("txt");
      items.push({ ...item, id, x: card.x + item.x, y: card.y + item.y });
      if (!item.parentId) free.set(id, { card: card.id, dx: item.x, dy: item.y });
      for (const follower of mark.followers ?? []) {
        const next = byId.get(follower);
        if (next && next.parentId === item.parentId) next.afterTextId = id;
      }
    } else if (boundary(item)) items.push({ ...item, id: fresh("frame") });
    else if (item.parentId !== TOP) items.push({ ...item, id: fresh("sum") });
    else if (targetId) items.push({ ...item, id: fresh("sum"), parentId: targetId });
    else left.push(old.item as SummaryItem);
  }
  return {
    // Written the way Map.md is read back: undo compares the two, field order included.
    items: sanitizeCanvasItems(items),
    left,
    settle: (map, boxes, sizeOf) => settleTexts(map, free, boxes, sizeOf)
  };
}
/** Where text blocks belong: the card each is measured from, and how far from it. */
export type TextPlaces = ReadonlyMap<string, { card: string; dx: number; dy: number }>;
/** Puts these text blocks beside their cards again, each on a free spot: on none of the `boxes`, nor on each other. */
export function settleTexts(
  map: Pick<MapDocument, "nodes" | "canvasItems">,
  places: TextPlaces,
  boxes: () => readonly Rect[],
  sizeOf: SizeOf
): void {
  if (!places.size) return;
  const taken = [...boxes()];
  const nodes = new Map(map.nodes.map(node => [node.id, node]));
  map.canvasItems = (map.canvasItems ?? []).map(item => {
    const place = isTextItem(item) ? places.get(item.id) : undefined;
    const card = place && nodes.get(place.card);
    return card
      ? onFreeSpot({ ...(item as TextItem), x: card.x + place.dx, y: card.y + place.dy }, taken, sizeOf)
      : item;
  });
}
/** `text` on the free spot nearest its place, which it then takes. */
function onFreeSpot(text: TextItem, taken: Rect[], sizeOf: SizeOf): TextItem {
  const spot = { x: text.x, y: text.y, ...sizeOf(text) };
  const off = findFreeOffset(spot, taken);
  const at = { x: spot.x + off.dx, y: spot.y + off.dy };
  taken.push({ ...spot, ...at });
  return { ...text, ...at };
}
/** Takes the marks that moved out of the map the cards are cut from. */
export function takeMarksOut(map: MapDocument, marks: readonly BranchMark[]): void {
  const gone = new Set(marks.map(mark => mark.item.id));
  if (map.canvasItems) map.canvasItems = map.canvasItems.filter(item => !gone.has((item as { id?: string }).id ?? ""));
}
/** The id of the text block that keeps the words of the bracket `id`. */
export const wordsId = (id: string): string => `txt-${id}`.slice(0, 64);
/**
 * The words of `brackets` that lose all their cards, as text blocks: on the card they belonged to, or linked to the cards when that
 * one is gone. `was` is the map before the change (it gives the place), `map` the map after it.
 */
export function wordsOf(
  was: Pick<MapDocument, "nodes" | "canvasItems">,
  brackets: readonly SummaryItem[],
  map: Pick<MapDocument, "nodes"> = was
): TextItem[] {
  const then = new Map(was.nodes.map(node => [node.id, node])),
    now = new Map(map.nodes.map(node => [node.id, node]));
  return brackets.map(({ id, text, parentId, members }) => {
    // Its place is where the cards stood that it was still over, not where those are that left it before.
    const stood = was.canvasItems?.filter(summary).find(item => item.id === id)?.members ?? [];
    const at = then.get([...stood, ...members].find(card => then.has(card)) ?? "");
    const on = [parentId, at?.parentId].find(card => card && now.has(card));
    const links = members.filter(card => now.has(card));
    // It keeps its distance from the card it hangs on, wherever the change put that one.
    const card = on ?? links[0] ?? "",
      from = then.get(card) ?? now.get(card),
      to = now.get(card);
    const x = (at?.x ?? 0) + (to?.x ?? 0) - (from?.x ?? 0),
      y = (at?.y ?? 0) + (to?.y ?? 0) - (from?.y ?? 0);
    return { id: wordsId(id), kind: "text", text, x, y, ...(on ? { parentId: on } : { links }) };
  });
}
/** The brackets with words that stand over cards of `gone` only: they leave with those cards, and what the user wrote on them must not. */
export const bracketsOver = (map: Pick<MapDocument, "canvasItems">, gone: ReadonlySet<string>): SummaryItem[] =>
  (map.canvasItems ?? [])
    .filter(summary)
    .filter(({ text, members }) => !!text.trim() && members.length > 0 && members.every(id => gone.has(id)));
/** Puts `words` on the map, each on a free spot near its place: on none of the `boxes`, nor on each other. */
export function addWords(map: MapDocument, words: readonly TextItem[], boxes: readonly Rect[], sizeOf: SizeOf): void {
  if (!words.length) return;
  const taken = [...boxes];
  const placed = words.map(word => onFreeSpot(word, taken, sizeOf));
  map.canvasItems = [...(map.canvasItems ?? []), ...sanitizeCanvasItems(placed)];
}
/**
 * After cards of `map` moved, merged or left: what stands over them follows, so the words on it are never lost. Every write that
 * gives a card another parent goes through here. A bracket keeps the cards still under its parent; when all of them went under
 * one other card it stands there, over them; else it is taken off and returned in `left`. A bracket whose cards are all gone goes too.
 * `merged`: cards that became another one. `parted` remembers, from one change to the next, the cards that left a bracket before the rest did.
 */
export function followCards(
  map: MapDocument,
  merged: ReadonlyMap<string, string> = new Map(),
  parted: Map<string, readonly string[]> = new Map()
): { moved: SummaryItem[]; left: SummaryItem[] } {
  const moved: SummaryItem[] = [],
    left: SummaryItem[] = [];
  if (!map.canvasItems) return { moved, left };
  const parentOf = new Map(map.nodes.map(node => [node.id, node.parentId]));
  const now = (id: string): string => merged.get(id) ?? id;
  const all = (ids: readonly string[]): string[] => [...new Set(ids.map(now))];
  map.canvasItems = map.canvasItems.flatMap((item): CanvasItem[] => {
    if (boundary(item)) return [merged.size ? { ...item, members: all(item.members) } : item];
    if (isTextItem(item))
      return [
        merged.size
          ? {
              ...item,
              ...(item.parentId ? { parentId: now(item.parentId) } : {}),
              ...(item.links ? { links: all(item.links) } : {})
            }
          : item
      ];
    if (!summary(item)) return [item];
    const parentId = now(item.parentId),
      cards = all(item.members).filter(id => parentOf.has(id)),
      stay = cards.filter(id => parentOf.get(id) === parentId);
    // What left it is remembered for the card it stands under: once it goes along to another one, that starts anew.
    const key = `${item.id} ${parentId}`,
      earlier = parted.get(key) ?? [];
    if (stay.length) {
      const went = cards.filter(id => !stay.includes(id));
      if (went.length) parted.set(key, [...new Set([...earlier, ...went])]);
      return parentId === item.parentId &&
        stay.length === item.members.length &&
        stay.every(id => item.members.includes(id))
        ? [item]
        : [{ ...item, parentId, members: stay }];
    }
    if (!cards.length) return [];
    const above = parentOf.get(cards[0]);
    // The cards that left it before count too, unless one was put back since: moved one by one or together, the end is the same.
    const over = new Set([...all(earlier).filter(id => parentOf.has(id) && parentOf.get(id) !== parentId), ...cards]);
    // Cards merged into the bracket's own card are that card now: there is nothing left to stand over.
    if (!above || over.has(parentId) || [...over].some(id => parentOf.get(id) !== above)) {
      left.push({ ...item, parentId, members: [...over] });
      return [];
    }
    moved.push({ ...item, parentId: above, members: map.nodes.filter(({ id }) => over.has(id)).map(({ id }) => id) });
    return moved.slice(-1);
  });
  if (!map.canvasItems.length) delete map.canvasItems;
  return { moved, left };
}
/** The text blocks that go with the branches `ids`, and their place from their card (read it before the cards move). */
export function textPlaces(map: Pick<MapDocument, "nodes" | "canvasItems">, ids: ReadonlySet<string>): TextPlaces {
  return new Map(
    marksOfBranch(map, ids).flatMap(({ item, at }) =>
      isTextItem(item) && at ? [[item.id, { card: at, dx: item.x, dy: item.y }] as const] : []
    )
  );
}
/** Those of `places` whose card moved on `map` while the text block itself was left where it `was`. */
export function leftBehind(map: MapDocument, was: MapDocument, places: TextPlaces): TextPlaces {
  const spots = ({ nodes, canvasItems }: MapDocument): Map<string, string> =>
    new Map([...nodes, ...(canvasItems ?? []).filter(isTextItem)].map(({ id, x, y }) => [id, `${x},${y}`] as const));
  const now = spots(map),
    then = spots(was);
  return new Map(
    [...places].filter(([id, { card }]) => now.get(id) === then.get(id) && now.get(card) !== then.get(card))
  );
}
/** What every bracket of `map` stands over, read before cards change places among their siblings (see `keepBrackets`). */
export function bracketRanges(map: Pick<MapDocument, "nodes" | "canvasItems">): Map<string, string[]> {
  return new Map(
    (map.canvasItems ?? []).filter(summary).map(item => [item.id, effectiveSummaryRange(item, map.nodes)] as const)
  );
}
/**
 * A bracket reaches from its first to its last card, so a card that moves away from the others would stretch it over cards the
 * user's words were never about. Such a card leaves the bracket. One moved in between joins it, and a bracket whose cards all
 * moved together stays over them. `before`: the ranges from before the change. `moved`: the cards the change moved; left out when the
 * change gives a whole new order: then the longest run of its cards keeps the bracket.
 */
export function keepBrackets(
  map: Pick<MapDocument, "nodes" | "canvasItems">,
  before: ReadonlyMap<string, readonly string[]>,
  moved?: ReadonlySet<string>
): void {
  if (!before.size || !map.canvasItems) return;
  map.canvasItems = map.canvasItems.map(item => {
    if (!summary(item)) return item;
    const range = effectiveSummaryRange(item, map.nodes),
      had = new Set(before.get(item.id));
    if (!had.size || range.every(id => had.has(id) || moved?.has(id))) return item;
    const stayed = moved ? range.filter(id => had.has(id) && !moved.has(id)) : [];
    return { ...item, members: stayed.length ? stayed : longestRun(range, had) };
  });
}
/** The longest stretch of `ids` with only cards of `among`; the first of them when two are as long. */
function longestRun(ids: readonly string[], among: ReadonlySet<string>): string[] {
  let best: string[] = [],
    run: string[] = [];
  for (const id of ids) {
    run = among.has(id) ? [...run, id] : [];
    if (run.length > best.length) best = run;
  }
  return best;
}
