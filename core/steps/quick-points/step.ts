import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { clip } from "../../clip";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface QuickPointsCard {
  /** Short name in the prompt ("c1"), never the card's own id. */
  id: string;
  title: string;
  now: string;
  /** The titles over the card, the top one first. */
  above: string[];
  under: string[];
}
export interface QuickPointsRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** What the user asked the map for; "" when the map was not made just now. Untrusted, quoted as data. */
  asked: string;
  cards: QuickPointsCard[];
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}
/** The points of a reply by the short name of the card, as the AI wrote them. */
export type QuickPointsReply = Map<string, string[]>;

/** The largest prompt of one call, by the map chat's own count (Chinese counted as Chinese). */
export const QUICK_POINTS_TOKEN_BUDGET = 8_000;
const ASKED_CHARS = 600;

const text = { type: "string" };
export const QUICK_POINTS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { id: text, points: { type: "array", items: text } },
        required: ["id", "points"]
      }
    }
  },
  required: ["cards"]
};

/** Only cards that were sent, the first answer of each. An empty list is an answer: the AI is sure of none. */
export function parsePoints<Point>(
  raw: string,
  sent: readonly string[],
  pointOf: (value: unknown) => Point | undefined
): Map<string, Point[]> {
  const cards = (JSON.parse(raw) as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) throw new Error("The reply has no list");
  const left = new Set(sent);
  const said = new Map<string, Point[]>();
  for (const item of cards as ({ id?: unknown; points?: unknown } | null)[]) {
    if (typeof item?.id !== "string" || !Array.isArray(item.points) || !left.delete(item.id)) continue;
    const points = item.points.map(pointOf).filter(point => point !== undefined);
    // A list of what is no text is no "none".
    if (points.length || !item.points.length) said.set(item.id, points);
  }
  if (cards.length && !said.size) throw new Error("The reply names no card that was sent");
  return said;
}
export const parseQuickPoints = (raw: string, sent: readonly string[]): QuickPointsReply =>
  parsePoints(raw, sent, point => (typeof point === "string" ? point.trim() : undefined));

/** 淺摘要: the key points beside the sentence a new card came with. The sentence itself is not in its reach. */
export const quickPointsStep: StepDefinition<QuickPointsRequest, QuickPointsReply> = {
  id: "quick-points",
  version: 3,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      asked: JSON.stringify(clip(request.asked, ASKED_CHARS)),
      cards: JSON.stringify(
        request.cards.map(({ id, title, now, above, under }) => ({
          id,
          title,
          now,
          ...(above.length ? { above } : {}),
          ...(under.length ? { under } : {})
        }))
      )
    }),
  schema: QUICK_POINTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > QUICK_POINTS_TOKEN_BUDGET)
      throw new Error("The request for the points is over budget");
  },
  parse: (raw, request) =>
    parseQuickPoints(
      raw,
      request.cards.map(card => card.id)
    )
};
