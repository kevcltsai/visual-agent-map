import type { AiCalls } from "./ai-calls";
import { prepareStep, type StepDefinition } from "./step-runner";
import { relatedPickStep, type RelatedPick, type RelatedPickRequest } from "./steps/related-pick/step";
import { relatedWordsStep, type RelatedWordsRequest } from "./steps/related-words/step";

/**
 * The two AI calls behind 「相關卡片」, made only when the user asks for it. Neither searches the web, and the exchange log keeps no
 * content (the cards are the owner's writing).
 */
function run<Request extends { model: string; reasoning: RelatedWordsRequest["reasoning"]; usageMapPath?: string }, T>(
  aiCalls: AiCalls,
  step: StepDefinition<Request, T>,
  request: Request,
  topic: string,
  signal: AbortSignal
): Promise<T> {
  const prepared = prepareStep(step, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: request.reasoning,
      topic,
      taskName: step.id,
      signal,
      localCodex: true,
      noContentLog: true,
      failMessage: () => "failed",
      usage: { action: "other", mapPath: request.usageMapPath },
      task: { textOnly: true, searchBudget: 0, timeoutMs: 60 * 1000 }
    },
    raw => prepared.parse(raw)
  );
}

export const runRelatedWords = (
  aiCalls: AiCalls,
  request: RelatedWordsRequest,
  signal: AbortSignal
): Promise<string[]> => run(aiCalls, relatedWordsStep, request, "Words for related cards", signal);

export const runRelatedPick = (
  aiCalls: AiCalls,
  request: RelatedPickRequest,
  signal: AbortSignal
): Promise<RelatedPick[]> => run(aiCalls, relatedPickStep, request, "Pick related cards", signal);
