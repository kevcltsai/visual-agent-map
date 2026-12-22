import { t } from "../../i18n";
import {
  asksForBook,
  askMinutes,
  askPrefill,
  statedMinutes,
  renderBookAsk,
  type BookAnswer,
  type BookAskUi
} from "./map-chat-book-ask";
import { type MapChatLine, type MapChatTurnHandle, type MapChatMessage, type MapChatHost } from "./map-chat-types";

const BOOK_REFUSAL_KEY = {
  root: "ui.book_refused_root",
  empty: "ui.book_refused_empty",
  exists: "ui.book_refused_exists"
} as const;

/** What the question before a book and the book offer need from the panel. */
export interface ChatBookAskHost {
  built(): boolean;
  working(): boolean;
  inputEl(): HTMLTextAreaElement;
  /** Starts a turn that shows "preparing". */
  beginPreparing(text: string): MapChatTurnHandle;
  finish(text: string, lines: MapChatLine[]): void;
  retract(turn: MapChatTurnHandle): boolean;
  renderLog(): void;
  send(): void;
  canStartBook(): boolean;
  hasChapters(): boolean | undefined;
  /** No AI tool usable: the setup card has opened (see MapChatHost.bookAiBlocked); `text` is the message held back. */
  aiBlocked(text: string): boolean;
  bookReady(): ReturnType<NonNullable<MapChatHost["bookReady"]>> | undefined;
}

