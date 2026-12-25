import { t, type TranslationKey } from "../../i18n";
import type { BookAiNumbers } from "./book-must-list";

/** The count of a finished book's hints, closed by the reader until there are others; the button that opens them stays. */
export interface DoneHints {
  closed: boolean;
  close: () => void;
}

/** "1 chapter" or "N chapters". */
export const counted = (k: number, one: TranslationKey, many: TranslationKey): string =>
  k === 1 ? t(one) : t(many, k);

/** Beside a finished book's title: how far "fix again" is, or how many chapters it has and what is worth a look before sharing. */
export function drawDoneCounts(
  parent: HTMLElement,
  { again, ai, chapters }: { again?: { done: number; total: number }; ai: BookAiNumbers; chapters: number },
  hints?: DoneHints
): void {
  const inBook = counted(chapters, "ui.book_bar_chapters_one", "ui.book_bar_chapters_0");
  const left = ai.advisory;
  const text = again
    ? t("ui.book_bar_fix_again_0_1_2", again.done, again.total, ai.open)
    : left > 0
      ? // Closed, it does not turn into "0 problems": what the reader skipped is among the hints.
        hints?.closed
        ? inBook
        : t("ui.book_bar_done_hints_0_1", inBook, left)
      : t(
          "ui.book_bar_done_0_1_2",
          inBook,
          counted(ai.fixed, "ui.book_bar_places_one", "ui.book_bar_places_0"),
          ai.open
        );
  parent.createSpan({ cls: "vam-book-bar-counts vam-book-done-counts", text });
  if (again || left === 0 || !hints || hints.closed) return;
  const close = parent.createEl("button", {
    cls: "vam-book-link vam-book-hints-close",
    text: "×",
    attr: { type: "button", "aria-label": t("ui.dismiss") }
  });
  close.addEventListener("click", hints.close);
}
