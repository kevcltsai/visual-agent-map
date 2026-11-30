import { translate, uiLocale } from "../i18n";
import type { AiCalls } from "./ai-calls";
import { providerStepRunner, type ProviderStepRunner } from "./provider-step-runner";
import { prepareStep, type PreparedStep } from "./step-runner";
import {
  AnalysisDraftError,
  analysisDraftStep,
  parseAnalysisDraftReply,
  type AnalysisDraftRequest,
  type AnalysisDraftResult
} from "./steps/analysis-draft/step";

export { AnalysisDraftError, parseAnalysisDraftReply };
export type { AnalysisDraftRequest, AnalysisDraftResult };
export type AnalysisDraftRunner = ProviderStepRunner<AnalysisDraftRequest, AnalysisDraftResult>;

export function buildAnalysisDraftPrompt(request: AnalysisDraftRequest): string {
  return analysisDraftStep.render(request);
}
export function providerAnalysisDraftRunner(aiCalls: AiCalls): AnalysisDraftRunner {
  return providerStepRunner<AnalysisDraftRequest, AnalysisDraftResult>(aiCalls, {
    name: "analysis-draft",
    topic: request => `Analysis tree · ${request.goal.trim().slice(0, 80)}`,
    stopped: () => new AnalysisDraftError("stopped", "Analysis draft stopped")
  });
}

export class AnalysisDraftService {
  constructor(private readonly run: AnalysisDraftRunner) {}
  /**
   * Propose a draft. Throws {@link AnalysisDraftError} for an empty goal, an over-budget request (before any provider call), a stop,
   * or a reply that is not valid after one more try. Usage consent is the caller's (confirmAiUsage) before it calls this; an abort
   * at any point leaves no result.
   */
  async generate(request: AnalysisDraftRequest, signal: AbortSignal): Promise<AnalysisDraftResult> {
    const stopped = (): AnalysisDraftError =>
      new AnalysisDraftError("stopped", translate(uiLocale(request.language), "error.analysis_draft_stopped"));
    if (signal.aborted) throw stopped();
    const prepared: PreparedStep<AnalysisDraftRequest, AnalysisDraftResult> = prepareStep(analysisDraftStep, request);
    // A reply that is not JSON of the documented shape or fails the validator is asked for once more (at most 2 calls).
    for (let attempt = 1; ; attempt++) {
      try {
        const raw = await this.run(request, signal, prepared);
        if (signal.aborted) throw stopped();
        return prepared.parse(raw);
      } catch (error) {
        if (signal.aborted && !(error instanceof AnalysisDraftError)) throw stopped();
        if (error instanceof AnalysisDraftError && error.code === "stopped") throw stopped();
        if (
          !signal.aborted &&
          attempt < 2 &&
          error instanceof AnalysisDraftError &&
          (error.code === "malformed" || error.code === "invalid")
        )
          continue;
        throw error;
      }
    }
  }
}
