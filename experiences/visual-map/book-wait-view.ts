import { bookScopeNodes } from "../../core/book-tree";
import type { MapDocument } from "../../map-model";
import type { BookBarMode } from "./book-pipeline-ui";

/** What the one move to the book needs from the map view. */
export interface BookWaitViewHost {
  contentEl(): HTMLElement;
  /** Frames these cards on the canvas (a hidden tab does it when it is shown). */
  showCards(ids: ReadonlySet<string>): void;
  /** The user holds the pointer down or drags something. */
  holding(): boolean;
}

/** Typing in a field or an editor inside `root`. */
export function typingIn(root: HTMLElement | undefined): boolean {
  const active = root?.ownerDocument?.activeElement;
  if (!active || !root?.contains(active)) return false;
  return !!active.closest("input, textarea, select, [contenteditable='true'], .cm-editor");
}

const WORKING: ReadonlySet<BookBarMode> = new Set(["planning", "writing"]);
/** Where the book waits for the user: a gate, a used-up budget, the finished book. Not a stop the user pressed. */
const WAITING: ReadonlySet<BookBarMode> = new Set(["gate1", "budget", "done"]);

/**
 * When a running book stops and waits for the user, the canvas moves to the book once. Only a stop this view saw happen counts (opening
 * a map that already waits moves nothing), once per run and kind of stop, and never while the user drags or types: that stop is then
 * left to the bar.
 */
export class BookWaitView {
  private seen: { run: string; mode: BookBarMode } | null = null;
  private readonly moved = new Set<string>();
  constructor(private readonly host: BookWaitViewHost) {}

  /** Told at every paint of the bar. */
  note(map: MapDocument, runId: string, mode: BookBarMode): void {
    const run = `${map.id}\n${runId}`;
    const before = this.seen;
    this.seen = { run, mode };
    if (before?.run !== run || !WORKING.has(before.mode) || !WAITING.has(mode)) return;
    const stop = `${run}\n${mode}`;
    if (this.moved.has(stop)) return;
    this.moved.add(stop);
    if (this.host.holding() || typingIn(this.host.contentEl())) return;
    const ids = new Set(bookScopeNodes(map.nodes).map(node => node.id));
    // After this paint: the cards are laid out and measured by then.
    window.setTimeout(() => {
      if (this.seen?.run === run && !this.host.holding()) this.host.showCards(ids);
    }, 0);
  }
}
