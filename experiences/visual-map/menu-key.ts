/**
 * Shift+F10 on macOS. Windows and Linux turn Shift+F10 (and the Menu key) into a `contextmenu` event at (0, 0), which
 * opens the menu of a focused card, picture or anchor beside it. macOS sends no such event, so the keyboard help's
 * "Shift+F10" did nothing there: this sends the same event to the focused item. Pure DOM, no view state.
 */
const MENU_TARGETS = ".vam-anchor, .vam-canvas-image, .vam-node";

/** The focused card, picture or anchor this key should open a menu for, or null. */
export function menuKeyTarget(event: KeyboardEvent, isMacOS: boolean): Element | null {
  if (!isMacOS || event.key !== "F10" || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.defaultPrevented || event.repeat) return null;
  const target = event.target as Element | null;
  if (target?.closest?.("input, textarea, select, [contenteditable=true]")) return null;
  return target?.closest?.(MENU_TARGETS) ?? null;
}

/** Opens that item's menu as a keyboard contextmenu event would; returns whether it did. */
export function openMenuFromKey(event: KeyboardEvent, isMacOS: boolean): boolean {
  const target = menuKeyTarget(event, isMacOS);
  if (!target) return false;
  event.preventDefault();
  const view = target.ownerDocument?.defaultView;
  const MouseEventCtor = view?.MouseEvent ?? MouseEvent;
  target.dispatchEvent(new MouseEventCtor("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
  return true;
}
