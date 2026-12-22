import { en, type TranslationKey } from "../../i18n/en";
import { t } from "../../i18n";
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
 * error codes from a fixed list. A message it does not recognize is described, not quoted.
 */
export function safeErrorText(raw: string): string {
  let best = "";
  let bestFixed = MIN_FIXED - 1;
  for (const key of Object.keys(en) as TranslationKey[]) {
    if (!FAILURE_KEY.test(key)) continue;
    const template = t(key);
    const pieces = template.split(/\{\d+\}/).filter(piece => piece.trim());
    const fixed = pieces.join("").length;
    if (fixed <= bestFixed || !matches(raw, pieces)) continue;
    best = template.replace(/\{\d+\}/g, "…");
    bestFixed = fixed;
  }
  const kind = classifyProviderError(raw);
  const reason =
    kind === "quota"
      ? t("error.plain_reason_quota")
      : kind === "auth"
        ? t("error.plain_reason_auth")
        : kind === "model-unavailable"
          ? t("error.plain_reason_model")
          : "";
  const codes = [...new Set(raw.match(CODES) ?? [])].filter(code => /\d/.test(code) || SYSTEM_CODES.has(code));
  const known = [best, reason].filter(Boolean).join(" ") || t("ui.feedback_report_error_unknown");
  return codes.length ? `${known} (${codes.join(", ")})` : known;
}
