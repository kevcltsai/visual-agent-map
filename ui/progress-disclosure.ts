/**
 * One compact disclosure line for a task in progress or finished ("◌ Writing ⌄"), collapsed by default. It knows nothing of the
 * chat hosts: the host passes the words, the open state and what to do on a toggle, so Map Chat and Topic Chat can share it.
 * The button carries `aria-expanded`; the detail is built only while open (the host fills it).
 */
export type ProgressDisclosureState = "running" | "done" | "partial" | "failed" | "stopped" | "undone";

export interface ProgressDisclosureOptions {
  /** Unique within the page; the button points at the detail with it. */
  id: string;
  open: boolean;
  state: ProgressDisclosureState;
  /** Extra classes of the wrapper and of the button (a host's own styling hooks). */
  boxCls?: string;
  buttonCls?: string;
  onToggle: (open: boolean) => void;
}
export interface ProgressDisclosure {
  box: HTMLElement;
  /** The row of the button; the host may put a button of its own beside it (Undo). */
  head: HTMLElement;
  button: HTMLButtonElement;
  /** The words of the line (the host writes them and may repaint them in place). */
  label: HTMLElement;
  /** Beside the label, for what ticks in place (the seconds). */
  meta: HTMLElement;
  /** Only while open: the place for the real steps. Null while collapsed. */
  detail: HTMLElement | null;
}

const MARK: Record<ProgressDisclosureState, string> = {
  running: "◌",
  done: "✓",
  partial: "⚠",
  failed: "✕",
  stopped: "■",
  undone: "↶"
};
/** The mark of one step in the detail; the host adds the word for it (colour is never the only sign). */
export function stepMark(status: "done" | "current" | "todo" | "failed"): string {
  return status === "done" ? "✓" : status === "current" ? "●" : status === "failed" ? "✕" : "○";
}

export function createProgressDisclosure(parent: HTMLElement, options: ProgressDisclosureOptions): ProgressDisclosure {
  const box = parent.createDiv({ cls: `vam-progress-disclosure is-${options.state} ${options.boxCls ?? ""}`.trim() });
  const head = box.createDiv("vam-progress-disclosure-head");
  const button = head.createEl("button", {
    cls: `vam-progress-disclosure-button ${options.buttonCls ?? ""}`.trim(),
    attr: {
      type: "button",
      "aria-expanded": String(options.open),
      ...(options.open ? { "aria-controls": options.id } : {})
    }
  });
  button.createSpan({
    cls: "vam-progress-disclosure-mark",
    text: MARK[options.state],
    attr: { "aria-hidden": "true" }
  });
  const label = button.createSpan({ cls: "vam-progress-disclosure-label" });
  const meta = button.createSpan({ cls: "vam-progress-disclosure-meta" });
  button.createSpan({
    cls: "vam-progress-disclosure-chevron",
    text: options.open ? "⌃" : "⌄",
    attr: { "aria-hidden": "true" }
  });
  button.addEventListener("click", () => options.onToggle(!options.open));
  const detail = options.open
    ? box.createDiv({ cls: "vam-progress-disclosure-detail", attr: { id: options.id } })
    : null;
  return { box, head, button, label, meta, detail };
}
