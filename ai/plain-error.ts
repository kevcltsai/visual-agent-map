import { getUiLanguage, instructionLanguageOf, translate, t, type ContentLanguage } from "../i18n";
import { apiKeyMessage, classifyProviderError, isClaudePlanLimit } from "./provider-error";

/** Raw provider output: JSON, schema text, status codes, stack frames. Never shown in a main message. */
const TECHNICAL = /[{}[\]]|schema|json|required|properties|invalid_request|\$\.|\bat \S+:\d+|\b[45]\d\d\b|<\/?\w+>/i;
/** An internal failure code, bare or with a detail ("living-range-too-large: Intro, Methods"): kebab-case, never a sentence. */
const CODE_LIKE = /^([a-z0-9]+(?:-[a-z0-9]+)+)(?::|$)/;
/** The system refused to write a file: "EACCES: permission denied, open '…'". */
const NOT_WRITABLE = /\b(?:EACCES|EPERM|EROFS): /;
const NETWORK = /timed? ?out|timeout|etimedout|econn|enotfound|network|socket|fetch failed|offline|aborted by/i;

/** Sentences one after another: a space between Latin sentences, none after a Chinese full stop. */
function joinSentences(...parts: string[]): string {
  return parts.reduce((out, part) => (/[\u3000-\u303f\uff00-\uffef]$/.test(out) ? out + part : `${out} ${part}`));
}

export function rawErrorText(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message === "string") return message.trim();
  return typeof error === "string" ? error.trim() : "";
}

/** True when the raw text must stay out of the main message (it goes under "Technical details"). */
function isTechnicalErrorText(raw: string): boolean {
  return !raw || raw.length > 400 || TECHNICAL.test(raw) || CODE_LIKE.test(raw) || NOT_WRITABLE.test(raw);
}

/**
 * Why the AI service did not answer, as a short phrase; empty when the cause is not the service or the connection. Takes the raw
 * text or a sentence {@link plainFailure} already made of it, which is what a finished batch hands on.
 */
export function providerReason(raw: string): string {
  const told = [
    t("error.plain_reason_api_key"),
    t("error.plain_reason_api_credit"),
    t("error.plain_reason_quota"),
    t("error.plain_reason_auth"),
    t("error.plain_reason_model"),
    t("error.plain_reason_network")
  ].find(reason => raw.includes(reason));
  if (told) return told;
  const kind = classifyProviderError(raw);
  if (kind === "api-key") return t("error.plain_reason_api_key");
  if (kind === "api-credit") return t("error.plain_reason_api_credit");
  if (kind === "quota") return t("error.plain_reason_quota");
  if (kind === "auth") return t("error.plain_reason_auth");
  if (kind === "model-unavailable") return t("error.plain_reason_model");
  return NETWORK.test(raw) ? t("error.plain_reason_network") : "";
}

/** What to do about a used-up limit. For the limit of a Claude plan there is one way more: the user's own API key. */
export function quotaNextStep(
  raw: string,
  say: (key: "error.plain_next_quota" | "error.plain_next_api_key") => string
): string {
  const next = say("error.plain_next_quota");
  return isClaudePlanLimit(raw) ? joinSentences(next, say("error.plain_next_api_key")) : next;
}

/**
 * The message a person reads when an AI step failed: what did not finish, that nothing was changed (only when that is
 * known, see `options.unchanged`), and what to do next (with its cost). The raw text is not in it; callers keep that for the log and "Technical details".
 */
