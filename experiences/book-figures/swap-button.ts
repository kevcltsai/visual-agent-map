import type { App, Plugin } from "obsidian";
import { t } from "../../i18n";

/** What the hover button on a chapter's picture needs from the plugin. */
export interface PictureSwapPorts {
  /** The note shown where `element` sits, when it is a chapter of a book. */
  chapterAt(element: HTMLElement): string | undefined;
  /** True when `url` is a picture of this chapter that can be searched for again. */
  isFigure(path: string, url: string): Promise<boolean>;
  isRunning(path: string): boolean;
  /** Starts the search for another picture, or stops the one that runs in this chapter (the menu item's own action). */
  press(path: string, url: string): void;
}

const GAP = 6;
/** The host's own buttons on a picture (enlarge, edit the source): ours stands beside them and never covers them. */
const HOST_BUTTONS = ".edit-block-button, .clickable-icon, .embed-action, button";

/** The right edge for our button: left of whatever the host already draws in the picture's top right corner. */
export function swapButtonRight(
  picture: { right: number; top: number },
  hostButtons: readonly { left: number; right: number; top: number; bottom: number }[]
): number {
  const corner = hostButtons.filter(
    box =>
      box.right > box.left && box.top < picture.top + 48 && box.bottom > picture.top && box.right > picture.right - 160
  );
  return Math.min(picture.right, ...corner.map(box => box.left)) - GAP;
}

/**
 * "Change picture" on a chapter's picture while the pointer is on it. One button per window that floats over the picture: nothing is
 * put into the note's own elements, so the editor, the enlarge button and the source button stay as they are.
 */
export class PictureSwapButton {
  private button: HTMLButtonElement | null = null;
  private picture: HTMLImageElement | null = null;

  constructor(private readonly ports: PictureSwapPorts) {}

  onOver(target: EventTarget | null): void {
    const element = target as HTMLElement | null;
    if (!element || typeof element.closest !== "function") return;
    if (this.button?.contains(element)) return;
    const picture = pictureAt(element);
    if (!picture) return this.hide();
    if (picture === this.picture) return;
    this.hide();
    const url = picture.getAttribute("src") ?? "";
    const path = url.startsWith("https://") ? this.ports.chapterAt(picture) : undefined;
    if (!path) return;
    this.picture = picture;
    void this.ports.isFigure(path, url).then(
      yes => {
        if (yes && this.picture === picture && picture.isConnected) this.show(picture, path, url);
      },
      () => undefined
    );
  }

  hide(): void {
    this.button?.remove();
    this.button = null;
    this.picture = null;
  }

  private show(picture: HTMLImageElement, path: string, url: string): void {
    const box = picture.getBoundingClientRect();
    const around =
      picture.closest<HTMLElement>(".image-embed, .external-embed, .cm-embed-block") ?? picture.parentElement;
    const others = Array.from(around?.querySelectorAll<HTMLElement>(HOST_BUTTONS) ?? []).map(item =>
      item.getBoundingClientRect()
    );
    const doc = picture.ownerDocument;
    const button = doc.createElement("button");
    button.className = "mod-cta vam-picture-swap";
    button.type = "button";
    button.textContent = t(this.ports.isRunning(path) ? "ui.book_refind_cancel" : "ui.book_picture_swap");
    button.style.top = `${Math.max(box.top, 0) + GAP + 2}px`;
    button.style.right = `${(doc.defaultView?.innerWidth ?? 0) - swapButtonRight(box, others)}px`;
    // The note keeps its cursor and its scroll position.
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", () => {
      this.hide();
      this.ports.press(path, url);
    });
    doc.body.appendChild(button);
    this.button = button;
  }
}

/** The picture under the pointer, also when the pointer is on one of the host's buttons over it. */
function pictureAt(element: HTMLElement): HTMLImageElement | null {
  const own = element.closest<HTMLImageElement>("img");
  if (own) return own;
  return element.closest<HTMLElement>(".image-embed, .external-embed")?.querySelector<HTMLImageElement>("img") ?? null;
}

/** Wires the button to every window of the app; scrolling, typing and leaving the window take it away. */
export function registerPictureSwap(plugin: Plugin, app: App, ports: PictureSwapPorts): void {
  const watch = (doc: Document): void => {
    const button = new PictureSwapButton(ports);
    plugin.register(() => button.hide());
    plugin.registerDomEvent(doc, "mouseover", event => button.onOver(event.target));
    plugin.registerDomEvent(doc, "scroll", () => button.hide(), { capture: true, passive: true });
    plugin.registerDomEvent(doc, "keydown", () => button.hide(), { capture: true });
    // The pointer left the window.
    plugin.registerDomEvent(doc, "mouseout", event => {
      if (!event.relatedTarget) button.hide();
    });
  };
  watch(activeDocument);
  plugin.registerEvent(app.workspace.on("window-open", win => watch(win.doc)));
}
