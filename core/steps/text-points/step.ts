import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { parsePoints, pointsAim, TEXT_POINTS_SCHEMA, type PointsTree, type SaidPoint } from "../quick-points/step";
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
/** What a reply says by the short name of the card, as the AI wrote it. `now`: the sentence of a card that came without one. */
export type TextPointsReply = Map<string, { points: SaidPoint[]; now?: string }>;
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
  version: 7,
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
  schema: TEXT_POINTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > TEXT_POINTS_TOKEN_BUDGET)
      throw new Error("The request for the points of the texts is over budget");
  },
  parse: (raw, request) => {
    const said = parsePoints(
      raw,
      request.cards.map(card => card.id)
    );
    const { cards } = JSON.parse(raw) as { cards: ({ id?: unknown; now?: unknown } | null)[] };
    return new Map(
      [...said].map(([id, points]) => {
        const now = request.cards.find(card => card.id === id)!.now ? "" : cards.find(card => card?.id === id)?.now;
        return [
          id,
          { points, ...(typeof now === "string" && now.trim() ? { now: now.replace(/\s+/g, " ").trim() } : {}) }
        ];
      })
    );
  }
};
