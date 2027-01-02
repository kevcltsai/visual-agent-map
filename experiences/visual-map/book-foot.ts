import { t, type TranslationKey } from "../../i18n";
import type { BookProgressModel, StageCell } from "../../core/book-pipeline/progress";

/**
 * "About N minutes left" from seconds, rounded to the minute; under half a minute it says "under 1 minute". `forYou`: the stretch ends
 * at a stop that waits for the owner, so it says when to come back.
 */
export function bookEtaText(seconds: number, forYou = false): string {
  const minutes = Math.round(seconds / 60);
  if (forYou) return minutes < 1 ? t("ui.book_eta_you_under_minute") : t("ui.book_eta_you_0", minutes);
  return minutes < 1 ? t("ui.book_eta_under_minute") : t("ui.book_eta_0", minutes);
}

/** "45% done": only lit lights count; the denominator is cards x 3 + the 3 whole-book jobs (the light count is not shown, owner 2026-12-09).
 * Shown only until the run ends, so it never reads 100% (owner 2026-12-22: 100% means nothing is left). */
export function bookFootText(model: BookProgressModel): string {
  const pct = model.denominator ? Math.min(99, Math.round((model.lit / model.denominator) * 100)) : 0;
  return t("ui.book_foot_0", pct);
}
/** Planning and the trial end at a stop for the owner. */
const FOR_YOU: readonly string[] = ["global", "plan", "chief", "trial"];
/** The track in three colours (plan, writing, proofread lit lights) and, once known, the time left under it. The percentage is for screen readers only (owner 2026-12-23: the stage row says how far it is). */
export function renderTrack(bar: HTMLElement, model: BookProgressModel): void {
  const track = bar.createDiv("vam-book-track");
  const foot = bookFootText(model);
  // Every light lit while the run still ends: not a full bar either.
  const total = Math.max(model.denominator, model.lit + 1);
  track.setAttr("role", "progressbar");
  track.setAttr("aria-label", t("ui.book_bar_label"));
  track.setAttr("aria-valuemin", "0");
  track.setAttr("aria-valuemax", String(total));
  track.setAttr("aria-valuenow", String(model.lit));
  track.setAttr("aria-valuetext", foot);
  for (const key of ["plan", "write", "proof"] as const) {
    const count = model.segments[key];
    if (!count) continue;
    track.createSpan({ cls: `vam-book-seg is-${key}` }).style.width = `${(count / total) * 100}%`;
  }
}
/** About how long it still takes. */
export function renderEta(
  line: HTMLElement,
  model: BookProgressModel,
  /** Keeps the line true between two repaints: `text` is asked again as time passes. */
  trackEta?: (element: HTMLElement, text: (seconds: number) => string) => void
): void {
  if (model.etaSeconds === undefined) return;
  const text = (seconds: number): string => bookEtaText(seconds, FOR_YOU.includes(model.say.code));
  const eta = line.createSpan({ cls: "vam-book-bar-eta", text: text(model.etaSeconds) });
  trackEta?.(eta, text);
}

export const CELL_KEY: Record<StageCell["key"], TranslationKey> = {
  plan: "ui.book_cell_plan",
  confirm: "ui.book_cell_confirm",
  trial: "ui.book_cell_trial",
  review: "ui.book_cell_review",
  write: "ui.book_cell_write",
  proof: "ui.book_cell_proof"
};
/** A stage cell's numbers in words ("6 in progress · 12/32", "30/32 · 2 need your look"); the plan cell says nothing once done. */
export function cellText(cell: StageCell): string {
  if (cell.state === "skip") return t("ui.book_cell_skip");
  if (!cell.total || cell.state === "off" || cell.state === "wait") return "";
  if (cell.bookLeft) return t(cell.key === "plan" ? "ui.book_cell_chief_left" : "ui.book_cell_book_left");
  if (cell.state === "warn") return t("ui.book_cell_warn_0_1_2", cell.done, cell.total, cell.warn);
  if (cell.running) return t("ui.book_cell_running_0_1_2", cell.running, cell.done, cell.total);
  if (cell.key === "plan" && cell.state === "on") return "";
  return t("ui.book_cell_done_0_1", cell.done, cell.total);
}
/** How far a stopped run got: its finished cards, or, once every card is finished, the proofreading that is left (never a full count: a card counts as finished before its AI proofread). */
export function stoppedText(model: BookProgressModel, settled: number, total: number, cards: boolean): string {
  if (total && settled === total && !model.jobs.bookProof.lit)
    return t(
      model.stages.some(cell => cell.key === "proof" && cell.bookLeft)
        ? "ui.book_cell_book_left"
        : "ui.book_stopped_proof_left"
    );
  return t(cards ? "ui.book_stopped_done_cards_0_1" : "ui.book_stopped_done_0_1", settled, total);
}
