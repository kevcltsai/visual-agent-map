// What moves or fades on the cards of 逐層看, apart from what they say.
import type { LevelTree } from "./level-tree";

/** Moving from one place to the next, in ms; nothing moves afterwards. */
const MOVE_MS = 150;
/** Where the cards stand on the screen. */
export const placesOf = (faces: ReadonlyMap<string, HTMLElement>): Map<string, DOMRect> =>
  new Map([...faces].map(([id, face]) => [id, face.getBoundingClientRect()]));
/** One short move from where the cards stood, then everything stands still. */
function slide(
  faces: ReadonlyArray<readonly [string, HTMLElement]>,
  before: ReadonlyMap<string, DOMRect>,
  zoom: number
): void {
  const view = faces[0]?.[1].ownerDocument?.defaultView;
  if (!view || view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  for (const [key, face] of faces) {
    const from = before.get(key);
    if (!from || !face.animate) continue;
    const to = face.getBoundingClientRect();
    const [dx, dy] = [(from.left - to.left) / zoom, (from.top - to.top) / zoom];
    if (Math.abs(dx) + Math.abs(dy) < 1) continue;
    face.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
      duration: MOVE_MS,
      easing: "ease-out"
    });
  }
}
/** Between the map and a card only the card itself moves, unless the map runs to the right. */
export function slideBetween(
  faces: ReadonlyMap<string, HTMLElement>,
  before: ReadonlyMap<string, DOMRect>,
  now: { at: string | null; was: string | null; tree?: LevelTree; direction?: string; zoom: number }
): void {
  const { at, was, tree, direction } = now;
  const inside = at !== null && was !== null && before.has(at) && before.has(was);
  const moves = [...faces].filter(
    ([key]) => tree?.has(key) && (inside || direction === "right" || key === (at ?? was))
  );
  slide(moves, before, at ? 1 : now.zoom);
}
/** How long a drawing rests before the next one. */
const REST_MS = 600;
/** The first change shows at once. Hundreds of covers can come or go together, and each drawing is of the whole map. */
export class Rested {
  private rests = false;
  private owed = false;
  constructor(
    private readonly draw: () => void,
    private readonly there: () => boolean
  ) {}
  ask(): void {
    if (this.rests) return void (this.owed = true);
    this.owed = false;
    this.rests = true;
    this.draw();
    window.setTimeout(() => {
      this.rests = false;
      if (this.owed && this.there()) this.ask();
    }, REST_MS);
  }
}
/** Points longer than their card fade out at the end instead of stopping in the middle of a line; a picture can make them longer later. */
export function fadeCut(main: HTMLElement, texts: readonly Promise<void>[]): void {
  const mark = (): void => {
    for (const points of Array.from(main.querySelectorAll<HTMLElement>(".vam-read-card-points")))
      points.toggleClass("is-cut", points.scrollHeight > points.clientHeight + 1);
  };
  main.addEventListener("load", mark, true);
  void Promise.allSettled(texts).then(mark);
}
/** Page Up, Page Down, Home, End and the space bar move through the text or the cards below, as in any page. */
export function turnPage(event: KeyboardEvent, part: HTMLElement): boolean {
  const space = event.key === " " && !(event.target as Element).closest("button, a, [role=button]");
  if (event.defaultPrevented) return false;
  const down = event.key === "PageDown" || (space && !event.shiftKey);
  if (down || event.key === "PageUp" || space) part.scrollTop += (down ? 0.9 : -0.9) * part.clientHeight;
  else if (event.key === "Home") part.scrollTop = 0;
  else if (event.key === "End") part.scrollTop = part.scrollHeight;
  else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/** The words of a card can be read on the map from here on. */
export const LEAVING_ZOOM = 0.9;
export const sameCamera = (
  a: { x: number; y: number; zoom: number } | null | undefined,
  b: { x: number; y: number; zoom: number } | null | undefined
): boolean =>
  !!a && !!b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.zoom - b.zoom) < 0.0001;
