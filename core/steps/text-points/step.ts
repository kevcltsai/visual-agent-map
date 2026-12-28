import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { parseQuickPoints, QUICK_POINTS_SCHEMA, type QuickPointsReply } from "../quick-points/step";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface TextPointsCard {
  /** Short name in the prompt ("c1"), never the card's own id. */
  id: string;
  title: string;
  now: string;
  text: string;
}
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

/** The points beside a card that has a text: read from that text, so that the reader can tell whether to open it. */
export const textPointsStep: StepDefinition<TextPointsRequest, QuickPointsReply> = {
  id: "text-points",
  version: 1,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      cards: JSON.stringify(request.cards.map(({ id, title, now, text }) => ({ id, title, now, text })))
    }),
  schema: QUICK_POINTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > TEXT_POINTS_TOKEN_BUDGET)
      throw new Error("The request for the points of the texts is over budget");
  },
  parse: (raw, request) =>
    parseQuickPoints(
      raw,
      request.cards.map(card => card.id)
    )
};
