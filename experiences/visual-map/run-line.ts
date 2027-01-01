import { t } from "../../i18n";
import type { RunClock } from "./cards-progress";

/**
 * The time of a run whose line stands outside the map (a message, a window), beside its words: 「・0:42」. Of its own element, hidden from screen readers, because it changes every second; it ends with its line.
 * The lines on the map use `ResearchStageClock.showRun`.
 */
export function showRunTime(after: HTMLElement, clock: RunClock): void {
  const text = (): string => t("ui.aim_stage_with_elapsed_0_1", "", clock.words());
  const el = after.createSpan({ cls: "vam-run-clock", text: text(), attr: { "aria-hidden": "true" } });
  const tick = (): void => {
    window.setTimeout(() => {
      if (!el.isConnected) return;
      el.setText(text());
      tick();
    }, 1000);
  };
  tick();
}
