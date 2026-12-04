import { TOKENS_PER_WAN } from "../../core/steps/book-pipeline/edit-settings";
import { t } from "../../i18n";

export { TOKENS_PER_WAN };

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
