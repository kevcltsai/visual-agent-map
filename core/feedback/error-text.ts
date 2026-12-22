import { en, type TranslationKey } from "../../i18n/en";
import { t, translate, type UiLanguage } from "../../i18n";
import { classifyProviderError } from "../../ai/provider-error";

/** Keys whose texts are failures VAM words itself. */
const FAILURE_KEY = /^(?:error|log)\.|^ui\..*(?:fail|error|cannot|could_not|not_found|unavailable|missing)/;
/** Shorter fixed text ("Codex", a colon) says nothing about which message it was. */
const MIN_FIXED = 6;
const CODES = /\b(?:E[A-Z]{4,14}|HTTP [45]\d\d|(?:exit code|status) \d{1,3})\b/g;
/** Only these: any other capital-letter word could come from a note. */
const SYSTEM_CODES = new Set([
  "EACCES",
  "EPERM",
  "ENOENT",
  "EEXIST",
  "EBUSY",
  "ENOSPC",
  "EMFILE",
  "EPIPE",
  "EROFS",
  "ENOTEMPTY",
  "ENOTDIR",
  "EISDIR",
  "ENAMETOOLONG",
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND"
]);

/** `template` as its fixed pieces, when `message` holds all of them in order. */
function matches(message: string, pieces: readonly string[]): boolean {
  let at = 0;
  for (const piece of pieces) {
    const found = message.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return true;
}

/**
 * An error message in a form that is safe to send. Errors can quote a note, a file path or an AI reply, so nothing is copied
 * out of `raw`: the result is VAM's own wording of the message it recognizes, every inserted value shown as "…", plus system
 * error codes from a fixed list. A message it does not recognize is described, not quoted. `raw` is in the interface language; the answer is in `locale`.
 */
export function safeErrorText(raw: string, locale: UiLanguage): string {
  let best: TranslationKey | null = null;
  let bestFixed = MIN_FIXED - 1;
  for (const key of Object.keys(en) as TranslationKey[]) {
    if (!FAILURE_KEY.test(key)) continue;
    const pieces = t(key)
      .split(/\{\d+\}/)
      .filter(piece => piece.trim());
    const fixed = pieces.join("").length;
    if (fixed <= bestFixed || !matches(raw, pieces)) continue;
    best = key;
    bestFixed = fixed;
  }
  const kind = classifyProviderError(raw);
  const reason =
    kind === "quota"
      ? translate(locale, "error.plain_reason_quota")
      : kind === "auth"
        ? translate(locale, "error.plain_reason_auth")
        : kind === "model-unavailable"
          ? translate(locale, "error.plain_reason_model")
          : "";
  const codes = [...new Set(raw.match(CODES) ?? [])].filter(code => /\d/.test(code) || SYSTEM_CODES.has(code));
  const wording = best ? translate(locale, best).replace(/\{\d+\}/g, "…") : "";
  const known = [wording, reason].filter(Boolean).join(" ") || translate(locale, "ui.feedback_report_error_unknown");
  return codes.length ? `${known} (${codes.join(", ")})` : known;
}
