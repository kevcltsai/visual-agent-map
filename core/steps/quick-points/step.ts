import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { clip } from "../../clip";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import aimEn from "./aim.en.md";
import aimZh from "./aim.zh.md";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface QuickPointsCard {
  /** Short name in the prompt ("c1"), never the card's own id. */
  id: string;
  title: string;
  now: string;
  /** The titles over the card: its root topic first, then the nearest ones. */
  above: string[];
  under: string[];
}
/** A tree the cards of a call stand in: what the map asks decides what its cards are for. Untrusted, quoted as data. */
export interface PointsTree {
  /** The title of the root topic. */
  topic: string;
  /** Its sentence. */
  says?: string;
  /** The titles right under it. */
  parts?: string[];
  /** What the whole map has to answer. */
  question?: string;
  /** Of a picture book: whom it is for and what it wants to reach. */
  reader?: string;
  goal?: string;
}
/** A point of the AI: a concept has a name; "" for everything else. */
export interface SaidPoint {
  name: string;
  says: string;
}
export interface QuickPointsRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** What the user asked the map for; "" when the map was not made just now. Untrusted, quoted as data. */
  asked: string;
  trees: PointsTree[];
  cards: QuickPointsCard[];
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}
/** The points of a reply by the short name of the card, as the AI wrote them. */
export type QuickPointsReply = Map<string, SaidPoint[]>;

/** The largest prompt of one call, by the map chat's own count (Chinese counted as Chinese). */
export const QUICK_POINTS_TOKEN_BUDGET = 15_500;
const ASKED_CHARS = 600;

const text = { type: "string" };
const listOf = (properties: Record<string, unknown>) => ({
  type: "array",
  items: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) }
});
const schemaOf = (more: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  properties: { cards: listOf({ id: text, ...more, points: listOf({ name: text, says: text }) }) },
  required: ["cards"]
});
const POINTS_SCHEMA = schemaOf({});
/** Of a card that has a text; `now` is the sentence of one that came without any, else "". */
export const TEXT_POINTS_SCHEMA = schemaOf({ now: text });

const pointOf = (value: unknown): SaidPoint | undefined => {
  const { name, says } = (value ?? {}) as { name?: unknown; says?: unknown };
  return typeof says === "string"
    ? { name: typeof name === "string" ? name.trim() : "", says: says.trim() }
    : undefined;
};
/** Only cards that were sent, the first answer of each. An empty list is an answer: the AI is sure of none. */
export function parsePoints(raw: string, sent: readonly string[]): Map<string, SaidPoint[]> {
  const cards = (JSON.parse(raw) as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) throw new Error("The reply has no list");
  const left = new Set(sent);
  const said = new Map<string, SaidPoint[]>();
  for (const item of cards as ({ id?: unknown; points?: unknown } | null)[]) {
    if (typeof item?.id !== "string" || !Array.isArray(item.points) || !left.delete(item.id)) continue;
    const points = item.points.map(pointOf).filter(point => point !== undefined);
    // A list of what is no text is no "none".
    if (points.length || !item.points.length) said.set(item.id, points);
  }
  if (cards.length && !said.size) throw new Error("The reply names no card that was sent");
  return said;
}

/** What both prompts share: what a reader wants of a card in its map decides which kind of point leads (the owner, 2026-12-29). */
export const pointsAim = (language: ContentLanguage): string =>
  (instructionLanguageOf(language) === "zh" ? aimZh : aimEn).trimEnd();

/** 淺摘要: the key points beside the sentence a new card came with. The sentence itself is not in its reach. */
export const quickPointsStep: StepDefinition<QuickPointsRequest, QuickPointsReply> = {
  id: "quick-points",
  version: 5,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      aim: pointsAim(request.language),
      trees: JSON.stringify(request.trees),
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
  schema: POINTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to write for");
    if (estimateMapChatTokens(prompt) > QUICK_POINTS_TOKEN_BUDGET)
      throw new Error("The request for the points is over budget");
  },
  parse: (raw, request) =>
    parsePoints(
      raw,
      request.cards.map(card => card.id)
    )
};
