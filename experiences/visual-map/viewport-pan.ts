import { type CanvasInset, type MapViewport, normalizeInset } from "./viewport-inset";

/** The space a programmatic pan leaves between a card and the edge of the free area. */
const PAN_MARGIN = 16;
/** How far one axis moves so that `low`..`high` lies in `from`..`to`; when it is longer than that, `keep` stays inside. */
function axisShift(low: number, high: number, keep: [number, number], from: number, to: number): number {
  const wanted = low < from ? from - low : high > to ? to - high : 0;
  if (high - low <= to - from) return wanted;
  const [first, last] = keep;
  if (last - first > to - from) return from - first;
  // Too long to show whole: go as far towards the side that is cut as the kept card allows.
  const towards = high > to ? Math.max(to - high, from - first) : from - low;
  return Math.max(from - first, Math.min(to - last, towards));
}
/**
 * The smallest pan, at the same zoom, that brings `boxes` into the area the insets leave free. When they do not fit there,
 * `keep` (the card the user acted on) stays inside it.
 */
export function panToShow(
  viewport: MapViewport,
  boxes: { x: number; y: number; w: number; h: number }[],
  keep: { x: number; y: number; w: number; h: number },
  size: { width: number; height: number },
  inset: CanvasInset
): MapViewport {
  const { zoom } = viewport;
  const free = normalizeInset(inset);
  const all = [...boxes, keep];
  const x = (value: number): number => value * zoom + viewport.x;
  const y = (value: number): number => value * zoom + viewport.y;
  return {
    zoom,
    x:
      viewport.x +
      axisShift(
        Math.min(...all.map(box => x(box.x))),
        Math.max(...all.map(box => x(box.x + box.w))),
        [x(keep.x), x(keep.x + keep.w)],
        free.left + PAN_MARGIN,
        size.width - free.right - PAN_MARGIN
      ),
    y:
      viewport.y +
      axisShift(
        Math.min(...all.map(box => y(box.y))),
        Math.max(...all.map(box => y(box.y + box.h))),
        [y(keep.y), y(keep.y + keep.h)],
        free.top + PAN_MARGIN,
        size.height - free.bottom - PAN_MARGIN
      )
  };
}
