import type { AiCalls } from "./ai-calls";
import { amountsIn } from "./evidence-tokens";
import { estimateMapChatTokens } from "./map-chat-tokens";
import { providerStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import {
  PARENT_CONCLUSIONS_TOKEN_BUDGET,
  parentConclusionsStep,
  type ParentCard,
  type ParentConclusionsRequest,
  type ParentSentence,
  type ParentUnder
} from "./steps/parent-conclusions/step";

/**
 * After a map is built, the cards with cards under them get a sentence that says what those cards show together. The map's structure is
 * finished by then and out of reach here: only the one sentence of a card may change, and what does not pass {@link refusedSentence}
 * leaves the sentence the card has.
 */

/** A card as it stands on the map. `text`: its sentence, "" when it has none. */
export interface ConclusionCard {
  id: string;
  parentId: string | null;
  title: string;
  text: string;
}
/** The words a card had when the AI was asked. `under`: the cards right under it, when they count too. */
export interface ConclusionWords {
  id: string;
  title: string;
  text: string;
  under?: ConclusionWords[];
}
/** One card to write for, with the words it and the cards one and two levels under it had when the AI was asked. */
export interface ConclusionTarget {
  id: string;
  title: string;
  now: string;
  under: ConclusionWords[];
}

/** The cards a sentence may rest on: those under the card and those right under them, each as it was when the AI was asked. */
export const restsOn = (target: ConclusionTarget): ConclusionWords[] =>
  target.under.flatMap(child => [child, ...(child.under ?? [])]);

/**
 * The cards to write for, the lowest first (so the sentences below are there before the one above is written). `mayWrite` decides about one
 * card. A card without a sentence is left without one: the user asked for none. One whose cards below say nothing has nothing to rest on.
 */
export function conclusionTargets(
  cards: readonly ConclusionCard[],
  mayWrite: (id: string) => boolean
): ConclusionTarget[] {
  const byId = new Map(cards.map(card => [card.id, card]));
  const below = new Map<string, ConclusionCard[]>();
  for (const card of cards) if (card.parentId) below.set(card.parentId, [...(below.get(card.parentId) ?? []), card]);
  const depthOf = (card: ConclusionCard): number => {
    const seen = new Set([card.id]);
    for (let at = card.parentId; at && !seen.has(at); at = byId.get(at)?.parentId ?? null) seen.add(at);
    return seen.size;
  };
  const wordsOf = ({ id, title, text }: ConclusionCard): ConclusionWords => ({ id, title, text });
  return cards
    .filter(card => card.text.trim() && below.get(card.id)?.some(child => child.text.trim()) && mayWrite(card.id))
    .map(card => ({ card, depth: depthOf(card) }))
    .sort((a, b) => b.depth - a.depth)
    .map(({ card }) => ({
      id: card.id,
      title: card.title,
      now: card.text,
      under: below.get(card.id)!.map(child => ({ ...wordsOf(child), under: (below.get(child.id) ?? []).map(wordsOf) }))
    }));
}

/** Room for the instructions and the user's request beside the cards. */
const CARDS_BUDGET = PARENT_CONCLUSIONS_TOKEN_BUDGET - 3_000;

/** The next call: as many of `left` (from its start) as fit. A card that alone is too long is not sent and comes back in `tooLong`. */
export function nextConclusionCall(
  left: readonly ConclusionTarget[],
  /** The sentences written by the calls before, by card. */
  written: ReadonlyMap<string, string>
): { cards: ParentCard[]; targets: ConclusionTarget[]; tooLong: ConclusionTarget[] } {
  const names = new Map<string, string>();
  const cards: ParentCard[] = [];
  const targets: ConclusionTarget[] = [];
  const tooLong: ConclusionTarget[] = [];
  let size = 0;
  for (const target of left) {
    const id = `c${cards.length + 1}`;
    const under = target.under.map((child): ParentUnder => {
      const name = names.get(child.id);
      return name ? { card: name } : { title: child.title, text: written.get(child.id) ?? child.text };
    });
    const card = { id, title: target.title, now: target.now, under };
    const cost = estimateMapChatTokens(JSON.stringify(card));
    if (cost > CARDS_BUDGET) {
      tooLong.push(target);
      continue;
    }
    if (size + cost > CARDS_BUDGET) break;
    size += cost;
    names.set(target.id, id);
    cards.push(card);
    targets.push(target);
  }
  return { cards, targets, tooLong };
}

/** A card's sentence is read at a glance: one Chinese character counts as two. */
const MAX_WIDTH = 200;
const widthOf = (text: string): number => [...text].reduce((sum, char) => sum + (char > "\u2e7f" ? 2 : 1), 0);
/** A link, a picture, an address, HTML, a tag or code: a sentence on a card is plain words. */
const MARKUP = /\[\[|\]\(|!\[|https?:|<[a-z/!]|```|%%|(?:^|\s)#[^\s\d#]/i;
const bare = (text: string): string => text.replace(/[\s\p{P}]/gu, "").toLowerCase();
const same = (a: string, b: string): boolean => bare(a) === bare(b);
/** A shorter piece of the old sentence ("before you sign") says nothing by itself. A Chinese character or a word of another script is one. */
const MIN_CLAUSE = 4;
const CLAUSE_UNITS = /\p{Script=Han}|[^\s\p{P}\p{Script=Han}]+/gu;
const clausesOf = (text: string): string[] =>
  text
    .split(/[，。；：、！？…—,;:!?]|\.(?=\s|$)/u)
    .filter(clause => (clause.match(CLAUSE_UNITS)?.length ?? 0) >= MIN_CLAUSE)
    .map(bare);

/**
 * Why a sentence is not used, or null. It has to rest on the cards one or two levels under it, as they will stand on the map: when a card
 * under it is written for in the same call, the AI is sent the cards of both levels, and it copied from the lower one for 6 of 9 top cards
 * (real AI, 2026-12-27). The sentence the card has
 * now is no basis: what it says and nothing below says was how unfounded sentences came about in the test with real AI of 2026-12-26.
 * The program sees that in a number and in a clause taken over whole, and sees a basis that was made up. Whether the copied words mean what
 * the sentence says it cannot see: copying first is there for the AI, so that it writes from the cards below.
 */
export function refusedSentence(
  text: string,
  target: ConclusionTarget,
  written: ReadonlyMap<string, string>,
  basis: readonly string[]
): "unchanged" | "form" | "long" | "title" | "number" | "carried" | "basis" | null {
  if (!text || same(text, target.now)) return "unchanged";
  if (/[\r\n]/.test(text) || MARKUP.test(text)) return "form";
  if (widthOf(text) > Math.max(MAX_WIDTH, widthOf(target.now))) return "long";
  if (same(text, target.title)) return "title";
  const below = restsOn(target).map(child => `${child.title}: ${written.get(child.id) ?? child.text}`);
  const known = new Set([target.title, ...below].flatMap(amountsIn));
  // "3 種做法" over three cards is counted, not made up.
  known.add(String(target.under.length));
  if (!amountsIn(text).every(amount => known.has(amount))) return "number";
  const said = bare(text);
  const says = (words: string): boolean => below.some(piece => bare(piece).includes(words));
  if (
    clausesOf(target.now).some(clause => said.includes(clause) && !bare(target.title).includes(clause) && !says(clause))
  )
    return "carried";
  const copied = basis.map(bare);
  return copied.length && copied.every(piece => piece && says(piece)) ? null : "basis";
}

/** The sentences of one reply that may be written, by card id. Judged from the lowest up: one may rest on a sentence of the same reply. */
export function acceptedSentences(
  call: { cards: readonly ParentCard[]; targets: readonly ConclusionTarget[] },
  reply: readonly ParentSentence[],
  written: ReadonlyMap<string, string>
): Map<string, string> {
  const said = new Map(reply.map(item => [item.id, item]));
  const accepted = new Map<string, string>();
  call.targets.forEach((target, index) => {
    const item = said.get(call.cards[index].id);
    if (item && !refusedSentence(item.text, target, new Map([...written, ...accepted]), item.basis))
      accepted.set(target.id, item.text);
  });
  return accepted;
}

const stopped = (): Error => Object.assign(new Error("Upper cards stopped"), { name: "AbortError" });

/** One call. Never online, never sent again. */
export async function runParentConclusions(
  aiCalls: AiCalls,
  request: ParentConclusionsRequest,
  signal: AbortSignal
): Promise<ParentSentence[]> {
  const prepared = prepareStep(parentConclusionsStep, request);
  const run = providerStepRunner<ParentConclusionsRequest, ParentSentence[]>(aiCalls, {
    name: "parent-conclusions",
    topic: () => "Upper cards",
    stopped,
    ownSystemPrompt: true
  });
  return prepared.parse(await run(request, signal, prepared));
}
