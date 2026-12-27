// The points of a card as a list, wherever they stand: on a card of a group, beside a card of the whole map, over its text.
import { t } from "./level-words";

/** On a card of a group each point is whole. */
// Cut: says ui.level_points_more_0
export const MOST_ON_CARD = 5;
/** Beside a card of the whole map each has one line, and the list no more lines than the names of sections had there. */
// Cut: says ui.level_points_more_0
export const MOST_ON_MAP = 3;

/** `press`: what a point leads to; without it the card around the list answers. */
export function drawPoints(
  into: HTMLElement,
  points: readonly string[],
  most = Infinity,
  press?: (event: MouseEvent, point: string) => void
): HTMLElement {
  const list = into.createEl("ul", { cls: "vam-point-list" });
  // One more line costs as much as saying that there is one.
  const shown = points.length <= most + 1 ? points : points.slice(0, most);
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
function button(into: HTMLElement, text: string, press: (event: MouseEvent) => void): HTMLElement {
  const el = into.createEl("button", { text, attr: { type: "button" } });
  el.addEventListener("click", event => {
    event.stopPropagation();
    press(event);
  });
  return el;
}
