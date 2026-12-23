import { estimateTokens } from "../../../ai/context-builder";
import type { ReasoningLevel } from "../../../ai/types";
import type { ContentLanguage } from "../../../i18n";
import { clip } from "../../clip";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { inLanguageNaming } from "../_shared/fragments";
import { relatedCardJson, type RelatedCardSaid } from "../related-words/step";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import template from "./prompt.md";

/** How many cards 「相關卡片」 lists at most. */
export const RELATED_PICK_LIMIT = 5;
/** Most candidates one call looks at, and the characters of one excerpt. */
export const RELATED_CANDIDATE_LIMIT = 20;
export const RELATED_EXCERPT_CHARS = 450;
const TOKEN_BUDGET = 16_000;

export interface RelatedCandidate {
  id: string;
  title: string;
  root: string;
  map: string;
  excerpt: string;
}
export interface RelatedPickRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  card: RelatedCardSaid;
  cards: RelatedCandidate[];
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}
export interface RelatedPick {
  id: string;
  why: string;
  quote: string;
}

const text = { type: "string" };
export const RELATED_PICK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    picks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { id: text, why: text, quote: text },
        required: ["id", "why", "quote"]
      }
    }
  },
  required: ["picks"]
};

/** The picked cards in the order of the reply: only offered ids, none twice. An empty list is an answer: nothing fits. */
export function parseRelatedPick(raw: string, offered: readonly string[]): RelatedPick[] {
  const picks = (JSON.parse(raw) as { picks?: unknown } | null)?.picks;
  if (!Array.isArray(picks)) throw new Error("The reply has no list");
  const left = new Set(offered);
  const said: RelatedPick[] = [];
  for (const { id, why, quote } of picks as Partial<Record<keyof RelatedPick, unknown>>[]) {
    if (typeof id !== "string" || typeof why !== "string" || !left.delete(id)) continue;
    said.push({ id, why: clip(why, 120), quote: typeof quote === "string" ? quote.trim().slice(0, 400) : "" });
  }
  if (picks.length && !said.length) throw new Error("The reply names no candidate");
  return said.slice(0, RELATED_PICK_LIMIT);
}

/** Picks the cards of other maps that talk about the topic of the card being read, each with one reason and the sentence that shows it. */
export const relatedPickStep: StepDefinition<RelatedPickRequest, RelatedPick[]> = {
  id: "related-pick",
  version: 1,
  render: request =>
    renderTemplate(template, {
      languageInstruction: inLanguageNaming(
        { zh: languageZh, en: languageEn },
        request.language,
        { language: "region" },
        "en",
        { kind: "topic", text: request.card.title }
      ),
      limit: String(RELATED_PICK_LIMIT),
      card: relatedCardJson(request.card),
      cards: JSON.stringify(
        request.cards.slice(0, RELATED_CANDIDATE_LIMIT).map(({ id, title, root, map, excerpt }) => ({
          id,
          title: clip(title, 200),
          ...(root ? { under: clip(root, 200) } : {}),
          map: clip(map, 200),
          excerpt: clip(excerpt, RELATED_EXCERPT_CHARS + 20)
        }))
      )
    }),
  schema: RELATED_PICK_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to pick from");
    if (estimateTokens(prompt + JSON.stringify(RELATED_PICK_SCHEMA)) > TOKEN_BUDGET)
      throw new Error("Related cards request is over budget");
  },
  parse: (raw, request) =>
    parseRelatedPick(
      raw,
      request.cards.map(card => card.id)
    )
};
