import type { Menu } from "obsidian";

type Place = (position: { x: number; y: number; width?: number }, doc?: Document) => unknown;
type Shown = { dom?: HTMLElement; showAtPosition: Place };

/**
 * Obsidian opens a submenu right of its row, else left of the menu, else wherever it is clamped into the window, which can
 * cover the menu it came from (the rows under "Add other type" were hidden). When it lands on top of its menu, both move
 * so they sit side by side; a window too narrow for both keeps the menu at the left edge and the submenu at the right.
 */
export function keepSubmenuBeside(submenu: Menu, parent: Menu): void {
  const sub = submenu as unknown as Shown,
    main = parent as unknown as Shown;
  const original = sub.showAtPosition;
  const show: Place = (position, doc) => original.call(submenu, position, doc);
  sub.showAtPosition = (position, doc): unknown => {
    const result: unknown = show(position, doc);
    const subEl = sub.dom,
      mainEl = main.dom;
    if (!subEl?.isConnected || !mainEl?.isConnected) return result;
    const m = mainEl.getBoundingClientRect(),
      s = subEl.getBoundingClientRect();
    if (s.left >= m.right - 1 || s.right <= m.left + 1) return result;
    const width = (subEl.ownerDocument.defaultView ?? window).innerWidth;
    const mainLeft = Math.max(0, Math.min(m.left, width - m.width - s.width));
    mainEl.style.left = `${mainLeft}px`;
    subEl.style.left = `${Math.min(mainLeft + m.width, width - s.width)}px`;
    return result;
  };
}
