import { FALLBACK_MODEL } from "./model-resolution";
import { claudeModelChoice } from "./providers/provider";
import { SUPPORTED_LANGUAGES, translate, type TranslationKey } from "../i18n";

/** Provider errors an owner can get around by using the other provider. Timeouts, network and format errors are not among them. */
type ProviderErrorKind = "quota" | "auth" | "model-unavailable" | "api-key" | "api-credit";
type FailedProvider = "codex" | "claude";

// Matched against the raw failure message (the note's `last-error`), never a new log field.
// Claude Code says "You've hit your limit · resets 3pm" and "You've hit your session limit" (2.1.353).
const QUOTA =
  /usage limit|(?:hit|reached) your [^.\n]{0,20}limit|(?:session|weekly|daily|\d-hour) limit|rate[ -]?limit|quota|額度|额度|用量上限/i;
const AUTH = /not logged in|please (?:run )?\/login|\/login|\b401\b|invalid api key|unauthori[sz]ed/i;
const MODEL_UNAVAILABLE =
  /model[^.]{0,40}(?:not found|not supported|does not exist|unavailable)|(?:unknown|unsupported) model|model_not_found/i;

const CREDIT = /credit balance is too low|\bbilling_error\b/i;
/** Refusals of an API key. Not a 403 from something in between (a proxy's page) or for the place the call came from: another key is no help. */
const KEY_REFUSED =
  /not logged in|run \/login|\b401\b|invalid api key|unauthori[sz]ed|\bauthentication_failed\b|\bAPI Error: 403\b(?!\s*<|.*request not allowed)|disabled (?:organization|api key)/i;
/** A Claude plan's own limit, for which an API key is a way out. Codex says "usage limit"; a spend limit is not the plan's. */
const CLAUDE_PLAN_LIMIT = /\bhit your (?:(?!usage|spend)[\w-]+ ){0,2}limit\b|claude ai usage limit/i;
export const isClaudePlanLimit = (reason: string): boolean => CLAUDE_PLAN_LIMIT.test(reason);

/** What VAM itself says about paying with an API key: what is wrong and what to do, each a whole message. */
const API_KEY_MESSAGES = [
  "error.claude_key_missing",
  "error.claude_key_invalid",
  "error.claude_credit_out",
  "error.claude_too_old_for_key"
] as const satisfies readonly TranslationKey[];
type ApiKeyMessage = (typeof API_KEY_MESSAGES)[number];

/** The message about the API key that `reason` is, or holds, in any interface language (a stored error keeps the language of its day). */
export function apiKeyMessage(reason: string): ApiKeyMessage | null {
  const says = (key: ApiKeyMessage): boolean =>
    SUPPORTED_LANGUAGES.some(({ id }) => reason.includes(translate(id, key)));
  return API_KEY_MESSAGES.find(says) ?? null;
}

/** The message for a call that was paid with an API key and failed with `reason`; null when the key is not the cause. */
export function apiKeyFailure(reason: string): ApiKeyMessage | null {
  const told = apiKeyMessage(reason);
  if (told) return told;
  if (CREDIT.test(reason)) return "error.claude_credit_out";
  if (QUOTA.test(reason)) return null;
  return KEY_REFUSED.test(reason) ? "error.claude_key_invalid" : null;
}

const providerOf = (model: string): FailedProvider => (claudeModelChoice(model) ? "claude" : "codex");

export function classifyProviderError(reason: string | undefined | null): ProviderErrorKind | null {
  const text = reason?.trim();
  if (!text) return null;
  const told = apiKeyMessage(text);
  if (told) return told === "error.claude_credit_out" ? "api-credit" : "api-key";
  if (QUOTA.test(text)) return "quota";
  if (AUTH.test(text)) return "auth";
  if (MODEL_UNAVAILABLE.test(text)) return "model-unavailable";
  return null;
}

/** Which provider failed: the message when it names one, otherwise the model the topic resolved to. */
export function providerOfFailure(reason: string | undefined | null, model: string): FailedProvider {
  const text = reason ?? "";
  if (/claude|anthropic/i.test(text)) return "claude";
  if (/codex|openai|chatgpt/i.test(text)) return "codex";
  return providerOf(model);
}

/**
 * The model to retry with on the other provider, or null when there is none to offer.
 * Codex failed: Claude Sonnet, only when Claude is available. Claude failed: the current model if it is a Codex model,
 * then the fallback model if available, then the first available Codex model.
 */
export function otherProviderModel(
  failed: FailedProvider,
  available: readonly string[],
  current: string
): string | null {
  if (failed === "codex") return available.includes("claude:sonnet") ? "claude:sonnet" : null;
  const codex = available.filter(model => providerOf(model) === "codex");
  if (providerOf(current) === "codex" && available.includes(current)) return current;
  if (available.includes(FALLBACK_MODEL)) return FALLBACK_MODEL;
  return codex[0] ?? null;
}
