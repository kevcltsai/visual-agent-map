import { targetIs } from "../../ui/preview-utils";
import { type CanvasHold } from "./canvas-hold";
import { type CardTextEdit } from "./card-text-edit";
import { type MapCanvas } from "./map-canvas";

/** What following the map's window needs from the map view. */
export interface MapWindowHost {
  contentEl(): HTMLElement;
  canvasHold(): CanvasHold;
  cardTextEdit(): CardTextEdit;
  mapCanvas(): MapCanvas;
  onFocus(): void;
}

/** Adds a listener and returns what removes it. */
const listen = <E extends Event>(
  target: EventTarget,
  name: string,
  run: (event: E) => void,
  capture = false
): (() => void) => {
  target.addEventListener(name, run, capture);
  return () => target.removeEventListener(name, run, capture);
};

/** The keys, focus and presses the map follows on its window and document, one window at a time. */
export class MapWindow {
  private released: (() => void)[] = [];
  constructor(private readonly host: MapWindowHost) {}

  /** Binds the window the map is in now (again when the view moves to another window). */
  bind(): void {
    this.release();
    const el = this.host.contentEl(),
      hold = this.host.canvasHold(),
      win = el.win ?? window;
    this.released = [
      // Space-drag pans while selecting topics; typing a space in a field never arms it.
      listen<KeyboardEvent>(win, "keydown", event => {
        if (
          event.code === "Space" &&
          !(
            targetIs(event.target, HTMLElement) &&
            event.target.closest("input, textarea, select, [contenteditable=true]")
          )
        )
          hold.spaceHeld = true;
      }),
      listen<KeyboardEvent>(win, "keyup", event => {
        if (event.code === "Space") {
          hold.spaceHeld = false;
          hold.onSpaceKeyUp();
        }
      }),
      listen(win, "blur", () => hold.onWindowBlur()),
      listen(el.ownerDocument?.defaultView ?? window, "focus", () => this.host.onFocus())
    ];
    this.followPresses(el.ownerDocument ?? activeDocument);
    this.followTyping(el.ownerDocument ?? activeDocument);
    this.released.push(
      listen<KeyboardEvent>(el.ownerDocument ?? activeDocument, "keydown", event => this.keepEscape(event)),
      listen(el, "compositionstart", event => this.host.mapCanvas().composingStarts(event.target)),
      listen(el, "compositionend", () => this.host.mapCanvas().composingEnds())
    );
  }
  /**
   * An Escape that nothing claimed, wherever on the page the keyboard was, stays with the map: Obsidian would make the note in
   * the sidebar active with it, and the next key would change that note. On the document, so just before Obsidian's own on the window.
   */
  private keepEscape(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.host.contentEl().closest(".workspace-leaf.mod-active")) event.preventDefault();
  }
  /** Follows typing anywhere in the window, so a redraw nobody waits for can wait for a pause in it. */
  private followTyping(doc: Document): void {
    const over = (): void => this.host.mapCanvas().typingOver();
    this.released.push(
      listen(doc, "input", event => this.host.mapCanvas().typedIn(event.target), true),
      listen(doc, "pointerdown", over, true),
      listen<KeyboardEvent>(
        doc,
        "keydown",
        event => {
          const leaves = event.key === "Enter" || event.key === "Escape" || event.key === "Tab";
          if (!event.isComposing && (leaves || event.metaKey || event.ctrlKey)) over();
        },
        true
      )
    );
  }
  /** Follows the pointer button on the document (capture) so a repaint can wait for the click that a press makes. */
  followPresses(doc: Document): void {
    this.released.push(
      listen(doc, "pointerdown", () => this.host.cardTextEdit().onPointerPress(true), true),
      listen(doc, "pointerup", () => this.host.cardTextEdit().onPointerPress(false), true),
      listen(doc, "pointercancel", () => this.host.cardTextEdit().onPointerPress(false), true)
    );
  }
  release(): void {
    for (const stop of this.released.splice(0)) stop();
  }
}
