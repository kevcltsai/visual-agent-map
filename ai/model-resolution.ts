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
  /** The topic's own manual model, or the nearest manual ancestor's (null when there is none). */
  override?: ModelChoice | null;
  /** The current model from settings. */
  current: ModelChoice;
}

/** Priority: run-once, then topic override (inherited upward), then the current model. */
export function resolveTaskModel(
  input: ModelResolutionInput
): ModelChoice & { origin: "run-once" | "override" | "current" } {
  const once = input.runOnce?.model?.trim();
  if (once) {
    return { model: once, reasoning: input.runOnce?.reasoning ?? input.current.reasoning, origin: "run-once" };
  }
  const own = input.override?.model?.trim();
  if (input.override && own) return { model: own, reasoning: input.override.reasoning, origin: "override" };
  return { model: input.current.model, reasoning: input.current.reasoning, origin: "current" };
}

/** The fast model of each provider, used when the tree setting is automatic. */
export const FAST_TREE_MODELS: Record<AiProviderId, string> = { claude: "claude:haiku", codex: FALLBACK_MODEL };

interface TreeModelInput {
  /** The content model and reasoning (`cliModel`, `cliReasoning`). */
  content: ModelChoice;
  /** The provider that serves the content model (the caller asks the AI runtime). */
  provider: AiProviderId;
  /** The tree setting: "" is fast (automatic). */
  model: string;
  reasoning: ReasoningLevel;
  /** Whether the provider's fast model can be used now; when it cannot, the content model runs with low reasoning. */
  fastAvailable: (model: string) => boolean;
}

/**
 * The model for drawing the tree and chatting. A chosen model runs with the tree reasoning level. Automatic stays on the provider of
 * the content model (never another service): its fast model with the tree reasoning level, or the content model with low reasoning
 * when that fast model is not available.
 */
export function resolveTreeModel(input: TreeModelInput): ModelChoice {
  const chosen = input.model.trim();
  if (chosen) return { model: chosen, reasoning: input.reasoning };
  const fast = FAST_TREE_MODELS[input.provider];
  return input.fastAvailable(fast)
    ? { model: fast, reasoning: input.reasoning }
    : { model: input.content.model, reasoning: "low" };
}

/** The automatic model of each media task per provider (null: the content model): a mid-size model on Claude for both (a live comparison found Haiku brought back fewer pictures); the fast model on Codex for pictures. */
export const AUTO_MEDIA_MODELS: Record<"research" | "image", Record<AiProviderId, string | null>> = {
  research: { claude: "claude:sonnet", codex: null },
  image: { claude: "claude:sonnet", codex: FALLBACK_MODEL }
};

/**
 * The model of the web look-up or picture search: the task's own setting, when it is a model of the provider in use (never
 * another service: its usage notice was not asked); otherwise the automatic model of that provider. A model chosen by hand is
 * kept for the picture search; for the web look-up it only says which provider is in use.
 */
export function resolveMediaModel(input: {
  task: "research" | "image";
  /** The model the caller was going to use. */
  requested: string;
  /** Whether `requested` was chosen by hand for the topic or the run. */
  chosen: boolean;
  content: string;
  setting: string;
  provider: AiProviderId;
  /** The provider of a model id. */
  providerOf: (model: string) => AiProviderId;
}): string {
  if (input.chosen && input.task === "image") return input.requested;
  const provider = input.chosen ? input.providerOf(input.requested) : input.provider;
  const own = input.setting.trim();
  if (own && input.providerOf(own) === provider) return own;
  return AUTO_MEDIA_MODELS[input.task][provider] || (input.chosen ? input.requested : input.content);
}
