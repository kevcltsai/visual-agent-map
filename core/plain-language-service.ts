import type { AiCalls } from "./ai-calls";
import { providerStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import { plainDetailStep, type PlainDetailReply, type PlainDetailRequest } from "./steps/plain-detail/step";
import { plainLanguageStep, type PlainLanguageReply, type PlainLanguageRequest } from "./steps/plain-language/step";

const stopped = (): Error => Object.assign(new Error("Plain language stopped"), { name: "AbortError" });

/** One call of 白話版: a few cards of a tree rewritten in the style of a tab. Never online, never sent again. */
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

/** One call of the 白話 Detail of one card. Never online, never sent again. */
export async function runPlainDetail(
  aiCalls: AiCalls,
  request: PlainDetailRequest,
  signal: AbortSignal
): Promise<PlainDetailReply> {
  const prepared = prepareStep(plainDetailStep, request);
  const run = providerStepRunner<PlainDetailRequest, PlainDetailReply>(aiCalls, {
    name: "plain-detail",
    topic: () => "Plain detail",
    stopped
  });
  return prepared.parse(await run(request, signal, prepared));
}
