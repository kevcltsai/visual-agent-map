import type { AiCalls } from "./ai-calls";
import { providerStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import {
  researchOutlineStep,
  type ResearchOutlineReply,
  type ResearchOutlineRequest
} from "./steps/research-outline/step";

/** One call of 全部研究深摘要, never sent again. `request.searches` decides whether it has the web tool (search only, no page is opened). */
export async function runResearchOutline(
  aiCalls: AiCalls,
  request: ResearchOutlineRequest,
  signal: AbortSignal
): Promise<ResearchOutlineReply> {
  const prepared = prepareStep(researchOutlineStep, request);
  const run = providerStepRunner<ResearchOutlineRequest, ResearchOutlineReply>(aiCalls, {
    name: "research-outline",
    web: request.searches > 0,
    searchBudget: request.searches,
    topic: () => "Research outline",
    stopped: () => Object.assign(new Error("Research outline stopped"), { name: "AbortError" })
  });
  return prepared.parse(await run(request, signal, prepared));
}
