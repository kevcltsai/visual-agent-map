import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import type { ReasoningLevel } from "../../../ai/types";
import { stepEffort } from "../../provider-step-runner";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import template from "./prompt.md";

/** The words and the request ride in the prompt as JSON strings; the picture rides as the attached image and is never rendered into the prompt. */
export interface ImageSuitabilityRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** The search words that found the picture. */
  query: string;
  /** What the user asked for: the purpose the picture must serve. */
  request: string;
  imageDataUrl: string;
  model: string;
  reasoning: ReasoningLevel;
}
/** One look: the verdict, or `unreadable` when the reply was not `{"fits":true|false}` (the picture is then not used, it is not an error). */
export type ImageLook = { fits: boolean } | { unreadable: true };

export const IMAGE_SUITABILITY_TIMEOUT_MS = 60 * 1000;
const TEXT_MAX = 400;

const clip = (value: string): string => {
  const characters = [...value.replace(/\s+/g, " ").trim()];
  return characters.length > TEXT_MAX ? `${characters.slice(0, TEXT_MAX - 1).join("")}…` : characters.join("");
};

/** The verdict of a reply: only a JSON object with a boolean `fits`; anything else is unreadable. Never throws. */
export function parseImageLook(raw: string): ImageLook {
  const start = raw.indexOf("{"),
    end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return { unreadable: true };
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as { fits?: unknown } | null;
    return typeof parsed?.fits === "boolean" ? { fits: parsed.fits } : { unreadable: true };
  } catch {
    return { unreadable: true };
  }
}

/** Is this picture the right subject, with the parts the user's purpose needs visible and distinct? Not localized; the reply is a verdict only. */
export const imageSuitabilityStep: StepDefinition<ImageSuitabilityRequest, ImageLook> = {
  id: "image-suitability",
  version: 1,
  render: ({ query, request }) =>
    renderTemplate(template, { query: JSON.stringify(clip(query)), request: JSON.stringify(clip(request)) }),
  parse: raw => parseImageLook(raw)
};

/** One AI call with the picture attached; no tools, no web search, no content in the exchange log. */
export async function runImageSuitability(
  aiCalls: AiCalls,
  request: ImageSuitabilityRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<ImageLook> {
  const prepared = prepareStep(imageSuitabilityStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Picture suitability check",
      taskName: "image-suitability",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: () => "failed",
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: {
        textOnly: true,
        searchBudget: 0,
        imageDataUrl: request.imageDataUrl,
        timeoutMs: IMAGE_SUITABILITY_TIMEOUT_MS
      }
    },
    raw => prepared.parse(raw)
  );
}
