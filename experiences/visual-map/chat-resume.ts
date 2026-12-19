import { setIcon } from "obsidian";
import { t } from "../../i18n";
import type { ResumeItem, ResumeSummary } from "../../core/map-chat-resume";
import { type MapChatResumePoint, type MapChatMessage, type MapChatHost } from "./map-chat-types";

/** What "where we left off" and "continue" need from the panel. */
export interface ChatResumeHost {
  built(): boolean;
  working(): boolean;
  /** The host's summary, or undefined when this host has none. */
  resumeSummarizer(): MapChatHost["resumeSummary"];
  /** The host's "continue the chain", or undefined when this host cannot. */
  resumer(): MapChatHost["resumeChain"];
  topicTitle(id: string): string | null;
  locateTopic(id: string): boolean | undefined;
  makeInert(control: HTMLElement): void;
  handOffFocus(start: () => void): void;
}

/** The "where we left off" summary and the "continue" row of an interrupted chain. */
export class ChatResume {
  constructor(private readonly host: ChatResumeHost) {}
  /** "New conversation": clears the panel and tells the view to start a new record. Nothing happens while a turn runs (Stop first). */
  // ---- resume summary (P4.8): local, read only; never a message, never recorded -----------------------------------------------

  renderResumeButton(): void {
    if (!this.resumeOpenEl) return;
    this.resumeOpenEl.empty();
    this.resumeOpenEl.createSpan({ cls: "vam-map-chat-head-item-text", text: t("ui.map_chat_resume_open") });
  }
  async openResume(): Promise<void> {
    const summarize = this.host.resumeSummarizer();
    if (!summarize) return;
    const seq = ++this.resumeSummarySeq;
    let summary: ResumeSummary;
    try {
      summary = await summarize();
    } catch {
      summary = { state: "failed", items: [] };
    }
    if (seq !== this.resumeSummarySeq || !this.host.built()) return;
    this.resumeSummaryShown = summary;
    this.renderResume();
  }
  closeResume(): void {
    this.resumeSummarySeq++;
    this.resumeSummaryShown = null;
    if (this.resumeEl) {
      this.resumeEl.empty();
      this.resumeEl.hidden = true;
    }
  }
  private resumeLabel(item: ResumeItem): string {
    const title = item.subject;
    switch (item.kind) {
      case "research":
        return item.total && item.total > 0
          ? t("ui.map_chat_resume_research_batch_0_1_2", title, String(item.done ?? 0), String(item.total))
          : t("ui.map_chat_resume_research_0", title);
      case "unfinished":
        return t("ui.map_chat_resume_unfinished_0", title);
      case "remaining":
        return t("ui.map_chat_resume_remaining_0", title);
      case "stopped":
        return t("ui.map_chat_resume_stopped_0", title);
      default:
        return t("ui.map_chat_resume_recent_0", title);
    }
  }
  renderResume(): void {
    const box = this.resumeEl;
    const summary = this.resumeSummaryShown;
    if (!box || !summary) return;
    box.empty();
    box.hidden = false;
    box.setAttr("aria-label", t("ui.map_chat_resume_title"));
    const head = box.createDiv("vam-map-chat-resume-head");
    head.createSpan({ cls: "vam-map-chat-resume-title", text: t("ui.map_chat_resume_title") });
    const close = head.createEl("button", {
      cls: "vam-map-chat-resume-close clickable-icon",
      attr: { type: "button", "aria-label": t("ui.map_chat_resume_close") }
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.closeResume());
    if (summary.state !== "items" || !summary.items.length) {
      const text = t(summary.state === "failed" ? "ui.map_chat_resume_failed" : "ui.map_chat_resume_empty");
      box.createDiv({ cls: "vam-map-chat-resume-empty", text });
      return;
    }
    box.createDiv({ cls: "vam-map-chat-resume-note", text: t("ui.map_chat_resume_note") });
    const list = box.createEl("ul", { cls: "vam-map-chat-resume-list" });
    for (const item of summary.items) {
      const row = list.createEl("li", { cls: `vam-map-chat-resume-item is-${item.kind}` });
      row.createSpan({ cls: "vam-map-chat-resume-text", text: this.resumeLabel(item) });
      const detail = row.createDiv({
        cls: "vam-map-chat-resume-record",
        text: t("ui.map_chat_resume_record_0_1_2", item.recordId, String(item.turn), item.at)
      });
      detail.hidden = true;
      if (item.nodeId && this.host.topicTitle(item.nodeId) === null) {
        // The card was deleted: nothing to focus, and the item says so instead of pointing at nothing.
        row.createSpan({ cls: "vam-map-chat-resume-gone", text: t("ui.map_chat_resume_unlocatable") });
        continue;
      }
      const locate = row.createEl("button", {
        cls: "vam-map-chat-resume-locate",
        text: t("ui.map_chat_resume_locate"),
        attr: { type: "button" }
      });
      locate.addEventListener("click", () => {
        // A card: centre it. No card in the item: the record it came from is shown under it.
        if (item.nodeId && this.host.locateTopic(item.nodeId) !== false) return;
        detail.hidden = !detail.hidden;
      });
    }
  }
  /** A batch the chat started that was cut or is running shows its own box first; the resume box waits for it. */
  resumeShown(message: MapChatMessage): boolean {
    if (!message.resume) return false;
    const batch = message.batch;
    return !(batch && ((batch.restored && !batch.ended) || batch.running));
  }
  /** What an interrupted chain says and the one button that goes on with the next round. */
  buildResume(row: HTMLElement, message: MapChatMessage, point: MapChatResumePoint, actions: HTMLElement): void {
    const box = row.createDiv({
      cls: "vam-map-chat-batch vam-map-chat-resume",
      attr: { role: "status", tabindex: "-1" }
    });
    if (point.reason === null)
      box.createDiv({
        cls: "vam-map-chat-batch-title",
        text: t("ui.map_chat_chain_interrupted_0_1", point.stoppedRound, point.maxRounds)
      });
    if (point.remaining.trim())
      box.createDiv({ cls: "vam-map-chat-batch-left", text: t("ui.map_chat_chain_left_0", point.remaining) });
    const run = actions.createEl("button", {
      cls: "vam-map-chat-batch-rerun vam-map-chat-resume-run",
      text: t("ui.map_chat_chain_resume_0", point.round),
      attr: { type: "button" }
    });
    run.disabled = this.host.working();
    const resumeChain = this.host.resumer();
    if (!resumeChain) this.host.makeInert(run);
    else run.addEventListener("click", () => this.host.handOffFocus(() => resumeChain(message)));
  }
  resumeOpenEl: HTMLButtonElement | null = null;
  resumeEl: HTMLElement | null = null;
  /** The summary shown now (rebuilt in place after a language change); null while it is closed. */
  private resumeSummaryShown: ResumeSummary | null = null;
  /** Counts the presses and resets, so an answer that comes late is not shown after the panel moved on. */
  private resumeSummarySeq = 0;
  /** The "where we left off" item of the ⋯ menu. */
  buildOpenKey(menu: HTMLElement, onPick: () => void): void {
    this.resumeOpenEl = menu.createEl("button", {
      cls: "vam-map-chat-resume-open",
      attr: { type: "button", role: "menuitem", tabindex: "-1" }
    });
    this.resumeOpenEl.addEventListener("click", onPick);
    this.renderResumeButton();
  }
  /** Where the summary is shown, above the message box. */
  build(form: HTMLElement): void {
    this.resumeEl = form.createDiv({ cls: "vam-map-chat-resume", attr: { role: "region" } });
    this.resumeEl.hidden = true;
  }
}
