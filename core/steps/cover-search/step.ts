import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import type { ReasoningLevel } from "../../../ai/types";
import { clip } from "../../clip";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import template from "./prompt.md";
import webRequest from "./web-request.md";

/** Most cards one call looks at. */
export const COVER_ASK_CARDS = 20;
/** Most candidates of one card in a call. */
export const COVER_ASK_CANDIDATES = 4;
const COVER_ASK_TIMEOUT_MS = 120_000;
const PICKS_MAX = 3;
const PHRASES_MAX = 3;
const TRIED_MAX = 12;

export interface CoverAskCard {
  id: string;
  title: string;
  /** The title of the card above it. */
  parent: string;
  summary: string;
  /** Phrases that found nothing fitting. */
  tried: readonly string[];
  candidates: readonly { title: string; about: string }[];
}
export interface CoverAskRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  wish: string;
  cards: readonly CoverAskCard[];
  model: string;
  reasoning: ReasoningLevel;
}
/** One card's answer: positions in its `candidates` (best first), or new search phrases. */
export interface CoverAnswer {
  pick: number[];
  search: string[];
}

export const COVER_SEARCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          pick: { type: "array", items: { type: "number" } },
          search: { type: "array", items: { type: "string" } }
        },
        required: ["id", "pick", "search"]
      }
    }
  },
  required: ["cards"]
};

/** A search phrase as it leaves the program: letters, digits, spaces, hyphens and apostrophes only. */
const phrase = (value: string): string =>
  value
    .replace(/[^\p{L}\p{M}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();

/** The answers by card id: only cards that were asked, only candidates that were offered. A reply that is not the schema's shape is refused. */
export function parseCoverAnswers(raw: string, asked: readonly CoverAskCard[]): Map<string, CoverAnswer> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("The reply is not JSON");
  }
  const rows = (value as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(rows)) throw new Error("The reply has no cards");
  const known = new Map(asked.map(card => [card.id, card]));
  const answers = new Map<string, CoverAnswer>();
  for (const row of rows as ({ id?: unknown; pick?: unknown; search?: unknown } | null)[]) {
    const card = typeof row?.id === "string" ? known.get(row.id) : undefined;
    if (!row || !card || answers.has(card.id)) continue;
    const pick = (Array.isArray(row.pick) ? (row.pick as unknown[]) : [])
      .filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= card.candidates.length)
      .map(n => n - 1);
    const search = (Array.isArray(row.search) ? (row.search as unknown[]) : [])
      .filter((item): item is string => typeof item === "string")
      .map(phrase)
      .filter(Boolean);
    answers.set(card.id, {
      pick: [...new Set(pick)].slice(0, PICKS_MAX),
      search: [...new Set(search)].slice(0, PHRASES_MAX)
    });
  }
  if (!answers.size) throw new Error("The reply names no card");
  return answers;
}

/** Search phrases for covers, and the choice among what they found: text only, many cards in one call. Not localized (the phrases are English). */
export const coverSearchStep: StepDefinition<CoverAskRequest, Map<string, CoverAnswer>> = {
  id: "cover-search",
  version: 1,
  render: request =>
    renderTemplate(template, {
      wish: JSON.stringify(clip(request.wish, 300)),
      cards: JSON.stringify(
        request.cards.slice(0, COVER_ASK_CARDS).map(card => ({
          id: card.id,
          title: clip(card.title, 120),
          ...(card.parent ? { under: clip(card.parent, 80) } : {}),
          ...(card.summary ? { summary: clip(card.summary, 200) } : {}),
          ...(card.tried.length ? { tried: card.tried.slice(-TRIED_MAX) } : {}),
          ...(card.candidates.length
            ? {
                candidates: card.candidates.slice(0, COVER_ASK_CANDIDATES).map((item, index) => ({
                  n: index + 1,
                  title: clip(item.title, 100),
                  about: clip(item.about, 160)
                }))
              }
            : {})
        }))
      )
    }),
  schema: COVER_SEARCH_SCHEMA,
  policy: (_prompt, request) => {
    if (!request.cards.length) throw new Error("No cards to find a cover for");
  },
  parse: (raw, request) => parseCoverAnswers(raw, request.cards)
};

/** One AI call: no tools, no web search, no content in the exchange log (the cards are the owner's writing). */
export async function runCoverSearch(
  aiCalls: AiCalls,
  request: CoverAskRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<Map<string, CoverAnswer>> {
  const prepared = prepareStep(coverSearchStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: request.reasoning,
      topic: "Find covers",
      taskName: "cover-search",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: () => "failed",
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, timeoutMs: COVER_ASK_TIMEOUT_MS }
    },
    raw => prepared.parse(raw)
  );
}

/** The cards a find_covers comes to, worked out by the program (core/cover-targets.ts). */
export interface CoverTargets {
  ids: string[];
  /** How many of `ids` have a cover that is replaced. */
  replaced: number;
  /** Cards that have a cover and keep it. */
  kept: number;
  /** Cards without a cover that are not looked for: it is turned off, or the card is locked. */
  never: string[];
  /** Cards that are not looked for because their tree shows a tab. */
  tab: string[];
}
/** What the AI's web search is told a cover is; `wish` is what the user said the covers should look like. */
export const coverWebRequest = (wish: string): string => renderTemplate(webRequest, { wish }).trim();
