import { classifyProviderError } from "../ai/provider-error";
import type { AiCalls } from "./ai-calls";
import { providerStepRunner, type ProviderStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import {
  ResearchProofError,
  researchProofStep,
  type ResearchProofReply,
  type ResearchProofRequest
} from "./steps/research-proof/step";

export type ResearchProofRunner = ProviderStepRunner<ResearchProofRequest, ResearchProofReply>;

export function providerResearchProofRunner(aiCalls: AiCalls): ResearchProofRunner {
  return providerStepRunner<ResearchProofRequest, ResearchProofReply>(aiCalls, {
    name: "research-proof",
    topic: request => `Research proofreading · ${request.rootQuestion.trim().slice(0, 80)}`,
    stopped: () => new ResearchProofError("stopped", "Research proofreading stopped")
  });
}

export class ResearchProofService {
  constructor(private readonly run: ResearchProofRunner) {}
  /**
   * Proofread one tree with one call. An unusable reply or a runner failure is retried once; the second failure throws a
   * `failed` {@link ResearchProofError} whose message carries the reason. Quota, login and model-not-available failures
   * are not retried (the same call would fail the same way) and throw `failed` at once. A stop is never retried and always
   * surfaces as `stopped`, even when the reply arrives late. `empty` and `over_budget` throw before any call.
   */
  async proofread(request: ResearchProofRequest, signal: AbortSignal): Promise<ResearchProofReply> {
    const stopped = (): ResearchProofError => new ResearchProofError("stopped", "Research proofreading stopped");
    if (signal.aborted) throw stopped();
    let prepared = prepareStep(researchProofStep, request);
    let reason = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.run(prepared.input, signal, prepared);
        if (signal.aborted) throw stopped();
        return prepared.parse(raw);
      } catch (error) {
        if (signal.aborted || (error instanceof ResearchProofError && error.code === "stopped")) throw stopped();
        reason = error instanceof Error ? error.message : String(error);
        if (!(error instanceof ResearchProofError) && classifyProviderError(reason))
          throw new ResearchProofError("failed", `The proofreading failed: ${reason}`);
        // The second try says why a reply was refused: the program's own short reason, never the model's words.
        if (error instanceof ResearchProofError && error.code === "invalid" && error.detail) {
          try {
            prepared = prepareStep(researchProofStep, { ...request, retryReason: error.detail });
          } catch {
            // The longer prompt is over budget: try the same one again.
          }
        }
      }
    }
    throw new ResearchProofError("failed", `The proofreading failed twice: ${reason}`);
  }
}
