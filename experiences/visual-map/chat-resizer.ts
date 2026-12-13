import { t } from "../../i18n";
import {
  clampMapChatWidth,
  MAP_CHAT_WIDTH_DEFAULT,
  MAP_CHAT_WIDTH_MAX,
  MAP_CHAT_WIDTH_MIN,
  MAP_CHAT_WIDTH_STEP
} from "../../core/map-chat-layout";
import { type MapChatHost } from "./map-chat-types";

/** What the width handle needs from the panel. */
export interface ChatResizerHost {
  built(): boolean;
  el(): HTMLElement;
  docked(): boolean;
  floating(): boolean;
  widths(width: number): ReturnType<NonNullable<MapChatHost["widths"]>> | undefined;
  setWidth(width: number, commit: boolean): void;
}

/** The width of the window and the handle that changes it. */
export class ChatResizer {
  constructor(private readonly host: ChatResizerHost) {}

  // ---- width ----------------------------------------------------------------------------------------------------

  /**
   * `from` is the set width and the shown width before this adjustment. A window the pane squeezed shows less than was set; a
   * widening that stays under the set width must not shrink the set width, so a width is written only when it is larger than
   * the set width or narrower than what was shown.
   */
  private resizeTo(
    width: number,
    commit: boolean,
    from: { set: number; shown: number } = { set: this.width, shown: this.shownWidth() }
  ): void {
    const next = clampMapChatWidth(width);
    const writes = next > from.set || next < from.shown;
    const widths = this.host.widths(next);
    if (widths) {
      this.dockedPx = widths.docked;
      this.overlayPx = widths.overlay;
    }
    if (writes) this.width = next;
    this.applyWidth();
    if (writes) this.host.setWidth(this.width, commit);
  }
  /** The width the window has on the page now: the set width, given way to when the pane has no room for it. */
  shownWidth(): number {
    if (this.host.floating()) return this.overlayPx ?? this.width;
    return this.dockedPx ?? this.width;
  }
  applyWidth(): void {
    if (!this.host.built()) return;
    this.host.el().style.width = this.host.docked() || this.host.floating() ? `${this.shownWidth()}px` : "";
    this.resizerEl.setAttr("aria-valuenow", String(this.shownWidth()));
  }
  onResizerKey(event: KeyboardEvent): void {
    const to =
      event.key === "ArrowLeft"
        ? this.shownWidth() - MAP_CHAT_WIDTH_STEP
        : event.key === "ArrowRight"
          ? this.shownWidth() + MAP_CHAT_WIDTH_STEP
          : event.key === "Home"
            ? MAP_CHAT_WIDTH_MIN
            : event.key === "End"
              ? MAP_CHAT_WIDTH_MAX
              : null;
    if (to === null) return;
    event.preventDefault();
    this.resizeTo(to, true);
  }
  /**
   * Dragging the handle. The listeners sit on the page's document, not on the handle, so a repaint of the map in the middle
   * (which lifts the panel out and puts it back) does not break the drag. They are removed when the button is let go, when
   * the pointer capture is lost, and when the view closes.
   */
  startResize(event: PointerEvent): void {
    if (event.button) return;
    this.stopResizing?.();
    const doc: Document | undefined = this.host.el().ownerDocument;
    if (!doc?.addEventListener) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = this.shownWidth();
    const from = { set: this.width, shown: startWidth };
    const handle = this.resizerEl;
    const move = (next: PointerEvent): void => {
      if (next.buttons === 0) end();
      else this.resizeTo(startWidth + (next.clientX - startX), false, from);
    };
    const end = (): void => {
      const stop = this.stopResizing;
      this.stopResizing = null;
      stop?.();
      this.host.setWidth(this.width, true);
    };
    doc.addEventListener("pointermove", move);
    doc.addEventListener("pointerup", end);
    doc.addEventListener("pointercancel", end);
    handle.addEventListener("lostpointercapture", end);
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // No capture (a synthetic event): the document listeners still follow the pointer.
    }
    this.host.el().addClass("is-resizing");
    this.stopResizing = () => {
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("pointerup", end);
      doc.removeEventListener("pointercancel", end);
      handle.removeEventListener("lostpointercapture", end);
      this.host.el().removeClass("is-resizing");
      this.stopResizing = null;
    };
  }
  stopResizing: (() => void) | null = null;
  resizerEl!: HTMLElement;
  /** The widths the pane leaves for the docked window and for the one laid over a narrow pane (the set width when unknown). */
  dockedPx: number | null = null;
  overlayPx: number | null = null;
  width = MAP_CHAT_WIDTH_DEFAULT;
  /** What the pane leaves for the window now; the window follows when it changed. */
  setPaneWidths(widths: { docked: number; overlay: number }): void {
    if (widths.docked === this.dockedPx && widths.overlay === this.overlayPx) return;
    this.dockedPx = widths.docked;
    this.overlayPx = widths.overlay;
    this.applyWidth();
  }
  /** The drag handle on the edge of the window. */
  build(): void {
    this.resizerEl = this.host.el().createDiv({
      cls: "vam-map-chat-resizer",
      attr: {
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": t("ui.map_chat_width_label"),
        "aria-valuemin": String(MAP_CHAT_WIDTH_MIN),
        "aria-valuemax": String(MAP_CHAT_WIDTH_MAX),
        "aria-valuenow": String(this.width),
        tabindex: "0"
      }
    });
    this.resizerEl.addEventListener("keydown", event => this.onResizerKey(event));
    this.resizerEl.addEventListener("pointerdown", event => this.startResize(event));
  }
  /** The remembered width, kept inside the allowed range (none remembered: the one it has). */
  loadWidth(saved: number | undefined): void {
    this.width = clampMapChatWidth(saved ?? this.width);
  }
}
