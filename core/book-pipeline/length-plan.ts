/**
 * The book's length plan: reading time decides how big the book is, the word count is only a ceiling per card. Pure: no vault, no UI.
 *
 *  - the reading time (minutes) becomes a total in the book's unit (字 or words) through {@link READING_SPEED};
 *  - {@link cardCeilings} splits the total over the preface, the chapters (by weight) and the sections of a chapter;
 *  - {@link effectiveCeilings} is what every consumer reads (summary, plans, author, length check): the split with each leaf held at the
 *    floor and the owner's own maximum applied;
 *  - {@link fitToLength} leaves cards out (never deletes them) until every card that carries text has room for at least
 *    {@link cardFloor}, so a short book has fewer chapters instead of padded ones;
 *  - {@link pointsRange} tells how many planned points a card of that ceiling can carry.
 * A run without a length plan (saved before it existed) keeps the per-chapter range and 3-6 points.
 */
import { lengthRange } from "./settings";
import type { StructureNode, StructureOp } from "./structure-edit";

export type ReadingUnit = "字" | "words";

/**
 * Silent reading speed of an adult, per minute: 250 字 for Chinese and 230 words for English.
 * English: Brysbaert (2019), "How many words do we read per minute? A review and meta-analysis of reading rate", Journal of Memory
 * and Language 109, reports 238 words/min for adults reading non-fiction silently (190 studies); 230 is rounded down from it.
 * Chinese: Han (2017, Peking University, Yu Cong lab) measured 295 +- 51 characters/min in young normal readers on the IReST texts.
 * 250 is our own conservative choice below that, for general readers and illustrated pages; it is NOT a published figure.
 */
export const READING_SPEED: Readonly<Record<ReadingUnit, number>> = { 字: 250, words: 230 };

export const READING_MINUTES_MIN = 10;
export const READING_MINUTES_MAX = 600;
export const DEFAULT_READING_MINUTES = 60;

/** A card (chapter or section) that carries text is not worth keeping below this ceiling; the usual card aims at {@link cardTarget}. */
export const CARD_FLOOR: Readonly<Record<ReadingUnit, number>> = { 字: 700, words: 400 };
export const CARD_TARGET: Readonly<Record<ReadingUnit, number>> = { 字: 1500, words: 900 };
export const cardFloor = (unit: ReadingUnit): number => CARD_FLOOR[unit];
export const cardTarget = (unit: ReadingUnit): number => CARD_TARGET[unit];

const PREFACE_MAX: Readonly<Record<ReadingUnit, number>> = { 字: 1000, words: 600 };
const PAGE_MIN: Readonly<Record<ReadingUnit, number>> = { 字: 300, words: 180 };
const PAGE_MAX: Readonly<Record<ReadingUnit, number>> = { 字: 1000, words: 600 };
const PREFACE_SHARE = 0.1;
const PAGE_SHARE = 0.15;
export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 3;
export const WEIGHT_DEFAULT = 2;

/** The unit of the book's language: English reads in words, everything else in 字 (the same rule as the per-card length setting). */
export const unitForLanguage = (language: string | undefined): ReadingUnit =>
  /^en/i.test(language ?? "") ? "words" : "字";

/** A typed or told number of minutes, rounded and held to the range. */
export function clampReadingMinutes(value: number): number {
  return Math.min(READING_MINUTES_MAX, Math.max(READING_MINUTES_MIN, Math.round(value)));
}

/** The whole book's ceiling in the unit. */
export const lengthTotal = (minutes: number, unit: ReadingUnit): number => Math.round(minutes * READING_SPEED[unit]);
/** The reading time of a text of this length (rounded to a whole minute, at least 1 for any text). */
export const minutesOf = (length: number, unit: ReadingUnit): number =>
  length <= 0 ? 0 : Math.max(1, Math.round(length / READING_SPEED[unit]));

const weightOf = (weights: Readonly<Record<string, number>> | undefined, id: string): number => {
  const w = weights?.[id];
  return typeof w === "number" && Number.isFinite(w) ? Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, w)) : WEIGHT_DEFAULT;
};

/** What the ceilings are computed for: the preface (when the root is in the book) and the chapters with their sections, in reading order. */
export interface LengthShape {
  preface?: string;
  chapters: readonly { id: string; sections: readonly string[] }[];
}

