import type { AiCalls } from "./ai-calls";
import { providerStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import { plainLanguageStep, type PlainLanguageReply, type PlainLanguageRequest } from "./steps/plain-language/step";

const stopped = (): Error => Object.assign(new Error("Plain language stopped"), { name: "AbortError" });

/** One call of 全部改寫: a few cards of a tree rewritten in the style of a tab. Never online, never sent again. */
export async function runPlainLanguage(
  aiCalls: AiCalls,
  request: PlainLanguageRequest,
  signal: AbortSignal
): Promise<PlainLanguageReply> {
  const prepared = prepareStep(plainLanguageStep, request);
  const run = providerStepRunner<PlainLanguageRequest, PlainLanguageReply>(aiCalls, {
    name: "plain-language",
    topic: () => "Plain language",
    stopped
  });
  return prepared.parse(await run(request, signal, prepared));
}
