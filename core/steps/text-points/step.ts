import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { parsePoints, POINTS_SCHEMA, pointsAim, type PointsTree, type SaidPoint } from "../quick-points/step";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface TextPointsCard {
  /** Short name in the prompt ("c1"), never the card's own id. */
  id: string;
  title: string;
  now: string;
  text: string;
  /** The titles over the card: its root topic first, then the nearest ones. */
  above?: string[];
}
/** The points of a reply by the short name of the card, as the AI wrote them. */
export type TextPointsReply = Map<string, SaidPoint[]>;
export interface TextPointsRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  trees: PointsTree[];
  cards: TextPointsCard[];
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}

/** The largest prompt of one call, by the map chat's own count (Chinese counted as Chinese). */
export const TEXT_POINTS_TOKEN_BUDGET = 30_000;

/**
 * The points beside a card that has a text. A concept to take along (the owner, 2026-12-29: 「好 帶得走的概念很好」) is one kind; what the
 * card is for in its map decides which leads.
 */
export const textPointsStep: StepDefinition<TextPointsRequest, TextPointsReply> = {
  id: "text-points",
  version: 5,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      aim: pointsAim(request.language),
      trees: JSON.stringify(request.trees),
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
  schema: POINTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > TEXT_POINTS_TOKEN_BUDGET)
      throw new Error("The request for the points of the texts is over budget");
  },
  parse: (raw, request) =>
    parsePoints(
      raw,
      request.cards.map(card => card.id)
    )
};
