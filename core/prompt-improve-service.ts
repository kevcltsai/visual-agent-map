import type { AiCalls } from "./ai-calls";
import { stepEffort } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import { promptImproveStep, type PromptImproveRequest, type PromptImproveResult } from "./steps/prompt-improve/step";

export type { PromptImproveRequest, PromptImproveResult } from "./steps/prompt-improve/step";

/**
 * One AI call that rewrites the map chat's draft into a fuller instruction (the "Complete my prompt" button). The exchange log
 * keeps no content (the draft is the owner's writing). Resolves to the suggestion; nothing is sent to the chat.
 */
export async function runPromptImprove(
  aiCalls: AiCalls,
  request: PromptImproveRequest,
  signal: AbortSignal
): Promise<PromptImproveResult> {
  const prepared = prepareStep(promptImproveStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Complete the chat prompt",
      taskName: "prompt-improve",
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
