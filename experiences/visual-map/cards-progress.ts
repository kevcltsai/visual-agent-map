import { t } from "../../i18n";

/** How often a run looks whether the chat is done and whether its map is still open. */
export const IDLE_CHECK_MS = 500;
/** After this long without a result the screen says so: longer than a step takes that goes well. */
export const QUIET_MS = 120_000;

/** What is said after a long silence, or null before. `steps`: results come in between, so their absence means something. */
export function quietWords(quietMs: number, steps: boolean): string | null {
  if (quietMs < QUIET_MS) return null;
  return steps ? t("ui.map_chat_covers_quiet_0", Math.floor(quietMs / 60_000)) : t("ui.research_slow_waiting");
}

/**
 * What a run that is known by its own words (a count, a stage) says of its time. "groups": results come in between, so a long silence may
 * mean it is stuck. "group": all of it is one call. "one": also one call, and without a count, so the time stays beside the sentence.
 */
export type RunKind = "groups" | "group" | "one";
export class RunClock {
  private readonly startedAt = Date.now();
  private movedAt = this.startedAt;
  private results = false;
  constructor(public kind: RunKind) {}
  /** A result came back; a call sent, a failure or a redraw is none. */
  moved(): void {
    this.movedAt = Date.now();
    this.results = true;
  }
  /** What is said after a long silence, or null. */
  quiet(now = Date.now()): string | null {
    return quietWords(now - this.movedAt, this.kind === "groups");
  }
  words(now = Date.now()): string {
    const quiet = this.quiet(now);
    const time = minutes(now - this.startedAt);
    if (quiet === null) return time;
    return this.kind === "one" ? t("ui.aim_stage_with_elapsed_0_1", time, quiet) : quiet;
  }
  /** For a run with a line of its own: how long ago something came back. */
  since(now = Date.now()): string {
    const seconds = Math.max(0, Math.round((now - this.movedAt) / 1000));
    return this.quiet(now) ?? t(this.results ? "ui.run_progress_moved_0" : "ui.run_progress_started_0", seconds);
  }
  /** The same where there is room for a few words only: a button, which has the sentence in its tooltip. */
  brief(now = Date.now()): string {
    return this.kind === "groups" && this.quiet(now) !== null ? t("ui.run_progress_stuck_short") : this.words(now);
  }
}
/** "1:23", rounded as every clock on the map. */
export function minutes(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** How far a run over many cards is. Only a finished group of cards starts the seconds anew, never a call sent, a failure or a redraw. */
export class CardsProgress {
  private readonly startedAt = Date.now();
  private movedAt: number | null = null;
  /** How many cards are asked; 0 while they are still being read. */
  total = 0;
  private done = 0;
  /** The cards go to the AI in more than one group. */
  private groups = false;
  private waiting = 0;
  /** `changed`: the words are other ones now, before the next second. */
  constructor(private readonly changed: () => void) {}

  /** The cards are read: so many are asked about. */
  asks(total: number, groups: number): void {
    this.total = total;
    this.groups = groups > 1;
    this.changed();
  }
  /** These cards were answered, and written or found to need nothing. */
  finished(cards: number): void {
    if (!cards) return;
    this.done += cards;
    this.movedAt = Date.now();
    this.changed();
  }
  /**
   * Writes an answer once the chat is done: what it says was asked about the cards as they are. `save` gives null when the chat began
   * again before its turn came. Null: the run ended first.
   */
  async afterChat<T>(chatBusy: () => boolean, alive: () => boolean, save: () => Promise<T | null>): Promise<T | null> {
    let waits = false;
    try {
      while (alive()) {
        if (chatBusy()) {
          if (!waits) {
            waits = true;
            this.waiting++;
            this.changed();
          }
          await new Promise(resolve => window.setTimeout(resolve, IDLE_CHECK_MS));
          continue;
        }
        const saved = await save();
        if (saved !== null) return saved;
      }
      return null;
    } finally {
      if (waits) this.waiting--;
    }
  }
  words(now = Date.now()): string {
    const quiet = Math.max(0, now - (this.movedAt ?? this.startedAt));
    // Rounded, as the other clocks: the line is drawn once a second, so a second cut off would stand for almost two.
    const seconds = Math.round(quiet / 1000);
    if (!this.total) return t("ui.run_progress_reading_0", seconds);
    const how = this.waiting
      ? t("ui.run_progress_chat_first")
      : (quietWords(quiet, this.groups) ??
        t(this.movedAt === null ? "ui.run_progress_started_0" : "ui.run_progress_moved_0", seconds));
    return t("ui.run_progress_count_0_1_2", this.done, this.total, how);
  }
}
