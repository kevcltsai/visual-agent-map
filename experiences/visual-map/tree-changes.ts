/**
 * What changed in a map since each card was aligned to the cards it is built on, and the order of a whole-tree proofread. Pure.
 *
 * A card keeps what it saw of its basis cards (its children and the cards that point at it by a relation line) as `aligned-to`:
 * `"<id>:<hash>"` for each researched basis card, the hash of what a proofreader reads of it (`proofBody`), so a picture, a diagram or a
 * new layout is no change. A card no other card is built on (a root) has nobody to see its own text change, so its list also holds
 * its own `"<id>:<hash>"`. Nothing stores who changed.
 */
import { contentHash } from "../../core/content-hash";
import { deepSummaryOf } from "../../core/deep-summary";
import { proofBody } from "../../core/steps/research-proof/step";
import { basisIds, type BasisLink } from "./question-plan";
import type { PlanNode } from "./subtree-plan";

export interface TreeCard {
  id: string;
  parentId: string | null;
  /** The cards this one is built on: its children and the sources of the relation lines into it, from either tree. */
  basisIds: readonly string[];
  /** The card has been researched: it has a note a proofreader may read. */
  researched: boolean;
  summary: string;
  detail: string;
  /** The stored `aligned-to`; undefined when the card has none (it is not judged). */
  alignedTo?: readonly string[];
}

/** The hash of each note text already read: every redraw asks for all the cards, and cleaning a note takes most of a redraw. */
const hashes = new Map<string, { summary: string; detail: string; hash: string }>();
const MAX_HASHES = 1000;

/** What a proofreader reads of a card, as one hash. */
export function hashOf({ summary, detail }: { summary: string; detail: string }): string {
  const key = detail || summary;
  const known = hashes.get(key);
  if (known?.summary === summary && known.detail === detail) return known.hash;
  const hash = contentHash(`${proofBody(summary)}\n${proofBody(detail)}`);
  if (hashes.size >= MAX_HASHES) hashes.clear();
  hashes.set(key, { summary, detail, hash });
  return hash;
}

/** A stored entry as it counts now: one stored before the card got the points of a 深摘要 still holds, they only repeat its note. */
function currentEntry(item: string, texts: ReadonlyMap<string, { summary: string; detail: string }>): string {
  const id = item.slice(0, item.lastIndexOf(":"));
  const text = texts.get(id);
  const deep = text && deepSummaryOf(text.summary);
  return deep && item === `${id}:${hashOf({ summary: deep.lead, detail: text.detail })}`
    ? `${id}:${hashOf(text)}`
    : item;
}

/** The `aligned-to` of a card that is built on `basis` (the researched ones, as the text they have now), sorted. */
export const alignmentOf = (basis: ReadonlyArray<{ id: string; summary: string; detail: string }>): string[] =>
  basis.map(card => `${card.id}:${hashOf(card)}`).sort();

/** The whole `aligned-to` of a card that is aligned now, its own text included when nobody is built on it; empty with no researched basis. */
export function fullAlignment(cards: readonly TreeCard[], id: string): string[] {
  const byId = new Map(cards.map(card => [card.id, card]));
  const card = byId.get(id);
  const basis = card ? currentAlignment(card, byId) : [];
  return card && basis.length && topCards(cards).has(id) ? [...basis, ...alignmentOf([card])] : basis;
}

/** The basis part of the `aligned-to` the card would have if it were aligned now. */
export function currentAlignment(card: Pick<TreeCard, "basisIds">, byId: ReadonlyMap<string, TreeCard>): string[] {
  return alignmentOf(card.basisIds.flatMap(id => (byId.get(id)?.researched ? [byId.get(id) as TreeCard] : [])));
}

/** The entry of the card's own text in its list. */
export const ownEntry = (id: string, list: readonly string[] | undefined): string | undefined =>
  list?.find(item => item.startsWith(`${id}:`));

/** The cards no researched card is built on: their own text is part of their `aligned-to`. */
export function topCards(cards: ReadonlyArray<Pick<TreeCard, "id" | "basisIds" | "researched">>): Set<string> {
  const used = new Set(cards.flatMap(card => (card.researched ? card.basisIds : [])));
  return new Set(cards.filter(card => !used.has(card.id)).map(card => card.id));
}

/**
 * The cards of a map as the changes read them. `nodes` say who is researched; the basis of each card comes from the tree and the relation
 * lines (`basisIds`). A card with no stored `aligned-to` takes the one in `baseline` (what an old map looked like when it was first
 * opened); a stored one without the card's own text takes only that from it.
 */
