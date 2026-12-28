import { t } from "../../i18n";

/** The token-limit field counts in 10-thousands (萬). */
export const TOKENS_PER_WAN = 10_000;

/**
 * A token count as the number the card writes before its unit: the unit (10 thousand, million) and its decimals come from the
 * language's own strings ("1,425" for "1,425 萬 token", "14.3" for "14.3M tokens"); thousands grouped.
 */
export function bookTokensNumber(tokens: number): string {
  const decimals = Number(t("ui.book_tokens_decimals"));
  return (tokens / Number(t("ui.book_tokens_scale"))).toLocaleString("en-US", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: 0
  });
}
/** The same for a small use: less than one step of the number would read as nothing. */
export const bookTokensAtLeastOne = (tokens: number): string =>
  bookTokensNumber(Math.max(tokens, Number(t("ui.book_tokens_scale")) / 10 ** Number(t("ui.book_tokens_decimals"))));
