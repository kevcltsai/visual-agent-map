import { estimateTokens } from "../../../ai/context-builder";
import type { ReasoningLevel } from "../../../ai/types";
import { clip } from "../../clip";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import template from "./prompt.md";

/** Most words one card is looked up by. */
export const RELATED_WORDS_LIMIT = 12;
export const RELATED_CARD_TEXT_CHARS = 600;
const TOKEN_BUDGET = 3_000;

/** The card being read, as both steps of 「相關卡片」 send it. */
export interface RelatedCardSaid {
  title: string;
  /** The title of the topic above everything it belongs to; "" when that says nothing new. */
  root: string;
  map: string;
  /** Its summary and the start of its text. */
  text: string;
}
export interface RelatedWordsRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  card: RelatedCardSaid;
  model: string;
  reasoning: ReasoningLevel;
}

export const RELATED_WORDS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { words: { type: "array", items: { type: "string" } } },
  required: ["words"]
};

/** The card as JSON for a prompt, each text cut to its limit. */
export const relatedCardJson = ({ title, root, map, text }: RelatedCardSaid): string =>
  JSON.stringify({
    title: clip(title, 200),
    ...(root ? { under: clip(root, 200) } : {}),
    map: clip(map, 200),
    text: clip(text, RELATED_CARD_TEXT_CHARS)
  });

export function parseRelatedWords(raw: string): string[] {
  const words = (JSON.parse(raw) as { words?: unknown } | null)?.words;
  if (!Array.isArray(words) || words.some(word => typeof word !== "string"))
    throw new Error("The reply has no word list");
  const said = (words as string[]).map(word => clip(word, 60)).filter(Boolean);
  return [...new Set(said)].slice(0, RELATED_WORDS_LIMIT);
}

/** The words other notes would use for the topic of a card, so that a plain word search finds them. */
export const relatedWordsStep: StepDefinition<RelatedWordsRequest, string[]> = {
  id: "related-words",
  version: 1,
  render: ({ card }) => renderTemplate(template, { limit: String(RELATED_WORDS_LIMIT), card: relatedCardJson(card) }),
  schema: RELATED_WORDS_SCHEMA,
  policy: prompt => {
    if (estimateTokens(prompt + JSON.stringify(RELATED_WORDS_SCHEMA)) > TOKEN_BUDGET)
      throw new Error("Related words request is over budget");
  },
  parse: parseRelatedWords
};
