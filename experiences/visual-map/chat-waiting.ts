import { t } from "../../i18n";
import { type MapChatChainWaiting } from "../../core/map-chat-chain";

/** What the waiting row of a continuation needs from the panel. */
export interface ChatChainWaitHost {
  built(): boolean;
  clockNow(): number;
  startTimer(tick: () => void): void;
  cancelTimer(): void;
  renderLog(): void;
  renderBusy(): void;
  announce(text: string): void;
}

/** The wait for the research and expansions of a continuation: its state, its row and its clock. */
export class ChatChainWait {
  constructor(private readonly host: ChatChainWaitHost) {}
  /**
   * The chain waits for the research and expands it started (null: it does not). The row under the last reply says how far they are
   * and what is left; the field takes a message (sending takes over) and Stop ends the wait and the work. The reader hears the wait
   * once when it begins; the seconds are never read.
   */
  setChainWaiting(state: MapChatChainWaiting | null, remaining = ""): void {
    const was = this.chainWaitingState !== null;
    this.chainWaitingState = state ? { ...state, kinds: [...state.kinds] } : null;
    this.chainWaitingLeft = state ? remaining : "";
    if (state && !was) {
      this.chainWaitingSince = this.host.clockNow();
      this.startWaitTimer();
    } else if (!state) this.stopWaitTimer();
    this.host.renderLog();
    this.paintWait();
    this.host.renderBusy();
    if (state && !was) this.host.announce(t("ui.map_chat_chain_wait_live_0", this.waitWord(state)));
  }
  /** What the chain waits for now, or null. */
  get chainWaiting(): MapChatChainWaiting | null {
    return this.chainWaitingState;
  }
  waitWord(state: MapChatChainWaiting): string {
    if (state.kinds.includes("integrate")) return t("ui.map_chat_chain_kind_integrate");
    const research = state.kinds.includes("research");
    const expand = state.kinds.includes("expand");
    return t(
      research && expand
        ? "ui.map_chat_chain_kind_both"
        : expand
          ? "ui.map_chat_chain_kind_expand"
          : "ui.map_chat_chain_kind_research"
    );
  }
  private startWaitTimer(): void {
    if (!this.host.built()) return;
    this.host.startTimer(() => this.paintWait());
  }
  stopWaitTimer(): void {
    this.host.cancelTimer();
    this.chainWaitingEls = null;
  }
  /** Rewrites the two texts of the waiting row that is on screen (never the row). */
  private paintWait(): void {
    const els = this.chainWaitingEls;
    const state = this.chainWaitingState;
    if (!els || !state) return;
    // The label sits in a live region: rewriting the same text every second can be read out again, so only a change is written.
    const label = state.failed
      ? t("ui.map_chat_chain_wait_label_failed_0_1_2_3", this.waitWord(state), state.settled, state.total, state.failed)
      : t("ui.map_chat_chain_wait_label_0_1_2", this.waitWord(state), state.settled, state.total);
    if (els.label.textContent !== label) els.label.setText(label);
    const seconds = Math.max(0, Math.round((this.host.clockNow() - this.chainWaitingSince) / 1000));
    els.elapsed.setText(
      t("ui.map_chat_stage_elapsed_0", `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`)
    );
  }

  /** The waiting row of a continuation: how far the research and expansions are, the time (hidden from readers), and what is left. */
  buildChainWait(row: HTMLElement): void {
    const box = row.createDiv({ cls: "vam-map-chat-chain-wait", attr: { role: "status" } });
    const line = box.createDiv("vam-map-chat-chain-wait-line");
    const label = line.createSpan({ cls: "vam-map-chat-chain-wait-label" });
    const elapsed = line.createSpan({ cls: "vam-map-chat-chain-wait-elapsed" });
    elapsed.setAttr("aria-hidden", "true");
    line.createSpan({
      cls: "vam-map-chat-chain-wait-tail",
      text: t("ui.map_chat_stage_elapsed_0", t("ui.map_chat_chain_wait_tail"))
    });
    if (this.chainWaitingLeft.trim())
      box.createDiv({
        cls: "vam-map-chat-chain-wait-left",
        text: t("ui.map_chat_chain_left_0", this.chainWaitingLeft)
      });
    this.chainWaitingEls = { label, elapsed };
    this.paintWait();
  }
  chainWaitingState: MapChatChainWaiting | null = null;
  /** What the continuation still has to do, as the waiting row says it. */
  chainWaitingLeft = "";
  /** When the wait began (the seconds count from there) and the two texts that change. */
  private chainWaitingSince = 0;
  private chainWaitingEls: { label: HTMLElement; elapsed: HTMLElement } | null = null;
  /** Nothing is waited for any more (no repaint: the caller paints). */
  reset(): void {
    this.chainWaitingState = null;
    this.chainWaitingLeft = "";
    this.stopWaitTimer();
  }
}
