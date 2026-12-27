/**
 * What a map remembers about the branches taken off it (`MapDocument.removedBranches`), so each can go back whole: on any day, after
 * any other change. The record is written in the same edit as the removal, so undoing the removal takes the record away with it, and
 * it holds places only: the notes themselves wait in Unassigned. Pure: the vault, the layout and the screen are the caller's.
 */
import {
  clone,
  descendants,
  type MapDocument,
  type MapNode,
  relationAllowed,
  setTopicRelations,
  type TopicRelation
} from "../../map-model";
import { type ClosedGap } from "../../layouts/close-gap";
import { isRecord } from "../../core/is-record";
import {
  type AnchorRelation,
  type CanvasItem,
  isAnnotatedImage,
  isTextItem,
  type SummaryItem,
  type TextItem
} from "./canvas-items";
import { wordsId } from "./branch-marks";
import { readKnowledgeRefs } from "./knowledge-refs";

interface NamedCard {
  id: string;
  title: string;
}
export interface RemovedBranchRecord {
  id: string;
  /** When it left, as an ISO time. */
  at: string;
  /** The cards as they stood, the top one first. */
  cards: { node: MapNode; title: string }[];
  /** The cards it hung under, nearest first; empty for a tree of its own. */
  under: NamedCard[];
  /** Where the nearest of them stood. */
  parentAt?: { x: number; y: number };
  /** How far the others came closer when it left, level by level (layouts/close-gap.ts); absent: nothing moved. */
  closed?: ClosedGap;
  /** Its siblings before and after it, nearest first. */
  before: string[];
  after: string[];
  /** Every relation with an end in the branch. */
  relations: TopicRelation[];
  /** The notes, brackets and pictures on the canvas that named one of its cards, as they were. */
  canvas: CanvasItem[];
}
/** What putting a branch back did, or would do. */
export interface PutBack {
  /** The cards that are back, the top one first. */
  ids: string[];
  /** The card it hangs under now; null = a tree of its own. */
  parentId: string | null;
  /** It hangs where it hung before. */
  atHome: boolean;
  /** Titles of the cards whose note is no longer in Unassigned. */
  missing: string[];
  /** Relations that could not be drawn again: the other end is not on the map, or a new one took their place. */
  lostRelations: number;
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === "string");
const usable = (value: unknown): value is RemovedBranchRecord =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.at === "string" &&
  Array.isArray(value.cards) &&
  value.cards.length > 0 &&
  value.cards.every(
    card =>
      isRecord(card) &&
      typeof card.title === "string" &&
      isRecord(card.node) &&
      typeof card.node.id === "string" &&
      typeof card.node.path === "string" &&
      (card.node.parentId === null || typeof card.node.parentId === "string") &&
      Number.isFinite(card.node.x) &&
      Number.isFinite(card.node.y)
  ) &&
  Array.isArray(value.under) &&
  value.under.every(card => isRecord(card) && typeof card.id === "string" && typeof card.title === "string") &&
  strings(value.before) &&
  strings(value.after) &&
  Array.isArray(value.relations) &&
  value.relations.every(isRecord) &&
  Array.isArray(value.canvas) &&
  value.canvas.every(isRecord);

const raw = (map: Pick<MapDocument, "removedBranches">): unknown[] =>
  Array.isArray(map.removedBranches) ? (map.removedBranches as unknown[]) : [];
/** What a record says about the room its branch left; null when it is not usable (written by hand, by another version). */
export function closedGapOf(record: RemovedBranchRecord): ClosedGap | null {
  const { closed } = record as { closed?: unknown };
  if (!Array.isArray(closed)) return null;
  const pairs = closed.filter(
    (pair): pair is [number, number] => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite)
  );
  return pairs.length === closed.length ? pairs : null;
}
/** The records this version can use, the latest removal first. */
export function readRemovedBranches(map: Pick<MapDocument, "removedBranches">): RemovedBranchRecord[] {
  return raw(map).filter(usable).reverse();
}

/**
 * Remembers in `map` (the map after the removal) the branches that left `was`, one record per top card. `topId`s are the cards the
 * user or the AI picked; what else left with each is read from the two maps.
 */
