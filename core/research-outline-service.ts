import type { ReasoningLevel } from "../ai/types";
import type { CodexWebSearchEvent } from "../ai/runtime/codex-app-server";
import type { AiCalls } from "./ai-calls";
import { providerStepRunner, stepEffort } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import { lookupText } from "./steps/research-lookup/step";
import { researchOutlineLookupStep, type ResearchOutlineLookupRequest } from "./steps/research-outline-lookup/step";
import {
  researchOutlineStep,
  type ResearchOutlineReply,
  type ResearchOutlineRequest
} from "./steps/research-outline/step";

const stopped = (): Error => Object.assign(new Error("Research outline stopped"), { name: "AbortError" });

/** One call of 全部研究深摘要, never sent again and never online: `request.findings` is what {@link lookUpResearchOutline} found. */
export async function runResearchOutline(
  aiCalls: AiCalls,
  request: ResearchOutlineRequest,
  signal: AbortSignal
): Promise<ResearchOutlineReply> {
  const prepared = prepareStep(researchOutlineStep, request);
  const run = providerStepRunner<ResearchOutlineRequest, ResearchOutlineReply>(aiCalls, {
    name: "research-outline",
    topic: () => "Research outline",
    stopped
  });
  return prepared.parse(await run(request, signal, prepared));
}

/**
 * The one look-up of a tree's 深摘要, on the web look-up model: at most `searches` searches, no page opened. A fact counts only when
 * a search of this call returned its address; none of them carries a link.
 */
export async function lookUpResearchOutline(
  aiCalls: AiCalls,
  request: ResearchOutlineLookupRequest & { model: string; reasoning: ReasoningLevel; usageMapPath?: string },
  signal: AbortSignal
): Promise<string> {
  const prepared = prepareStep(researchOutlineLookupStep, request);
  const events: CodexWebSearchEvent[] = [];
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Research outline",
      taskName: "research-outline-lookup",
      signal,
      localCodex: false,
      usage: { action: "research", mapPath: request.usageMapPath },
      stopped,
      task: {
        webSearch: true,
        webSearchOnly: true,
        optionalWebSearch: true,
        webFetch: false,
        searchBudget: request.searches,
        onWebSearchEvent: event => void events.push(event)
      }
    },
    (raw, exchange) => {
      if (exchange.signal.aborted) throw stopped();
      const reply = prepared.parse(raw);
      exchange.parsed();
      return lookupText(reply, events, request.language, true);
    }
  );
}