export function plainFailure(
  context: string,
  error: unknown,
  locale?: ContentLanguage,
  options: { unchanged?: boolean } = {}
): string {
  const say = (key: Parameters<typeof t>[0], ...values: unknown[]): string =>
    locale ? translate(locale, key, ...values) : t(key, ...values);
  const raw = rawErrorText(error);
  // A card shows two lines: only the cause and what to do.
  if (NOT_WRITABLE.test(raw)) return say("error.plain_not_writable");
  const kind = classifyProviderError(raw);
  const aboutKey = apiKeyMessage(raw);
  if (aboutKey) {
    const failed = say("error.plain_failed_0", context);
    return options.unchanged
      ? joinSentences(failed, say("error.plain_map_unchanged"), say(aboutKey))
      : joinSentences(failed, say(aboutKey));
  }
  // A sentence the product wrote itself (already says what happened and what to do) passes through unchanged.
  if (!kind && !NETWORK.test(raw) && !isTechnicalErrorText(raw) && raw.length > 60) return raw;
  // The leading code decides the wording; its detail (section names, paths) stays in the technical details.
  const code = CODE_LIKE.exec(raw)?.[1] ?? "";
  const tooLarge = /too-large$/.test(code);
  const ambiguous = code === "living-section-ambiguous";
  const stale = /^living-node-busy/.test(code);
  const reason = tooLarge
    ? say("error.plain_reason_too_large")
    : ambiguous
      ? say("error.plain_reason_section_ambiguous")
      : stale
        ? say("error.plain_reason_busy")
        : kind === "quota"
          ? say("error.plain_reason_quota")
          : kind === "auth"
            ? say("error.plain_reason_auth")
            : kind === "model-unavailable"
              ? say("error.plain_reason_model")
              : NETWORK.test(raw)
                ? say("error.plain_reason_network")
                : !isTechnicalErrorText(raw)
                  ? raw.replace(/(?<![.。])[.。]+$/, "")
                  : "";
  const first = reason ? say("error.plain_failed_reason_0_1", context, reason) : say("error.plain_failed_0", context);
  const next = tooLarge
    ? say("error.plain_next_shrink")
    : ambiguous
      ? say("error.plain_next_section")
      : kind === "auth"
        ? say("error.plain_next_signin")
        : kind === "quota"
          ? quotaNextStep(raw, say)
          : say("error.plain_next_retry");
  // "Not changed" is said only when it was checked: the failure codes above are raised before anything is written, or the caller
  // states its step writes nothing. Otherwise the text does not claim it.
  const confirmedUnchanged = options.unchanged === true || tooLarge || ambiguous || stale;
  return confirmedUnchanged ? joinSentences(first, say("error.plain_map_unchanged"), next) : joinSentences(first, next);
}

/** The card's own wording for a stored failure: plain main text plus the raw text when it is technical. */
export function cardFailure(raw: string, locale?: ContentLanguage): { text: string; technical: string | null } {
  const text = plainFailure(
    locale ? translate(locale, "error.plain_card_context") : t("error.plain_card_context"),
    raw,
    locale
  );
  // VAM's own sentence about the API key is in the text already.
  if (text.endsWith(raw)) return { text, technical: null };
  return { text, technical: isTechnicalErrorText(raw) || classifyProviderError(raw) || NETWORK.test(raw) ? raw : null };
}

/** Text the runtime or the system wrote ("TypeError: …", "EACCES: permission denied, open …"), not the product. */
const SYSTEM_TEXT =
  /\bE[A-Z]{3,}\b|\b(?:Type|Range|Reference|Syntax)Error\b|cannot read propert|is not (?:a function|defined)/i;
const HAN = /[\u3400-\u9fff]/;

/** False for text that is technical, from the system, or (in a Chinese interface) not Chinese: a person should not read it. */
function isProductText(raw: string, locale: ContentLanguage): boolean {
  return (
    !isTechnicalErrorText(raw) && !SYSTEM_TEXT.test(raw) && (instructionLanguageOf(locale) !== "zh" || HAN.test(raw))
  );
}

/** A failure in the words the product wrote for the user. They are shown as they are: a count such as 518 is no HTTP status. */
export class PlainError extends Error {}

/**
 * The words for a Notice about a failed action that may not be an AI step (open the map, save, copy…). A full sentence the
 * product wrote passes through; a known cause or a short product phrase becomes the reason; anything else only says that
 * it did not finish and to try again. The raw text of the last kind is never shown; callers log it.
 */
export function plainNotice(error: unknown, locale: ContentLanguage = getUiLanguage()): string {
  const raw = rawErrorText(error);
  if (error instanceof PlainError) return raw;
  const aboutKey = apiKeyMessage(raw);
  if (aboutKey) return translate(locale, aboutKey);
  const kind = classifyProviderError(raw);
  const network = NETWORK.test(raw);
  const product = !kind && !network && isProductText(raw, locale);
  if (product && /[.。!！?？]$/.test(raw)) return raw;
  const reasonKey =
    kind === "quota"
      ? "error.plain_reason_quota"
      : kind === "auth"
        ? "error.plain_reason_auth"
        : kind === "model-unavailable"
          ? "error.plain_reason_model"
          : network
            ? "error.plain_reason_network"
            : null;
  const reason = reasonKey ? translate(locale, reasonKey) : product ? raw : "";
  if (!reason) return translate(locale, "error.notice_failed");
  const first = translate(locale, "error.notice_failed_reason_0", reason);
  if (kind === "quota")
    return joinSentences(
      first,
      quotaNextStep(raw, key => translate(locale, key))
    );
  return joinSentences(first, translate(locale, kind === "auth" ? "error.plain_next_signin" : "error.notice_next"));
}