export function rememberRemoved(
  map: MapDocument,
  was: MapDocument,
  topIds: readonly string[],
  titleOf: (node: MapNode) => string,
  at = new Date(),
  closed?: ReadonlyMap<string, ClosedGap>
): void {
  const stays = new Set(map.nodes.map(node => node.id)),
    byId = new Map(was.nodes.map(node => [node.id, node]));
  const now = new Map((map.canvasItems ?? []).map(item => [item.id, JSON.stringify(item)]));
  const changed = (was.canvasItems ?? []).filter(item => now.get(item.id) !== JSON.stringify(item));
  const records = topIds.flatMap((topId): RemovedBranchRecord[] => {
    const top = byId.get(topId);
    if (!top || stays.has(topId)) return [];
    const below = new Set(descendants(was.nodes, topId));
    const nodes = [top, ...was.nodes.filter(node => below.has(node.id) && !stays.has(node.id))];
    const ids = new Set(nodes.map(node => node.id));
    const siblings = was.nodes.filter(node => node.parentId === top.parentId && node.afterTextId === top.afterTextId);
    const place = siblings.indexOf(top);
    const under: NamedCard[] = [];
    for (let parent = byId.get(top.parentId ?? ""); parent; parent = byId.get(parent.parentId ?? ""))
      under.push({ id: parent.id, title: titleOf(parent) });
    const parent = byId.get(top.parentId ?? "");
    return [
      {
        id: crypto.randomUUID(),
        at: at.toISOString(),
        cards: nodes.map(node => ({ node: clone(node), title: titleOf(node) })),
        under,
        ...(parent && { parentAt: { x: parent.x, y: parent.y } }),
        ...(closed?.get(topId)?.some(([before, after]) => before || after) && { closed: closed.get(topId) }),
        before: siblings
          .slice(0, place)
          .reverse()
          .map(node => node.id),
        after: siblings.slice(place + 1).map(node => node.id),
        relations: clone((was.topicRelations ?? []).filter(link => ids.has(link.from) || ids.has(link.to))),
        canvas: clone(changed.filter(item => names(item, ids)))
      }
    ];
  });
  if (records.length) map.removedBranches = [...raw(map), ...records];
}
/**
 * Takes the text blocks off `map` that hang on the cards `ids`, which left it: alone they would stand over whatever takes the place, and
 * read as a note on that. The record of the removal keeps them, and they come back with their card. One that a staying card follows stays.
 */
export function takeHangingTexts(map: MapDocument, ids: ReadonlySet<string>): void {
  if (!map.canvasItems) return;
  const followed = new Set(map.nodes.map(node => node.afterTextId));
  map.canvasItems = map.canvasItems.filter(item => !hangsOn(item, ids) || followed.has(item.id));
  if (!map.canvasItems.length) delete map.canvasItems;
}
const hangsOn = (item: CanvasItem, ids: ReadonlySet<string>): item is TextItem =>
  isTextItem(item) && ids.has(item.parentId ?? "");
/** Whether a canvas item points at one of these cards. */
function names(item: CanvasItem, ids: ReadonlySet<string>): boolean {
  if (item.kind === "text") return hangsOn(item, ids) || !!(item as unknown as TextItem).links?.some(id => ids.has(id));
  if (item.kind === "summary") {
    const { parentId, members } = item as SummaryItem;
    return ids.has(parentId) || members.some(id => ids.has(id));
  }
  if (!isAnnotatedImage(item)) return false;
  return ids.has(item.topicId ?? "") || !!item.relations?.some(link => ids.has(link.from) || ids.has(link.to));
}

/**
 * Puts the branch of `record` back in `map` and drops the record. `pathOf` gives where a card's note is now, or undefined when it can
 * not come back. The cards stand where they stood beside their parent; the caller makes room or lays them out. Null = nothing is left
 * to put back.
 */
export function putBranchBack(
  map: MapDocument,
  record: RemovedBranchRecord,
  pathOf: (node: MapNode) => string | undefined
): PutBack | null {
  const present = new Map(map.nodes.map(node => [node.id, node]));
  const missing: string[] = [],
    back = new Map<string, MapNode>();
  for (const { node, title } of record.cards) {
    const path = present.has(node.id) ? undefined : pathOf(node);
    if (path) back.set(node.id, { ...clone(node), path });
    else missing.push(title);
  }
  if (!back.size) return null;
  const parentIn = new Map(record.cards.map(({ node }) => [node.id, node.parentId]));
  const under = record.under.find(card => present.has(card.id));
  const parentId = under?.id ?? null;
  const atHome = parentId === (record.under[0]?.id ?? null);
  const parent = parentId ? present.get(parentId) : undefined;
  const moved =
    atHome && parent && record.parentAt
      ? { x: parent.x - record.parentAt.x, y: parent.y - record.parentAt.y }
      : { x: 0, y: 0 };
  bringTextsBack(map, record, new Set(back.keys()), parentId, moved);
  const texts = new Set((map.canvasItems ?? []).filter(item => item.kind === "text").map(item => item.id));
  for (const node of back.values()) {
    // A card in between that can't come back leaves its place to the one above it.
    let above = node.parentId;
    while (above && parentIn.has(above) && !back.has(above)) above = parentIn.get(above) ?? null;
    const sameParent = above === node.parentId;
    node.parentId = above && back.has(above) ? above : parentId;
    if (node.afterTextId && (!sameParent || (!atHome && node.parentId === parentId) || !texts.has(node.afterTextId)))
      delete node.afterTextId;
    node.x += moved.x;
    node.y += moved.y;
  }
  const cards = [...back.values()],
    ids = new Set(back.keys());
  // In front of the nearest sibling that still follows it, else right after the nearest one before it, else last.
  const slot = (id: string): number =>
    map.nodes.findIndex(node => node.id === id && node.parentId === parentId && atHome);
  const next = record.after.map(slot).find(index => index >= 0),
    previous = record.before.map(slot).find(index => index >= 0);
  map.nodes.splice(next ?? (previous === undefined ? map.nodes.length : previous + 1), 0, ...cards);
  // A folded card above would keep the branch out of sight.
  for (let above = parent; above; above = present.get(above.parentId ?? "")) above.collapsed = false;

  const ends = new Set([...map.nodes.map(node => node.id), ...readKnowledgeRefs(map).map(ref => ref.id)]);
  const relations = [...(map.topicRelations ?? [])];
  let lostRelations = 0;
  for (const link of record.relations)
    if (ends.has(link.from) && ends.has(link.to) && relationAllowed(relations, link)) relations.push(link);
    else lostRelations++;
  setTopicRelations(map, relations);
  linkCanvasBack(map, record.canvas, ids);

  const left = raw(map).filter(item => !isRecord(item) || item.id !== record.id);
  if (left.length) map.removedBranches = left;
  else delete map.removedBranches;
  return { ids: [...ids], parentId, atHome, missing, lostRelations };
}
/**
 * The text blocks that left with their card stand on it again. When that card can't come back, its words stay on the nearest card above
 * it that is there: the record that kept them goes.
 */
