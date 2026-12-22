import { t } from "../../i18n";
import type { BookProgressModel } from "../../core/book-pipeline/progress";

/**
 * The steps a full bar stands for: cards x 3 + the 3 whole-book jobs, or more when a finished run has more problems open than lights
 * unlit, so 100% always means nothing is left (owner 2026-12-22).
 */
export const bookStepTotal = (model: BookProgressModel): number =>
  Math.max(model.denominator, model.lit + (model.say.code === "unfinished" ? (model.say.open ?? 0) : 0));

/** "45% done": only lit lights count (the light count is not shown, owner 2026-12-09), and what still needs the owner after the run. */
export function bookFootText(model: BookProgressModel): string {
  const total = bookStepTotal(model);
  const pct = total ? Math.round((model.lit / total) * 100) : 0;
  const shown = model.lit < total ? Math.min(pct, 99) : pct;
  const open = model.say.code === "unfinished" ? (model.say.open ?? 0) : 0;
  return open ? t("ui.book_foot_open_0_1", shown, open) : t("ui.book_foot_0", shown);
}
