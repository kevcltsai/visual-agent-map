import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { parsePoints } from "../quick-points/step";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface TextPointsCard {
  /** Short name in the prompt ("c1"), never the card's own id. */
  id: string;
  title: string;
  now: string;
  text: string;
  /** The titles over the card, the top one first: what the book and the chapter ask. */
  above?: string[];
}
/** A concept a reader can take along: its name, "" when the AI gave none that can be used, and one sentence. */
export interface TextPoint {
  name: string;
  says: string;
}
/** The concepts of a reply by the short name of the card, as the AI wrote them. */
export type TextPointsReply = Map<string, TextPoint[]>;
export interface TextPointsRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  cards: TextPointsCard[];
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}

/** The largest prompt of one call, by the map chat's own count (Chinese counted as Chinese). */
export const TEXT_POINTS_TOKEN_BUDGET = 24_000;

const text = { type: "string" };
const listOf = (properties: Record<string, unknown>) => ({
  type: "array",
  items: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) }
});
export const TEXT_POINTS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { cards: listOf({ id: text, points: listOf({ name: text, says: text }) }) },
  required: ["cards"]
};
const pointOf = (value: unknown): TextPoint | undefined => {
  const { name, says } = (value ?? {}) as { name?: unknown; says?: unknown };
  return typeof says === "string"
    ? { name: typeof name === "string" ? name.trim() : "", says: says.trim() }
    : undefined;
};

/** The points beside a card that has a text: the concepts of that text a reader can use elsewhere (the owner, 2026-12-29: 「好 帶得走的概念很好」). */
export const textPointsStep: StepDefinition<TextPointsRequest, TextPointsReply> = {
  id: "text-points",
  version: 3,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      cards: JSON.stringify(
        request.cards.map(({ id, title, now, text, above }) => ({
          id,
          title,
          now,
          ...(above?.length ? { above } : {}),
          text
        }))
      )
    }),
  schema: TEXT_POINTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > TEXT_POINTS_TOKEN_BUDGET)
      throw new Error("The request for the points of the texts is over budget");
  },
  parse: (raw, request) =>
    parsePoints(
      raw,
      request.cards.map(card => card.id),
      pointOf
    )
};
