// The points of a card as a list, wherever they stand: on a card of a group, beside a card of the whole map, over its text.
import { AFTER_NAME } from "./point-name";
import type { CardPart } from "./card-words";
import { t } from "./level-words";

/**
 * Points beside a card. How many there are is for the content to say (the owner, 2026-12-29: 「我不要寫死三句重點」): this only keeps a text
 * that is one long list from filling the screen.
 */
// Cut: says ui.level_points_more_0
export const MOST_POINTS = 6;
/** Names of sections beside a card of the whole map: they are no points, only the way into its text, and every card stands on one screen. */
// Cut: says ui.level_points_more_0
export const FEW_NAMES = 3;
/** Names of sections beside a card of a group, which has the room for the outline of a chapter. */
// Cut: says ui.level_points_more_0
export const MOST_NAMES = 7;

/** One left over is said itself: "1 more" takes the same line. */
const shownOf = (points: readonly string[], most: number): readonly string[] =>
  points.length === most + 1 ? points : points.slice(0, most);
/** The points that stand nowhere but over the text: those beyond what a card shows, and all of a card without a card above it. */
export const withoutPlace = (points: readonly string[], top: boolean): readonly string[] =>
  top ? points : points.slice(shownOf(points, MOST_POINTS).length);
/** The older page draws a picture, a table and a list as they are, whole; a paragraph is read as points. */
export const drawnWhole = (points: string): boolean =>
  // Line by line: one pattern for all of it would read a long run of empty lines again from each of them.
  (points.match(/[^\n\r\u2028\u2029]*[\n\r\u2028\u2029]?/g) ?? []).some(line =>
    /^\s*(?:[-*+|]|\d+[.)]\s|!\[)/.test(line)
  );
/** `press`: what a point leads to; without it the card around the list answers. */
export function drawPoints(
  into: HTMLElement,
  points: readonly string[],
  most = Infinity,
  press?: (event: MouseEvent, point: string) => void
): HTMLElement {
  const list = into.createEl("ul", { cls: "vam-point-list" });
  const shown = shownOf(points, most);
  for (const point of shown) {
    const item = list.createEl("li", { attr: { dir: "auto" } });
    const [says, name = ""] = point.split(AFTER_NAME).reverse();
    if (press) {
      const el = button(item, "", event => press(event, point));
      el.title = name ? `${name}: ${says}` : says;
      say(el, name, says);
    } else say(item, name, says);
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
/** The name of a concept stands over its sentence; where a point has one line, before it. */
function say(into: HTMLElement, name: string, says: string): void {
  if (!name) return into.setText(says);
  into.createEl("strong", { cls: "vam-point-name", text: name });
  into.createSpan({ text: ` ${says}` });
}
/** A card without points: the names of the sections of its text, a line each. A press opens the text there. */
export function drawPartList(
  into: HTMLElement,
  parts: readonly CardPart[],
  most: number,
  press: (event: MouseEvent, at: string) => void
): HTMLElement {
  const atOf = new Map(parts.map(({ text, at }) => [text, at]));
  return drawPoints(into, [...atOf.keys()], most, (event, name) => press(event, atOf.get(name)!));
}
function button(into: HTMLElement, text: string, press: (event: MouseEvent) => void): HTMLElement {
  const el = into.createEl("button", { text, attr: { type: "button" } });
  el.addEventListener("click", event => {
    event.stopPropagation();
    press(event);
  });
  return el;
}
