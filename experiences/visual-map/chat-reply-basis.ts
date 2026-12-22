import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { summarizeBasis, type BasisSummaryEntry, type ReplyBasis } from "../../core/map-chat-basis";
import { type MapChatSteer, type MapChatMessage, type MapChatReplyUndoState, clip } from "./map-chat-types";

/** What the parts of a reply need from the panel. */
export interface ChatReplyBasisHost {
  replyUndoState(token: object): MapChatReplyUndoState | undefined;
  /** Undoes the reply; undefined when this host cannot. */
  undoReply(token: object): Promise<"undone" | "later"> | undefined;
  refreshReplyUndo(): void;
}

/** The small parts of a reply: what it was built from, its follow-ups, its undo, and the controls that are no longer valid. */
export class ChatReplyBasis {
  constructor(private readonly host: ChatReplyBasisHost) {}

  /**
   * The line under an answer: the notes and research the program gave the round to read, then "inference" (what the answer adds
   * beyond them, or all of it when nothing was read). The model's own claims of reading are never shown here.
   */
  buildReplyBasis(row: HTMLElement, basis: ReplyBasis): void {
    const line = row.createDiv({ cls: "vam-map-chat-reply-basis" });
    const tag = (cls: string, text: string): void =>
      void line.createSpan({ cls: `vam-map-chat-reply-basis-tag ${cls}`, text });
    if (basis.notes)
      tag(
        "is-read",
        basis.notes === 1 ? t("ui.map_chat_reply_basis_note_one") : t("ui.map_chat_reply_basis_notes_0", basis.notes)
      );
    if (basis.research) tag("is-read", t("ui.map_chat_reply_basis_research"));
    tag("is-inference", t("ui.map_chat_reply_basis_inference"));
  }

  /**
   * What the results were built from, gathered under them (so a folded list still shows it) and then the research notes the round
   * left unread. Plain text only (titles are untrusted); "read", never "checked". The program decides it, not the model.
   */
  buildBasis(row: HTMLElement, message: MapChatMessage): void {
    // The basis is in the record of the task; a note the AI could not read is an exception and always shows here:
    // the unread research notes, and a card built from its title only.
    const lines = message.written?.gone ? [] : message.lines;
    const all = summarizeBasis(lines.flatMap(line => (line.basis ? [line.basis] : [])));
    const entries = all.filter(entry => entry.kind === "outline_only");
    const unread = message.unread ?? [];
    if (!entries.length && !unread.length) return;
    const box = row.createDiv({ cls: "vam-map-chat-basis" });
    for (const entry of entries) this.buildBasisEntry(box.createDiv("vam-map-chat-basis-line"), entry);
    for (const item of unread)
      box.createDiv({
        cls: "vam-map-chat-basis-line is-unread",
        text: t(
          item.oversize ? "ui.map_chat_research_oversize_0" : "ui.map_chat_research_deferred_0",
          clip(item.title, 60)
        )
      });
  }
  buildBasisEntry(line: HTMLElement, entry: BasisSummaryEntry): void {
    const quoted = (titles: string[]): string =>
      titles.map(title => t("ui.map_chat_basis_quote_0", title)).join(t("ui.map_chat_basis_title_separator"));
    if (entry.kind === "outline_only") {
      // Said in words and in bold, never by colour: no note of this one was read.
      if (entry.type === "cards") {
        line.createEl("strong", { text: t("ui.map_chat_basis_title_only_0", entry.count) });
        line.createSpan({ text: t("ui.map_chat_basis_title_only_hint") });
      } else {
        line.createEl("strong", { text: t("ui.map_chat_basis_title_only") });
        if (entry.existingChildren > 0)
          line.createSpan({ text: t("ui.map_chat_basis_children_0", entry.existingChildren) });
      }
      return;
    }
    if (entry.type === "cards")
      line.setText(
        t(
          entry.kind === "research" ? "ui.map_chat_basis_research_0_1" : "ui.map_chat_basis_note_0_1",
          quoted(entry.titles),
          entry.count
        )
      );
    else
      line.setText(
        entry.existingChildren > 0
          ? t("ui.map_chat_basis_expand_0_1", quoted(entry.titles), entry.existingChildren)
          : t("ui.map_chat_basis_expand_0", quoted(entry.titles))
      );
  }

  /** "Undo this reply" under an "apply directly" reply. Nothing of it is saved with the conversation. */
  buildReplyUndo(parent: HTMLElement, token: object): void {
    const button = parent.createEl("button", {
      cls: "vam-map-chat-undo-reply",
      text: t("ui.map_chat_undo_reply"),
      attr: { type: "button" }
    });
    button.disabled = this.host.replyUndoState(token) === "undone";
    button.addEventListener("click", () => {
      if (button.disabled) return;
      void this.host.undoReply(token)?.then(() => this.host.refreshReplyUndo());
    });
  }

  /** The undo step of a reply moved: its button follows. */
  refreshUndoButton(row: HTMLElement | undefined, token: object): void {
    const button = row?.querySelector<HTMLButtonElement>(".vam-map-chat-undo-reply");
    if (button) button.disabled = this.host.replyUndoState(token) === "undone";
  }

  /**
   * A control of a restored conversation: it says it is no longer valid (aria-disabled, the stale class) and does nothing, with
   * mouse or keyboard. It stays reachable by Tab so its explanation can be read.
   */
  makeInert(control: HTMLElement): void {
    control.setAttr("aria-disabled", "true");
    control.addClass("is-stale");
    control.setAttr("title", t("ui.map_chat_record_stale"));
    control.addEventListener("click", event => event.preventDefault());
    control.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") event.preventDefault();
    });
  }

  /** The picture this turn sent to the AI. The words stay one plain-text element; the eye sits beside it. */
  buildSeen(row: HTMLElement, note: string): void {
    const line = row.createDiv("vam-map-chat-seen-row");
    const eye = line.createSpan("vam-map-chat-seen-icon");
    eye.setAttr("aria-hidden", "true");
    setIcon(eye, "eye");
    line.createDiv({ cls: "vam-map-chat-seen", text: t("ui.map_chat_seen_image_0", clip(note, 80)) });
  }

  /** A follow-up under the question: its own small bubble, tagged in words (the tag is text, never colour alone). */
  buildSteer(row: HTMLElement, steer: MapChatSteer): void {
    const bubble = row.createDiv({ cls: `vam-map-chat-steer is-${steer.state}` });
    bubble.createEl("small", {
      cls: "vam-map-chat-steer-tag",
      text: t(steer.state === "live" ? "ui.map_chat_steer_tag_live" : "ui.map_chat_steer_tag_queued")
    });
    bubble.createSpan({ cls: "vam-map-chat-steer-text", text: steer.text });
  }
}
