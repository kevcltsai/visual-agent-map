import { getUiLanguage, t } from "../../i18n";
import { BOOK_EXPECTED_TOKENS_PER_CALL } from "../../core/book-pipeline/estimate";
import type { FixAgainPlan } from "../../core/book-pipeline/round-plan";
import { bookTokensNumber } from "./book-tokens-text";

/** What the "fix again" button and its confirmation say. */
export interface FixAgainView {
  /** Only proofreads that did not finish are left: the button reads "go on with the proofread". */
  checksOnly: boolean;
  /** One sentence for each thing the round will do, the largest change first, then what stays as it is and the most tokens it takes. */
  lines: string[];
}
/** More chapters than this are named by the first two and a count. */
const NAMED = 3;
function chapterNames(ids: readonly string[], titleOf?: (nodeId: string) => string | undefined): string {
  const names = ids.slice(0, NAMED).map(id => t("ui.book_round_title_0", titleOf?.(id) ?? ""));
  return ids.length > NAMED
    ? t("ui.book_round_more_0_1_2", names[0], names[1], ids.length)
    : new Intl.ListFormat(getUiLanguage(), { type: "conjunction" }).format(names);
}
export function fixAgainView(
  plan: FixAgainPlan,
  context: {
    titleOf?: (nodeId: string) => string | undefined;
    /** Of the chapters written again, those planned first. */
    replan: number;
    /** The chapters whose text is the reader's. */
    own: ReadonlySet<string>;
  }
): FixAgainView {
  const { titleOf, replan, own } = context;
  const names = (ids: readonly string[]): string => chapterNames(ids, titleOf);
  const changed = [...new Set([...plan.fix, ...plan.bookFix])];
  const again = [...plan.check, ...plan.recheck];
  const checked = again.filter(id => !own.has(id));
  const read = again.filter(id => own.has(id));
  return {
    checksOnly: plan.only === "checks",
    lines: [
      ...(plan.retry.length ? [t("ui.book_round_rewrite_0", names(plan.retry))] : []),
      ...(replan ? [t("ui.book_fix_again_replan_0", replan)] : []),
      ...(changed.length ? [t("ui.book_round_fix_0", names(changed))] : []),
      ...(plan.book === "check" ? [t("ui.book_round_check_book")] : []),
      ...(checked.length ? [t("ui.book_round_check_0", names(checked))] : []),
      ...(read.length ? [t("ui.book_round_read_0", names(read))] : []),
      ...(own.size ? [t("ui.book_round_own")] : []),
      t("ui.book_round_tokens_0", bookTokensNumber(plan.calls * BOOK_EXPECTED_TOKENS_PER_CALL))
    ]
  };
}

/** The confirmation in the bar: what the round will do and the most it takes. Escape cancels. */
export function renderFixAgainCard(
  bar: HTMLElement,
  view: FixAgainView,
  ask: { cancel: () => void; confirm: () => void }
): void {
  const title = t(view.checksOnly ? "ui.book_fix_again_title_checks" : "ui.book_fix_again_title");
  const card = bar.createDiv("vam-book-abandon-card vam-book-fix-again-card");
  card.setAttr("role", "group");
  card.setAttr("aria-label", title);
  card.createEl("b", { text: title });
  for (const text of view.lines) card.createEl("p", { cls: "vam-book-fix-again-line", text });
  const row = card.createDiv("vam-book-abandon-actions");
  const button = (cls: string, text: string, run: () => void): void => {
    row.createEl("button", { cls, text }).addEventListener("click", event => {
      event.stopPropagation();
      run();
    });
  };
  button("vam-book-fix-again-cancel", t("ui.cancel"), ask.cancel);
  button("mod-cta vam-book-fix-again-go", t("ui.book_fix_again_go"), ask.confirm);
  card.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    ask.cancel();
  });
}