export function treeCardsOf(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[],
  texts: ReadonlyMap<string, { summary: string; detail: string; alignedTo?: readonly string[] }>,
  baseline?: ReadonlyMap<string, readonly string[]>
): TreeCard[] {
  return nodes.map(node => {
    const text = texts.get(node.id);
    const known = baseline?.get(node.id);
    const own = text?.alignedTo && !ownEntry(node.id, text.alignedTo) ? ownEntry(node.id, known) : undefined;
    const alignedTo = own ? [...text!.alignedTo!, own] : (text?.alignedTo ?? known);
    return {
      id: node.id,
      parentId: node.parentId,
      basisIds: basisIds(nodes, relations, node.id),
      researched: node.researched,
      summary: text?.summary ?? "",
      detail: text?.detail ?? "",
      ...(alignedTo ? { alignedTo: alignedTo.map(item => currentEntry(item, texts)) } : {})
    };
  });
}

/** What the cards that have no `aligned-to`, or none of their own text, would store now: the stand-in for the file (no note is written). */
export function baselineOf(cards: readonly TreeCard[]): Map<string, string[]> {
  const byId = new Map(cards.map(card => [card.id, card]));
  const tops = topCards(cards);
  return new Map(
    cards.flatMap((card): Array<[string, string[]]> => {
      if (!card.researched || !card.basisIds.length) return [];
      const own = tops.has(card.id) && !ownEntry(card.id, card.alignedTo) ? alignmentOf([card]) : [];
      const list = [...(card.alignedTo ? [] : currentAlignment(card, byId)), ...own];
      return own.length || !card.alignedTo ? [[card.id, list]] : [];
    })
  );
}

/** A baseline kept on the device, read back; any other shape counts as none. */
export const savedBaseline = (raw: unknown): Map<string, string[]> =>
  new Map(
    Object.entries(raw && typeof raw === "object" ? raw : {}).filter(
      (entry): entry is [string, string[]] =>
        Array.isArray(entry[1]) && entry[1].every(item => typeof item === "string" && item.includes(":"))
    )
  );

/**
 * The baseline from an earlier open with what is new now: what was first seen of a card stays until it is aligned, also that it had
 * nothing researched below it yet.
 */
export function joinBaseline(
  saved: ReadonlyMap<string, readonly string[]>,
  fresh: ReadonlyMap<string, readonly string[]>
): Map<string, string[]> {
  return new Map(
    [...fresh].map(([id, now]) => {
      const was = saved.get(id);
      const own = ownEntry(id, was) ?? ownEntry(id, now);
      return [id, [...(was ?? now).filter(item => !item.startsWith(`${id}:`)), ...(own ? [own] : [])]];
    })
  );
}

interface Judgement {
  /** Researched cards whose basis is not what they last saw. */
  behind: Set<string>;
  changed: Set<string>;
  /** Who is built on whom: basis id to the ids that use it. */
  users: Map<string, string[]>;
  /** A changed card to the researched cards that have not seen what it is now. */
  unseenBy: Map<string, string[]>;
  /** Roots whose own text changed since they were aligned. */
  ownChanged: Set<string>;
}

function judge(cards: readonly TreeCard[]): Judgement {
  const byId = new Map(cards.map(card => [card.id, card]));
  const behind = new Set<string>();
  const changed = new Set<string>();
  const users = new Map<string, string[]>();
  const unseenBy = new Map<string, string[]>();
  const ownChanged = new Set<string>();
  const tops = topCards(cards);
  for (const card of cards) {
    for (const id of card.basisIds) users.set(id, [...(users.get(id) ?? []), card.id]);
    if (!card.researched || !card.alignedTo) continue;
    const now = currentAlignment(card, byId);
    // Nothing to be behind: a card whose basis is gone (deleted, moved away, no longer researched) would keep a mark nothing can clear.
    if (!now.length) continue;
    const own = ownEntry(card.id, card.alignedTo);
    if (own && tops.has(card.id) && own !== alignmentOf([card])[0]) {
      changed.add(card.id);
      ownChanged.add(card.id);
    }
    // A card that is still here without its note (「刪除筆記」) says what it said: its summary stays. That is no change to follow.
    const bare = (item: string): boolean => byId.get(item.slice(0, item.lastIndexOf(":")))?.researched === false;
    const seen = new Set(card.alignedTo.filter(item => item !== own && !bare(item)));
    if (now.length === seen.size && now.every(item => seen.has(item))) continue;
    behind.add(card.id);
    // A basis card is changed when this card has not seen what it is now (new, or another text).
    for (const item of now) {
      if (seen.has(item)) continue;
      const id = item.slice(0, item.lastIndexOf(":"));
      changed.add(id);
      unseenBy.set(id, [...(unseenBy.get(id) ?? []), card.id]);
    }
  }
  return { behind, changed, users, unseenBy, ownChanged };
}

/** The researched cards that at least one researched card built on them has not caught up with, and the roots whose own text changed. */
export const changedCards = (cards: readonly TreeCard[]): Set<string> => judge(cards).changed;

