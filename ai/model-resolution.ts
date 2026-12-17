import type { AiProviderId } from "./providers/provider";
import type { ReasoningLevel } from "./types";

/** The only hard-coded model id. Every other place reads the current model from settings or resolves it here. */
export const FALLBACK_MODEL = "gpt-5.6-luna";

export interface ModelChoice {
  model: string;
  reasoning: ReasoningLevel;
}

interface ModelResolutionInput {
  /** A model chosen for this one run only. An empty model does not count as chosen. */
  runOnce?: { model: string; reasoning?: ReasoningLevel } | null;
  /** The current model from settings. */
  current: ModelChoice;
}

/** Priority: run-once, then the current model. A card never carries its own model. */
export function resolveTaskModel(input: ModelResolutionInput): ModelChoice {
  const once = input.runOnce?.model?.trim();
  if (once) return { model: once, reasoning: input.runOnce?.reasoning ?? input.current.reasoning };
  return { model: input.current.model, reasoning: input.current.reasoning };
}

/** The automatic model of each media task per provider (null: the model in use): a mid-size model on Claude for both (a live comparison found Haiku brought back fewer pictures); the fast model on Codex for pictures. */
export const AUTO_MEDIA_MODELS: Record<"research" | "image", Record<AiProviderId, string | null>> = {
  research: { claude: "claude:sonnet", codex: null },
  image: { claude: "claude:sonnet", codex: FALLBACK_MODEL }
};

/**
 * The model of the web look-up or picture search: the automatic one of the provider in use (never another service: its usage
 * notice was not asked). A model chosen by hand is kept for the picture search.
 */
export function resolveMediaModel(input: {
  task: "research" | "image";
  /** The model the run uses. */
  model: string;
  /** Whether `model` was chosen by hand for the run. */
  chosen: boolean;
  /** The provider of `model`. */
  provider: AiProviderId;
}): string {
  if (input.chosen && input.task === "image") return input.model;
  return AUTO_MEDIA_MODELS[input.task][input.provider] || input.model;
}
