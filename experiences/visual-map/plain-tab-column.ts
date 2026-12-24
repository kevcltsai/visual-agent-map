// The column of bookmarks beside a tree, as far as the map and the exported page draw it alike: where it stands and how the keys move in it.
import { placeMarks, roomAt, type Box } from "./plain-tab-place";
import type { Rect } from "./canvas-items";

/** The floating controls on the canvas a bookmark keeps clear of. */
const CONTROLS = [
  ".vam-map-tools",
  ".vam-zoom-controls",
  ".vam-exit-focus",
  ".vam-branch-focus",
  ".vam-chat-added-hint",
  ".vam-selection-bar"
];
/** Below the zone's rounded corners, where the line in the shown tab's colour starts and ends. */
const LINE_INSET = 18;

/** One tree's column. `colour`: which of its tabs is shown, 0 for the original. */
export interface TabColumn {
  rect: Rect;
  bar: HTMLElement;
  line: HTMLElement;
  colour: number;
}

/** Moves the columns to where the screen now is; `view` is the canvas and where it looks. */
export function placeColumns(
  { el, x, y, zoom }: { el: HTMLElement; x: number; y: number; zoom: number },
  columns: readonly TabColumn[]
): void {
  const canvas = el.getBoundingClientRect?.();
  if (!columns.length || !canvas || !el.clientWidth) return;
  const root = el.closest?.<HTMLElement>(".vam-view");
  const boxOf = (selector: string): Box[] => {
    const rect = root?.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return [];
    return [
      {
        left: rect.left - canvas.left,
        top: rect.top - canvas.top,
        right: rect.right - canvas.left,
        bottom: rect.bottom - canvas.top
      }
    ];
  };
  // On a narrow screen the card panel lies over the canvas: what is left of it is the canvas that can be seen.
  const panel = boxOf(".vam-inspector")[0];
  const width = panel && panel.left < el.clientWidth ? Math.max(0, panel.left) : el.clientWidth;
  const controls = CONTROLS.flatMap(boxOf);
  const trees = columns.map(({ rect }) => ({
    left: x + rect.x * zoom,
    top: y + rect.y * zoom,
    right: x + (rect.x + rect.w) * zoom,
    bottom: y + (rect.y + rect.h) * zoom
  }));
  // A short window: the bookmarks shrink, their names cut.
  const [top, bottom] = roomAt(width - 42, 42, el.clientHeight, controls);
  for (const { bar } of columns) {
    bar.style.maxHeight = `${Math.max(0, bottom - top)}px`;
    // Still too tall with the names cut: the buttons give up their room for a name, so none ends up under a control.
    bar.classList.toggle("is-tight", false);
    if (bar.scrollHeight > bar.offsetHeight + 1) bar.classList.toggle("is-tight", true);
  }
  const sizes = columns.map(({ bar }) => ({ width: bar.offsetWidth || 42, height: bar.offsetHeight || 0 }));
  const places = placeMarks(trees, sizes, { width, height: el.clientHeight }, controls);
  columns.forEach(({ rect, bar, line, colour }, i) => {
    const at = places[i];
    bar.style.visibility = at ? "" : "hidden";
    if (at) {
      bar.classList.toggle("is-edge", at.edge);
      bar.classList.toggle("is-narrow", !!at.narrow);
      bar.style.left = `${(at.x - x) / zoom}px`;
      bar.style.top = `${(at.y - y) / zoom}px`;
      bar.style.transform = `scale(${1 / zoom})`;
    }
    line.className = `vam-plain-line vam-plain-c${colour}`;
    line.style.left = `${rect.x + rect.w - 5 / zoom}px`;
    line.style.top = `${rect.y + LINE_INSET}px`;
    line.style.width = `${5 / zoom}px`;
    line.style.height = `${Math.max(0, rect.h - 2 * LINE_INSET)}px`;
  });
}

/**
 * A narrow column (styles.css) opens for the keyboard, not for focus alone: a button clicked with the mouse keeps the focus,
 * and the column would stay over the next tree after the pointer left.
 */
export function openForKeyboard(bar: HTMLElement): void {
  const open = (on: boolean): void => void bar.classList.toggle("is-keyboard", on);
  bar.addEventListener("focusin", event => open(!!(event.target as HTMLElement).matches?.(":focus-visible")));
  bar.addEventListener("keydown", () => open(true));
  bar.addEventListener("pointerdown", () => open(false));
  // Only when the focus leaves the column: between its own buttons, closing it would hide ⋯ before ⋯ gets the focus.
  bar.addEventListener("focusout", event => {
    if (!bar.contains(event.relatedTarget as Node | null)) open(false);
  });
}

/** The bookmark an arrow key goes to from the one at `at`, or null for another key. The map's own keys are kept off a bookmark. */
export function stepOf(event: KeyboardEvent, at: number, count: number): number | null {
  const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
  // Arrows between cards, Space to fold.
  if (step || event.key === "Enter" || event.key === " ") event.stopPropagation();
  if (!step) return null;
  event.preventDefault();
  return (at + step + count) % count;
}
