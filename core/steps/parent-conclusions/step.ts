import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { clip } from "../../clip";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

/** A card under a parent: its words, or (`card`) the parent of the same request it is. */
export type ParentUnder = { title: string; text: string } | { card: string };
export interface ParentCard {
  /** Short name in the prompt ("c1"), never the card's own id. */
  id: string;
  title: string;
  now: string;
  under: ParentUnder[];
}
export interface ParentConclusionsRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** What the user asked the map for; "" when the map was not made just now. Untrusted, quoted as data. */
  asked: string;
  /** The lowest first: a card that is `under` another one comes before it. */
  cards: ParentCard[];
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}
export interface ParentSentence {
  id: string;
  /** The words of the cards below that the sentence rests on, as the AI copied them; {@link refusedSentence} looks them up. */
  basis: string[];
  text: string;
}

/** The largest prompt of one call, by the map chat's own count (Chinese counted as Chinese). */
export const PARENT_CONCLUSIONS_TOKEN_BUDGET = 12_000;
const ASKED_CHARS = 600;

const text = { type: "string" };
export const PARENT_CONCLUSIONS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        // "basis" stands before "text", so it is written first: the sentence is made from it, not explained afterwards.
        properties: { id: text, basis: { type: "array", items: text }, text },
        required: ["id", "basis", "text"]
      }
    }
  },
  required: ["cards"]
};

/** The sentences of the reply: only cards that were sent, the first one of each. An empty list is an answer: nothing to change. */
export function parseParentConclusions(raw: string, sent: readonly string[]): ParentSentence[] {
  const cards = (JSON.parse(raw) as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) throw new Error("The reply has no list");
  const left = new Set(sent);
  const said: ParentSentence[] = [];
  for (const item of cards as (Partial<Record<keyof ParentSentence, unknown>> | null)[]) {
    if (typeof item?.id !== "string" || typeof item.text !== "string" || !left.delete(item.id)) continue;
    const basis = Array.isArray(item.basis) ? item.basis.filter(piece => typeof piece === "string") : [];
    said.push({ id: item.id, basis, text: item.text.trim() });
  }
  if (cards.length && !said.length) throw new Error("The reply names no card that was sent");
  return said;
}

/** Rewrites the sentences that only name the topic of a card into what the cards under it show. Structure and titles are not in its reach. */
export const parentConclusionsStep: StepDefinition<ParentConclusionsRequest, ParentSentence[]> = {
  id: "parent-conclusions",
  version: 2,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      asked: JSON.stringify(clip(request.asked, ASKED_CHARS)),
      cards: JSON.stringify(request.cards.map(({ id, title, now, under }) => ({ id, title, now, under })))
    }),
  schema: PARENT_CONCLUSIONS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > PARENT_CONCLUSIONS_TOKEN_BUDGET)
      throw new Error("The request for the upper cards is over budget");
  },
  parse: (raw, request) =>
    parseParentConclusions(
      raw,
      request.cards.map(card => card.id)
    )
};
