import { t } from "../../i18n";
import type { BookProgressModel } from "../../core/book-pipeline/progress";
import { bookFootText } from "./book-foot";

/** The explanation line in words: what is happening, whether the owner has to act, and what comes next. */
export function bookSayText(model: BookProgressModel): { main: string; sub: string } {
  const plan = model.stages[0];
  const trial = model.trial.length;
  const warn = model.cards.filter(
    c => c.plan.state === "warn" || c.write.state === "warn" || c.proof.state === "warn"
  ).length;
  // A run that stops once says the same thing until then: when the user is needed.
  const next = model.oneStop && t("ui.book_say_one_sub");
  switch (model.say.code) {
    case "global":
      return { main: t("ui.book_say_global"), sub: next || t("ui.book_say_global_sub") };
    case "plan":
      return {
        main: t("ui.book_say_plan_0_1_2", plan.running, plan.done, plan.total),
        sub: next || t("ui.book_say_plan_sub")
      };
    case "chief":
      return { main: t("ui.book_say_chief"), sub: next || t("ui.book_say_chief_sub") };
    case "confirm":
      return {
        main: t("ui.book_say_confirm"),
        sub: trial ? t("ui.book_say_confirm_sub_0", trial) : t("ui.book_say_confirm_sub_all")
      };
    case "trial":
      if (next) return { main: t("ui.book_say_first"), sub: next };
      return { main: t("ui.book_say_trial_0", trial), sub: t("ui.book_say_trial_sub_0", trial) };
    case "review":
      return { main: t("ui.book_say_review_0", trial), sub: t("ui.book_say_review_sub_0", trial) };
    case "write":
      return { main: t("ui.book_say_write"), sub: t("ui.book_say_write_sub") };
    case "book_proof":
      return { main: t("ui.book_say_book_proof"), sub: t("ui.book_say_book_proof_sub") };
    case "done":
      return { main: t("ui.book_say_done"), sub: t("ui.book_say_done_sub") };
    case "done_review":
      return {
        main: t("ui.book_say_done_review_0", warn),
        sub: t("ui.book_say_done_review_sub_0", model.cards.length - warn)
      };
    case "unfinished":
      return { main: t("ui.book_say_unfinished_0", model.say.open ?? 0), sub: t("ui.book_say_unfinished_sub") };
    case "unchecked":
      return { main: t("ui.book_say_unchecked"), sub: t("ui.book_say_unchecked_sub") };
    case "fixing":
      return {
        main: t(
          "ui.book_bar_fix_again_0_1_2",
          model.say.round?.done ?? 0,
          model.say.round?.total ?? 0,
          model.say.open ?? 0
        ),
        sub: t("ui.book_say_updating_sub")
      };
    case "updating":
      return { main: t("ui.book_say_updating"), sub: t("ui.book_say_updating_sub") };
    case "stopped":
      return { main: t("ui.book_say_stopped"), sub: t("ui.book_say_stopped_sub") };
  }
}
/** The chat's answer to "how far is the book": the explanation line and, until the run ends, the percentage, read from the same model as the bar. */
export function bookProgressAnswerText(model: BookProgressModel): string {
  const words = bookSayText(model);
  const ended = ["done", "done_review", "unfinished", "unchecked", "fixing", "updating"].includes(model.say.code);
  return [words.main, words.sub, ...(ended ? [] : [bookFootText(model)])].join("\n");
}
