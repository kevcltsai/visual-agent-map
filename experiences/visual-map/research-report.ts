import { t } from "../../i18n";
import { type ChatResearchOutcome } from "./map-chat-chain-run";

/**
 * Why a card of the trees a run was for was not written. "filled": it has content no web page stands behind. "final": a final question is worked out from the others. "vague": its
 * title names no subject, so the AI had nothing to say about it. "changed": its note changed while it was being written. "nothing": no researched card below it
 * to write it from. "stopped": the user stopped this card while the run went on. "left": the run ended before it came to it.
 * Of 全部改寫: "empty": its original has no text; "same": its text is up to date; "edited": its text is the user's; "lacking": it cannot be told without facts that need research.
 */
export type SkipReason =
  | "researched"
  | "filled"
  | "final"
  | "locked"
  | "busy"
  | "vague"
  | "nothing"
  | "changed"
  | "stopped"
  | "left"
  | "empty"
  | "same"
  | "edited"
  | "lacking";
const REASONS: readonly SkipReason[] = [
  "researched",
  "filled",
  "final",
  "locked",
  "busy",
  "vague",
  "nothing",
  "changed",
  "stopped",
  "left",
  "empty",
  "same",
  "edited",
  "lacking"
];

/**
 * The reasons that happened in this run with how many cards each, adding up to `skipped`: cards without a known reason are the ones
 * the run did not come to. "" when nothing was skipped.
 */
export function skippedWhy(reasons: Iterable<SkipReason>, skipped: number): string {
  const counts = new Map<SkipReason, number>();
  let left = skipped;
  for (const reason of reasons) {
    if (left <= 0) break;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
    left--;
  }
  if (left > 0) counts.set("left", (counts.get("left") ?? 0) + left);
  if (!counts.size) return "";
  const parts = REASONS.filter(reason => counts.has(reason)).map(reason =>
    t(`ui.research_skip_${reason}_0`, counts.get(reason)!)
  );
  return t("ui.research_skipped_why_0", parts.join(t("ui.list_separator")));
}

/** The cards the user stopped one by one; none when the whole run was stopped (its cards are the ones it did not come to). */
export function stoppedAlone(outcome: ChatResearchOutcome): string[] {
  if (outcome.kind !== "settled" || outcome.stopped) return [];
  return (outcome.topics ?? []).filter(topic => topic.status === "stopped").map(topic => topic.id);
}

/** Most failed cards a message names. */
const FAILED_NAMED = 3;
/** Which cards failed, by name: the first few and how many there are. "" when none failed or no name is known. */
export function failedCards(titles: readonly string[], failed = titles.length): string {
  if (!titles.length || !failed) return "";
  const names = titles.slice(0, FAILED_NAMED).join(t("ui.list_separator"));
  return failed > Math.min(titles.length, FAILED_NAMED)
    ? t("ui.research_failed_cards_0_1", names, failed)
    : t("ui.research_failed_cards_0", names);
}

/**
 * The end of a stopped run's message: why the other cards were left, that the finished ones are saved, and that the ones the run
 * did not come to are as they were.
 */
export function stoppedWhy(done: number, reasons: readonly SkipReason[], skipped: number): string {
  const left = Math.max(0, skipped - reasons.filter(reason => reason !== "left").length);
  return [
    left < skipped ? skippedWhy(reasons, skipped) : "",
    done ? t("ui.research_stopped_saved_0", done) : "",
    left ? t("ui.research_stopped_untouched_0", left) : ""
  ]
    .filter(Boolean)
    .join(" ");
}

/** The cards that hold a text now: what a research of them replaces is the user's to take back. */
export function cardsWithText(notes: ReadonlyMap<string, { detail?: string }>, ids: Iterable<string>): Set<string> {
  return new Set([...ids].filter(id => notes.get(id)?.detail?.trim()));
}

/** That the text a research replaced can come back; "" when it only filled empty cards. `each`: every card is an undo step of its own. */
export function oldTextNote(replaced: number, each: boolean): string {
  if (!replaced) return "";
  return t(each && replaced > 1 ? "ui.old_text_undo_each" : "ui.old_text_undo");
}

/** What to do about failed cards: `again`, the sentence of a run that does only what is left on another press; or research them alone. */
export function failedNext(failed: number, again?: string): string {
  if (!failed) return "";
  return again ?? t(failed === 1 ? "ui.failed_next_select_one" : "ui.failed_next_select");
}

/** The counts of a run in one sentence, only those that are not zero (a row of zeros hides the one that matters). */
export function runCounts(run: {
  name: string;
  stopped: boolean;
  total: number;
  done: number;
  kept: number;
  skipped: number;
  failed: number;
}): string {
  const counts = [
    run.done || !(run.kept || run.skipped || run.failed) ? t("ui.run_count_updated_0", run.done) : "",
    run.kept ? t("ui.run_count_kept_0", run.kept) : "",
    run.skipped ? t("ui.run_count_skipped_0", run.skipped) : "",
    run.failed ? t("ui.run_count_failed_0", run.failed) : ""
  ].filter(Boolean);
  return t(
    run.stopped ? "ui.run_stopped_0_1_2" : "ui.run_finished_0_1_2",
    run.name,
    run.total,
    counts.join(t("ui.list_separator"))
  );
}

/**
 * How a run over whole trees ended, in the one form every such run uses (updated, the user's own kept, skipped, failed): the counts
 * add up to every card of the trees (`total`), the kept ones are named only when there are any, and only the reasons that happened
 * are told.
 */
export function runReport(input: {
  name: string;
  stopped: boolean;
  total: number;
  /** The cards written. */
  done: number;
  /** The cards whose own summary the user wrote stayed (the rest of them was written); not among `done`. */
  kept?: number;
  failed: number;
  /** The titles of the failed cards, as far as they are known. */
  failedTitles?: readonly string[];
  /** What to press, for a run that does only what is left on another press; without it the failed cards are selected and researched again. */
  again?: string;
  /** One for each skipped card whose reason is known. */
  reasons: Iterable<SkipReason>;
}): string {
  const kept = input.kept ?? 0;
  const reasons = [...input.reasons];
  const skipped = Math.max(0, input.total - input.done - kept - input.failed);
  const all = input.done + kept + skipped + input.failed;
  return [
    runCounts({
      name: input.name,
      stopped: input.stopped,
      total: all,
      done: input.done,
      kept,
      skipped,
      failed: input.failed
    }),
    failedCards(input.failedTitles ?? [], input.failed),
    input.stopped ? stoppedWhy(input.done + kept, reasons, skipped) : skippedWhy(reasons, skipped),
    reasons.includes("filled") ? t("ui.research_filled_next") : "",
    failedNext(input.failed, input.again)
  ]
    .filter(Boolean)
    .join(" ");
}
