/** Where the chat's log stands: at its end, where it was before a repaint, or waiting for the window to open. */
export class MapChatLogScroll {
  private kept: { atEnd: boolean; top: number } | null = null;
  /** An earlier conversation was put back while the window was folded, where a log cannot be scrolled: opening it shows its end. */
  private endOnOpen = false;

  /** `log` gives the log's element, null before the panel is built. */
  constructor(private readonly log: () => HTMLElement | null) {}

  /** True when the log is scrolled to its end (or cannot be measured), so a longer reply should keep the end in view. */
  atEnd(): boolean {
    const el = this.log();
    if (!el) return true;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    return !Number.isFinite(gap) || gap <= 8;
  }
  toEnd(): void {
    const el = this.log();
    if (el) el.scrollTop = el.scrollHeight;
  }
  /** Before the panel leaves the page. */
  keep(): void {
    this.kept = { atEnd: this.atEnd(), top: this.log()?.scrollTop ?? 0 };
  }
  /** After a repaint the log is scrolled where it was: at the end it stays at the end (a new element starts at the top). */
  restore(): void {
    const kept = this.kept;
    const el = this.log();
    this.kept = null;
    if (!kept || !el) return;
    if (kept.atEnd) this.toEnd();
    else el.scrollTop = kept.top;
  }
  /** An earlier conversation was put back; `visible` tells whether its log could be scrolled just now. */
  conversationRestored(visible: boolean): void {
    this.endOnOpen = !visible;
  }
  /** The log stands on the screen; `newReply`: one came in while the window was folded. Either way they land on the newest message. */
  opened(newReply: boolean): void {
    if (newReply || this.endOnOpen) this.toEnd();
    this.endOnOpen = false;
  }
}
