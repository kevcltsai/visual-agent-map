import { type CanvasInset, focusViewport, type MapViewport } from "./viewport-inset";

export interface SightBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Size {
  width: number;
  height: number;
}

/** Enough of it shows to know where one is: most of it, or a third of the screen when it is large. A corner, an edge or a cut title is not. */
const shows = (from: number, length: number, screen: number): boolean =>
  Math.min(from + length, screen) - Math.max(from, 0) >= Math.min(length * 0.75, screen / 3);

const inSight = (boxes: readonly SightBox[], view: MapViewport, size: Size): boolean =>
  boxes.some(
    box =>
      shows(box.x * view.zoom + view.x, box.w * view.zoom, size.width) &&
      shows(box.y * view.zoom + view.y, box.h * view.zoom, size.height)
  );

/**
 * Cards were on the screen and a change took all of them away (removed, undone, folded, moved by a layout): the view goes to the
 * nearest card that is left. Whoever makes such a change would have to think of the camera itself, and some did not; this is asked
 * once, at every repaint. A view the user panned to an empty place shows no card before the change, so it stays.
 */
export class KeepInSight {
  private last: { path: string; cards: readonly SightBox[]; view: MapViewport } | null = null;
  /** The camera moved without a repaint. */
  moved(view: MapViewport): void {
    if (this.last) this.last.view = { ...view };
  }
  /** Nothing drawn before counts any more (another way of showing the map drew it). */
  forget(): void {
    this.last = null;
  }
  /** The view for the cards drawn now, or null when it can stay. `others`: pictures, worth staying for as well. */
  painted(
    path: string,
    cards: readonly SightBox[],
    others: readonly SightBox[],
    view: MapViewport,
    size: Size,
    insets: () => CanvasInset
  ): MapViewport | null {
    const was = this.last;
    this.last = { path, cards, view: { ...view } };
    if (!was || was.path !== path || !cards.length || !size.width || !size.height) return null;
    if (!inSight(was.cards, was.view, size) || inSight(cards, view, size) || inSight(others, view, size)) return null;
    const middle = { x: (size.width / 2 - view.x) / view.zoom, y: (size.height / 2 - view.y) / view.zoom };
    const centre = (box: SightBox): { x: number; y: number } => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
    const away = (box: SightBox): number => Math.hypot(centre(box).x - middle.x, centre(box).y - middle.y);
    const nearest = cards.reduce((best, box) => (away(box) < away(best) ? box : best));
    const next = focusViewport(view, centre(nearest), size, insets());
    this.last.view = { ...next };
    return next;
  }
}
