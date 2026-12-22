import { t } from "../../i18n";
import type { BookProgressModel } from "../../core/book-pipeline/progress";

/** "About N minutes left" from seconds, rounded to the minute; under half a minute it says "under 1 minute". */
export function bookEtaText(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 1 ? t("ui.book_eta_under_minute") : t("ui.book_eta_0", minutes);
}

/** "45% done": only lit lights count; the denominator is cards x 3 + the 3 whole-book jobs (the light count is not shown, owner 2026-12-09).
 * Shown only until the run ends, so it never reads 100% (owner 2026-12-22: 100% means nothing is left). */
export function bookFootText(model: BookProgressModel): string {
  const pct = model.denominator ? Math.min(99, Math.round((model.lit / model.denominator) * 100)) : 0;
  return t("ui.book_foot_0", pct);
}
/** The track in three colours (plan, writing, proofread lit lights) and its foot: percentage, and the time left once known. */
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
  const row = bar.createDiv("vam-book-foot");
  row.createSpan({ cls: "vam-book-foot-pct", text: foot });
  // "About N minutes left" only when the runner has a real speed (ETA_MIN_CARDS finished cards); no number is made up.
  if (model.etaSeconds !== undefined) row.createSpan({ cls: "vam-book-bar-eta", text: bookEtaText(model.etaSeconds) });
}