/** The shape of a tree of nodes in reading order (root first): the root is the preface, its children are chapters, everything deeper is a section of its chapter (flat). */
export function lengthShapeOf(nodes: readonly StructureNode[], rootId: string): LengthShape {
  const hasRoot = nodes.some(n => n.id === rootId);
  const chapterOf = new Map<string, string>();
  const chapters: { id: string; sections: string[] }[] = [];
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const node of nodes) {
    if (node.id === rootId) continue;
    let at = node;
    const seen = new Set<string>([node.id]);
    while (at.parentId !== null && at.parentId !== rootId && byId.has(at.parentId) && !seen.has(at.parentId)) {
      seen.add(at.parentId);
      at = byId.get(at.parentId) as StructureNode;
    }
    chapterOf.set(node.id, at.id);
    if (at.id === node.id) chapters.push({ id: node.id, sections: [] });
  }
  for (const node of nodes) {
    const chapter = chapterOf.get(node.id);
    if (chapter && chapter !== node.id) chapters.find(c => c.id === chapter)?.sections.push(node.id);
  }
  return { ...(hasRoot ? { preface: rootId } : {}), chapters };
}

export interface LengthBasis {
  /** The whole book's ceiling in the unit. */
  total: number;
  unit: ReadingUnit;
  /** Per card, 1-3: how much of the book it deserves. Missing = 2. */
  weights?: Readonly<Record<string, number>>;
}

/**
 * Each card's ceiling in the unit (whole numbers, rounded down, so they never sum to more than the total): the preface takes at most
 * 10% (and 1000 字 / 600 words), the rest is split over the chapters by weight; a chapter with sections keeps 15% of its share (held
 * to 300-1000 字 / 180-600 words, and at most half the share) for its page and splits the remainder over its sections by weight; a
 * chapter without sections gets its whole share.
 */
export function cardCeilings(basis: LengthBasis, shape: LengthShape): Record<string, number> {
  const { total, unit, weights } = basis;
  const out: Record<string, number> = {};
  const preface = shape.preface === undefined ? 0 : Math.floor(Math.min(PREFACE_MAX[unit], total * PREFACE_SHARE));
  if (shape.preface !== undefined) out[shape.preface] = preface;
  const rest = Math.max(0, total - preface);
  const chapterWeight = shape.chapters.reduce((sum, c) => sum + weightOf(weights, c.id), 0);
  for (const chapter of shape.chapters) {
    const share = chapterWeight ? Math.floor((rest * weightOf(weights, chapter.id)) / chapterWeight) : 0;
    if (!chapter.sections.length) {
      out[chapter.id] = share;
      continue;
    }
    const page = Math.floor(
      Math.min(share / 2, Math.min(PAGE_MAX[unit], Math.max(PAGE_MIN[unit], share * PAGE_SHARE)))
    );
    out[chapter.id] = page;
    const left = share - page;
    const sectionWeight = chapter.sections.reduce((sum, id) => sum + weightOf(weights, id), 0);
    for (const id of chapter.sections)
      out[id] = sectionWeight ? Math.floor((left * weightOf(weights, id)) / sectionWeight) : 0;
  }
  return out;
}

/** The cards that carry the text of the book (the ones the floor is held for): a chapter without sections, and every section. */
export function leafCards(shape: LengthShape): string[] {
  return shape.chapters.flatMap(c => (c.sections.length ? [...c.sections] : [c.id]));
}

export interface EffectiveBasis extends LengthBasis {
  /** The owner's own `length` setting (text); its maximum, when counted in the same unit, caps every card. */
  ownerLength?: string;
}

/**
 * The ceiling every consumer uses for each card of the book (the gate's summary, the card plan, the plan edit, the chat's input, the
 * author, the length check, the expected time): {@link cardCeilings} with each leaf held at {@link cardFloor} (cards the owner put back
 * beyond the time never shrink below it: the total rises instead) and then the owner's own maximum (the smaller wins, even below the
 * floor). Nobody computes a ceiling of their own.
 */
export function effectiveCeilings(basis: EffectiveBasis, shape: LengthShape): Record<string, number> {
  const out = cardCeilings(basis, shape);
  const floor = cardFloor(basis.unit);
  for (const id of leafCards(shape)) out[id] = Math.max(out[id] ?? 0, floor);
  const owner = lengthRange(basis.ownerLength);
  if (owner && owner.unit === basis.unit) for (const id of Object.keys(out)) out[id] = Math.min(out[id], owner.max);
  return out;
}

/** The reasons the program gives for a card it leaves out: codes (the op's `reason` is data, the screen translates it). */
export const PROGRAM_REASON = { section: "program:fit_section", chapter: "program:fit_chapter" } as const;

export interface FitInput extends LengthBasis {
  /** The tree after the editor's own changes, reading order, root included. */
  nodes: readonly StructureNode[];
  rootId: string;
  /** Cards the program may not leave out: the owner's locked cards, the closing card. */
  protectedIds: ReadonlySet<string>;
  /** Id prefix of the ops (the caller's run or round, so a later op id never collides). */
  prefix?: string;
}

