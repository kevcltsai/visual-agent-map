import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import type { ReasoningLevel } from "../../../ai/types";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

/** Most characters of the draft that go to the model. */
export const PROMPT_IMPROVE_DRAFT_CHARS = 4000;

export interface PromptImproveRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** The user's draft from the map chat's field (untrusted). */
  draft: string;
  /** Language of the instructions; the reply follows the draft's own language. */
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}
export interface PromptImproveResult {
  /** The fuller instruction, for the field (never sent by itself). */
  prompt: string;
  /** A short phrase: what the fuller instruction added. */
  added: string;
}

export const PROMPT_IMPROVE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { prompt: { type: "string" }, added: { type: "string" } },
  required: ["prompt", "added"]
};

/** `{prompt, added}` of a reply; a reply that is not JSON or has no non-blank prompt is refused. */
export function parsePromptImprove(raw: string): PromptImproveResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("The reply is not JSON");
  }
  const reply = value as { prompt?: unknown; added?: unknown } | null;
  const prompt = typeof reply?.prompt === "string" ? reply.prompt.trim() : "";
  if (!prompt) throw new Error("The reply has no prompt");
  return { prompt, added: typeof reply?.added === "string" ? reply.added.trim() : "" };
}

/** The map chat's "Complete my prompt": one call that rewrites the draft into a fuller instruction and says what it added. No web, no tools. */
export const promptImproveStep: StepDefinition<PromptImproveRequest, PromptImproveResult> = {
  id: "map-chat.prompt-improve",
  version: 1,
  render: request =>
    renderTemplate(instructionLanguageOf(request.language) === "zh" ? promptZh : promptEn, {
      draft: JSON.stringify([...request.draft.trim()].slice(0, PROMPT_IMPROVE_DRAFT_CHARS).join(""))
    }),
  schema: PROMPT_IMPROVE_SCHEMA,
  policy: (_prompt, request) => {
    if (!request.draft.trim()) throw new Error("No draft to improve");
  },
  parse: raw => parsePromptImprove(raw)
};
