import type { AiCalls } from "./ai-calls";
import { isOverloaded, retryOverloaded } from "./overload-retry";
import { providerStepRunner, type ProviderStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import {
  ResearchPlanError,
  researchPlanExistingStep,
  researchPlanStep,
  type ResearchPlan,
  type ResearchPlanRequest
} from "./steps/research-plan/step";

export type ResearchPlanRunner = ProviderStepRunner<ResearchPlanRequest, ResearchPlan>;

export function providerResearchPlanRunner(aiCalls: AiCalls): ResearchPlanRunner {
  return providerStepRunner<ResearchPlanRequest, ResearchPlan>(aiCalls, {
    name: "research-plan",
    topic: request => `Research plan · ${request.rootQuestion.trim().slice(0, 80)}`,
    stopped: () => new ResearchPlanError("stopped", "Research plan stopped")
  });
}

export class ResearchPlanService {
  constructor(private readonly run: ResearchPlanRunner) {}
  /**
   * Plan one tree with one call. A failure that is not a stop (runner error, unusable reply) is retried once; the second
   * failure throws a `failed` {@link ResearchPlanError} whose message carries the reason. A stop is never retried and
   * always surfaces as `stopped`, even when the reply arrives late. `empty` and `over_budget` throw before any call.
   */
  async plan(request: ResearchPlanRequest, signal: AbortSignal): Promise<ResearchPlan> {
    const stopped = (): ResearchPlanError => new ResearchPlanError("stopped", "Research plan stopped");
    if (signal.aborted) throw stopped();
    const step = request.existing ? researchPlanExistingStep : researchPlanStep;
    let prepared = prepareStep(step, request);
    let reason = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const sent = prepared;
        const raw = await retryOverloaded(signal, () => this.run(sent.input, signal, sent));
        if (signal.aborted) throw stopped();
        return prepared.parse(raw);
      } catch (error) {
        if (signal.aborted || (error instanceof ResearchPlanError && error.code === "stopped")) throw stopped();
        reason = error instanceof Error ? error.message : String(error);
        // Its waits are used up: a second round would only double them.
        if (isOverloaded(error)) break;
        // The second try says why a reply was refused: the program's own short reason, never the model's words.
        if (error instanceof ResearchPlanError && error.code === "invalid" && error.detail) {
          try {
            prepared = prepareStep(step, { ...request, retryReason: error.detail });
          } catch {
            // The longer prompt is over budget: try the same one again.
          }
        }
      }
    }
    throw new ResearchPlanError("failed", `The research plan failed twice: ${reason}`);
  }
}
