import { t } from "../../i18n";
import type { RunClock } from "./cards-progress";

/** A note header narrower than this can not hold the whole line of a run beside its buttons. */
export const RUN_LINE_WIDTH = 640;
/**
 * The time of a run whose line stands outside the map (a window, a note, a message, the chat), beside its words: 「・0:42」, or with
 * `since` 「，4 秒前有進展」. Of its own element, hidden from screen readers, because it changes every second; it ends with its line.
 * The lines on the map use `ResearchStageClock.showRun`.
 */
export function showRunTime(after: HTMLElement, clock: RunClock, since = false): void {
  const text = (): string =>
    since ? t("ui.run_progress_line_0_1", "", clock.since()) : t("ui.aim_stage_with_elapsed_0_1", "", clock.words());
  const el = after.createSpan({ cls: "vam-run-clock", attr: { "aria-hidden": "true" } });
  // 「・9:59」 is one piece: a narrow window breaks the line before the word in front of it, never inside.
  const time = el.createSpan("vam-run-time");
  const rest = el.createSpan();
  const show = (): void => {
    const [, head = "", tail = ""] = /^(\D{0,3}\d+:\d\d)?([^]*)$/.exec(text()) ?? [];
    time.setText(head);
    rest.setText(tail);
  };
  show();
  const tick = (): void => {
    window.setTimeout(() => {
      if (!el.isConnected) return;
      show();
      tick();
    }, 1000);
  };
  tick();
}
