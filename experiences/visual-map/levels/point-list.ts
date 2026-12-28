// The points of a card as a list, wherever they stand: on a card of a group, beside a card of the whole map, over its text.
import type { CardPart } from "./card-words";
import { t } from "./level-words";

/** Points beside a card: more than three are not taken in at a glance (the owner chose this, 2026-12-28). */
// Cut: says ui.level_points_more_0
export const MOST_POINTS = 3;
/** Names of sections beside a card of a group, which has the room for the outline of a chapter. */
// Cut: says ui.level_points_more_0
export const MOST_NAMES = 7;

/** `press`: what a point leads to; without it the card around the list answers. */
export function drawPoints(
  into: HTMLElement,
  points: readonly string[],
  most = Infinity,
  press?: (event: MouseEvent, point: string) => void
): HTMLElement {
  const list = into.createEl("ul", { cls: "vam-point-list" });
  const shown = points.slice(0, most);
  for (const point of shown) {
    const item = list.createEl("li", { attr: { dir: "auto" } });
    if (press) button(item, point, event => press(event, point)).title = point;
    else item.setText(point);
  }
  const left = points.length - shown.length;
  if (left) {
    const said = t("ui.level_points_more_0", left);
    const item = list.createEl("li", { cls: "vam-point-more" });
    if (press) button(item, said, event => press(event, points[shown.length]));
    else item.setText(said);
  }
  return list;
}
/** A card without points: the names of the sections of its text, a line each. A press opens the text there. One left over is said itself: "1 more" takes the same line. */
export function drawPartList(
  into: HTMLElement,
  parts: readonly CardPart[],
  most: number,
  press: (event: MouseEvent, at: string) => void
): HTMLElement {
  const atOf = new Map(parts.map(({ text, at }) => [text, at]));
  const names = [...atOf.keys()];
  return drawPoints(into, names, names.length === most + 1 ? names.length : most, (event, name) =>
    press(event, atOf.get(name)!)
  );
}
function button(into: HTMLElement, text: string, press: (event: MouseEvent) => void): HTMLElement {
  const el = into.createEl("button", { text, attr: { type: "button" } });
  el.addEventListener("click", event => {
    event.stopPropagation();
    press(event);
  });
  return el;
}