/**
 * The researched cards that are behind their basis, and every card above them along the tree and the relation lines, up to the top and
 * across trees. A card that is also changed is not in it.
 */
export function affectedCards(cards: readonly TreeCard[]): Set<string> {
  const affected = behindCards(cards);
  for (const id of judge(cards).changed) affected.delete(id);
  return affected;
}

/** The same, with the changed cards among them: every card that has yet to be read against its basis again. */
export function behindCards(cards: readonly TreeCard[]): Set<string> {
  return withCardsAbove(cards, judge(cards).behind);
}

/** These cards and the researched ones built on them, up to the top and across trees. */
export function withCardsAbove(cards: readonly TreeCard[], ids: Iterable<string>): Set<string> {
  const { users } = judge(cards);
  const researched = new Set(cards.filter(card => card.researched).map(card => card.id));
  const found = new Set<string>();
  const queue = [...ids];
  while (queue.length) {
    const id = queue.pop() as string;
    if (found.has(id)) continue;
    found.add(id);
    queue.push(...(users.get(id) ?? []).filter(user => researched.has(user)));
  }
  return found;
}

/**
 * Why a card carries its mark. `changed`: `unseenBy` are the cards that have not seen its new text, `own` that it is a root whose own text
 * changed. `affected`: `below` are its basis cards that are changed or affected, `viaChanged` that at least one of them is changed (the
 * card itself can catch up now); with no `below` its basis only gained or lost a card.
 */
export interface ChangeWhy {
  kind: "changed" | "affected";
  own: boolean;
  unseenBy: string[];
  below: string[];
  viaChanged: boolean;
}

/** The reason of every card in {@link changedCards} and {@link affectedCards}; ids are in card order. */
export function changeWhys(cards: readonly TreeCard[]): Map<string, ChangeWhy> {
  const { changed, unseenBy, ownChanged } = judge(cards);
  const affected = affectedCards(cards);
  const marked = new Set([...changed, ...affected]);
  const order = new Map(cards.map((card, index) => [card.id, index]));
  const byOrder = (ids: Iterable<string>): string[] =>
    [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  const result = new Map<string, ChangeWhy>();
  for (const card of cards) {
    if (changed.has(card.id))
      result.set(card.id, {
        kind: "changed",
        own: ownChanged.has(card.id),
        unseenBy: byOrder(unseenBy.get(card.id) ?? []),
        below: [],
        viaChanged: false
      });
    else if (affected.has(card.id)) {
      const below = card.basisIds.filter(id => marked.has(id));
      result.set(card.id, {
        kind: "affected",
        own: false,
        unseenBy: [],
        below: byOrder(below),
        viaChanged: below.some(id => changed.has(id))
      });
    }
  }
  return result;
}

/** One unit of the proofread: a card with a basis, and its basis cards. The relation sources are read only. */
export interface Family {
  head: string;
  members: Array<{ id: string; readonly: boolean }>;
}

/**
 * The families of the researched cards that have a researched basis, in waves: a family waits for the family of each basis card that is
 * the head of one, and no two families of a wave write one card. A cycle goes on with the first family left. `scope` limits the heads
 * (a basis outside it is not waited for).
 */
export function families(cards: readonly TreeCard[], scope?: ReadonlySet<string>): Family[][] {
  const byId = new Map(cards.map(card => [card.id, card]));
  const all: Family[] = [];
  for (const card of cards) {
    if (!card.researched || (scope && !scope.has(card.id))) continue;
    const basis = card.basisIds.filter(id => byId.get(id)?.researched);
    if (!basis.length) continue;
    all.push({
      head: card.id,
      members: [
        { id: card.id, readonly: false },
        ...basis.map(id => ({ id, readonly: byId.get(id)?.parentId !== card.id }))
      ]
    });
  }
  const heads = new Set(all.map(family => family.head));
  const waits = new Map(
    all.map(family => [
      family.head,
      new Set(
        family.members
          .slice(1)
          .map(member => member.id)
          .filter(id => heads.has(id) && id !== family.head)
      )
    ])
  );
  const written = (family: Family): string[] =>
    family.members.filter(member => !member.readonly).map(member => member.id);
  const waves: Family[][] = [];
  const done = new Set<string>();
  let left = all;
  while (left.length) {
    let ready = left.filter(family => [...(waits.get(family.head) as Set<string>)].every(id => done.has(id)));
    // A cycle: the first family goes on.
    if (!ready.length) ready = [left[0]];
    const wave: Family[] = [];
    const taken = new Set<string>();
    for (const family of ready) {
      if (written(family).some(id => taken.has(id))) continue;
      wave.push(family);
      for (const id of written(family)) taken.add(id);
    }
    waves.push(wave);
    for (const family of wave) done.add(family.head);
    left = left.filter(family => !done.has(family.head));
  }
  return waves;
}
