import { t } from "../../i18n";
import type { StageWords } from "./chat-live-stage";
import type { MapChatStage } from "./map-chat-types";

export interface ChatStageLineHost {
  stage(): { kind: MapChatStage; since: number } | null;
  /** The reply has text already: the line is small. */
  replied(): boolean;
  now(): number;
  /** "Resend" was pressed; the button leaves with the notice. */
  resent(): void;
}

/** The words of the running turn: its stage, the model, the seconds and the slow notice, changed in place. */
export class ChatStageLine {
  /** The label of the model the running turn was sent with (read once when the turn begins, so a switch mid-turn does not change it). */
  private model = "";
  /** What the work behind the running turn says of itself, in place of the turn's own stage (see {@link say}). */
  private words: (() => StageWords | null) | null = null;
  /** Where an open record names the stage of now. */
  nowEl: HTMLElement | null = null;
  /** The stage line inside the AI bubble, with the two texts that change. */
  els: { box: HTMLElement; label: HTMLElement; elapsed: HTMLElement; slow: HTMLElement | null } | null = null;
  /** The slow notice of the running turn (no model event for a long while) and what its button does. Null when not shown. */
  slow: { text: string; resend: () => void } | null = null;
  constructor(private readonly host: ChatStageLineHost) {}

  begin(model: string): void {
    this.model = model;
    this.words = null;
    this.slow = null;
  }
  end(): void {
    this.words = null;
    this.nowEl = null;
    this.slow = null;
    this.els = null;
  }
  /** The running turn is the work of a card: `words` says what the card shows, or null for the turn's own stage. */
  say(words: () => StageWords | null): void {
    if (this.host.stage()) this.words = words;
  }
  /** The stage name, with the model that does the work after it; applying a plan is local work and names none. */
  label(kind: MapChatStage): string {
    const own = kind === "waiting" || kind === "writing" ? this.words?.() : null;
    if (own) return own.text;
    const name = t(`ui.map_chat_stage_${kind}`);
    return kind === "applying" || kind === "consent" || !this.model
      ? name
      : t("ui.progress_stage_with_model_0_1", name, this.model);
  }
  elapsed(since = this.host.stage()?.since): string {
    const seconds = since === undefined ? 0 : Math.max(0, Math.round((this.host.now() - since) / 1000));
    return t("ui.map_chat_stage_elapsed_0", `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
  }
  tick(): void {
    this.els?.elapsed.setText(this.elapsed());
  }
  /** The work behind the turn moved. */
  moved(): void {
    if (this.words) this.paint();
  }
  /** Rewrites the texts of the stage line that is on screen (never the row), and shrinks it once the reply has text. */
  paint(): void {
    const { els } = this;
    const stage = this.host.stage();
    if (!els || !stage) return;
    const label = this.label(stage.kind);
    els.label.setText(label);
    if (this.nowEl?.isConnected) this.nowEl.setText(label);
    els.elapsed.setText(this.elapsed());
    els.box.toggleClass("is-compact", this.host.replied());
    const work = this.words?.();
    // The card speaks its own slow notice once; here it only shows.
    if (work?.slow) this.slow ??= { text: t("ui.research_slow_waiting"), resend: () => this.words?.()?.resend?.() };
    else if (work) this.slow = null;
    this.paintSlow();
  }
  /** Shows or removes the slow notice inside the stage line (a rebuilt row calls this too, so the notice survives a repaint). */
  paintSlow(): void {
    const { els } = this;
    if (!els) return;
    const slow = this.host.stage() ? this.slow : null;
    if (!slow) {
      els.slow?.remove();
      els.slow = null;
      return;
    }
    // Already on screen for this notice.
    if (els.slow) return;
    const notice = els.box.createDiv({ cls: "vam-map-chat-progress-slow" });
    notice.createSpan({ cls: "vam-map-chat-progress-slow-text", text: slow.text });
    const button = notice.createEl("button", {
      cls: "vam-map-chat-progress-resend",
      text: t("ui.map_chat_resend"),
      attr: { type: "button" }
    });
    button.addEventListener("click", () => {
      this.slow?.resend();
      this.host.resent();
    });
    els.slow = notice;
  }
}