function bringTextsBack(
  map: MapDocument,
  record: RemovedBranchRecord,
  back: ReadonlySet<string>,
  under: string | null,
  moved: { x: number; y: number }
): void {
  const parentIn = new Map(record.cards.map(({ node }) => [node.id, node.parentId]));
  const there = new Set((map.canvasItems ?? []).map(item => item.id));
  const texts = record.canvas.flatMap((item): TextItem[] => {
    if (!hangsOn(item, new Set(parentIn.keys())) || there.has(item.id)) return [];
    const { links, parentId, ...rest } = item;
    let on = parentId ?? null;
    while (on && parentIn.has(on) && !back.has(on)) on = parentIn.get(on) ?? null;
    const card = on && back.has(on) ? on : under;
    const linked = links?.filter(id => back.has(id) || map.nodes.some(node => node.id === id));
    return [
      {
        ...rest,
        x: item.x + moved.x,
        y: item.y + moved.y,
        ...(card && { parentId: card }),
        ...(linked?.length && { links: linked })
      }
    ];
  });
  if (texts.length) map.canvasItems = [...(map.canvasItems ?? []), ...texts];
}
/** Points the canvas items of a record at the cards in `ids` again; what the user changed on them since stays. */
function linkCanvasBack(map: MapDocument, was: readonly CanvasItem[], ids: ReadonlySet<string>): void {
  if (!was.length) return;
  const items = [...(map.canvasItems ?? [])],
    nodes = new Map(map.nodes.map(node => [node.id, node]));
  for (const old of was) {
    const at = items.findIndex(item => item.id === old.id);
    const now = at < 0 ? undefined : items[at];
    if (old.kind === "summary") {
      const { members } = old as SummaryItem;
      // It may stand over cards of another parent since, or have become a text block with its words.
      const { parentId, members: kept } = (now as SummaryItem | undefined) ?? { ...(old as SummaryItem), members: [] };
      if (!now && items.some(item => item.id === wordsId((old as SummaryItem).id))) continue;
      const framed = [
        ...members.filter(id => ids.has(id) || kept.includes(id) || (!now && ids.has(parentId))),
        ...kept.filter(id => !members.includes(id))
      ].filter(id => nodes.get(id)?.parentId === parentId);
      if (!framed.length || !nodes.has(parentId)) continue;
      if (now) items[at] = { ...now, members: framed };
      else items.push({ ...old, members: framed });
    } else if (now && old.kind === "text") {
      const kept = (now as TextItem).links ?? [];
      const links = [...kept, ...((old as TextItem).links ?? []).filter(id => ids.has(id) && !kept.includes(id))];
      if (links.length) items[at] = { ...now, links };
    } else if (now && isAnnotatedImage(now) && isAnnotatedImage(old)) {
      const anchors = new Set(now.anchors.map(anchor => anchor.id));
      const same = (a: AnchorRelation, b: AnchorRelation): boolean =>
        (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);
      const kept = now.relations ?? [];
      const again = (old.relations ?? []).filter(
        link =>
          (ids.has(link.from) || ids.has(link.to)) &&
          (anchors.has(link.from) || anchors.has(link.to)) &&
          !kept.some(item => same(item, link))
      );
      const relations = [...kept, ...again];
      items[at] = {
        ...now,
        ...(relations.length && { relations }),
        ...(!now.topicId && old.topicId && ids.has(old.topicId) && { topicId: old.topicId })
      };
    }
  }
  if (items.length) map.canvasItems = items;
}
