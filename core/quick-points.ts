import type { AiCalls } from "./ai-calls";
import { clip } from "./clip";
import { namedPoint } from "./deep-summary";
import { amountsIn } from "./evidence-tokens";
import { estimateMapChatTokens } from "./map-chat-tokens";
import { pairsOf } from "./page-pictures";
import { providerStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import {
  QUICK_POINTS_TOKEN_BUDGET,
  quickPointsStep,
  type QuickPointsCard,
  type QuickPointsReply,
  type PointsTree,
  type QuickPointsRequest,
  type SaidPoint
} from "./steps/quick-points/step";

/**
 * 淺摘要: after a map is built, each new card gets its key points beside its sentence, as many as it needs, so that the map says
 * something without research. They are stored as the points of the Summary (core/deep-summary.ts); the sentence, the titles and the structure stay as they are.
 */

/** A card as it stands on the map. `text`: its sentence, "" when it has none. */
export interface PointsCard {
  id: string;
  parentId: string | null;
  title: string;
  text: string;
}
/** One card to write for, with the words it had when the AI was asked. */
export interface PointsTarget {
  id: string;
  parentId: string | null;
  title: string;
  now: string;
  above: string[];
  under: { id: string; title: string; now: string }[];
}
export interface PointsCall {
  cards: QuickPointsCard[];
  targets: PointsTarget[];
}

/** Few enough that a call answers in seconds, enough that cards beside each other are written together and do not repeat one another. */
export const QUICK_POINTS_CARDS = 8;
/** The titles over a card, from the root topic down: what the map asks, and the nearest ones that tell where the card stands. */
export const titlesAbove = (titles: readonly string[]): string[] => [
  ...titles.slice(0, 1),
  ...titles.slice(1).slice(-ABOVE)
];
const ABOVE = 3;
/** Of a root topic: its sentence, a line of a book's plan, a title. Eight trees in one call still fit beside the cards. */
const TREE_SAYS_CHARS = 120;
const TREE_LINE_CHARS = 80;
const TREE_TITLE_CHARS = 40;
const TREE_PARTS = 8;
/** What the AI is told of a tree; `parts` and the lines may be longer than what goes along. */
export function pointsTree({ topic, says, parts = [], question, reader, goal }: PointsTree): PointsTree {
  const line = (text = "", most = TREE_TITLE_CHARS): string => clip(text.trim().replace(/\s+/g, " "), most);
  const all = {
    says: line(says, TREE_SAYS_CHARS),
    question: line(question, TREE_SAYS_CHARS),
    reader: line(reader, TREE_LINE_CHARS),
    goal: line(goal, TREE_LINE_CHARS)
  };
  const titles = parts.map(part => line(part)).filter(Boolean);
  // Cut: inside, the AI reads the first cards under the root topic; nothing of the user's is left out of the map.
  const under = titles.slice(0, TREE_PARTS);
  return {
    topic: line(topic),
    ...Object.fromEntries(Object.entries(all).filter(([, text]) => text)),
    ...(under.length ? { parts: under } : {})
  };
}
const UNDER = 12;
/** Of a card below that is written in another call, what it says in short. */
const UNDER_CHARS = 60;
/** Room for the instructions, the user's request and the trees beside the cards. */
const CARDS_BUDGET = QUICK_POINTS_TOKEN_BUDGET - 10_500;

/** The cards to write for, in the order of the tree: a card, then what stands under it. */
export function pointsTargets(cards: readonly PointsCard[], mayWrite: (id: string) => boolean): PointsTarget[] {
  const byId = new Map(cards.map(card => [card.id, card]));
  const below = new Map<string, PointsCard[]>();
  const over = (card: PointsCard): string[] => {
    const seen = new Set([card.id]);
    const titles: string[] = [];
    for (let up = byId.get(card.parentId ?? ""); up && !seen.has(up.id); up = byId.get(up.parentId ?? "")) {
      seen.add(up.id);
      titles.unshift(up.title);
    }
    return titles;
  };
  for (const card of cards) if (card.parentId) below.set(card.parentId, [...(below.get(card.parentId) ?? []), card]);
  const inOrder = new Set<PointsCard>();
  // A circle in a damaged map has no top: its cards come last, each once.
  for (const top of [...cards.filter(card => !byId.has(card.parentId ?? "")), ...cards]) {
    const next = [top];
    for (let card = next.pop(); card; card = next.pop()) {
      if (inOrder.has(card)) continue;
      inOrder.add(card);
      next.push(...[...(below.get(card.id) ?? [])].reverse());
    }
  }
  return [...inOrder]
    .filter(card => card.text.trim() && card.title.trim() && mayWrite(card.id))
    .map(card => ({
      id: card.id,
      parentId: card.parentId,
      title: card.title,
      now: card.text,
      above: titlesAbove(over(card)),
      // Cut: inside, the AI reads the first cards below; nothing of the user's is left out of the map.
      under: (below.get(card.id) ?? []).slice(0, UNDER).map(({ id, title, text }) => ({ id, title, now: text }))
    }));
}

/** How a target goes into a call: a card below that is in the call too has its sentence there already. */
const sent = (id: string, target: PointsTarget, inCall: ReadonlySet<string>): QuickPointsCard => ({
  id,
  title: target.title,
  now: target.now,
  above: target.above,
  under: target.under.map(card =>
    inCall.has(card.id) || !card.now.trim() ? card.title : `${card.title}: ${clip(card.now.trim(), UNDER_CHARS)}`
  )
});

/**
 * All the calls a run makes. A branch that fits goes in one call, with the card it hangs on: written apart, a card and the cards under
 * it say the same thing twice (tried with real AI, 2026-12-28). A card that alone is too long for a call is not sent.
 */
export function pointsCalls(targets: readonly PointsTarget[]): PointsCall[] {
  const alone = new Set<string>();
  const costOf = (target: PointsTarget): number => estimateMapChatTokens(JSON.stringify(sent("c1", target, alone)));
  const fits = (group: readonly PointsTarget[]): boolean =>
    group.length <= QUICK_POINTS_CARDS && group.reduce((sum, target) => sum + costOf(target), 0) <= CARDS_BUDGET;
  const all = targets.filter(target => costOf(target) <= CARDS_BUDGET);
  const at = new Map(all.map((target, index) => [target.id, index]));
  // The targets stand in the order of the tree, so a branch is the cards after its top that hang on one of the branch.
  const branch = (from: number): PointsTarget[] => {
    const ids = new Set([all[from].id]);
    let end = from + 1;
    while (end < all.length && ids.has(all[end].parentId ?? "")) ids.add(all[end++].id);
    return all.slice(from, end);
  };
  const groups: PointsTarget[][] = [];
  for (let index = 0; index < all.length;) {
    const whole = branch(index);
    const unit = fits(whole) ? whole : [all[index]];
    const last = groups[groups.length - 1];
    if (last && fits([...last, ...unit])) last.push(...unit);
    else groups.push([...unit]);
    index = at.get(unit[unit.length - 1].id)! + 1;
  }
  return groups.map(group => {
    const ids = new Set(group.map(target => target.id));
    return { targets: group, cards: group.map((target, index) => sent(`c${index + 1}`, target, ids)) };
  });
}

/** A point is read at a glance: one Chinese character counts as two. */
const MAX_WIDTH = 110;
/** In English a sentence of 24 words needs more. */
const MAX_WIDTH_LETTERS = 170;
const NAME_WIDTH = 48;
const widthOf = (text: string): number => [...text].reduce((sum, char) => sum + (char > "\u2e7f" ? 2 : 1), 0);
/** A link, a picture, an address, HTML, a tag or code: a point is plain words. */
const MARKUP = /\[\[|\]\(|!\[|https?:|<[a-z/!]|```|%%|(?:^|\s)#[^\s\d#]/i;
const bare = (text: string): string => text.replace(/[\s\p{P}]/gu, "").toLowerCase();

/** How much of `text` stands in one of `others` already, 0 to 1. */
const repeated = (text: string, others: readonly string[]): number => {
  const pairs = [...pairsOf(text)];
  if (!pairs.length) return 0;
  return Math.max(
    0,
    ...others.map(other => {
      const there = pairsOf(other);
      return pairs.filter(pair => there.has(pair)).length / pairs.length;
    })
  );
};
/**
 * From here on a point is another point in other words. In Chinese the most like another of 156 points a real AI wrote had 0.31
 * (2026-12-28); English shares its small words and has more room.
 */
const sameFrom = (text: string): number => (/\p{Script=Han}/u.test(text) ? 0.4 : 0.6);

/** Letters of Chinese one by one, words of an alphabet whole. */
const wordsIn = (text: string): string[] =>
  text.toLowerCase().match(/\p{Script=Han}|[^\s\p{P}\p{Script=Han}]+/gu) ?? [];
/**
 * Two points of the same form that say something else: "too sour: hotter water" and "too bitter: cooler water". Such a pair shares most of
 * its words, and one without the other misleads. Both have words of their own in two places; a point said again only adds or moves some.
 */
function mirrored(one: string, other: string): boolean {
  const [a, b] = [wordsIn(one), wordsIn(other)];
  const same = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  let [i, j, places] = [0, 0, 0];
  while (i < a.length || j < b.length) {
    const from = [i, j];
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) break;
      if (j >= b.length || (i < a.length && same[i + 1][j] >= same[i][j + 1])) i++;
      else j++;
    }
    if (i > from[0] && j > from[1]) places++;
    while (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
  }
  return places > 1;
}

/** The name of a concept, or "" when it cannot stand on a card: too long for a name, more than words, or a number nobody gave. */
export function goodName(name: string, given: readonly string[]): string {
  const text = name
    .replace(/\*\*|__/g, "")
    .replace(/(?<![：:。.\s])[：:。.\s]+$/, "")
    .trim();
  const known = new Set(given.flatMap(amountsIn));
  const usable = bare(text) && !/[\r\n]/.test(text) && !MARKUP.test(text) && widthOf(text) <= NAME_WIDTH;
  return usable && amountsIn(text).every(amount => known.has(amount)) ? text : "";
}

/**
 * The points that may stand on the card, in their order: how many is for the AI to say, by what a reader would get wrong without them
 * (the owner, 2026-12-29: 「我不要寫死三句重點」). Numbers: only those in `asked` and on the cards. `elsewhere`: the points of the cards
 * written with it. `lead`: `said` starts with the point the AI wrote first, what the card is after (steps/quick-points/aim): an answer
 * shares the words of the sentence beside it, so only the very words of the title or the sentence take it away (not likeness).
 */
export function goodPoints(
  said: readonly string[],
  target: Pick<PointsTarget, "title" | "now" | "above" | "under">,
  asked: string,
  elsewhere: readonly string[] = [],
  most?: number,
  lead = true
): string[] {
  const under = target.under.flatMap(card => [card.title, card.now]);
  // A number the AI knows by itself was looked up nowhere, and a card shows it like a fact.
  const known = new Set([target.title, target.now, asked, ...target.above, ...under].flatMap(amountsIn));
  const used = new Set([bare(target.title), bare(target.now)]);
  const good: string[] = [];
  for (const [at, one] of said.entries()) {
    const text = one.replace(/^(?:[-*•・]|\d+[.)、])\s*/, "").replace(/[。.]$/, "");
    const words = bare(text);
    if (
      !words ||
      used.has(words) ||
      /[\r\n]/.test(text) ||
      MARKUP.test(text) ||
      widthOf(text) > (most ?? (/\p{Script=Han}/u.test(text) ? MAX_WIDTH : MAX_WIDTH_LETTERS))
    )
      continue;
    if (!amountsIn(text).every(amount => known.has(amount))) continue;
    const beside = [...elsewhere, ...good].filter(point => !mirrored(text, point));
    const left = lead && at === 0 ? [] : [target.now];
    if (repeated(text, [...left, ...under, ...beside]) >= sameFrom(text)) continue;
    used.add(words);
    good.push(text);
  }
  return good;
}

/** The points that may stand on the card, as they are stored: a concept with its name in bold, everything else without one. */
export function saidPoints(
  said: readonly SaidPoint[],
  target: Pick<PointsTarget, "title" | "now" | "above" | "under">,
  given: string,
  elsewhere: readonly string[] = [],
  most?: number
): string[] {
  const kept: SaidPoint[] = [];
  for (const [at, { name, says }] of said.entries()) {
    const beside = [...elsewhere, ...kept.map(one => one.says)];
    const [good] = goodPoints([says], target, given, beside, most, at === 0);
    const named = goodName(name, [target.title, target.now, given]);
    if (good && !(named && kept.some(one => one.name === named))) kept.push({ name: named, says: good });
  }
  return kept.map(({ name, says }) => namedPoint(name, says));
}

/** The points of a call by card, each held against those of the cards before it. `given`: the words of the user and of the trees, whose numbers may be used. */
export function pointsOfReply(reply: QuickPointsReply, call: PointsCall, given: string): Map<PointsTarget, string[]> {
  const kept = new Map<PointsTarget, string[]>();
  call.targets.forEach((target, index) => {
    const good = saidPoints(reply.get(call.cards[index].id) ?? [], target, given, [...kept.values()].flat());
    if (good.length) kept.set(target, good);
  });
  return kept;
}

const stopped = (): Error => Object.assign(new Error("Points stopped"), { name: "AbortError" });

/** One call. Never online, never sent again. */
export async function runQuickPoints(
  aiCalls: AiCalls,
  request: QuickPointsRequest,
  signal: AbortSignal
): Promise<QuickPointsReply> {
  const prepared = prepareStep(quickPointsStep, request);
  const run = providerStepRunner<QuickPointsRequest, QuickPointsReply>(aiCalls, {
    name: "quick-points",
    topic: () => "Points of new cards",
    stopped,
    ownSystemPrompt: true
  });
  return prepared.parse(await run(request, signal, prepared));
}
