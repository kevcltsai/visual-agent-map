import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { summarizeBasis, type BasisSummaryEntry } from "../../core/map-chat-basis";
import { standingLines } from "./chat-undone";
import {
  type FoundCards,
  type MapChatSteer,
  type MapChatMessage,
  type MapChatReplyUndoState,
  type OwnNotesPort,
  type ReadNotes,
  clip
} from "./map-chat-types";
import type { NotesMissing, SourcesRead } from "./chat-turn-state";

/** What the parts of a reply need from the panel. */
export interface ChatReplyBasisHost {
  replyUndoState(token: object): MapChatReplyUndoState | undefined;
  /** Undoes the reply; undefined when this host cannot. */
  undoReply(token: object): Promise<"undone" | "later"> | undefined;
  refreshReplyUndo(): void;
  ownNotes(): OwnNotesPort | undefined;
}

export const readText = (count: number): string =>
  count === 1 ? t("ui.map_chat_notes_read_one") : t("ui.map_chat_notes_read_0", count);
export function missingText({ why, searched }: NotesMissing): string {
  if (why === "unrelated") return t("ui.map_chat_notes_unrelated_0", searched.toLocaleString("en-US"));
  if (why === "topic") return t("ui.map_chat_notes_topic");
  return why === "unreadable" ? t("ui.map_chat_notes_unreadable") : t("ui.map_chat_notes_none");
}

/** The same for a card's own chat, which has text only: the notes by name, or why there are none. */
export const notesLine = ({ notes, missing }: SourcesRead): string =>
  missing
    ? missingText(missing)
    : notes.length
      ? `${readText(notes.length)}\n${notes.map(note => noteName(note.path)).join(t("ui.list_separator"))}`
      : "";
const noteName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

/** The step each 「復原」 takes back. */
const UNDO_TOKENS = new WeakMap<Element, object>();

/** The small parts of a reply: what it was built from, its follow-ups, its undo, and the controls that are no longer valid. */
export class ChatReplyBasis {
  constructor(private readonly host: ChatReplyBasisHost) {}

  /**
   * The line under an answer: the notes and research the program gave the round to read, then "inference" (what the answer adds
   * beyond them, or all of it when nothing was read). The model's own claims of reading are never shown here. Cards of other maps
   * VAM found for the turn are a tag that unfolds their list.
   */
  buildReplyBasis(row: HTMLElement, message: MapChatMessage, newest = false): void {
    if (newest) this.buildNotesMissing(row, message);
    const found = message.foundCards;
    const read = message.readNotes?.notes.length ? message.readNotes : undefined;
    // A research batch says itself what it was built from.
    const basis = message.batch ? undefined : message.replyBasis;
    if (!basis && !found && !read) return;
    const line = row.createDiv({ cls: "vam-map-chat-reply-basis" });
    const tag = (cls: string, text: string): void =>
      void line.createSpan({ cls: `vam-map-chat-reply-basis-tag ${cls}`, text });
    if (basis?.notes)
      tag(
        "is-read",
        basis.notes === 1 ? t("ui.map_chat_reply_basis_note_one") : t("ui.map_chat_reply_basis_notes_0", basis.notes)
      );
    if (basis?.research) tag("is-read", t("ui.map_chat_reply_basis_research"));
    const button = (): HTMLButtonElement =>
      line.createEl("button", { cls: "vam-map-chat-reply-basis-tag is-read is-found", attr: { type: "button" } });
    const readToggle = read && button();
    const foundToggle = found && button();
    if (basis) tag("is-inference", t("ui.map_chat_reply_basis_inference"));
    if (readToggle) this.buildRead(row, readToggle, read);
    if (foundToggle) this.buildFound(row, foundToggle, found);
  }

  /** The user asked for their notes and none was read: why, and where notes are added. It leaves with the next message. */
  private buildNotesMissing(row: HTMLElement, { readNotes }: MapChatMessage): void {
    if (!readNotes?.missing) return;
    const line = row.createDiv({ cls: "vam-map-chat-notes-missing" });
    line.createSpan({ text: missingText(readNotes.missing) });
    const port = this.host.ownNotes();
    // Without a subject the next step is to name one, not to add notes.
    if (!port || readNotes.missing.why === "topic") return;
    line
      .createEl("button", { text: t("ui.map_chat_notes_add"), attr: { type: "button" } })
      .addEventListener("click", () => port.openSources());
  }
  private notesMissingKey({ readNotes }: MapChatMessage): string {
    return readNotes?.missing ? `${missingText(readNotes.missing)}\u0001${t("ui.map_chat_notes_add")}` : "";
  }

  /** What {@link buildReplyBasis} shows, for the row's key. */
  replyBasisKey(message: MapChatMessage, newest = false): string {
    const { replyBasis, foundCards, readNotes } = message;
    return [
      newest ? this.notesMissingKey(message) : "",
      readNotes?.notes.length ? `read:${readText(readNotes.notes.length)}` : "",
      replyBasis ? `rb:${replyBasis.notes}:${replyBasis.research ? 1 : 0}` : "",
      foundCards ? `found:${foundCards.cards.length}:${t("ui.map_chat_found_0", "")}` : "",
      t("ui.map_chat_reply_basis_inference")
    ].join("\u0001");
  }

