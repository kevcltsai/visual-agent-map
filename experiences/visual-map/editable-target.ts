const EDITABLE_SELECTOR = ["input", "textarea", "select", "[contenteditable]:not([contenteditable=false])"].join(",");
/** True when a key event came from a text control, where the field owns the key (undo, Backspace, typing). */
export function isEditableTarget(target: unknown): boolean {
  return !!(target as Element | null)?.closest?.(EDITABLE_SELECTOR);
}
