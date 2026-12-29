import type { AiCalls } from "./ai-calls";
import { detailAiHash } from "./detail-ai-hash";
import { estimateMapChatTokens } from "./map-chat-tokens";
import { providerStepRunner } from "./provider-step-runner";
import { goodPoints } from "./quick-points";
import { prepareStep } from "./step-runner";
import type { QuickPointsReply } from "./steps/quick-points/step";
import {
  TEXT_POINTS_TOKEN_BUDGET,
  textPointsStep,
  type TextPointsCard,
  type TextPointsRequest
} from "./steps/text-points/step";

/**
 * The points beside a card that has a text but no conclusion of its own, mostly the chapters of a picture book: the AI reads the text and
 * writes the ones a reader needs (the owner, 2026-12-29: 「我想選B」, and 「我不要寫死三句重點」).
 * They are stored like those of 淺摘要 (core/quick-points.ts), with the mark of core/points-from.ts.
 */
export interface TextPointsTarget {
  id: string;
  title: string;
  /** Its sentence. */
  now: string;
  /** What the AI reads of its text. */
  text: string;
  /** The text as it was when the AI was asked. */
  hash: string;
}
export interface TextPointsCall {
  cards: TextPointsCard[];
  targets: TextPointsTarget[];
}

/** A chapter is long: more of them in one call are read less well. */
export const TEXT_POINTS_CARDS = 4;
/** Room for the instructions beside the cards. */
const CARDS_BUDGET = TEXT_POINTS_TOKEN_BUDGET - 2_000;
/** Of one text; a chapter of 12,000 Chinese characters fits. */
const TEXT_BUDGET = 16_000;
/** What the answer costs for a card with five or six points, for the estimate. */
const REPLY_TOKENS = 350;
const LEFT_OUT = "\n[…]\n";

/** The words of a text without its pictures, comments, footnote pages and addresses: they cost tokens and say nothing here. */
const wordsOf = (detail: string): string =>
  detail
    .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->/g, "")
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, "")
    .replace(/^\[\^[^\]]+\]:.*$/gm, "")
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A text that is too long keeps its start and its end, where the conclusion stands. */
function fitted(text: string): string {
  const cost = estimateMapChatTokens(text);
  if (cost <= TEXT_BUDGET) return text;
  const letters = [...text];
  const room = Math.floor((letters.length * TEXT_BUDGET) / cost / 2) - LEFT_OUT.length;
  // Cut: inside, the AI reads the start and the end of a very long text; the text itself stays whole.
  return letters.slice(0, room).join("") + LEFT_OUT + letters.slice(-room).join("");
}

export const textPointsTarget = (card: {
  id: string;
  title: string;
  now: string;
  detail: string;
}): TextPointsTarget => ({
  id: card.id,
  title: card.title,
  now: card.now,
  text: fitted(wordsOf(card.detail)),
  hash: detailAiHash(card.detail)
});

/** The cards in their order, as many in a call as fit. */
export function textPointsCalls(targets: readonly TextPointsTarget[]): TextPointsCall[] {
  const groups: { targets: TextPointsTarget[]; cost: number }[] = [];
  for (const target of targets) {
    const cost = estimateMapChatTokens(JSON.stringify({ title: target.title, now: target.now, text: target.text }));
    if (cost > CARDS_BUDGET) continue;
    const last = groups[groups.length - 1];
    if (last && last.targets.length < TEXT_POINTS_CARDS && last.cost + cost <= CARDS_BUDGET) {
      last.targets.push(target);
      last.cost += cost;
    } else groups.push({ targets: [target], cost });
  }
  return groups.map(({ targets: group }) => ({
    targets: group,
    cards: group.map(({ title, now, text }, index) => ({ id: `c${index + 1}`, title, now, text }))
  }));
}

/** What the calls read and answer, for the question before they are sent. */
export const textPointsTokens = (calls: readonly { readonly cards: readonly unknown[] }[]): number =>
  calls.reduce<number>(
    (sum, call) =>
      sum +
      2_000 +
      REPLY_TOKENS * call.cards.length +
      call.cards.reduce<number>((all, card) => all + estimateMapChatTokens(JSON.stringify(card)), 0),
    0
  );

/**
 * The points of a call by card. A number may stand in a point when the text has it. An empty list is the AI's own word that the text has
 * none; a card whose points were all unusable is left out, so nothing is read into it.
 */
export function textPointsOfReply(reply: QuickPointsReply, call: TextPointsCall): Map<TextPointsTarget, string[]> {
  const kept = new Map<TextPointsTarget, string[]>();
  call.targets.forEach((target, index) => {
    const said = reply.get(call.cards[index].id);
    if (!said) return;
    const good = goodPoints(said, { ...target, above: [], under: [] }, target.text);
    if (good.length || !said.length) kept.set(target, good);
  });
  return kept;
}

const stopped = (): Error => Object.assign(new Error("Points stopped"), { name: "AbortError" });

/** One call. Never online, never sent again. */
export async function runTextPoints(
  aiCalls: AiCalls,
  request: TextPointsRequest,
  signal: AbortSignal
): Promise<QuickPointsReply> {
  const prepared = prepareStep(textPointsStep, request);
  const run = providerStepRunner<TextPointsRequest, QuickPointsReply>(aiCalls, {
    name: "text-points",
    topic: () => "Points of the texts",
    stopped,
    ownSystemPrompt: true
  });
  return prepared.parse(await run(request, signal, prepared));
}