/**
 * Leaves cards out until every leaf has a ceiling of at least {@link cardFloor}: it takes the chapter whose smallest leaf is the
 * tightest (the later one of two equals) and leaves out its lowest-weight leaf (the later one of two equals); a chapter with one leaf is left out whole (with its
 * sections). Never a protected card, a chapter with a protected card below it, or the last chapter. Deterministic, no AI call. The
 * result is ordinary `remove` ops with a program reason, so the gate shows and undoes them like the editor's. Gives up (returns what
 * it has) when nothing may be left out.
 */
export function fitToLength(input: FitInput): StructureOp[] {
  const { unit, rootId, protectedIds } = input;
  const ops: StructureOp[] = [];
  let nodes = input.nodes.map(n => ({ ...n }));
  const floor = cardFloor(unit);
  const prefix = input.prefix ?? "fit";
  for (let guard = 0; guard < input.nodes.length; guard++) {
    const shape = lengthShapeOf(nodes, rootId);
    const ceilings = cardCeilings(input, shape);
    const tight = shape.chapters
      .map((chapter, at) => {
        const leaves = chapter.sections.length ? chapter.sections : [chapter.id];
        return { chapter, at, leaves, smallest: Math.min(...leaves.map(id => ceilings[id] ?? 0)) };
      })
      .filter(entry => entry.smallest < floor)
      // equally tight chapters: the later one first, so the book keeps its foundations
      .sort((a, b) => a.smallest - b.smallest || b.at - a.at);
    if (!tight.length) break;
    let pick: { card: string; reason: string } | undefined;
    for (const entry of tight) {
      const { chapter, leaves } = entry;
      const lastChapter = shape.chapters.length <= 1;
      const subtreeOf = (id: string): string[] =>
        nodes.filter(n => n.parentId === id).flatMap(n => [n.id, ...subtreeOf(n.id)]);
      if (leaves.length > 1) {
        const eligible = leaves.filter(id => !protectedIds.has(id) && !subtreeOf(id).some(s => protectedIds.has(s)));
        const lowest = eligible.reduce<string | undefined>(
          (best, id) =>
            best === undefined || weightOf(input.weights, id) <= weightOf(input.weights, best) ? id : best,
          undefined
        );
        if (lowest !== undefined) {
          pick = { card: lowest, reason: PROGRAM_REASON.section };
          break;
        }
      }
      const chapterBlocked =
        protectedIds.has(chapter.id) || subtreeOf(chapter.id).some(s => protectedIds.has(s)) || lastChapter;
      if (leaves.length === 1 || leaves.length > 1) {
        // one leaf, or no section could go: the chapter goes whole when nothing in it is protected
        if (leaves.length === 1 && !chapterBlocked) {
          pick = { card: chapter.id, reason: PROGRAM_REASON.chapter };
          break;
        }
      }
    }
    if (!pick) break;
    ops.push({ kind: "remove", id: `${prefix}-${ops.length}`, card: pick.card, reason: pick.reason });
    const gone = new Set<string>([pick.card]);
    for (let grew = true; grew;) {
      grew = false;
      for (const n of nodes)
        if (n.parentId !== null && gone.has(n.parentId) && !gone.has(n.id)) {
          gone.add(n.id);
          grew = true;
        }
    }
    nodes = nodes.filter(n => !gone.has(n.id));
  }
  return ops;
}

/**
 * How many points a card of this ceiling plans: 1-2 up to 800 字, 2-3 up to 1500, 4-5 up to 2500, 5-6 above (the limits scale by 0.6
 * for words). The default writer explains a point in about 430 字 (two chapters measured on 2026-12-07); with fewer points a long book
 * ends far below its time. No ceiling (a run without a length plan) or a chapter page keeps 3-6.
 */
export function pointsRange(
  ceiling: number | undefined,
  unit: ReadingUnit,
  page = false
): { min: number; max: number } {
  if (ceiling === undefined || page) return { min: 3, max: 6 };
  const scale = unit === "words" ? 0.6 : 1;
  const bands: [number, number, number][] = [
    [800, 1, 2],
    [1500, 2, 3],
    [2500, 4, 5]
  ];
  for (const [limit, min, max] of bands) if (ceiling <= limit * scale) return { min, max };
  return { min: 5, max: 6 };
}

/**
 * How many of `cards` a book of this total will most likely keep (for the estimate before the plan exists): the number that fit at the
 * floor, never more than the map has and never fewer than one.
 */
export function plannedCards(total: number, cards: number, unit: ReadingUnit): number {
  const fit = Math.floor(total / cardFloor(unit));
  return Math.max(1, Math.min(Math.max(0, Math.floor(cards)), fit + 1));
}

/** The expected reading time of the cards that stay: the sum of their ceilings or, with no ceiling, the planned size. */
export function expectedMinutes(
  ceilings: Readonly<Record<string, number>>,
  ids: Iterable<string>,
  unit: ReadingUnit
): number {
  let sum = 0;
  for (const id of ids) sum += ceilings[id] ?? 0;
  return minutesOf(sum, unit);
}