  /** The names of the notes that went along, one per line; a press opens one of this vault. */
  private buildRead(row: HTMLElement, toggle: HTMLButtonElement, read: ReadNotes): void {
    const list = this.foldingList(row, toggle, readText(read.notes.length), read);
    for (const note of read.notes) {
      const name = noteName(note.path);
      const { open } = note;
      if (open)
        list
          .createEl("button", {
            cls: "vam-map-chat-found-card",
            text: name,
            attr: { type: "button", title: note.path }
          })
          .addEventListener("click", open);
      else list.createDiv({ cls: "vam-map-chat-found-name", text: name, attr: { title: note.path } });
    }
  }

  /** The list behind the tag: each map once, its cards below it, one per line; a press opens the card on its map. */
  private buildFound(row: HTMLElement, toggle: HTMLButtonElement, found: FoundCards): void {
    const list = this.foldingList(row, toggle, t("ui.map_chat_found_0", found.cards.length), found);
    const maps = new Map<string, FoundCards["cards"]>();
    for (const card of found.cards) maps.set(card.mapId, [...(maps.get(card.mapId) ?? []), card]);
    for (const cards of maps.values()) {
      const group = list.createDiv({ cls: "vam-map-chat-found-map" });
      group.createDiv({
        cls: "vam-map-chat-found-title",
        text: cards[0].mapTitle,
        attr: { title: cards[0].mapTitle }
      });
      for (const card of cards)
        group
          .createEl("button", { cls: "vam-map-chat-found-card", text: card.title, attr: { type: "button" } })
          .addEventListener("click", () => card.open());
    }
    if (found.cut) list.createDiv({ cls: "vam-map-chat-found-cut", text: t("ui.map_chat_found_cut") });
  }
  /** A tag that unfolds a list under the line; `state` remembers whether it is open. */
  private foldingList(
    row: HTMLElement,
    toggle: HTMLButtonElement,
    text: string,
    state: { shown?: boolean }
  ): HTMLElement {
    toggle.createSpan({ text });
    const arrow = toggle.createSpan({ cls: "vam-map-chat-found-arrow", attr: { "aria-hidden": "true" } });
    const list = row.createDiv({ cls: "vam-map-chat-found" });
    const show = (): void => {
      list.hidden = !state.shown;
      toggle.setAttr("aria-expanded", String(!!state.shown));
      setIcon(arrow, state.shown ? "chevron-up" : "chevron-down");
    };
    show();
    toggle.addEventListener("click", () => {
      state.shown = !state.shown;
      show();
      if (state.shown) list.scrollIntoView?.({ block: "nearest" });
    });
    return list;
  }

  /**
   * What the AI did not read, under the results: the cards built from titles only, then the research notes the round left unread.
   * The notes it did read are not listed. Plain text only (titles are untrusted). The program decides it, not the model.
   */
  buildBasis(row: HTMLElement, message: MapChatMessage): void {
    const all = summarizeBasis(standingLines(message).flatMap(line => (line.basis ? [line.basis] : [])));
    // With notes of the user's in the round, a new card was not made from titles alone.
    const hadNotes = !!message.readNotes?.notes.length;
    const entries = all.filter(entry => entry.kind === "outline_only" && !(hadNotes && entry.type === "cards"));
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
  private buildBasisEntry(line: HTMLElement, entry: BasisSummaryEntry): void {
    // Said in words and in bold, never by colour: no note of this one was read.
    if (entry.type === "cards") {
      line.createEl("strong", { text: t("ui.map_chat_basis_title_only_0", entry.count) });
      line.createSpan({ text: t("ui.map_chat_basis_title_only_hint") });
      return;
    }
    line.createEl("strong", { text: t("ui.map_chat_basis_title_only") });
    if (entry.existingChildren > 0)
      line.createSpan({ text: t("ui.map_chat_basis_children_0", entry.existingChildren) });
  }

  /** 「復原」 beside a reply that changed the map. Nothing of it is saved with the conversation. */
  buildReplyUndo(parent: HTMLElement, token: object): void {
    const button = parent.createEl("button", {
      cls: "vam-map-chat-undo-reply",
      attr: { type: "button", title: t("ui.map_chat_undo_reply"), "aria-label": t("ui.map_chat_undo_reply") }
    });
    UNDO_TOKENS.set(button, token);
    this.showUndoState(button, token);
    button.addEventListener("click", () => {
      if (button.disabled) return;
      void this.host.undoReply(token)?.then(() => this.host.refreshReplyUndo());
    });
  }

  /**
   * An undone reply says so where its button was: its text still tells what it had written. Once something else was changed after
   * it, the button goes: it would have to take that back too.
   */
  private showUndoState(button: HTMLButtonElement, token: object): void {
    const state = this.host.replyUndoState(token);
    const undone = state === "undone";
    button.disabled = undone;
    button.hidden = state === "other";
    button.setText(t(undone ? "ui.map_chat_reply_undone" : "ui.undo"));
  }

  /** The undo step of a reply moved: its button follows. */
  refreshUndoButton(row: HTMLElement | undefined): void {
    const button = row?.querySelector<HTMLButtonElement>(".vam-map-chat-undo-reply");
    const token = button && UNDO_TOKENS.get(button);
    if (token) this.showUndoState(button, token);
  }

  private lastUndo: object | undefined;
  /** The conversation was drawn: `moved` is told when the last 「復原」 in it is another one, or gone. */
  followUndo(messages: readonly MapChatMessage[], moved: () => void): void {
    const undo = messages.filter(message => message.replyUndo).at(-1)?.replyUndo?.token;
    if (undo === this.lastUndo) return;
    this.lastUndo = undo;
    moved();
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
