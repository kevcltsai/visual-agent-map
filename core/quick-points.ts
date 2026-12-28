import type { AiCalls } from "./ai-calls";
import { clip } from "./clip";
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
  type QuickPointsRequest
} from "./steps/quick-points/step";

/**
 * 淺摘要: after a map is built, each new card gets three short points beside its sentence, so that the map says something without research.
 * They are stored as the points of the Summary (core/deep-summary.ts); the sentence, the titles and the structure stay as they are.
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
/** How many points a card gets: fewer are no list of points to the rest of the product (DEEP_SUMMARY_MIN_POINTS). */
export const QUICK_POINTS_EACH = 3;
/** The nearest titles over a card tell where it stands. */
const ABOVE = 3;
const UNDER = 12;
/** Of a card below that is written in another call, what it says in short. */
const UNDER_CHARS = 60;
/** Room for the instructions and the user's request beside the cards. */
const CARDS_BUDGET = QUICK_POINTS_TOKEN_BUDGET - 3_000;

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
      above: over(card).slice(-ABOVE),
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
/** From here on a point is another point in other words. */
const SAME = 0.6;

/** The points that may stand on the card, in their order, and how much of each stands there already. Numbers: only those in `asked` and on the cards. */
export function goodPoints(
  said: readonly string[],
  target: Pick<PointsTarget, "title" | "now" | "above" | "under">,
  asked: string,
  elsewhere: readonly string[] = []
): { text: string; again: number }[] {
  const under = target.under.flatMap(card => [card.title, card.now]);
  // A number the AI knows by itself was looked up nowhere, and a card shows it like a fact.
  const known = new Set([target.title, target.now, asked, ...target.above, ...under].flatMap(amountsIn));
  const used = new Set([bare(target.title), bare(target.now)]);
  const good: { text: string; again: number }[] = [];
  for (const one of said) {
    const text = one.replace(/^(?:[-*•・]|\d+[.)、])\s*/, "").replace(/[。.]$/, "");
    const words = bare(text);
    if (!words || used.has(words) || /[\r\n]/.test(text) || MARKUP.test(text) || widthOf(text) > MAX_WIDTH) continue;
    if (!amountsIn(text).every(amount => known.has(amount))) continue;
    const again = repeated(text, [target.now, ...under, ...elsewhere, ...good.map(point => point.text)]);
    if (again >= SAME) continue;
    used.add(words);
    good.push({ text, again });
  }
  return good;
}

/**
 * The points for the card, or null: fewer than three good ones are not used at all. `elsewhere`: the points of the cards written with it.
 * The AI writes one more than needed, and the one that says most of what stands there already goes.
 */
export function usablePoints(
  said: readonly string[],
  target: PointsTarget,
  asked: string,
  elsewhere: readonly string[] = []
): string[] | null {
  const good = goodPoints(said, target, asked, elsewhere);
  while (good.length > QUICK_POINTS_EACH) {
    const most = Math.max(...good.map(point => point.again));
    good.splice(
      good.findLastIndex(point => point.again === most),
      1
    );
  }
  return good.length < QUICK_POINTS_EACH ? null : good.map(point => point.text);
}

/** The points of a call by card, each held against those of the cards before it. */
export function pointsOfReply(reply: QuickPointsReply, call: PointsCall, asked: string): Map<PointsTarget, string[]> {
  const kept = new Map<PointsTarget, string[]>();
  call.targets.forEach((target, index) => {
    const good = usablePoints(reply.get(call.cards[index].id) ?? [], target, asked, [...kept.values()].flat());
    if (good) kept.set(target, good);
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