/** A request for a book: the question asked first, and the offer to make it. */
export class ChatBookAsk {
  constructor(private readonly host: ChatBookAskHost) {}
  /** The chain of the turn ended: the last reply that built something gets the book offer, or the refusal line. */
  settleBookOffer(): void {
    const message = this.bookOfferPending;
    this.bookOfferPending = null;
    if (!message) return;
    this.offerBook(message);
    this.host.renderLog();
  }
  /** While the book intent stands the chat builds the outline only and does no research (the sources are looked up when the book is written). */
  get bookOutline(): boolean {
    return this.bookIntent;
  }
  /** The owner's answer to the question before the outline, while the outline is being asked for (see {@link MapChatContextInput.bookLength}). */
  get bookLengthAnswer(): BookAnswer | null {
    return this.bookIntent ? (this.bookAnswer ?? null) : null;
  }
  /**
   * A picture book asked for on a map with no chapters and no answer yet: the question comes first, as a local reply (no AI call, no
   * record). Returns true when it did. Any other message (or a retry) first takes an open question away.
   */
  askBookFirst(text: string, retry: boolean): boolean {
    this.dropBookAsk();
    if (
      retry ||
      this.bookAnswer ||
      !asksForBook(text) ||
      !this.host.canStartBook() ||
      this.host.hasChapters() !== false
    )
      return false;
    // The tools come first: with none connected the setup card opens, nothing is asked, and the typed message stays in the field.
    if (this.host.aiBlocked(text)) return true;
    const turn = this.host.beginPreparing(text);
    turn.assistant.bookAsk = { minutes: askMinutes(text) };
    this.bookAskTurn = turn;
    this.host.finish(t("ui.map_chat_book_ask_intro"), []);
    return true;
  }
  /** The keyboard goes to the question (after the window it is in has been placed). */
  focusBookAsk(): void {
    this.bookAskUi?.focus();
  }
  /** The question goes away with its two messages (a new message came, or the answer is being sent on). */
  private dropBookAsk(): boolean {
    const turn = this.bookAskTurn;
    this.bookAskTurn = null;
    this.bookAskUi = null;
    return !!turn && this.host.retract(turn);
  }
  /** "Build outline": the answer is kept, the question leaves, and the owner's original message is sent on once, as typed. */
  submitBookAsk(turn: MapChatTurnHandle, answer: BookAnswer): boolean {
    if (this.host.working() || this.bookAskTurn !== turn || !this.host.built()) return false;
    const typed = this.host.inputEl().value;
    const text = turn.user.text;
    this.bookAnswer = answer;
    if (!this.dropBookAsk()) return false;
    this.host.inputEl().value = text;
    this.host.send();
    // A send that went out emptied the field; a text typed meanwhile comes back, after whatever the field still holds.
    if (typed.trim())
      this.host.inputEl().value = this.host.inputEl().value ? `${this.host.inputEl().value}\n${typed}` : typed;
    return true;
  }
  /** A reply that ended with the map in a book's shape, after a book was asked for, offers the book start card (once); a map that cannot be one gets the reason and the fix in one line. */
  offerBook(message: MapChatMessage): void {
    if (!this.bookIntent || message.role !== "assistant" || message.error || !this.host.canStartBook()) return;
    const ready = this.host.bookReady();
    if (!ready) return;
    this.bookIntent = false;
    if (ready.ok) message.bookOffer = true;
    else message.text = `${message.text}\n\n${t(BOOK_REFUSAL_KEY[ready.reason])}`;
  }
  /**
   * A sent (not typed) message that asks for a picture book to be made is the owner asking for one: the same intent as the book example;
   * any other sent message ends it. Naming a book is not enough ("研究台灣繪本產業" is research): the message must ask to make one.
   */
  noteSent(text: string): void {
    // Each manual send decides the intent again from its own text: it lasts until the next manual send.
    this.bookIntent = asksForBook(text);
    // A reading time the message states reaches the start card even when no question was asked (a map with chapters already).
    this.bookStated = this.bookIntent ? statedMinutes(text) : undefined;
    this.bookOfferPending = null;
  }
  /** The one reading time the last book message stated, if any. */
  private bookStated: number | undefined;
  /** What the start card is given: the answer to the question, else the time the message stated, else nothing. */
  startPrefill(): { reader?: string; minutes: number } | undefined {
    if (this.bookAnswer) return askPrefill(this.bookAnswer);
    return this.bookStated !== undefined ? { minutes: this.bookStated } : undefined;
  }
  /** The reply whose book offer waits for the end of its chain (see {@link settleBookOffer}). */
  bookOfferPending: MapChatMessage | null = null;
  /** The book example filled the field in this conversation: the reply that builds a book outline offers the book start card once. */
  bookIntent = false;
  /** What the owner answered before the outline of this map (cleared with the conversation); sizes the outline and prefills the start card. */
  bookAnswer: BookAnswer | null = null;
  /** The question waiting for its button (its two messages) and its drawn controls. */
  bookAskTurn: MapChatTurnHandle | null = null;
  bookAskUi: BookAskUi | null = null;
  /** The reply whose offer waits for the end of its chain. */
  holdOffer(message: MapChatMessage): void {
    this.bookOfferPending = message;
  }
  /** The book example was picked, or another one. */
  setIntent(intent: boolean): void {
    this.bookIntent = intent;
  }
  /** A new conversation: no book is asked for, and no question stands. */
  reset(): void {
    this.bookIntent = false;
    this.bookAnswer = null;
    this.bookAskTurn = null;
    this.bookAskUi = null;
  }
  /** The button that opens the book start card, under the outline the reply built. */
  drawOffer(row: HTMLElement, message: MapChatMessage, undone: boolean, start: () => void): void {
    if (!message.bookOffer || undone) return;
    const book = row.createEl("button", {
      cls: "mod-cta vam-map-chat-book-offer",
      text: t("ui.map_chat_book_offer"),
      attr: { type: "button" }
    });
    book.addEventListener("click", start);
  }
  /** The open question, drawn under its reply. */
  drawAsk(row: HTMLElement, message: MapChatMessage): void {
    if (message.bookAsk && this.bookAskTurn?.assistant === message) {
      const turn = this.bookAskTurn;
      this.bookAskUi = renderBookAsk(row, message.bookAsk.minutes, answer => this.submitBookAsk(turn, answer));
      this.bookAskUi.setBusy(this.host.working());
    }
  }
}
