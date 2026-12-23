import { setIcon } from "obsidian";
import { renderChatMarkdown } from "../../core/map-chat-render";
import type { RestoredTopicTurn } from "../../core/topic-chat-records";
import { t } from "../../i18n";
import type { MapChatHost } from "./map-chat-types";

/** What the earlier chats of a card need from the chat window's host. */
type ChatCardHistoryHost = Pick<MapChatHost, "selectedIds" | "topicTitle" | "cardHistory">;

/** One line above the message field when the selected card has a saved chat of its own; it opens the chat to read, nothing in it runs. */
export class ChatCardHistory {
  private el: HTMLElement | null = null;
  private shown: { id: string; turns: readonly RestoredTopicTurn[]; open: boolean } | null = null;
  /** Counts look-ups: a slow answer for a card that is no longer selected is dropped. */
  private look = 0;

  constructor(private readonly host: () => ChatCardHistoryHost) {}

  build(parent: HTMLElement): void {
    this.el = parent.createDiv({ cls: "vam-map-chat-history" });
    this.render();
    this.refresh();
  }

  /** The selection changed, or a card's work ended: looks again whether the one selected card has a saved chat. */
  refresh(): void {
    const read = this.host().cardHistory;
    if (!this.el || !read) return;
    const look = ++this.look;
    const ids = this.host().selectedIds();
    const id = ids.length === 1 ? ids[0] : null;
    if (this.shown && this.shown.id !== id) {
      this.shown = null;
      this.render();
    }
    if (id === null) return;
    void read(id)
      .catch((): readonly RestoredTopicTurn[] => [])
      .then(turns => {
        if (look !== this.look) return;
        this.shown = turns.length ? { id, turns, open: this.shown?.open ?? false } : null;
        this.keepingLogEnd(() => this.render());
      });
  }
  /** This line takes its height from the conversation above it: one that was at its end stays there, with the last reply's buttons. */
  private keepingLogEnd(draw: () => void): void {
    const log = this.el?.ownerDocument?.contains(this.el)
      ? this.el.closest(".vam-map-chat")?.querySelector<HTMLElement>(".vam-map-chat-log")
      : null;
    const atEnd = !!log && log.scrollHeight - log.scrollTop - log.clientHeight <= 8;
    draw();
    if (log && atEnd) log.scrollTop = log.scrollHeight;
  }

  private setOpen(open: boolean): void {
    if (!this.shown) return;
    this.shown.open = open;
    this.render();
    this.el?.querySelector<HTMLElement>("button")?.focus();
  }

  render(): void {
    const el = this.el;
    if (!el) return;
    el.empty();
    const shown = this.shown;
    el.hidden = !shown;
    if (!shown) return;
    if (!shown.open) {
      const open = el.createEl("button", {
        cls: "vam-map-chat-history-open",
        text: t("ui.card_history_open"),
        attr: { type: "button", "aria-expanded": "false" }
      });
      open.addEventListener("click", () => this.setOpen(true));
      return;
    }
    const title = t("ui.card_history_title_0", this.host().topicTitle(shown.id) ?? "");
    const box = el.createDiv({ cls: "vam-map-chat-resume", attr: { role: "region", "aria-label": title } });
    const head = box.createDiv("vam-map-chat-resume-head");
    head.createSpan({ cls: "vam-map-chat-resume-title", text: title });
    const close = head.createEl("button", {
      cls: "vam-map-chat-resume-close clickable-icon",
      attr: { type: "button", "aria-label": t("ui.close") }
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.setOpen(false));
    const log = box.createDiv({ cls: "vam-map-chat-history-log", attr: { tabindex: "0" } });
    for (const turn of shown.turns) {
      const who =
        turn.kind === "ask" ? t("ui.map_chat_role_you") : t("ui.topic_chat_you_0", t(`ui.topic_chat_${turn.kind}`));
      log.createDiv({ cls: "vam-map-chat-history-who", text: who });
      log.createDiv({ cls: "vam-map-chat-history-text", text: [turn.message, ...turn.steers].join("\n") });
      log.createDiv({ cls: "vam-map-chat-history-who", text: t("ui.map_chat_role_ai") });
      const reply = log.createDiv({ cls: "vam-map-chat-history-text" });
      if (turn.result && turn.kind === "ask")
        renderChatMarkdown(reply, turn.result.text, t("ui.map_chat_overflow_note"));
      else reply.setText(turn.result?.text ?? t("ui.topic_chat_result_unknown"));
    }
  }
}
