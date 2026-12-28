// On a phone, while a card is read: the page before, one level up and the next page, at the lower edge of the screen where a thumb reaches
// them, wherever the page is scrolled to. The legend and 「顯示全部」 stand at its two ends (viewer.css, `vam-page-bar`).
import type { ShareViewerUi } from "../share-viewer-ui";
import type { Make } from "./legend";

export interface PageBar {
  root: HTMLElement;
  /** Another card is read, or another language is on the screen. */
  draw(): void;
}

export function createPageBar(host: {
  make: Make;
  ui: () => ShareViewerUi;
  icon(into: HTMLElement, name: string): void;
  /** Whether there is a page before or after this one. */
  has(by: 1 | -1): boolean;
  turn(by: 1 | -1): void;
  up(): void;
}): PageBar {
  const root = host.make("nav", "vam-page-bar");
  const button = (icon: string, go: () => void): { el: HTMLButtonElement; text: HTMLElement } => {
    const el = host.make("button", `is-${icon}`);
    const text = host.make("span");
    el.type = "button";
    host.icon(el, icon);
    el.append(text);
    el.addEventListener("click", go);
    root.append(el);
    return { el, text };
  };
  const before = button("before", () => host.turn(-1));
  const up = button("up", () => host.up());
  const after = button("after", () => host.turn(1));
  return {
    root,
    draw: () => {
      const ui = host.ui();
      root.setAttribute("aria-label", ui.pageBar);
      before.text.textContent = ui.pageBefore;
      up.text.textContent = ui.pageUp;
      after.text.textContent = ui.pageAfter;
      before.el.disabled = !host.has(-1);
      after.el.disabled = !host.has(1);
    }
  };
}
